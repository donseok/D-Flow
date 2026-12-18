/**
 * 브라우저 주도 에이전트 루프(dmes-standard agent-loop.ts 설계 기반).
 * 매 스텝마다 서버(/api/chat/agent/step)에 대화를 보내고, 돌아온 도구 호출(menu_cli / run_code / show_ui)을
 * 브라우저에서 실행해 최대 MAX_STEPS 번 반복한다.
 */
import { splitFollowups } from '@/lib/ai/chat/followups'
import { guardHelpCitations } from '@/lib/ai/hints/citations'
import { defaultUiAnswer, parseA2uiSpec, summarizeA2uiSpec, type A2uiSpec } from './a2ui'
import {
  BODY_MAX_BYTES,
  MAX_STEPS,
  QUESTION_MAX,
  RESULT_MAX,
  SCREEN_MARKER,
  TOOL_CODE,
  TOOL_MENU,
  TOOL_UI,
  type AgentMessage,
  type AgentStepReply,
  type AgentToolCall,
  type ToolOutcome,
  type TurnRecord,
} from './types'

export const HISTORY_TURNS = 10
export const HISTORY_DETAIL_TURNS = 3
const HISTORY_RESULT_MAX = 2_000
const SCREEN_MAX = 24_000
const SAFE_BODY_MAX_BYTES = BODY_MAX_BYTES - 20 * 1024
const CALLS_MAX = 8

export type AgentPhase = 'ai' | 'think' | 'menu' | 'help' | 'code' | 'confirm'

export interface AgentTurnDeps {
  step: (messages: AgentMessage[], stepNo: number) => Promise<AgentStepReply>
  runMenu: (command: string) => Promise<ToolOutcome>
  runCode: (code: string) => Promise<ToolOutcome>
  describe: () => string | null
  history: readonly TurnRecord[]
  images?: readonly string[]
  signal: AbortSignal
  onPhase?: (phase: AgentPhase) => void
}

export interface AgentTurnOutcome {
  kind: 'answer' | 'error' | 'aborted'
  text: string
  record: TurnRecord
  suggestions?: string[]
  ui?: A2uiSpec
  modelLabel?: string
}

const PAST_UI_INPUT = { ui: '(지난 작은 화면 — 생략)' }

export function clipText(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}…(잘림: 전체 ${text.length}자 중 ${max}자)`
}

function withScreen(text: string, screen: string | null | undefined): string {
  return screen ? `${text}${SCREEN_MARKER}${clipText(screen, SCREEN_MAX)}` : text
}

const textBytes = (messages: readonly AgentMessage[]) =>
  new TextEncoder().encode(
    JSON.stringify(messages.map(m => (m.role === 'user' ? { ...m, images: undefined } : m))),
  ).length

function pastQuestion(t: TurnRecord): string {
  if (!t.imageCount) return t.question
  const note = `\n(그림 ${t.imageCount}장을 붙였음)`
  return `${t.question.slice(0, QUESTION_MAX - note.length)}${note}`
}

function fitTurn(turn: AgentMessage[]): AgentMessage[] {
  if (textBytes(turn) <= SAFE_BODY_MAX_BYTES) return turn
  const has = (m: AgentMessage) =>
    m.role === 'user'
      ? m.text.includes(SCREEN_MARKER)
      : m.role === 'tool' && m.toolResults.some(r => r.content.includes(SCREEN_MARKER))
  const last = turn.map(has).lastIndexOf(true)
  const strip = (s: string) => s.split(SCREEN_MARKER)[0]
  return turn.map((m, i): AgentMessage => {
    if (i === last) return m
    if (m.role === 'user') return { ...m, text: strip(m.text) }
    return m.role === 'tool'
      ? { role: 'tool', toolResults: m.toolResults.map(r => ({ ...r, content: strip(r.content) })) }
      : m
  })
}

export function buildHistoryMessages(history: readonly TurnRecord[], maxBytes: number): AgentMessage[] {
  const recent = history.slice(-HISTORY_TURNS)
  const parts = recent.map((t, i): AgentMessage[] => {
    const detail = i >= recent.length - HISTORY_DETAIL_TURNS ? t.messages : []
    return [
      { role: 'user', text: pastQuestion(t) },
      ...detail.map((m): AgentMessage => {
        if (m.role === 'tool') {
          return {
            role: 'tool',
            toolResults: m.toolResults.map(r => ({
              ...r,
              content: clipText(r.content.split(SCREEN_MARKER)[0], HISTORY_RESULT_MAX),
            })),
          }
        }
        if (m.role === 'assistant' && m.toolCalls?.some(c => c.name === TOOL_UI)) {
          return {
            ...m,
            toolCalls: m.toolCalls.map(c => (c.name === TOOL_UI ? { ...c, input: PAST_UI_INPUT } : c)),
          }
        }
        return m
      }),
      { role: 'assistant', text: t.answer },
    ]
  })
  while (parts.length > 0 && textBytes(parts.flat()) > maxBytes) parts.shift()
  return parts.flat()
}

function normalizeCalls(calls: readonly AgentToolCall[], stepNo: number): AgentToolCall[] {
  const seen = new Set<string>()
  return calls.slice(0, CALLS_MAX).map((c, i) => {
    const id = c.id && c.id.length <= 100 && !seen.has(c.id) ? c.id : `call_${stepNo}_${i}`
    seen.add(id)
    return { ...c, id, name: c.name.slice(0, 100) || 'unknown', input: c.invalid ? {} : c.input }
  })
}

const LAST_STEP_NOTE = `[알림] 다음이 이 질문의 마지막 AI 호출입니다(최대 ${MAX_STEPS}번). 도구를 부르지 말고 여기까지 한 일과 못 한 일을 답하세요.`

function withLastStepNote(messages: readonly AgentMessage[]): AgentMessage[] {
  const out = [...messages]
  const at = out.length - 1
  const m = out[at]
  if (m?.role !== 'tool' || m.toolResults.length === 0) return out
  out[at] = {
    ...m,
    toolResults: m.toolResults.map((r, i) =>
      i === m.toolResults.length - 1 ? { ...r, content: `${r.content}\n${LAST_STEP_NOTE}` } : r,
    ),
  }
  return out
}

function limitAnswer(done: readonly string[], aiText: string): string {
  const next = aiText.replace(/\s+/g, ' ').trim()
  return [
    `질문 하나에 AI 를 ${MAX_STEPS}번까지 부를 수 있어 여기서 멈췄습니다.`,
    `여기까지 한 일: ${done.length > 0 ? done.join(' · ') : '기록된 화면 조작 없음'}`,
    '못 한 일: 질문의 나머지는 하지 못했습니다. 이어서 할 일을 다시 말씀해 주세요.',
    ...(next ? [`AI 의 마지막 글(실행 안 됨): ${next}`] : []),
  ].join('\n')
}

function safeDescribe(deps: AgentTurnDeps): string | null {
  try { return deps.describe() } catch { return null }
}

function handleShowUi(call: AgentToolCall): { ui?: A2uiSpec; out: ToolOutcome } {
  if (call.invalid) return { out: { content: 'ui 인자가 올바르지 않습니다. 고쳐서 다시 부르세요.', error: true } }
  const parsed = parseA2uiSpec(call.input.ui)
  if (!parsed.ok) return { out: { content: `작은 화면을 그리지 못했습니다: ${parsed.error}`, error: true } }
  return {
    ui: parsed.spec,
    out: {
      content: `사용자에게 보였습니다: ${summarizeA2uiSpec(parsed.spec)}. 사용자의 답은 다음 질문으로 옵니다.`,
      error: false,
    },
  }
}

async function runSingleTool(call: AgentToolCall, deps: AgentTurnDeps): Promise<ToolOutcome> {
  if (call.name !== TOOL_MENU && call.name !== TOOL_CODE) {
    return { content: '없는 도구입니다. menu_cli, run_code, show_ui 만 있습니다.', error: true }
  }
  if (call.invalid) return { content: '도구 인자를 읽을 수 없습니다. 정의대로 다시 부르세요.', error: true }
  const arg = call.input[call.name === TOOL_MENU ? 'command' : 'code']
  if (typeof arg !== 'string' || !arg.trim()) return { content: '인자가 비었습니다.', error: true }
  try {
    if (call.name === TOOL_MENU) {
      deps.onPhase?.(/^help\b/i.test(arg.trim()) ? 'help' : 'menu')
      return await deps.runMenu(arg)
    }
    deps.onPhase?.('code')
    return await deps.runCode(arg)
  } catch (e) {
    return { content: e instanceof Error ? e.message : '실행하지 못했습니다.', error: true }
  }
}

export async function runAgentTurn(question: string, deps: AgentTurnDeps): Promise<AgentTurnOutcome> {
  const record: TurnRecord = {
    question,
    messages: [],
    answer: '',
    ...(deps.images?.length ? { imageCount: deps.images.length } : {}),
  }
  let modelLabel: string | undefined
  /** 이 턴에 help read 로 실제 읽은 절(`slug#id`) — 답의 도움말 링크는 이것만 남긴다(§5.5 근거) */
  const helpRefs = new Set<string>()
  const end = (kind: AgentTurnOutcome['kind'], raw: string): AgentTurnOutcome => {
    const text = kind === 'answer' ? guardHelpCitations(raw, helpRefs) : raw
    record.answer = kind === 'answer' ? text : kind === 'aborted' ? '(사용자가 멈췄습니다)' : '(답하지 못했습니다)'
    return { kind, text, record, ...(modelLabel ? { modelLabel } : {}) }
  }
  const aborted = () => deps.signal.aborted
  const done = new Set<string>()
  const asked: AgentMessage = {
    role: 'user',
    text: withScreen(question, safeDescribe(deps)),
    ...(deps.images?.length ? { images: [...deps.images] } : {}),
  }

  for (let stepNo = 0; stepNo < MAX_STEPS; stepNo += 1) {
    if (aborted()) return end('aborted', '')
    deps.onPhase?.('ai')
    const turn = fitTurn([asked, ...(stepNo === MAX_STEPS - 1 ? withLastStepNote(record.messages) : record.messages)])
    const messages = [...buildHistoryMessages(deps.history, Math.max(0, SAFE_BODY_MAX_BYTES - textBytes(turn))), ...turn]

    let reply: AgentStepReply
    try {
      reply = await deps.step(messages, stepNo)
      modelLabel = reply.modelLabel
    } catch (e) {
      return aborted()
        ? end('aborted', '')
        : end('error', e instanceof Error && e.message ? e.message : 'AI 서버에 연결할 수 없습니다.')
    }
    if (aborted()) return end('aborted', '')
    if (reply.finish === 'truncated') {
      return end('error', '답이 길어 끊겼습니다. 질문을 나누어 다시 물어 주세요.')
    }

    const split = splitFollowups(reply.text)
    const text = split.text.trim()
    const last = stepNo === MAX_STEPS - 1

    if (reply.toolCalls.length === 0) {
      if (text) return { ...end('answer', text), suggestions: split.suggestions }
      return end('answer', last ? limitAnswer([...done], '') : '답이 비어 있습니다. 다시 물어 주세요.')
    }

    const calls = normalizeCalls(reply.toolCalls, stepNo)
    const uiOnly = calls.length === 1 && calls[0].name === TOOL_UI ? handleShowUi(calls[0]) : null
    if (uiOnly?.ui) {
      record.messages.push(
        {
          role: 'assistant',
          text,
          toolCalls: calls.map(({ id, name, input, thoughtSignature }) => ({
            id,
            name,
            input,
            ...(thoughtSignature ? { thoughtSignature } : {}),
          })),
        },
        { role: 'tool', toolResults: [{ toolCallId: calls[0].id, content: uiOnly.out.content, error: false }] },
      )
      return {
        ...end('answer', text || defaultUiAnswer(uiOnly.ui)),
        suggestions: split.suggestions,
        ui: uiOnly.ui,
      }
    }

    if (last) return end('answer', limitAnswer([...done], text))

    const outs: { call: AgentToolCall; out: ToolOutcome }[] = []
    for (const call of calls) {
      const out: ToolOutcome = aborted()
        ? { content: '사용자가 멈춰 실행하지 않았습니다.', error: true }
        : call.name === TOOL_UI
          ? (uiOnly?.out ?? { content: 'show_ui 는 다른 도구와 함께 부르지 않습니다. 결과를 먼저 읽은 뒤 단독으로 부르세요.', error: true })
          : await runSingleTool(call, deps)
      for (const d of out.done?.split(' · ') ?? []) if (d.trim()) done.add(d.trim())
      for (const ref of out.helpRefs ?? []) helpRefs.add(ref)
      outs.push({ call, out })
    }

    const lastScreen = outs.map(({ out }) => Boolean(out.screen)).lastIndexOf(true)
    const results = outs.map(({ call, out }, i) => ({
      toolCallId: call.id,
      content: withScreen(clipText(out.content, RESULT_MAX) || '(빈 결과)', i === lastScreen ? out.screen : null),
      error: out.error === true,
    }))
    record.messages.push(
      {
        role: 'assistant',
        text,
        toolCalls: calls.map(({ id, name, input, thoughtSignature }) => ({
          id,
          name,
          input,
          ...(thoughtSignature ? { thoughtSignature } : {}),
        })),
      },
      { role: 'tool', toolResults: results },
    )
  }
  return end('answer', limitAnswer([...done], ''))
}
