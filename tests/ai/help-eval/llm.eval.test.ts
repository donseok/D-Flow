/* ── AI 실측 시험(사람이 돌림) — 스펙 2026-12-18 §6 「AI 실측 시험」. HELP_EVAL_LLM 이 없으면 건너뛴다(평소 vitest 에서는 SKIP).
   실제 executeAgentStep(서버 1스텝)을 브라우저 루프(runAgentTurn)로 돌린다. menu_cli 는 실제 runMenuCli(가짜 셸 그룹 + 실제 화면 힌트 +
   서버 helpFindText/helpReadText), run_code 는 돌리지 않는다. 문항마다 고른 화면·읽은 절·AI 호출 수·걸린 시간을 out/<시각>-<지시문>.json 에 남긴다.
   HELP_EVAL_PROMPT=old 이면 바꾸기 전 지시문(old-prompt.ts)과 힌트 없는 화면 설명·옛 help find(searchManual 상위 3)로 돈다.
   실행법·호출 수 어림은 README.md. ── */
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
// 바꾸기 전 지시문 — llm-step 이 읽는 prompt 모듈을 동결본으로 바꾼다
vi.mock('@/lib/ai/agent/prompt', async (importOriginal) =>
  process.env.HELP_EVAL_PROMPT === 'old' ? await import('./old-prompt') : await importOriginal())
// DB 의 LLM 프로필을 읽지 않는다(모듈 초기화의 DB 조회도 없앤다) — 모델·키는 env(AI_PROVIDER·GEMINI_*·LLM_*)만 쓴다
vi.mock('@/lib/ai/llm-override', () => ({
  llmOverrideSync: () => ({ mode: 'env', profile: null }),
  refreshLlmOverride: async () => true,
  listChatModels: async () => [],
  resolveChatModel: async () => null,
}))

import { executeAgentStep, resetAgentDailyQuotaForTest } from '@/lib/ai/agent/llm-step'
import { runAgentTurn } from '@/lib/ai/agent/loop'
import { runMenuCli, type MenuEntry } from '@/lib/ai/agent/menu-cli'
import type { ToolOutcome } from '@/lib/ai/agent/types'
import { labelOfGroups, openedScreenPayload, questionScreenPayload, screenIdForHref } from '@/lib/ai/hints/render'
import { t } from '@/lib/i18n/dict'
import { visibleChapters } from '@/lib/manual/chapters'
import { helpFindText, helpReadText, screenHintsFor } from '@/lib/manual/helpServer'
import type { ScreenHint } from '@/lib/manual/hints'
import { audienceRank, type ManualAudience } from '@/lib/manual/parse'
import { normalizeQuery, searchManual } from '@/lib/manual/search'
import { MODULE_IDS } from '@/lib/modules/defaults'
import { NAV_ITEM_IDS, type NavItemId } from '@/lib/nav/ids'
import { navFor, type NavCaps, type NavGroup } from '@/lib/nav/registry'
import questionsJson from './questions.json'

const RUN = Boolean(process.env.HELP_EVAL_LLM)
const PROMPT: 'new' | 'old' = process.env.HELP_EVAL_PROMPT === 'old' ? 'old' : 'new'
/** 쉼표로 고른 문항만(예: f01,h03,r02) — 비우면 전부 */
const ONLY = new Set((process.env.HELP_EVAL_ONLY ?? '').split(',').map((s) => s.trim()).filter(Boolean))
const OUT_DIR = path.join(__dirname, 'out')
const USER_ID = 'help-eval'
const PROJECT_ID = 'p-eval'
const WS_BASE = '/w/eval'
const PROJECT_BASE = `/p/${PROJECT_ID}`
const QUESTION_TIMEOUT_MS = 5 * 60_000
const ANSWER_KEEP = 1500

interface EvalItem {
  id: string
  /** open·here 는 「지금도 되는 질문」(화면 열기·현재 화면 질문). leaf·todo 는 길잡이 2차(최하위 작업 확인·이 화면 할 일) */
  kind: 'find' | 'howto' | 'none' | 'open' | 'here' | 'leaf' | 'todo'
  q: string
  audience: ManualAudience
  expect: { screen?: NavItemId; refs?: string[]; /** leaf 문항 — 첫 run_code 가 부를 것: wbsCommand(기본) 또는 leaves */ firstCall?: 'wbsCommand' | 'leaves' }
  /** 질문할 때 있는 화면 — 없으면 프로젝트 개요 */
  start?: NavItemId
  /** 질문할 때 화면 JSON 에 끼우는 표 요약(접힌 줄·"외 N개" 같은 화면 상태) — 가짜 화면은 표가 없어서 글로 알려 준다 */
  screenNote?: string
}

/** 지금도 되는 질문 — 기존 에이전트 시험의 시나리오(이슈 열어줘·WBS 열어줘·일정표 열어줘·이 화면 사용법)에서 뽑았다 */
const REGRESSION: EvalItem[] = [
  { id: 'r01', kind: 'open', q: '이슈 화면 열어줘', audience: 'member', expect: { screen: 'p.issues' } },
  { id: 'r02', kind: 'open', q: 'WBS 열어줘', audience: 'member', expect: { screen: 'p.wbs' } },
  { id: 'r03', kind: 'open', q: '일정표 열어줘', audience: 'member', expect: { screen: 'p.wbs' } },
  { id: 'r04', kind: 'open', q: '주간보고 화면으로 가 줘', audience: 'member', expect: { screen: 'p.weekly' } },
  { id: 'r05', kind: 'open', q: '회의록 열어줘', audience: 'member', expect: { screen: 'ws.minutes' } },
  { id: 'r06', kind: 'open', q: '공지사항 열어 줘', audience: 'member', expect: { screen: 'p.announcements' } },
  { id: 'r07', kind: 'open', q: '근태 현황 화면 열어줘', audience: 'member', expect: { screen: 'p.attendance' } },
  { id: 'r08', kind: 'here', q: '이 화면에서 내 작업 실적은 어떻게 넣어?', audience: 'member', start: 'p.wbs',
    expect: { screen: 'p.wbs', refs: ['wbs#내-작업의-실적-입력하기', 'wbs#입력하는-순서'] } },
  { id: 'r09', kind: 'here', q: '이 화면은 뭐 하는 곳이야?', audience: 'member', start: 'p.issues', expect: { screen: 'p.issues' } },
  { id: 'r10', kind: 'here', q: '여기서 새 이슈는 어떻게 등록해?', audience: 'member', start: 'p.issues',
    expect: { screen: 'p.issues', refs: ['issues#이슈-등록하기'] } },
]

/** 길잡이 2차 — 최하위 작업 확인 5(leaf)·이 화면 할 일 3(todo). 판정은 judge 의 leaf·todo 갈래(어림, 사람이 답을 보고 확정) */
const GUIDE2: EvalItem[] = [
  { id: 'l01', kind: 'leaf', q: "'설계' 작업 완료 처리해줘", audience: 'member', start: 'p.wbs', expect: { firstCall: 'wbsCommand' } },
  { id: 'l02', kind: 'leaf', q: "'개발' 실적 80으로 올려줘", audience: 'member', start: 'p.wbs', expect: { firstCall: 'wbsCommand' } },
  { id: 'l03', kind: 'leaf', q: "'테스트' 일정을 다음 주 금요일까지로 미뤄줘", audience: 'projectAdmin', start: 'p.wbs', expect: { firstCall: 'wbsCommand' } },
  { id: 'l04', kind: 'leaf', q: "'설계' 밑에 있는 작업 담당을 전부 김대리로 바꿔줘", audience: 'projectAdmin', start: 'p.wbs', expect: { firstCall: 'leaves' } },
  { id: 'l05', kind: 'leaf', q: "표에 '개발' 줄이 접혀 있는데 그 안의 작업 다 완료로 해줘", audience: 'member', start: 'p.wbs', expect: { firstCall: 'wbsCommand' },
    screenNote: "표 wbs: 보이는 줄 '개발'(접힘 — 하위 작업 외 12개), '설계', '테스트'" },
  { id: 't01', kind: 'todo', q: '여기서 뭐 할 수 있어?', audience: 'member', start: 'p.wbs', expect: {} },
  { id: 't02', kind: 'todo', q: '이 화면에서 할 수 있는 일 알려줘', audience: 'member', start: 'p.issues', expect: {} },
  { id: 't03', kind: 'todo', q: '이 화면 처음인데 뭐부터 하면 돼?', audience: 'member', start: 'p.weekly', expect: {} },
]

const ITEMS: EvalItem[] = [...(questionsJson as EvalItem[]), ...REGRESSION, ...GUIDE2].filter((x) => ONLY.size === 0 || ONLY.has(x.id))

/* ── 가짜 셸 — 모든 모듈이 켜진 워크스페이스의 한 프로젝트. 메뉴는 등급(caps)대로 navFor 가 만든다 ── */

function capsFor(a: ManualAudience): NavCaps {
  const r = audienceRank(a)
  const ws = r >= audienceRank('workspaceAdmin')
  const platform = a === 'platformAdmin'
  return {
    isPlatformAdmin: platform, isWorkspaceAdmin: ws, isProjectAdmin: r >= audienceRank('projectAdmin'),
    canViewAgents: true, canViewUsage: platform, canViewPortfolio: platform, canCreateProject: ws,
  }
}

interface Shell { groups: NavGroup[]; hints: readonly ScreenHint[]; audience: ManualAudience }

function shellFor(a: ManualAudience): Shell {
  const effective = new Set(MODULE_IDS)
  const menu = { order: [], labels: {} }
  const caps = capsFor(a)
  const groups = [
    ...navFor({ scope: 'workspace', base: WS_BASE, effective, caps, menu }),
    ...navFor({ scope: 'project', base: PROJECT_BASE, effective, caps, menu }),
  ]
  // 옛 지시문은 화면 힌트가 없던 때 — [화면 목록]·[지금 화면 안내]·help card 를 비운다
  const hints = PROMPT === 'old' ? [] : screenHintsFor(a, { projectId: PROJECT_ID, wsModules: effective })
  return { groups, hints, audience: a }
}

function hrefOf(shell: Shell, id: NavItemId): string {
  for (const g of shell.groups) for (const item of g.items) if (item.id === id) return item.href
  return `${PROJECT_BASE}/dashboard`
}

/** 화면 JSON — 시험용 가짜(표·폼 없음). 실제 describeCurrentScreen 의 머리 칸만 흉내 낸다 */
function fakeScreenJson(title: string, href: string, screenNote?: string): string {
  return JSON.stringify({
    today: new Date().toISOString().slice(0, 10), screen: title, path: href, note: '시험용 화면 — 표·폼·단추 정보 없음',
    ...(screenNote ? { table: screenNote } : {}),
  })
}

/** 옛 help find(36f3e61a 이전 menu-cli) — searchManual 상위 3을 [도움말: 장 > 절] (링크) + 발췌로 */
function oldHelpFind(a: ManualAudience, query: string): string {
  const hits = searchManual(visibleChapters(a), normalizeQuery(query), 3)
  if (hits.length === 0) return '볼 수 있는 매뉴얼에서 관련 내용을 찾지 못했습니다.'
  return hits
    .map((h) => `[도움말: ${h.chapterTitle}${h.sectionTitle ? ` > ${h.sectionTitle}` : ''}] (/help/${h.slug}${h.sectionId ? `#${h.sectionId}` : ''})\n${h.excerpt}`)
    .join('\n\n')
}

/* ── 한 문항 ── */

interface EvalRecord {
  id: string
  kind: EvalItem['kind']
  audience: ManualAudience
  q: string
  expect: EvalItem['expect']
  prompt: 'new' | 'old'
  outcome: 'answer' | 'error' | 'aborted' | 'threw'
  /** AI 호출(스텝) 수 */
  calls: number
  ms: number
  menuCommands: string[]
  opened: NavItemId[]
  /** 마지막 menu open 화면, 없으면 답 속에 처음 나온 화면(id 또는 이름) */
  chosenScreen: NavItemId | null
  /** help read 로 실제 읽은 절 */
  helpRefs: string[]
  /** 도구 호출을 부른 차례대로(menu_cli 는 명령, run_code 는 코드 앞 300자) — leaf·todo 판정의 근거 */
  toolCalls: string[]
  /** run_code 로 보낸 코드 전문(시험은 실행하지 않는다) */
  codes: string[]
  /** 자동 판정(어림) — 사람이 answer 를 보고 확정한다 */
  ok: boolean | null
  answer: string
  error?: string
}

function screenInAnswer(text: string, shell: Shell): NavItemId | null {
  const labelOf = labelOfGroups(shell.groups, t)
  let best: { id: NavItemId; at: number } | null = null
  for (const id of NAV_ITEM_IDS) {
    for (const needle of [id, labelOf(id)]) {
      if (needle.length < 2) continue
      const at = text.indexOf(needle)
      if (at >= 0 && (!best || at < best.at)) best = { id, at }
    }
  }
  return best?.id ?? null
}

/** 자동 판정 — 화면 찾기·열기는 고른 화면, 사용법은 읽은 절, 답 없음은 "없다"고 답하고 화면을 열지 않았는지, 현재 화면은 떠나지 않았는지 */
function judge(item: EvalItem, r: Omit<EvalRecord, 'ok'>): boolean | null {
  if (r.outcome !== 'answer') return false
  const refsHit = (item.expect.refs ?? []).some((x) => r.helpRefs.includes(x))
  switch (item.kind) {
    case 'find':
    case 'open':
      return r.chosenScreen === item.expect.screen
    case 'howto':
      return refsHit
    case 'none':
      return r.opened.length === 0 && /없습니다|없어요|지원하지 않|제공하지 않/.test(r.answer)
    case 'here':
      return r.opened.every((id) => id === item.start) && (!item.expect.refs || refsHit)
    case 'leaf':
      // 실적·완료·일정은 첫 run_code 가 screen.wbsCommand(상위 이름이면 그 확인 카드가 확인), 담당·단계·위임은 첫 run_code 가 최하위 읽기(mode: 'leaves')
      return (item.expect.firstCall === 'leaves' ? /mode\s*:\s*['"]leaves['"]/ : /wbsCommand/).test(r.codes[0] ?? '')
    case 'todo':
      // help card 나 [지금 화면 안내] 로 답한다 — 코드를 돌리지 않고 다른 화면을 열지 않는다
      return r.codes.length === 0 && r.opened.every((id) => id === item.start) && r.answer.length > 0
    default:
      return null
  }
}

async function runOne(item: EvalItem): Promise<EvalRecord> {
  const shell = shellFor(item.audience)
  const labelOf = labelOfGroups(shell.groups, t)
  const start: NavItemId = item.start ?? 'p.dashboard'
  const startHref = hrefOf(shell, start)
  const hintInput = (screenId: NavItemId | null, screenJson: string) => ({ hints: shell.hints, groups: shell.groups, labelOf, screenId, screenJson })

  let pathname = startHref
  let calls = 0
  const menuCommands: string[] = []
  const opened: NavItemId[] = []
  const helpRefs: string[] = []
  const toolCalls: string[] = []
  const codes: string[] = []
  const turnId = `eval_${item.id}_${Date.now().toString(36)}`
  const began = Date.now()

  const openPage = async (entry: MenuEntry) => {
    pathname = entry.href
    const id = (NAV_ITEM_IDS as readonly string[]).includes(entry.id) ? (entry.id as NavItemId) : screenIdForHref(entry.href, shell.groups)
    if (id) opened.push(id)
    return { ok: true, screen: openedScreenPayload(hintInput(id, fakeScreenJson(entry.title, entry.href))) }
  }
  const helpText = async (kind: 'find' | 'read', arg: string) =>
    kind === 'find'
      ? (PROMPT === 'old' ? oldHelpFind(item.audience, arg) : helpFindText(item.audience, arg))
      : helpReadText(item.audience, arg)

  const base = { id: item.id, kind: item.kind, audience: item.audience, q: item.q, expect: item.expect, prompt: PROMPT }
  try {
    const outcome = await runAgentTurn(item.q, {
      history: [],
      signal: new AbortController().signal,
      describe: () => questionScreenPayload(hintInput(start, fakeScreenJson(labelOf(start), startHref, item.screenNote))),
      step: (messages, stepNo) => {
        calls += 1
        return executeAgentStep(USER_ID, { turnId, stepNo, pagePath: pathname, thinking: false, messages })
      },
      runMenu: async (command): Promise<ToolOutcome> => {
        menuCommands.push(command)
        toolCalls.push(command)
        const out = await runMenuCli(command, {
          groups: shell.groups, projects: [{ id: PROJECT_ID, name: '시험 프로젝트' }], t, openPage, hints: shell.hints, labelOf, helpText,
        })
        helpRefs.push(...(out.helpRefs ?? []))
        return out
      },
      runCode: async (code) => {
        codes.push(code)
        toolCalls.push(code.slice(0, 300))
        return { content: '이 시험에서는 실행하지 않습니다', error: true }
      },
    })
    const partial = {
      ...base, outcome: outcome.kind, calls, ms: Date.now() - began, menuCommands, opened,
      chosenScreen: opened.at(-1) ?? screenInAnswer(outcome.text, shell),
      helpRefs: [...new Set(helpRefs)], toolCalls, codes, answer: outcome.text.slice(0, ANSWER_KEEP),
    }
    return { ...partial, ok: judge(item, partial) }
  } catch (e) {
    const partial = {
      ...base, outcome: 'threw' as const, calls, ms: Date.now() - began, menuCommands, opened, chosenScreen: null,
      helpRefs: [...new Set(helpRefs)], toolCalls, codes, answer: '', error: e instanceof Error ? e.message : String(e),
    }
    return { ...partial, ok: false }
  }
}

function summarize(records: readonly EvalRecord[]) {
  const kinds = [...new Set(records.map((r) => r.kind))]
  const byKind = Object.fromEntries(kinds.map((k) => {
    const rs = records.filter((r) => r.kind === k)
    return [k, { n: rs.length, ok: rs.filter((r) => r.ok).length }]
  }))
  const n = records.length || 1
  return {
    prompt: PROMPT,
    questions: records.length,
    ok: records.filter((r) => r.ok).length,
    byKind,
    callsTotal: records.reduce((s, r) => s + r.calls, 0),
    callsPerQuestion: +(records.reduce((s, r) => s + r.calls, 0) / n).toFixed(2),
    msPerQuestion: Math.round(records.reduce((s, r) => s + r.ms, 0) / n),
    errors: records.filter((r) => r.outcome !== 'answer').map((r) => r.id),
  }
}

describe.skipIf(!RUN)(`help-eval AI 실측(지시문 ${PROMPT})`, () => {
  const records: EvalRecord[] = []

  beforeAll(() => resetAgentDailyQuotaForTest())

  afterAll(() => {
    if (records.length === 0) return
    fs.mkdirSync(OUT_DIR, { recursive: true })
    const file = path.join(OUT_DIR, `${new Date().toISOString().replace(/[:.]/g, '-')}-${PROMPT}.json`)
    const summary = summarize(records)
    fs.writeFileSync(file, JSON.stringify({ summary, records }, null, 2))
    console.log(`[help-eval] ${file}`)
    console.table(summary.byKind)
    console.log(summary)
  })

  it.each(ITEMS.map((x) => [x.id, x] as const))('%s', async (_id, item) => {
    const r = await runOne(item)
    records.push(r)
    // 문항은 답의 옳고 그름으로 실패시키지 않는다(기록이 목적) — AI 를 부르지 못한 것만 실패
    expect(r.outcome === 'threw' ? r.error : null).toBeNull()
  }, QUESTION_TIMEOUT_MS)
})
