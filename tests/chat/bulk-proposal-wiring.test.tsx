// @vitest-environment jsdom
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, waitFor } from '../shell/_dom'

/* 상위 작업 펼침(스펙 2026-12-20 §6.1) — 옛 결정형 길(에이전트 꺼짐)에서 /api/chat/command 의 bulk·pick_leaf·too_many 가
   펼침 카드·최하위 고르기 단추·안내 글로 이어지는지, 줄을 빼고 적용하면 고른 줄만 기존 쓰기 길(updateActual)로 가는지 본다. */
Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value: vi.fn() })
Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
const PROJECT_ID = '12345678-1234-1234-1234-123456789abc'
const h = vi.hoisted(() => ({ command: [] as unknown[], refresh: (() => {}) as () => void }))
vi.mock('next/navigation', () => ({
  usePathname: () => `/p/${PROJECT_ID}/wbs`,
  useSearchParams: () => new URLSearchParams(''),
  useRouter: () => ({ refresh: h.refresh, push: vi.fn() }),
}))
vi.mock('@/components/providers/LocaleProvider', async () => {
  const { t } = await import('@/lib/i18n/dict')
  const ko = (k: string) => t(k as Parameters<typeof t>[0])
  return { useLocale: () => ({ t: ko }) }
})
const updateActual = vi.hoisted(() => vi.fn())
vi.mock('@/app/actions/wbs', () => ({ updateActual, updateWbsFields: vi.fn() }))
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
  rows: [{ ...cand('d1', '화면 설계', 40), after: 100 }, { ...cand('d3', '표 설계', 0), after: 100 }, { ...cand('d5', '권한 설계', 20), after: 100 }],
  unchanged: 1, blocked: [],
}

const fetchMock = vi.fn()
beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 })
  h.command = []
  h.refresh = vi.fn()
  updateActual.mockReset()
  updateActual.mockResolvedValue({ ok: true })
  fetchMock.mockReset()
  fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.startsWith('/api/chat/context')) return Response.json({ currentProject: null, totalProjects: 1, weekStartCount: 0, hints: [] })
    if (url === '/api/chat/command') return Response.json(h.command.shift() ?? { kind: 'not_command' })
    throw new Error(`unexpected fetch: ${url}`)
  })
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => { vi.unstubAllGlobals() })

const commandBodies = () => fetchMock.mock.calls
  .filter((c) => c[0] === '/api/chat/command')
  .map((c) => JSON.parse(String((c[1] as RequestInit).body)) as { message: string; targetId?: string })
const bulkCard = () => document.querySelector<HTMLElement>('[data-testid="chat-bulk-card"]')

async function openAndSend(text: string, ...responses: CommandProposal[]) {
  h.command.push(...responses)
  render(
    <ShellScopeProvider>
      <ShellScope workspace={null} projectId={PROJECT_ID} projects={[{ id: PROJECT_ID, name: 'ERP' }]} groups={GROUPS} persist={false} />
      <BotPageContextProvider><AssistantChat /></BotPageContextProvider>
    </ShellScopeProvider>,
  )
  await waitFor(() => expect(document.querySelector('button[aria-haspopup="dialog"]')).not.toBeNull())
  fireEvent.click(document.querySelector('button[aria-haspopup="dialog"]')!)
  await waitFor(() => expect(document.querySelector('textarea')).not.toBeNull())
  const textarea = document.querySelector('textarea')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, text)
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => { document.querySelector<HTMLButtonElement>('[data-testid="chat-send"]')!.click(); await new Promise((r) => setTimeout(r, 0)) })
}

describe('AssistantChat — 상위 작업 펼침(옛 결정형 길)', () => {
  it('bulk → 펼침 카드, 한 줄을 빼고 적용하면 나머지만 기대값과 함께 쓰고 결과를 카드에 적는다', async () => {
    await openAndSend('설계 완료 처리해 줘', BULK)
    await waitFor(() => expect(bulkCard()).not.toBeNull())
    expect(bulkCard()!.textContent).toContain('「설계」 아래 최하위 작업 4개')
    const box = document.querySelector<HTMLInputElement>('[data-bulk-row="d3"] input[type=checkbox]')!
    fireEvent.click(box)
    await act(async () => { document.querySelector<HTMLButtonElement>('[data-testid="chat-bulk-apply"]')!.click(); await new Promise((r) => setTimeout(r, 0)) })
    await waitFor(() => expect(bulkCard()!.getAttribute('data-state')).toBe('applied'))
    expect(updateActual.mock.calls).toEqual([['d1', 100, 40], ['d5', 100, 20]])
    expect(bulkCard()!.textContent).toContain('적용 2건 · 실패 0건')
    expect(h.refresh).toHaveBeenCalled()
  })

  it('적용 중에 카드가 다시 그려져도(접었다 펴기) 두 번 적용하지 않는다', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 500 })   // 떠 있는 패널 — 접기 단추가 있다
    let release: (v: { ok: boolean }) => void = () => {}
    updateActual.mockImplementationOnce(() => new Promise((r) => { release = r }))
    await openAndSend('설계 완료 처리해 줘', BULK)
    await waitFor(() => expect(bulkCard()).not.toBeNull())
    await act(async () => { document.querySelector<HTMLButtonElement>('[data-testid="chat-bulk-apply"]')!.click(); await new Promise((r) => setTimeout(r, 0)) })
    expect(updateActual).toHaveBeenCalledTimes(1)
    fireEvent.click(document.querySelector<HTMLButtonElement>('button[aria-label="접기"]')!)
    await waitFor(() => expect(bulkCard()).toBeNull())
    fireEvent.click(document.querySelector<HTMLButtonElement>('button[aria-label="AI 어시스턴트 펼치기"]')!)
    await waitFor(() => expect(bulkCard()).not.toBeNull())
    // 다시 그린 카드는 로컬 잠금이 풀려 단추가 살아 있지만, 메시지 단위 적용 중 표시가 막는다
    const again = document.querySelector<HTMLButtonElement>('[data-testid="chat-bulk-apply"]')!
    expect(again.disabled).toBe(false)
    await act(async () => { again.click(); await new Promise((r) => setTimeout(r, 0)) })
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-testid="chat-bulk-cancel"]')!)
    expect(updateActual).toHaveBeenCalledTimes(1)
    await act(async () => { release({ ok: true }); await new Promise((r) => setTimeout(r, 0)) })
    await waitFor(() => expect(bulkCard()!.getAttribute('data-state')).toBe('applied'))
    expect(updateActual).toHaveBeenCalledTimes(3)
  })

  it('[취소] → 아무것도 쓰지 않고 취소됨', async () => {
    await openAndSend('설계 완료 처리해 줘', BULK)
    await waitFor(() => expect(bulkCard()).not.toBeNull())
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-testid="chat-bulk-cancel"]')!)
    await waitFor(() => expect(bulkCard()!.getAttribute('data-state')).toBe('cancelled'))
    expect(updateActual).not.toHaveBeenCalled()
  })

  it('too_many → 안내 글만(카드 없음)', async () => {
    await openAndSend('설계 완료 처리해 줘', { kind: 'too_many', parent: { id: 'ph', name: '설계', leafCount: 230 } })
    await waitFor(() => expect(document.body.textContent).toContain('「설계」 아래 최하위 작업이 230개라 한 번에 바꿀 수 없습니다 — 단계를 더 좁혀 주세요'))
    expect(bulkCard()).toBeNull()
  })

  it('pick_leaf → 최하위 고르기 단추("외 N개"), 고르면 그 id 로 다시 요청한다', async () => {
    await openAndSend('설계 일정 3월 1일부터로 바꿔 줘', {
      kind: 'pick_leaf', parent: { id: 'ph', name: '설계', leafCount: 25 }, leaves: [cand('d1', '화면 설계', 0), cand('d3', '표 설계', 0)],
    })
    await waitFor(() => expect(document.body.textContent).toContain('상위 작업 「설계」의 날짜는 바꾸지 않습니다'))
    expect(document.body.textContent).toContain('외 23개')
    const chip = [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.startsWith('표 설계'))!
    await act(async () => { chip.click(); await new Promise((r) => setTimeout(r, 0)) })
    await waitFor(() => expect(commandBodies()).toHaveLength(2))
    expect(commandBodies()[1]).toMatchObject({ message: '설계 일정 3월 1일부터로 바꿔 줘', targetId: 'd3' })
  })

  it('되묻기의 상위 후보에는 "(하위 N개)" 를 붙인다', async () => {
    await openAndSend('설계 완료 처리해 줘', {
      kind: 'disambiguate', targetQuery: '설계', candidates: [{ ...cand('ph', '설계', 0), leafCount: 4 }, cand('d1', '화면 설계', 0)],
    })
    await waitFor(() => expect(document.body.textContent).toContain('어떤 작업인지 골라 주세요'))
    const chips = [...document.querySelectorAll<HTMLButtonElement>('button')].filter((b) => b.textContent?.includes('(설계)'))
    expect(chips.map((b) => b.textContent)).toEqual(['설계 (설계) (하위 4개)', '화면 설계 (설계)'])
  })
})
