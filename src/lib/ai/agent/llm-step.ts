import 'server-only'
import { llmConfig, type LlmConfig } from '@/lib/ai/provider'
import { geminiFallbackModels, geminiGenerationConfig } from '@/lib/ai/llm'
import { ChatImageValidationError, parseDataUrlImages, type ChatImage } from '@/lib/ai/chat/images'
import { stripThoughtTags } from '@/lib/ai/chat/thoughts'
import { fetchWithRetry } from '@/lib/ai/util'
import { AGENT_LAST_CALL_NOTE, AGENT_SYSTEM_PROMPT, AGENT_TOOLS, requiredArgumentOf } from './prompt'
import {
  BODY_MAX_BYTES,
  BODY_WITH_IMAGES_MAX_BYTES,
  MAX_STEPS,
  QUESTION_MAX,
  SCREEN_MARKER,
  TOOL_CODE,
  TOOL_RESULT_MAX,
  TOOL_UI,
  type AgentMessage,
  type AgentStepReply,
  type AgentToolCall,
} from './types'

const THINKING_AFTER_FAILURES = 2
const NAME_MAX = 100
const TURN_ID_RE = /^[A-Za-z0-9_-]{1,64}$/
const PAGE_PATH_RE = /^\/[^\s\u0000-\u001F]{0,200}$/
const DAILY_LIMIT = 500
const MAX_QUOTA_USERS = 10_000

export type AgentErrorCode =
  | 'no_llm'
  | 'invalid_request'
  | 'body_too_large'
  | 'empty_messages'
  | 'step_limit'
  | 'daily_limit'
  | 'tool_result_too_long'
  | 'image_too_many'
  | 'image_too_large'
  | 'image_invalid'
  | 'unreachable'
  | 'timeout'
  | 'empty_reply'

export class AgentStepError extends Error {
  readonly code: AgentErrorCode
  readonly status: number
  constructor(code: AgentErrorCode, status: number, message?: string) {
    super(message ?? code)
    this.code = code
    this.status = status
  }
}

interface ParsedUserMsg { role: 'user'; text: string; images: ChatImage[] }
interface ParsedAsstMsg { role: 'assistant'; text: string; toolCalls: AgentToolCall[] }
interface ParsedToolMsg { role: 'tool'; toolResults: { toolCallId: string; content: string; error: boolean }[] }
type ParsedAgentMessage = ParsedUserMsg | ParsedAsstMsg | ParsedToolMsg

/** 사용자별 하루(UTC 기준) 호출 수 메모리 집계 — 인스턴스 기준 방어선. */
const dailyQuota = new Map<string, { day: string; count: number }>()

function quotaDayKey(): string {
  return new Date().toISOString().slice(0, 10)
}

function consumeDailyQuota(userId: string): { ok: boolean; remaining: number } {
  const day = quotaDayKey()
  const cur = dailyQuota.get(userId)
  if (!cur || cur.day !== day) {
    if (dailyQuota.size >= MAX_QUOTA_USERS) dailyQuota.clear()
    dailyQuota.set(userId, { day, count: 1 })
    return { ok: true, remaining: DAILY_LIMIT - 1 }
  }
  if (cur.count >= DAILY_LIMIT) return { ok: false, remaining: 0 }
  cur.count += 1
  return { ok: true, remaining: Math.max(0, DAILY_LIMIT - cur.count) }
}

export function resetAgentDailyQuotaForTest() {
  dailyQuota.clear()
}

function beforeScreen(text: string): string {
  const idx = text.indexOf(SCREEN_MARKER)
  return idx < 0 ? text : text.slice(0, idx)
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function validateImageChars(messages: readonly unknown[]): number {
  let chars = 0
  for (const m of messages) {
    if (!isRecord(m) || !Array.isArray(m.images)) continue
    for (const img of m.images) {
      if (typeof img === 'string') chars += img.length
    }
  }
  return chars
}

/** 요청 본문(envelope + messages) 검증. system 역할·짝 안 맞는 tool 호출·잘못된 이미지·상한 초과를 거부한다. */
export function parseAgentRequest(raw: unknown): {
  turnId: string
  stepNo: number
  pagePath: string | null
  thinking: boolean
  messages: ParsedAgentMessage[]
} {
  if (!isRecord(raw)) throw new AgentStepError('invalid_request', 400)
  const turnId = raw.turnId
  if (typeof turnId !== 'string' || !TURN_ID_RE.test(turnId)) throw new AgentStepError('invalid_request', 400)
  const stepNo = raw.stepNo
  if (typeof stepNo !== 'number' || !Number.isInteger(stepNo) || stepNo < 0 || stepNo > MAX_STEPS) {
    throw new AgentStepError('invalid_request', 400)
  }
  const pagePath = typeof raw.pagePath === 'string' && raw.pagePath ? raw.pagePath : null
  if (pagePath && !PAGE_PATH_RE.test(pagePath)) throw new AgentStepError('invalid_request', 400)
  const thinking = raw.thinking === true

  const list = raw.messages
  if (!Array.isArray(list) || list.length === 0) throw new AgentStepError('empty_messages', 400)
  const serialized = JSON.stringify(list)
  const totalBytes = Buffer.byteLength(serialized, 'utf8')
  if (totalBytes > BODY_WITH_IMAGES_MAX_BYTES) throw new AgentStepError('body_too_large', 413)
  if (totalBytes - validateImageChars(list) > BODY_MAX_BYTES) throw new AgentStepError('body_too_large', 413)

  let lastUser = -1
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i]
    if (isRecord(item) && item.role === 'user') lastUser = i
  }
  if (lastUser < 0) throw new AgentStepError('invalid_request', 400)

  const out: ParsedAgentMessage[] = []
  const waiting = new Set<string>()

  for (let i = 0; i < list.length; i += 1) {
    const node = list[i]
    if (!isRecord(node)) throw new AgentStepError('invalid_request', 400)
    if (node.images !== undefined && node.images !== null && i !== lastUser) {
      throw new AgentStepError('invalid_request', 400)
    }
    const role = node.role
    if ((role === 'tool') === (waiting.size === 0)) throw new AgentStepError('invalid_request', 400)

    if (role === 'user') {
      if (node.toolCalls !== undefined || node.toolResults !== undefined) throw new AgentStepError('invalid_request', 400)
      if (typeof node.text !== 'string') throw new AgentStepError('invalid_request', 400)
      const q = beforeScreen(node.text).trim()
      if (!q || q.length > QUESTION_MAX) throw new AgentStepError('invalid_request', 400)
      let images: ChatImage[] = []
      if (node.images !== undefined && node.images !== null) {
        try {
          images = parseDataUrlImages(node.images)
        } catch (e) {
          if (e instanceof ChatImageValidationError) {
            const code = e.code === 'too_many' ? 'image_too_many' : e.code === 'too_large' ? 'image_too_large' : 'image_invalid'
            throw new AgentStepError(code, 400)
          }
          throw new AgentStepError('image_invalid', 400)
        }
      }
      out.push({ role: 'user', text: node.text, images })
    } else if (role === 'assistant') {
      if (node.toolResults !== undefined) throw new AgentStepError('invalid_request', 400)
      const text = typeof node.text === 'string' ? node.text : node.text === undefined || node.text === null ? '' : null
      if (text === null) throw new AgentStepError('invalid_request', 400)
      const rawCalls = node.toolCalls === undefined || node.toolCalls === null ? [] : node.toolCalls
      if (!Array.isArray(rawCalls)) throw new AgentStepError('invalid_request', 400)
      const calls: AgentToolCall[] = []
      for (const c of rawCalls) {
        if (!isRecord(c) || typeof c.id !== 'string' || !c.id || c.id.length > NAME_MAX) {
          throw new AgentStepError('invalid_request', 400)
        }
        if (typeof c.name !== 'string' || !c.name || c.name.length > NAME_MAX) {
          throw new AgentStepError('invalid_request', 400)
        }
        if (c.input !== undefined && c.input !== null && !isRecord(c.input)) {
          throw new AgentStepError('invalid_request', 400)
        }
        if (c.thoughtSignature !== undefined && c.thoughtSignature !== null) {
          if (typeof c.thoughtSignature !== 'string' || c.thoughtSignature.length > 32_768) {
            throw new AgentStepError('invalid_request', 400)
          }
        }
        if (waiting.has(c.id)) throw new AgentStepError('invalid_request', 400)
        waiting.add(c.id)
        calls.push({
          id: c.id,
          name: c.name,
          input: isRecord(c.input) ? c.input : {},
          ...(typeof c.thoughtSignature === 'string' && c.thoughtSignature ? { thoughtSignature: c.thoughtSignature } : {}),
        })
      }
      out.push({ role: 'assistant', text, toolCalls: calls })
    } else if (role === 'tool') {
      if (node.toolCalls !== undefined) throw new AgentStepError('invalid_request', 400)
      if (!Array.isArray(node.toolResults)) throw new AgentStepError('invalid_request', 400)
      const results: { toolCallId: string; content: string; error: boolean }[] = []
      for (const r of node.toolResults) {
        if (!isRecord(r) || typeof r.toolCallId !== 'string' || !r.toolCallId || typeof r.content !== 'string') {
          throw new AgentStepError('invalid_request', 400)
        }
        if (beforeScreen(r.content).length > TOOL_RESULT_MAX) {
          throw new AgentStepError('tool_result_too_long', 400)
        }
        if (!waiting.delete(r.toolCallId)) throw new AgentStepError('invalid_request', 400)
        results.push({ toolCallId: r.toolCallId, content: r.content, error: r.error === true })
      }
      if (waiting.size > 0) throw new AgentStepError('invalid_request', 400)
      out.push({ role: 'tool', toolResults: results })
    } else {
      throw new AgentStepError('invalid_request', 400)
    }
  }

  if (out[out.length - 1]?.role === 'assistant') throw new AgentStepError('invalid_request', 400)
  const turn = out.slice(lastUser)
  const callsInTurn = turn.filter(m => m.role === 'assistant').length
  if (callsInTurn >= MAX_STEPS) throw new AgentStepError('step_limit', 400)

  return { turnId, stepNo, pagePath, thinking, messages: out }
}

/** 이번 질문에서 끝에서부터 연달아 2번 이상 run_code 오류가 났으면 다음 한 걸음만 thinking 자동 활성화. */
export function needsAutoThinking(messages: readonly ParsedAgentMessage[]): boolean {
  let lastUser = -1
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i].role === 'user') { lastUser = i; break }
  }
  if (lastUser < 0) return false
  const turn = messages.slice(lastUser)
  let failures = 0
  let lastCalls: AgentToolCall[] = []
  for (const m of turn) {
    if (m.role === 'assistant') {
      lastCalls = m.toolCalls
    } else if (m.role === 'tool') {
      const byId = new Map(m.toolResults.map(r => [r.toolCallId, r.error]))
      for (const c of lastCalls) {
        if (c.name === TOOL_CODE) failures = byId.get(c.id) ? failures + 1 : 0
      }
    }
  }
  return failures >= THINKING_AFTER_FAILURES
}

function normalizeToolCall(call: {
  id: string
  name: string
  input: Record<string, unknown>
  invalidArgs?: boolean
  thoughtSignature?: string
}): AgentToolCall {
  const name = call.name?.trim() || 'unknown'
  const required = requiredArgumentOf(name)
  const value = required ? call.input[required] : null
  const nonBlankStr = typeof value === 'string' && value.trim().length > 0
  const missing = required !== null && !(name === TOOL_UI
    ? (nonBlankStr || isRecord(value) || (Array.isArray(value) && value.length > 0))
    : nonBlankStr)
  return {
    id: call.id || `call_${Math.random().toString(36).slice(2, 10)}`,
    name,
    input: call.input,
    invalid: call.invalidArgs === true || missing,
    ...(call.thoughtSignature ? { thoughtSignature: call.thoughtSignature } : {}),
  }
}

interface ProviderRawReply {
  text: string
  toolCalls: AgentToolCall[]
  truncated: boolean
}

function isLocalOpenAiEndpoint(baseUrl: string): boolean {
  return !/^https?:\/\/api\.openai\.com(\/|$)/i.test(baseUrl)
}

const GEMINI_SKIP_THOUGHT_SIG = 'skip_thought_signature_validator'

function geminiToolDeclarations() {
  // Gemini v1beta FunctionDeclaration 은 properties 가 비어 있는 type: 'object' 를 400 으로 거절한다.
  // show_ui 의 ui 인자는 자유 열 구조(ResultTable rows 등)를 담으므로 Gemini 선언에서는 JSON 문자열(string)로 받고,
  // a2ui.ts parseA2uiSpec 이 문자열·객체 모두 안전하게 파싱한다.
  return AGENT_TOOLS.map(t => ({
    name: t.name,
    description: t.description,
    parameters: t.name === TOOL_UI
      ? {
          type: 'object',
          properties: {
            ui: {
              type: 'string',
              description: '작은 화면 정의 JSON 문자열: {"kind":"PickList"|"FormCard"|"ResultTable",...}',
            },
          },
          required: ['ui'],
        }
      : t.parameters,
  }))
}

async function callGeminiOneModel(
  cfg: LlmConfig, model: string, system: string, messages: readonly ParsedAgentMessage[], thinking: boolean,
): Promise<{ reply: ProviderRawReply; model: string }> {
  const needsThoughtSig = /^gemini-[3-9]/.test(model)
  const toolNameById = new Map<string, string>()
  const contents = messages.map(m => {
    if (m.role === 'user') {
      const parts: Record<string, unknown>[] = [{ text: m.text }]
      for (const img of m.images) parts.push({ inline_data: { mime_type: img.mediaType, data: img.data } })
      return { role: 'user', parts }
    }
    if (m.role === 'assistant') {
      const parts: Record<string, unknown>[] = []
      if (m.text) parts.push({ text: m.text })
      const anySig = m.toolCalls.some(c => Boolean(c.thoughtSignature))
      m.toolCalls.forEach((c, idx) => {
        toolNameById.set(c.id, c.name)
        const sig = c.thoughtSignature ?? (needsThoughtSig && !anySig && idx === 0 ? GEMINI_SKIP_THOUGHT_SIG : undefined)
        parts.push({
          functionCall: { name: c.name, args: c.input },
          ...(sig ? { thoughtSignature: sig } : {}),
        })
      })
      return { role: 'model', parts: parts.length ? parts : [{ text: '' }] }
    }
    return {
      role: 'user',
      parts: m.toolResults.map(r => ({
        functionResponse: {
          name: toolNameById.get(r.toolCallId) ?? 'unknown',
          response: { result: r.content, error: r.error },
        },
      })),
    }
  })

  const body = {
    system_instruction: { parts: [{ text: system }] },
    contents,
    tools: [{ functionDeclarations: geminiToolDeclarations() }],
    generationConfig: geminiGenerationConfig(model, cfg.maxOutputTokens ?? 4096, thinking),
  }

  const res = await fetchWithRetry(
    signal => fetch(`${cfg.baseUrl}/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.apiKey! },
      body: JSON.stringify(body),
      signal: cfg.signal ? AbortSignal.any([cfg.signal, signal]) : signal,
    }),
    { timeoutMs: thinking ? 50_000 : 28_000, retries: 1, retryRateLimit: true },
  )
  if (!res.ok) {
    const detail = (await res.text().catch(() => '')).slice(0, 400)
    const err = new Error(`Gemini(${model}) ${res.status}${detail ? `: ${detail}` : ''}`)
    ;(err as Error & { httpStatus?: number }).httpStatus = res.status
    throw err
  }
  const json = await res.json() as {
    candidates?: {
      content?: {
        parts?: {
          text?: string
          thought?: boolean
          thoughtSignature?: string
          thought_signature?: string
          functionCall?: { name?: string; args?: unknown }
        }[]
      }
      finishReason?: string
    }[]
  }
  const cand = json.candidates?.[0]
  const parts = cand?.content?.parts ?? []
  const textParts: string[] = []
  const toolCalls: AgentToolCall[] = []
  parts.forEach((p, idx) => {
    if (p.thought) return
    if (typeof p.text === 'string') textParts.push(p.text)
    if (p.functionCall) {
      const args = p.functionCall.args
      const sig = typeof p.thoughtSignature === 'string'
        ? p.thoughtSignature
        : typeof p.thought_signature === 'string'
          ? p.thought_signature
          : undefined
      toolCalls.push(normalizeToolCall({
        id: `gem_${idx}_${Date.now().toString(36)}`,
        name: p.functionCall.name ?? 'unknown',
        input: isRecord(args) ? args : {},
        invalidArgs: args !== undefined && !isRecord(args),
        thoughtSignature: sig,
      }))
    }
  })
  return {
    model,
    reply: {
      text: textParts.join('').trim(),
      toolCalls,
      truncated: cand?.finishReason === 'MAX_TOKENS',
    },
  }
}

async function callGeminiStep(
  cfg: LlmConfig, system: string, messages: readonly ParsedAgentMessage[], thinking: boolean,
): Promise<{ reply: ProviderRawReply; model: string }> {
  const models = cfg.explicit ? [cfg.model] : [cfg.model, ...geminiFallbackModels(cfg.model)]
  let lastErr: unknown = null
  for (let i = 0; i < models.length; i += 1) {
    const model = models[i]
    try {
      return await callGeminiOneModel(cfg, model, system, messages, thinking)
    } catch (e) {
      lastErr = e
      const status = (e as { httpStatus?: number } | null)?.httpStatus
      const retryable = status === 429 || status === 404 || (status !== undefined && status >= 500) || (e instanceof Error && e.name === 'AbortError')
      if (!retryable || i === models.length - 1) throw e
      console.warn(`[assistant] agent Gemini ${model} 실패(${status ?? 'timeout'}) → 다음 폴백 모델 시도`)
    }
  }
  throw lastErr ?? new Error('Gemini 호출 실패')
}

async function callOpenAiStep(
  cfg: LlmConfig, system: string, messages: readonly ParsedAgentMessage[], thinking: boolean,
): Promise<ProviderRawReply> {
  const apiMessages: Record<string, unknown>[] = [{ role: 'system', content: system }]
  for (const m of messages) {
    if (m.role === 'user') {
      const content = m.images.length
        ? [{ type: 'text', text: m.text }, ...m.images.map(img => ({ type: 'image_url', image_url: { url: `data:${img.mediaType};base64,${img.data}` } }))]
        : m.text
      apiMessages.push({ role: 'user', content })
    } else if (m.role === 'assistant') {
      apiMessages.push({
        role: 'assistant',
        content: m.text || null,
        ...(m.toolCalls.length ? {
          tool_calls: m.toolCalls.map(c => ({
            id: c.id,
            type: 'function',
            function: { name: c.name, arguments: JSON.stringify(c.input) },
          })),
        } : {}),
      })
    } else {
      for (const r of m.toolResults) {
        apiMessages.push({ role: 'tool', tool_call_id: r.toolCallId, content: r.content })
      }
    }
  }

  const maxTokens = cfg.maxOutputTokens ?? (thinking ? 8192 : 4096)
  const body = {
    model: cfg.model,
    temperature: 0.2,
    max_tokens: thinking ? Math.max(maxTokens, 8192) : maxTokens,
    ...(thinking && isLocalOpenAiEndpoint(cfg.baseUrl) ? { chat_template_kwargs: { enable_thinking: true } } : {}),
    messages: apiMessages,
    tools: AGENT_TOOLS.map(t => ({
      type: 'function',
      function: { name: t.name, description: t.description, parameters: t.parameters },
    })),
  }
  const res = await fetchWithRetry(
    signal => fetch(`${cfg.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` },
      body: JSON.stringify(body),
      signal: cfg.signal ? AbortSignal.any([cfg.signal, signal]) : signal,
    }),
    { timeoutMs: thinking ? 50_000 : 28_000, retries: 1, retryRateLimit: true },
  )
  if (!res.ok) {
    const detail = (await res.text().catch(() => '')).slice(0, 400)
    throw new Error(`OpenAI ${res.status}${detail ? `: ${detail}` : ''}`)
  }
  const json = await res.json() as {
    choices?: {
      finish_reason?: string
      message?: {
        content?: string | null
        tool_calls?: { id?: string; function?: { name?: string; arguments?: string } }[]
      }
    }[]
  }
  const choice = json.choices?.[0]
  const rawCalls = choice?.message?.tool_calls ?? []
  const toolCalls = rawCalls.map((c, idx) => {
    let input: Record<string, unknown> = {}
    let invalidArgs = false
    const rawArg = c.function?.arguments
    if (typeof rawArg === 'string' && rawArg.trim()) {
      try {
        const parsed = JSON.parse(rawArg) as unknown
        if (isRecord(parsed)) input = parsed
        else invalidArgs = true
      } catch {
        invalidArgs = true
      }
    }
    return normalizeToolCall({ id: c.id || `oai_${idx}`, name: c.function?.name ?? 'unknown', input, invalidArgs })
  })
  return {
    text: (choice?.message?.content ?? '').trim(),
    toolCalls,
    truncated: choice?.finish_reason === 'length',
  }
}

async function callClaudeStep(
  cfg: LlmConfig, system: string, messages: readonly ParsedAgentMessage[], thinking: boolean,
): Promise<ProviderRawReply> {
  const apiMessages = messages.map(m => {
    if (m.role === 'user') {
      const content = m.images.length
        ? [
            ...m.images.map(img => ({ type: 'image', source: { type: 'base64', media_type: img.mediaType, data: img.data } })),
            { type: 'text', text: m.text },
          ]
        : m.text
      return { role: 'user', content }
    }
    if (m.role === 'assistant') {
      const blocks: Record<string, unknown>[] = []
      if (m.text) blocks.push({ type: 'text', text: m.text })
      for (const c of m.toolCalls) blocks.push({ type: 'tool_use', id: c.id, name: c.name, input: c.input })
      return { role: 'assistant', content: blocks.length ? blocks : [{ type: 'text', text: '' }] }
    }
    return {
      role: 'user',
      content: m.toolResults.map(r => ({
        type: 'tool_result',
        tool_use_id: r.toolCallId,
        content: r.content,
        ...(r.error ? { is_error: true } : {}),
      })),
    }
  })

  const maxTokens = cfg.maxOutputTokens ?? (thinking ? 8192 : 4096)
  const budget = thinking ? Math.min(4096, Math.max(1024, Math.floor(maxTokens / 2))) : 0
  const post = (useThinking: boolean) => fetchWithRetry(
    signal => fetch(`${cfg.baseUrl}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': cfg.apiKey ?? '', 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: cfg.model,
        max_tokens: useThinking ? Math.max(maxTokens, budget + 1024) : maxTokens,
        ...(useThinking ? { thinking: { type: 'enabled', budget_tokens: budget } } : {}),
        system,
        tools: AGENT_TOOLS.map(t => ({
          name: t.name, description: t.description, input_schema: t.parameters,
        })),
        messages: apiMessages,
      }),
      signal: cfg.signal ? AbortSignal.any([cfg.signal, signal]) : signal,
    }),
    { timeoutMs: useThinking ? 50_000 : 28_000, retries: 1, retryRateLimit: true },
  )

  let res = await post(thinking)
  if (!res.ok && res.status === 400 && thinking) res = await post(false)
  if (!res.ok) {
    const detail = (await res.text().catch(() => '')).slice(0, 400)
    throw new Error(`Claude ${res.status}${detail ? `: ${detail}` : ''}`)
  }
  const json = await res.json() as {
    stop_reason?: string
    content?: { type: string; text?: string; id?: string; name?: string; input?: unknown }[]
  }
  const textParts: string[] = []
  const toolCalls: AgentToolCall[] = []
  for (const part of json.content ?? []) {
    if (part.type === 'text' && typeof part.text === 'string') textParts.push(part.text)
    if (part.type === 'tool_use') {
      toolCalls.push(normalizeToolCall({
        id: part.id ?? '',
        name: part.name ?? 'unknown',
        input: isRecord(part.input) ? part.input : {},
        invalidArgs: part.input !== undefined && !isRecord(part.input),
      }))
    }
  }
  return {
    text: textParts.join('').trim(),
    toolCalls,
    truncated: json.stop_reason === 'max_tokens',
  }
}

/**
 * 에이전트 1스텝 실행: 검증된 대화 전체를 현재 요청의 선택 모델(withChatModel)로 한 번 호출한다.
 */
export async function executeAgentStep(userId: string, rawBody: unknown): Promise<AgentStepReply> {
  const cfg = llmConfig()
  if (!cfg.apiKey) throw new AgentStepError('no_llm', 501)

  const req = parseAgentRequest(rawBody)
  const quota = consumeDailyQuota(userId)
  if (!quota.ok) throw new AgentStepError('daily_limit', 429)

  const thinking = req.thinking || cfg.thinking === true || needsAutoThinking(req.messages)
  let lastUserIdx = -1
  for (let i = req.messages.length - 1; i >= 0; i -= 1) {
    if (req.messages[i].role === 'user') { lastUserIdx = i; break }
  }
  const callsInTurn = req.messages.slice(lastUserIdx).filter(m => m.role === 'assistant').length
  const lastCall = callsInTurn >= MAX_STEPS - 1
  const system = lastCall ? `${AGENT_SYSTEM_PROMPT}${AGENT_LAST_CALL_NOTE}` : AGENT_SYSTEM_PROMPT

  let rawReply: ProviderRawReply
  let usedModel = cfg.model
  try {
    if (cfg.provider === 'anthropic') {
      rawReply = await callClaudeStep(cfg, system, req.messages, thinking)
    } else if (cfg.provider === 'openai') {
      rawReply = await callOpenAiStep(cfg, system, req.messages, thinking)
    } else {
      const gem = await callGeminiStep(cfg, system, req.messages, thinking)
      rawReply = gem.reply
      usedModel = gem.model
    }
  } catch (e) {
    const errName = (e as { name?: string } | null)?.name
    if (errName === 'AbortError' || errName === 'TimeoutError') {
      throw new AgentStepError('timeout', 504, e instanceof Error ? e.message : 'timeout')
    }
    throw new AgentStepError('unreachable', 502, e instanceof Error ? e.message : String(e))
  }

  const text = stripThoughtTags(rawReply.text, thinking)
  const toolCalls = rawReply.truncated ? [] : rawReply.toolCalls
  const finish: AgentStepReply['finish'] = rawReply.truncated ? 'truncated' : toolCalls.length > 0 ? 'tool' : 'stop'
  if (!lastCall && finish === 'stop' && !text) {
    throw new AgentStepError('empty_reply', 502)
  }

  return {
    text,
    toolCalls,
    finish,
    thinking,
    modelLabel: usedModel,
    remainingToday: quota.remaining,
  }
}

export type { AgentMessage }
