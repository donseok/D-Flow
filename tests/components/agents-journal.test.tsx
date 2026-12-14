// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { OfficeHandoffs, OfficeJournal, CopyText } from '@/components/agents/OfficeJournal'
import { OfficeWeek } from '@/components/agents/OfficeWeek'
import { makeSeat } from '../fixtures/seat'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
vi.mock('@/components/providers/LocaleProvider', async () => {
  const { t } = await import('@/lib/i18n/dict')
  return { useLocale: () => ({ t }) }
})
const load = vi.hoisted(() => vi.fn())
const loadHandoffs = vi.hoisted(() => vi.fn())
vi.mock('@/app/actions/agentSeatmap', () => ({ getOfficeJournal: load, getOfficeWeek: load, getOfficeHandoffs: loadHandoffs }))

let host: HTMLDivElement, root: Root
beforeEach(() => {
  load.mockReset()
  loadHandoffs.mockReset()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals() })
const at = '2026-12-14T15:02:00Z'
const entry = { id: 'r1', created_at: at, kind: 'progress', percent: 40, summary: '요구사항 분석' }
const journal = (orderId = 'o1', date = at) => <OfficeJournal seat={makeSeat({
  orderId, state: 'ACTIVE', lastReport: { kind: 'progress', summary: '최신 요약', at: date },
})} timeZone="Asia/Seoul" />
const click = async (index = 0) => { await act(async () => { host.querySelectorAll('button')[index].click() }) }

describe('업무 일지', () => {
  it('요약은 바로 보이고 펼쳤을 때만 요청하며 새 보고로 다시 읽는다', async () => {
    load.mockResolvedValue({ ok: true, entries: [entry], hasMore: true })
    act(() => root.render(journal()))
    expect(host.textContent).toContain('최신 요약')
    expect(load).not.toHaveBeenCalled()
    await click()
    expect(load).toHaveBeenCalledWith('p1', 'o1')
    expect(host.textContent).toContain('진행 보고 · 40%')
    expect(host.textContent).toContain('2026-12-15 00:02')
    expect(host.textContent).toContain('20건')
    await act(async () => root.render(journal('o1', '2026-12-14T15:03:00Z')))
    expect(load).toHaveBeenCalledTimes(2)
  })
  it('이전 주문의 뒤늦은 응답을 버리고 오류를 재시도한다', async () => {
    let resolve!: (result: unknown) => void
    load.mockReturnValueOnce(new Promise(r => { resolve = r })).mockRejectedValueOnce(new Error()).mockResolvedValueOnce({ ok: true, entries: [] })
    act(() => root.render(journal()))
    await click()
    await act(async () => root.render(journal('o2')))
    await act(async () => resolve({ ok: true, entries: [entry] }))
    expect(host.textContent).not.toContain(entry.summary)
    expect(host.querySelector('[role=alert]')).toBeTruthy()
    await click(1)
    expect(host.textContent).toContain('보고가 없습니다')
  })
  it('클립보드 복사에 실패하면 원문 선택창을 제공한다', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(new Error()) } })
    act(() => root.render(<CopyText label="복사" text="질문 내용" />))
    await click()
    expect(host.querySelector('textarea')?.value).toBe('질문 내용')
  })
  it('복사에 실패하면 선택 창으로 포커스가 가고 본문 전체가 선택된다', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(new Error()) } })
    act(() => root.render(<CopyText label="복사" text="질문 내용" />))
    await click()
    const area = host.querySelector('textarea')!
    expect(document.activeElement).toBe(area)
    expect([area.selectionStart, area.selectionEnd]).toEqual([0, '질문 내용'.length])
  })
  // 브리핑 본문에는 조회 시각이 들어 있어 좌석표가 갱신될 때마다 바뀐다 — 클립보드를 못 쓰는 환경(HTTP 자체 설치)에서는 선택 창이 유일한 복사 길이다.
  it('stable 복사는 본문이 갱신돼도 실패 때 띄운 선택 창을 누른 시점의 본문으로 유지하고, 닫기로 닫는다', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(new Error()) } })
    act(() => root.render(<CopyText stable label="복사" text="조회 12:00" />))
    await click()
    expect(host.querySelector('textarea')?.value).toBe('조회 12:00')
    act(() => root.render(<CopyText stable label="복사" text="조회 12:01" />))
    expect(host.querySelector('textarea')?.value).toBe('조회 12:00')
    const close = [...host.querySelectorAll('button')].find(b => b.textContent === '닫기')!
    await act(async () => close.click())
    expect(host.querySelector('textarea')).toBeNull()
  })
  it('stable 복사에서 다시 눌러 성공하면 선택 창을 닫고 최신 본문을 복사한다', async () => {
    const write = vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValueOnce(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText: write } })
    act(() => root.render(<CopyText stable label="복사" text="조회 12:00" />))
    await click()
    act(() => root.render(<CopyText stable label="복사" text="조회 12:01" />))
    await click()
    expect(write).toHaveBeenLastCalledWith('조회 12:01')
    expect(host.querySelector('textarea')).toBeNull()
    expect(host.textContent).toContain('복사했습니다')
  })
  it('stable 이 아니면 본문이 바뀔 때 선택 창을 닫는다(좌석 질문·주간 초안은 본문이 곧 다른 내용이다)', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(new Error()) } })
    act(() => root.render(<CopyText label="복사" text="질문 A" />))
    await click()
    expect(host.querySelector('textarea')?.value).toBe('질문 A')
    act(() => root.render(<CopyText label="복사" text="질문 B" />))
    expect(host.querySelector('textarea')).toBeNull()
  })
})

it('결정 대기 질문에 주문의 메모로 답하고 산출물을 직접 열 수 있다', async () => {
  load.mockResolvedValue({ ok: true, entries: [{ ...entry, artifacts: { links: [{ url: 'https://example.com/', label: '결과' }], checks: [{ name: 'test', status: 'pass' }] } }] })
  act(() => root.render(<OfficeJournal seat={makeSeat({ state: 'BLOCKED', note: '지원할 버전은?' })} timeZone="Asia/Seoul" />))
  await click()
  await click(2)
  expect(host.querySelector('[role=status]')?.textContent).toBe('지원할 버전은?')
  expect(host.querySelector('details')?.textContent).toContain('test · pass')
  expect(host.querySelector('a')?.getAttribute('href')).toBe('https://example.com/')
})

it('프로젝트의 주간 초안에는 작업 링크와 후속 확인 후보가 있고 편집 후 복사할 수 있다', async () => {
  load.mockResolvedValue({ ok: true, start: '2026-12-14', end: '2026-12-20', tasks: [
    { itemId: 'item', code: 'T1', name: '테스트', percent: 35, result: 'progress', summary: '작성 중' },
  ] })
  const copy = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { clipboard: { writeText: copy } })
  act(() => root.render(<OfficeWeek projectId="p1" day="2026-12-15" scope="mine" />))
  expect(load).not.toHaveBeenCalled()
  await click()
  const draft = host.querySelector('textarea')!
  expect(draft.value).toContain('진행 35%')
  expect(draft.value).toContain('/p/p1/wbs?view=sheet&focus=item')
  expect(draft.value).toContain('차주 계획 후보')
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(draft, '수정본')
    draft.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await click(1)
  expect(copy).toHaveBeenCalledWith('수정본')
})

it('선행 작업 인수인계 카드는 선행이 있을 때만 보이며 펼칠 때 로드하고 재시도할 수 있다', async () => {
  act(() => root.render(<OfficeHandoffs seat={makeSeat({ dependsCount: 0 })} timeZone="Asia/Seoul" />))
  expect(host.textContent).toBe('')
  expect(loadHandoffs).not.toHaveBeenCalled()

  loadHandoffs.mockResolvedValueOnce({ ok: false, error: '조회 실패' }).mockResolvedValueOnce({
    ok: true, totalDepends: 4,
    items: [{
      ref: 'lunch/TSK-01-01', itemId: 'item-1', code: 'TSK-01-01', name: '메뉴 모델',
      orderId: 'abcdef12-0000-4000-8000-000000000001', reportId: 'r1',
      reportedAt: at, summary: 'MenuItem 타입 확정',
      artifacts: { branch: 'agent/m1', links: [{ url: 'https://example.com/pr/1', label: 'PR #1' }], checks: [{ name: 'vitest', status: 'pass' }] },
    }],
  })
  act(() => root.render(<OfficeHandoffs seat={makeSeat({ orderId: 'o-int', dependsCount: 4 })} timeZone="Asia/Seoul" />))
  expect(loadHandoffs).not.toHaveBeenCalled()
  await click()
  expect(loadHandoffs).toHaveBeenCalledWith('p1', 'o-int')
  expect(host.querySelector('[role=alert]')?.textContent).toContain('조회 실패')
  await click(1)
  expect(host.textContent).toContain('선행 4건 중 1건 승인 완료')
  expect(host.textContent).toContain('TSK-01-01 메뉴 모델')
  expect(host.textContent).toContain('MenuItem 타입 확정')
  expect(host.querySelector('a')?.getAttribute('href')).toBe('/p/p1/wbs?view=sheet&focus=item-1')
})
