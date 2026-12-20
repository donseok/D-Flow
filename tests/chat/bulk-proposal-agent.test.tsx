// @vitest-environment jsdom
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, waitFor } from '../shell/_dom'

/* 상위 작업 펼침(스펙 2026-12-20 §6.1) — 에이전트 길. AI 가 screen.wbsCommand 로 상위 작업을 가리키면 「자동」이 켜져 있어도
   펼침 카드를 띄우고 사용자의 [적용]/[취소]를 기다린다. 결과 글과 적용된 줄(changes)을 도구 결과로 돌려준다.
   AI 턴(loop)·코드 실행(code-runner)은 목으로 바꿔 wbsCommand 를 곧장 부른다. */
Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value: vi.fn() })
Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
const PROJECT_ID = '12345678-1234-1234-1234-123456789abc'
type WbsOut = { ok: boolean; message: string; changes?: unknown[] }
const h = vi.hoisted(() => ({ command: [] as unknown[], outs: [] as WbsOut[] }))
vi.mock('next/navigation', () => ({
  usePathname: () => `/p/${PROJECT_ID}/wbs`,
  useSearchParams: () => new URLSearchParams(''),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}))
vi.mock('@/components/providers/LocaleProvider', async () => {
  const { t } = await import('@/lib/i18n/dict')
  const ko = (k: string) => t(k as Parameters<typeof t>[0])
  return { useLocale: () => ({ t: ko }) }
})
const updateActual = vi.hoisted(() => vi.fn())
vi.mock('@/app/actions/wbs', () => ({ updateActual, updateWbsFields: vi.fn() }))
vi.mock('@/lib/ai/agent/loop', () => ({
  runAgentTurn: async (question: string, deps: { runCode: (code: string) => Promise<{ content: string }>; signal: AbortSignal }) => {
    await deps.runCode('await screen.wbsCommand("설계 완료")')
    if (deps.signal.aborted) return { kind: 'aborted', text: '', record: { question, messages: [], answer: '' } }
    return { kind: 'answer', text: '끝', record: { question, messages: [], answer: '끝' } }
  },
}))
vi.mock('@/lib/ai/agent/code-runner', () => ({
  runScreenCode: async (_code: string, deps: { wbsCommand: (c: string) => Promise<WbsOut> }) => {
    h.outs.push(await deps.wbsCommand('설계 완료'))
    return { content: 'ok' }
  },
}))
import { AssistantChat } from '@/components/chat/AssistantChat'
import { BotPageContextProvider } from '@/components/chat/BotPageContextProvider'
import { ShellScope, ShellScopeProvider } from '@/components/app/ShellScope'
import type { BulkProposal, CommandCandidate, CommandProposal } from '@/lib/ai/commands/types'
import type { NavGroup } from '@/lib/nav/registry'

const GROUPS: NavGroup[] = [{ group: 'p.plan', items: [{ id: 'p.wbs', href: `/p/${PROJECT_ID}/wbs`, label: '작업 계획', icon: 'ListTree' }] }]
const cand = (id: string, name: string, actual: number): CommandCandidate => ({
  id, name, phaseName: '설계', ownersText: 'A', currentActual: actual, displayActual: actual, plannedStart: null, plannedEnd: null,
})
const BULK: BulkProposal = {
  kind: 'bulk', action: 'complete', parent: { id: 'ph', name: '설계', leafCount: 4 }, actualPct: 100,
  rows: [{ ...cand('d1', '화면 설계', 40), after: 100 }, { ...cand('d3', '표 설계', 0), after: 100 }],
  unchanged: 1, blocked: [{ id: 'd4', name: '설계 검토', reason: 'locked' }],
}

const fetchMock = vi.fn()
beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 })
  localStorage.setItem('dflow.aiAutoRun', '1')   // 「자동」 켬 — 펼침 카드는 그래도 묻는다
  h.command = []
  h.outs = []
  updateActual.mockReset()
  updateActual.mockResolvedValue({ ok: true })
  fetchMock.mockReset()
  fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.startsWith('/api/chat/context')) {
      return Response.json({
        currentProject: null, totalProjects: 1, weekStartCount: 0, hints: [],
        agent: { enabled: true, thinkingSelectable: false, imageInput: false, feedbackRate: 0 },
      })
    }
    if (url === '/api/chat/command') return Response.json(h.command.shift() ?? { kind: 'not_command' })
    throw new Error(`unexpected fetch: ${url}`)
  })
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => { vi.unstubAllGlobals(); localStorage.clear() })

const bulkCard = () => document.querySelector<HTMLElement>('[data-testid="chat-bulk-card"]')

const tree = (model = '') => (
  <ShellScopeProvider>
    <ShellScope workspace={null} projectId={PROJECT_ID} projects={[{ id: PROJECT_ID, name: 'ERP' }]} groups={GROUPS} persist={false} />
    <BotPageContextProvider><AssistantChat model={model} /></BotPageContextProvider>
  </ShellScopeProvider>
)

async function openAndSend(response: CommandProposal) {
  h.command.push(response)
  const r = render(tree())
  await waitFor(() => expect(document.querySelector('button[aria-haspopup="dialog"]')).not.toBeNull())
  fireEvent.click(document.querySelector('button[aria-haspopup="dialog"]')!)
  await waitFor(() => expect(fetchMock.mock.calls.some((c) => String(c[0]).startsWith('/api/chat/context?') && !String(c[0]).includes('probe'))).toBe(true))
  await act(async () => { await Promise.resolve() })
  const textarea = document.querySelector('textarea')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, '설계 단계 완료해 줘')
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => { document.querySelector<HTMLButtonElement>('[data-testid="chat-send"]')!.click(); await new Promise((r) => setTimeout(r, 0)) })
  return r
}
const statusText = () => document.body.textContent ?? ''

describe('AssistantChat — 상위 작업 펼침(에이전트 길)', () => {
  it('「자동」이어도 카드를 띄워 기다리고, 고른 줄만 적용해 결과 글·changes 를 AI 에게 돌려준다', async () => {
    await openAndSend(BULK)
    await waitFor(() => expect(bulkCard()?.getAttribute('data-state')).toBe('pending'))
    await act(async () => { await new Promise((r) => setTimeout(r, 10)) })
    expect(updateActual).not.toHaveBeenCalled()
    expect(h.outs).toHaveLength(0)
    fireEvent.click(document.querySelector<HTMLInputElement>('[data-bulk-row="d3"] input[type=checkbox]')!)
    await act(async () => { document.querySelector<HTMLButtonElement>('[data-testid="chat-bulk-apply"]')!.click(); await new Promise((r) => setTimeout(r, 0)) })
    await waitFor(() => expect(h.outs).toHaveLength(1))
    expect(updateActual.mock.calls).toEqual([['d1', 100, 40]])
    expect(h.outs[0]).toEqual({
      ok: true,
      message: '설계: 적용 1건, 실패 0건, 이미 같은 값 1건, 바꿀 수 없음 1건',
      changes: [{ label: '화면 설계 · 실적', before: '40%', after: '100%', fixed: true }],
    })
    await waitFor(() => expect(bulkCard()?.getAttribute('data-state')).toBe('applied'))
    expect(bulkCard()!.textContent).toContain('적용 1건 · 실패 0건')
  })

  it('같은 대화에서 다시 펼쳐도 또 묻는다(승인을 기억하지 않는다)', async () => {
    h.command.push(BULK)
    await openAndSend(BULK)
    await waitFor(() => expect(bulkCard()).not.toBeNull())
    await act(async () => { document.querySelector<HTMLButtonElement>('[data-testid="chat-bulk-apply"]')!.click(); await new Promise((r) => setTimeout(r, 0)) })
    await waitFor(() => expect(h.outs).toHaveLength(1))
    await waitFor(() => expect(document.querySelector<HTMLButtonElement>('[data-testid="chat-send"]')).not.toBeNull())
    const textarea = document.querySelector('textarea')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, '설계 단계 다시 완료해 줘')
      textarea.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => { document.querySelector<HTMLButtonElement>('[data-testid="chat-send"]')!.click(); await new Promise((r) => setTimeout(r, 0)) })
    await waitFor(() => expect(document.querySelectorAll('[data-testid="chat-bulk-card"][data-state="pending"]')).toHaveLength(1))
    expect(h.outs).toHaveLength(1)
  })

  it('고르면 "확인을 기다리는 중" 을 거둔다', async () => {
    let release: (v: { ok: boolean }) => void = () => {}
    updateActual.mockImplementationOnce(() => new Promise((r) => { release = r }))
    await openAndSend(BULK)
    await waitFor(() => expect(statusText()).toContain('확인을 기다리는 중'))
    await act(async () => { document.querySelector<HTMLButtonElement>('[data-testid="chat-bulk-apply"]')!.click(); await new Promise((r) => setTimeout(r, 0)) })
    expect(statusText()).not.toContain('확인을 기다리는 중')
    expect(statusText()).toContain('코드 실행 중')
    await act(async () => { release({ ok: true }); await new Promise((r) => setTimeout(r, 0)) })
    await waitFor(() => expect(h.outs).toHaveLength(1))
  })

  it('적용 중에 카드가 다시 그려져도(접었다 펴기) 두 번 적용하지 않는다', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 500 })   // 떠 있는 패널 — 접기 단추가 있다
    let release: (v: { ok: boolean }) => void = () => {}
    updateActual.mockImplementationOnce(() => new Promise((r) => { release = r }))
    await openAndSend(BULK)
    await waitFor(() => expect(bulkCard()).not.toBeNull())
    await act(async () => { document.querySelector<HTMLButtonElement>('[data-testid="chat-bulk-apply"]')!.click(); await new Promise((r) => setTimeout(r, 0)) })
    expect(updateActual).toHaveBeenCalledTimes(1)
    fireEvent.click(document.querySelector<HTMLButtonElement>('button[aria-label="접기"]')!)
    await waitFor(() => expect(bulkCard()).toBeNull())
    fireEvent.click(document.querySelector<HTMLButtonElement>('button[aria-label="길잡이 펼치기"]')!)
    await waitFor(() => expect(bulkCard()).not.toBeNull())
    const again = document.querySelector<HTMLButtonElement>('[data-testid="chat-bulk-apply"]')!
    expect(again.disabled).toBe(false)   // 로컬 잠금은 풀렸다
    await act(async () => { again.click(); await new Promise((r) => setTimeout(r, 0)) })
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-testid="chat-bulk-cancel"]')!)
    expect(updateActual).toHaveBeenCalledTimes(1)
    await act(async () => { release({ ok: true }); await new Promise((r) => setTimeout(r, 0)) })
    await waitFor(() => expect(h.outs).toHaveLength(1))
    await waitFor(() => expect(bulkCard()!.getAttribute('data-state')).toBe('applied'))
    expect(updateActual).toHaveBeenCalledTimes(2)   // 두 줄을 한 번씩만
    expect(h.outs[0].ok).toBe(true)
  })

  it('기다리는 중에 모델(스레드)을 바꾸면 보관된 카드도 취소로 닫힌다', async () => {
    const r = await openAndSend(BULK)
    await waitFor(() => expect(bulkCard()?.getAttribute('data-state')).toBe('pending'))
    r.rerender(tree('m2'))
    await waitFor(() => expect(h.outs).toHaveLength(1))
    expect(h.outs[0].ok).toBe(false)
    expect(bulkCard()).toBeNull()   // 새 스레드는 비어 있다
    r.rerender(tree(''))
    await waitFor(() => expect(bulkCard()).not.toBeNull())
    expect(bulkCard()!.getAttribute('data-state')).toBe('cancelled')
    expect(document.querySelector<HTMLButtonElement>('[data-testid="chat-bulk-apply"]')!.disabled).toBe(true)
    expect(updateActual).not.toHaveBeenCalled()
  })

  it('[취소] → 쓰지 않고 취소 글을 ok:false 로 돌려준다', async () => {
    await openAndSend(BULK)
    await waitFor(() => expect(bulkCard()).not.toBeNull())
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-testid="chat-bulk-cancel"]')!)
    await waitFor(() => expect(h.outs).toHaveLength(1))
    expect(h.outs[0]).toEqual({ ok: false, message: '설계: 사용자가 펼친 적용을 취소했습니다' })
    expect(updateActual).not.toHaveBeenCalled()
    expect(bulkCard()!.getAttribute('data-state')).toBe('cancelled')
  })

  it('[중지] 로 턴을 멈추면 카드를 취소로 닫는다', async () => {
    await openAndSend(BULK)
    await waitFor(() => expect(bulkCard()).not.toBeNull())
    await act(async () => { document.querySelector<HTMLButtonElement>('[data-testid="chat-stop"]')!.click(); await new Promise((r) => setTimeout(r, 0)) })
    await waitFor(() => expect(h.outs).toHaveLength(1))
    expect(h.outs[0].ok).toBe(false)
    expect(bulkCard()!.getAttribute('data-state')).toBe('cancelled')
    expect(updateActual).not.toHaveBeenCalled()
  })

  it('바꿀 줄이 없으면 기다리지 않고 닫힌 카드와 건수를 ok:false 로', async () => {
    await openAndSend({ ...BULK, rows: [] })
    await waitFor(() => expect(h.outs).toHaveLength(1))
    expect(h.outs[0]).toEqual({ ok: false, message: '설계: 적용 0건, 실패 0건, 이미 같은 값 1건, 바꿀 수 없음 1건' })
    expect(bulkCard()!.textContent).toContain('바꿀 작업이 없습니다')
    expect(document.querySelector('[data-testid="chat-bulk-apply"]')).toBeNull()
  })

  it('too_many → 카드 없이 ok:false 글', async () => {
    await openAndSend({ kind: 'too_many', parent: { id: 'ph', name: '설계', leafCount: 230 } })
    await waitFor(() => expect(h.outs).toHaveLength(1))
    expect(h.outs[0]).toEqual({ ok: false, message: '「설계」 아래 최하위 작업이 230개라 한 번에 바꿀 수 없습니다 — 단계를 더 좁혀 주세요' })
    expect(bulkCard()).toBeNull()
  })

  it('pick_leaf → 최하위 이름을 늘어놓은 ok:false 글', async () => {
    await openAndSend({ kind: 'pick_leaf', parent: { id: 'ph', name: '설계', leafCount: 3 }, leaves: [cand('d1', '화면 설계', 0), cand('d3', '표 설계', 0)] })
    await waitFor(() => expect(h.outs).toHaveLength(1))
    expect(h.outs[0].ok).toBe(false)
    expect(h.outs[0].message).toContain('최하위 작업: 화면 설계 (미정~미정), 표 설계 (미정~미정) 외 1개')
  })

  it('disambiguate → 후보(이름 · 단계 · 하위 N개)를 늘어놓은 ok:false 글 — "찾지 못함"이 아니다', async () => {
    await openAndSend({
      kind: 'disambiguate', targetQuery: '설계',
      candidates: [{ ...cand('ph', '설계', 0), leafCount: 4 }, cand('d1', '화면 설계', 40)],
    })
    await waitFor(() => expect(h.outs).toHaveLength(1))
    expect(h.outs[0].ok).toBe(false)
    expect(h.outs[0].message).not.toContain('찾지 못했어요')
    expect(h.outs[0].message).toContain('설계 · 설계 · 하위 4개, 화면 설계 · 설계')
    expect(bulkCard()).toBeNull()
  })

  it('적용 중에 모델(스레드)을 바꾸면 보관된 카드는 취소로 닫혀 돌아와도 다시 적용할 수 없다', async () => {
    let release: (v: { ok: boolean }) => void = () => {}
    updateActual.mockImplementationOnce(() => new Promise((r) => { release = r }))
    const r = await openAndSend(BULK)
    await waitFor(() => expect(bulkCard()?.getAttribute('data-state')).toBe('pending'))
    await act(async () => { document.querySelector<HTMLButtonElement>('[data-testid="chat-bulk-apply"]')!.click(); await new Promise((res) => setTimeout(res, 0)) })
    expect(updateActual).toHaveBeenCalledTimes(1)
    r.rerender(tree('m2'))
    await waitFor(() => expect(bulkCard()).toBeNull())
    await act(async () => { release({ ok: true }); await new Promise((res) => setTimeout(res, 0)) })
    await waitFor(() => expect(h.outs).toHaveLength(1))
    r.rerender(tree(''))
    await waitFor(() => expect(bulkCard()).not.toBeNull())
    expect(bulkCard()!.getAttribute('data-state')).toBe('cancelled')
    const again = document.querySelector<HTMLButtonElement>('[data-testid="chat-bulk-apply"]')!
    expect(again.disabled).toBe(true)
    await act(async () => { again.click(); await new Promise((res) => setTimeout(res, 0)) })
    expect(updateActual).toHaveBeenCalledTimes(2)   // 두 줄을 한 번씩만
  })
})
