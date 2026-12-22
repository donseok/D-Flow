// tests/components/agents-seatmap-view.test.tsx
// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { Seatmap } from '@/lib/domain/seatmap'
import { makeSeat } from '../fixtures/seat'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
// 화면 문구는 진짜 ko 사전으로 읽는다 — 한국어 단언이 사전 이전 뒤에도 같은 글자를 본다
vi.mock('@/components/providers/LocaleProvider', async () => {
  const { t } = await import('@/lib/i18n/dict')
  const ko = (k: string) => t(k as Parameters<typeof t>[0])   // 렌더마다 같은 함수(effect 의존성 안정)
  return { useLocale: () => ({ t: ko }) }
})

const refresh = vi.fn()
const journal = vi.fn()
vi.mock('@/app/actions/agentSeatmap', () => ({
  refreshSeatmap: (...a: unknown[]) => refresh(...(a as [])),
  getOfficeJournal: (...a: unknown[]) => journal(...(a as [])),
}))
const runOp = vi.fn()
vi.mock('@/app/actions/agentHub', () => ({ runHubProcessOp: (...a: unknown[]) => runOp(...(a as [])) }))
import { SeatmapView } from '@/components/agents/SeatmapView'

const NOW = Date.parse('2026-09-14T09:00:00Z')
const map = (over: Partial<Seatmap> = {}): Seatmap => ({
  floors: [{
    id: 'p1', name: 'proj-a', seatCount: 2, doneCount: 0, watchers: [],
    zones: [{ key: 'z1', code: 'WP-04', name: '주문 관리', summary: { work: 1, wait: 0, ready: 1, done: 0 }, seats: [
      makeSeat({ orderId: 'o1', id8: 'o1', projectId: 'p1', itemId: 'i1', code: 'TSK-04-01', name: '목록', state: 'BLOCKED', phase: 'blocked', anim: 'blocked', character: 'cat', agent: 'hong/mbp/w1', progress: 60, lastSignalAt: new Date(NOW - 5000).toISOString(), heartbeatAt: null, heartbeatPhase: 'blocked', note: '어느 DB?', rejected: false, reviewNote: null, waitReason: null, canManage: true, assigneeMine: false }),
      makeSeat({ orderId: 'o2', id8: 'o2', projectId: 'p1', itemId: 'i2', code: 'TSK-04-02', name: '상세', state: 'READY', phase: 'design', anim: 'empty', character: 'bot', agent: null, progress: 0, lastSignalAt: null, heartbeatAt: null, heartbeatPhase: null, note: null, rejected: false, reviewNote: null, waitReason: null, canManage: true, assigneeMine: false }),
    ] }],
  }],
  counters: { active: 1, standby: 0, idle: 0, offline: 1 },
  attention: [{ orderId: 'o1', id8: 'o1', floorName: 'proj-a', code: 'TSK-04-01', name: '목록', state: 'BLOCKED', why: '어느 DB?' }],
  fetchedAt: new Date(NOW).toISOString(), scope: 'mine', ...over,
})

let host: HTMLDivElement, root: Root
// 기본 보기는 에이전트다(2026-09-19). 좌석을 다루는 테스트가 대부분이라 평면도를 기억해 둔 브라우저로 시작한다.
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); refresh.mockReset(); runOp.mockReset(); window.localStorage.clear(); window.localStorage.setItem('dflow.office.view', 'floor'); host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host) })
afterEach(() => { act(() => root.unmount()); host.remove(); vi.useRealTimers() })

describe('SeatmapView', () => {
  it('카운터·확인 필요·층이 그려지고, 팝업은 아무것도 고르지 않은 채로는 열리지 않는다', () => {
    act(() => root.render(<SeatmapView initial={map()} timeZone="Asia/Seoul" />))
    expect(host.textContent).toContain('proj-a')
    expect(host.querySelector('[data-hero-tile="active"]')?.textContent).toBe('1')
    expect(host.querySelector('[data-hero-tile="offline"]')?.textContent).toBe('1')
    // 전체 스튜디오도 공통 헤더를 쓰고, 탭 자리에 층 칩(돌아갈 길)을 단다.
    expect(host.querySelector('[data-office-nav="all"]')?.getAttribute('aria-current')).toBe('page')
    expect(host.querySelector('a[data-office-nav="p1"]')?.getAttribute('href')).toBe('/p/p1/agents/office')
    // 상세는 팝업이다 — 페이지를 열자마자 뜨면 안 된다.
    expect(document.querySelector('[data-panel]')).toBeNull()
  })
  it('기억한 보기가 없으면 에이전트 보기로 열리고, 보기 버튼은 에이전트·평면도·상태 레인 순이다(2026-09-19)', () => {
    window.localStorage.clear()
    act(() => root.render(<SeatmapView initial={map()} timeZone="Asia/Seoul" />))
    expect([...host.querySelectorAll('button[data-view]')].map(b => b.getAttribute('data-view'))).toEqual(['agent', 'floor', 'lane'])
    expect(host.querySelector('button[data-view="agent"]')?.getAttribute('aria-pressed')).toBe('true')
    expect(host.querySelector('[data-roster-board]')).not.toBeNull()
  })
  it('보기는 에이전트·평면도·상태 레인 셋이고, 에이전트는 작업 PC 로 묶은 자리와 프로필을 그린다(2026-09-18)', () => {
    act(() => root.render(<SeatmapView initial={map()} timeZone="Asia/Seoul" />))
    act(() => (host.querySelector('button[data-view="agent"]') as HTMLButtonElement).click())
    expect(host.querySelector('[data-roster-board]')).not.toBeNull()
    expect(host.querySelector('[data-roster-host="hong/mbp"]')?.textContent).toContain('팀원 1')
    // 결정 대기 자리를 먼저 고른다 — 질문이 프로필에 보인다.
    expect(host.querySelector('[data-roster-profile]')?.textContent).toContain('어느 DB?')
    // 완료 포함은 평면도 전용 — 보기 전환이 왼쪽에 고정돼 있어 빼도 밀리지 않는다.
    expect(host.querySelector('button[data-done-toggle]')).toBeNull()
    expect(window.localStorage.getItem('dflow.office.view')).toBe('agent')
  })
  it('확인 필요 띠를 누르면 그 좌석의 상세 팝업이 열린다', () => {
    act(() => root.render(<SeatmapView initial={map()} timeZone="Asia/Seoul" />))
    const btn = host.querySelector('[aria-label="확인 필요"] button') as HTMLButtonElement
    act(() => btn.click())
    const panel = document.querySelector('[data-panel]')
    expect(panel?.textContent).toContain('어느 DB?')
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('TSK-04-01')
  })
  it('확인 필요 띠의 버튼에 층(프로젝트) 이름이 보인다', () => {
    act(() => root.render(<SeatmapView initial={map()} timeZone="Asia/Seoul" />))
    expect(host.querySelector('[aria-label="확인 필요"]')?.textContent).toContain('proj-a')
  })
  it('갱신 스탬프는 서버·클라이언트 로컬 타임존과 무관하게 KST(Asia/Seoul) 기준으로 찍힌다', () => {
    // UTC 09시는 서울 18시다. ICU 버전에 따라 한국어 시간 구분자가 다르다.
    act(() => root.render(<SeatmapView initial={map()} timeZone="Asia/Seoul" />))
    expect(host.textContent).toContain('갱신 18:00:00')
  })
  it('책상을 누르면 그 좌석의 상세 팝업이 열리고, 닫으면 사라진다', () => {
    act(() => root.render(<SeatmapView initial={map({ attention: [] })} timeZone="Asia/Seoul" />))
    const desk = [...host.querySelectorAll('button[aria-pressed]')].find(b => b.textContent?.includes('TSK-04-02')) as HTMLButtonElement
    act(() => desk.click())
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('TSK-04-02')
    const close = [...document.querySelectorAll('[role="dialog"] button')].find(b => b.getAttribute('aria-label')?.includes('닫')) as HTMLButtonElement
    if (close) { act(() => close.click()); expect(document.querySelector('[data-panel]')).toBeNull() }
  })
  it('30초마다 refreshSeatmap 을 부르고 결과로 갈아 끼운다', async () => {
    refresh.mockResolvedValue({ ok: true, seatmap: map({ counters: { active: 9, standby: 0, idle: 0, offline: 0 } }) })
    act(() => root.render(<SeatmapView initial={map()} pollMs={30_000} timeZone="Asia/Seoul" />))
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000) })
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(host.querySelector('[data-hero-tile="active"]')?.textContent).toBe('9')
  })
  it('재조회가 실패하면 마지막 데이터를 유지하고 실패 시각을 표시한다', async () => {
    refresh.mockResolvedValue({ ok: false, error: 'boom' })
    act(() => root.render(<SeatmapView initial={map()} pollMs={1000} timeZone="Asia/Seoul" />))
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    expect(host.querySelector('[data-hero-tile="active"]')?.textContent).toBe('1')
    expect(host.querySelector('[data-error]')?.textContent).toContain('갱신 실패')
    expect(host.querySelector('[data-error]')?.textContent).toContain('boom')
  })
  it('탭이 숨겨지면 폴링하지 않고, 다시 보이면 즉시 1회 재조회한다', async () => {
    refresh.mockResolvedValue({ ok: true, seatmap: map() })
    act(() => root.render(<SeatmapView initial={map()} pollMs={1000} timeZone="Asia/Seoul" />))
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    act(() => { document.dispatchEvent(new Event('visibilitychange')) })
    await act(async () => { await vi.advanceTimersByTimeAsync(3000) })
    expect(refresh).toHaveBeenCalledTimes(0)
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); await vi.advanceTimersByTimeAsync(0) })
    expect(refresh).toHaveBeenCalledTimes(1)
  })
})

describe('SeatmapView — 내 작업 / 전체 전환', () => {
  it('기본은 내 작업이고, 전체를 누르면 즉시 scope=all 로 재조회하며 이후 폴링도 그 범위로 간다', async () => {
    refresh.mockResolvedValue({ ok: true, seatmap: map({ scope: 'all' }) })
    await act(async () => { root.render(<SeatmapView initial={map()} pollMs={30_000} workspaceId="ws-1" timeZone="Asia/Seoul" />) })
    const mine = [...host.querySelectorAll('button')].find(b => b.textContent === '내 작업') as HTMLButtonElement
    const all = [...host.querySelectorAll('button')].find(b => b.textContent === '전체') as HTMLButtonElement
    expect(mine.getAttribute('aria-pressed')).toBe('true')
    expect(all.getAttribute('aria-pressed')).toBe('false')
    await act(async () => { all.click() })
    expect(refresh).toHaveBeenCalledWith('all', undefined, 'ws-1')
    expect(all.getAttribute('aria-pressed')).toBe('true')
    refresh.mockClear()
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000) })
    expect(refresh).toHaveBeenCalledWith('all', undefined, 'ws-1')
  })
  it('내 작업에 아무것도 없으면 전체로 바꿔 보라는 안내가 뜬다', async () => {
    await act(async () => { root.render(<SeatmapView initial={map({ floors: [], attention: [], counters: { active: 0, standby: 0, idle: 0, offline: 0 } })} timeZone="Asia/Seoul" />) })
    expect(host.textContent).toContain('배정된 에이전트 작업이 없습니다')
  })
})

describe('SeatmapView — 프로젝트 스튜디오(projectId)', () => {
  it('재조회에 projectId 를 넘기고 전체 스튜디오 링크가 보인다', async () => {
    refresh.mockResolvedValue({ ok: true, seatmap: map() })
    act(() => root.render(<SeatmapView initial={map()} pollMs={1000} projectId="p1" timeZone="Asia/Seoul" />))
    expect((host.querySelector('[data-office-all-link]') as HTMLAnchorElement).getAttribute('href')).toBe('/agents')
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    expect(refresh).toHaveBeenCalledWith('mine', 'p1')
  })
  it('projectId 없으면 링크가 없고 재조회는 범위와 워크스페이스를 넘긴다(/w/[slug]/agents — D26)', async () => {
    refresh.mockResolvedValue({ ok: true, seatmap: map() })
    act(() => root.render(<SeatmapView initial={map()} pollMs={1000} workspaceId="ws-1" timeZone="Asia/Seoul" />))
    expect(host.querySelector('[data-office-all-link]')).toBeNull()
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    expect(refresh).toHaveBeenCalledWith('mine', undefined, 'ws-1')
  })
  it('층이 비고 범위가 전체면 프로젝트에 위임이 없다는 문구', () => {
    act(() => root.render(<SeatmapView initial={map({ floors: [], attention: [], counters: { active: 0, standby: 0, idle: 0, offline: 0 }, scope: 'all' })} projectId="p1" timeZone="Asia/Seoul" />))
    expect(host.textContent).toContain('아직 AI에게 맡긴 작업이 없습니다.')
    expect(host.querySelector('a[href="/p/p1/agents"]')).toBeTruthy()
    expect(host.textContent).not.toContain('표시할 주문이 없습니다')
    expect(host.textContent).not.toContain('내게 배정된')
  })
  it('층이 비고 범위가 내 작업이면 전체로 바꿔 보라는 안내', () => {
    act(() => root.render(<SeatmapView initial={map({ floors: [], attention: [], counters: { active: 0, standby: 0, idle: 0, offline: 0 }, scope: 'mine' })} projectId="p1" timeZone="Asia/Seoul" />))
    expect(host.textContent).toContain('이 프로젝트에서 내게 배정된 에이전트 작업이 없습니다. 다른 사람 것까지 보려면 ‘전체’를 누르세요.')
    expect(host.textContent).not.toContain('위임·승인 탭에서')
    expect(host.textContent).not.toContain('배정된 에이전트 작업이 없습니다. 담당자가')
  })
})

describe('SeatmapView — 좌석에서 바로 결재', () => {
  // WAIT 좌석 하나짜리 좌석표 — 승인(사유 없음)과 반려(사유 필수)가 둘 다 뜬다.
  const waitSeat = (): Seatmap => map({
    floors: [{
      id: 'p1', name: 'proj-a', seatCount: 1, doneCount: 0, watchers: [],
      zones: [{ key: 'z1', code: 'WP-04', name: '주문 관리', summary: { work: 0, wait: 1, ready: 0, done: 0 }, seats: [
        makeSeat({ orderId: 'o9', id8: 'o9', projectId: 'p1', itemId: 'i9', code: 'TSK-04-09', name: '승인 대기 건', state: 'WAIT', phase: 'verify', anim: 'empty', character: 'bot', agent: 'hong/mbp/w1', progress: 100, lastSignalAt: null, heartbeatAt: null, heartbeatPhase: null, note: null, rejected: false, reviewNote: null, reportId: 'rep-o9', waitReason: null, canManage: true, assigneeMine: false }),
      ] }],
    }],
    attention: [],
  })
  const opButton = (label: string) =>
    [...host.querySelectorAll('[data-seat-op]')].find(b => b.getAttribute('data-seat-op') === label) as HTMLButtonElement

  it('승인은 상세 팝업을 열지 않고 바로 실행한다', async () => {
    runOp.mockResolvedValue({ ok: true })
    refresh.mockResolvedValue({ ok: true, seatmap: waitSeat() })
    await act(async () => { root.render(<SeatmapView initial={waitSeat()} timeZone="Asia/Seoul" />) })
    await act(async () => { opButton('approve').click() })
    // 좌석이 본 최신 완료 보고를 싣는다(H1 Task 11).
    expect(runOp).toHaveBeenCalledWith('p1', { kind: 'approve', orderId: 'o9', expectedReportId: 'rep-o9' })
    // 결재하려고 누른 것이지 상세를 보려고 누른 것이 아니다.
    expect(document.querySelector('[role="dialog"]')).toBeNull()
  })

  // 2026-12-23 점검 4.2-① — 승인 단계가 둘 이상인 프로젝트는 단계 없는 승인이 늘 "단계가 바뀌었습니다" 로 거부됐다.
  it('좌석이 대기 승인 단계를 알면 승인에 함께 싣는다', async () => {
    const stepped = (): Seatmap => {
      const m = waitSeat()
      m.floors[0].zones[0].seats[0].approvalStep = 'qa'
      return m
    }
    runOp.mockResolvedValue({ ok: true })
    refresh.mockResolvedValue({ ok: true, seatmap: stepped() })
    await act(async () => { root.render(<SeatmapView initial={stepped()} timeZone="Asia/Seoul" />) })
    await act(async () => { opButton('approve').click() })
    expect(runOp).toHaveBeenCalledWith('p1', { kind: 'approve', orderId: 'o9', expectedReportId: 'rep-o9', expectedStep: 'qa' })
  })

  it('반려는 사유를 받아야 하므로 상세 팝업을 열고, 곧바로 서버를 부르지 않는다', async () => {
    await act(async () => { root.render(<SeatmapView initial={waitSeat()} timeZone="Asia/Seoul" />) })
    await act(async () => { opButton('reject').click() })
    expect(runOp).not.toHaveBeenCalled()
    expect(document.querySelector('[data-op-note]')).not.toBeNull()
  })

  // 작업 중(ACTIVE) 좌석 — 중단 버튼만 뜬다.
  const activeSeat = (): Seatmap => map({
    floors: [{
      id: 'p1', name: 'proj-a', seatCount: 1, doneCount: 0, watchers: [],
      zones: [{ key: 'z1', code: 'WP-04', name: '주문 관리', summary: { work: 1, wait: 0, ready: 0, done: 0 }, seats: [
        { orderId: 'o7', id8: 'o7', projectId: 'p1', itemId: 'i7', code: 'TSK-04-07', name: '도는 중', state: 'ACTIVE', phase: 'build', anim: 'typing', character: 'cat', agent: 'hong/mbp/w1', progress: 40, lastSignalAt: new Date(NOW - 5000).toISOString(), heartbeatAt: null, heartbeatPhase: 'build', note: null, rejected: false, reviewNote: null, reportId: null, waitReason: null, canManage: true, assigneeMine: false, canApprove: true, resumeRequestedAt: null, resumeRequestedHost: null, agentMine: false, agentOwnerName: null },
      ] }],
    }],
    attention: [],
  })
  it('중단은 곧바로 보내지 않고 상세 팝업에 확인을 띄운다 — 확정하면 보내고, 취소하면 아무 것도 안 한다', async () => {
    runOp.mockResolvedValue({ ok: true })
    refresh.mockResolvedValue({ ok: true, seatmap: activeSeat() })
    await act(async () => { root.render(<SeatmapView initial={activeSeat()} timeZone="Asia/Seoul" />) })
    await act(async () => { opButton('stop').click() })
    expect(runOp).not.toHaveBeenCalled()
    expect(document.querySelector('[data-op-note]')).toBeNull() // 사유 입력이 아니라 확인이다
    const box = document.querySelector('[data-op-confirm-box="stop"]')
    expect(box).not.toBeNull()
    expect(box!.textContent).toContain('워커는 다음 신호')
    await act(async () => { (document.querySelector('[data-op-cancel]') as HTMLButtonElement).click() })
    expect(document.querySelector('[data-op-confirm-box]')).toBeNull()
    expect(runOp).not.toHaveBeenCalled()
    await act(async () => { opButton('stop').click() })
    const go = document.querySelector('[data-op-confirm]') as HTMLButtonElement
    expect(go.disabled).toBe(false)
    expect(go.textContent).toBe('중단 확정')
    await act(async () => { go.click() })
    expect(runOp).toHaveBeenCalledWith('p1', { kind: 'stop', orderId: 'o7' })
  })

  it('승인이 실패하면 그 좌석의 상세 팝업을 열어 사유를 보여 준다', async () => {
    runOp.mockResolvedValue({ ok: false, error: '이미 승인된 주문입니다' })
    await act(async () => { root.render(<SeatmapView initial={waitSeat()} timeZone="Asia/Seoul" />) })
    await act(async () => { opButton('approve').click() })
    expect(document.querySelector('[data-op-error]')?.textContent).toContain('이미 승인된 주문입니다')
    expect(refresh).not.toHaveBeenCalled() // stale 이 아닌 실패는 다시 읽지 않는다
  })

  it('stale(그 사이 재보고)이면 사유를 보여 주고 좌석표를 다시 읽어 새 보고를 보여 준다', async () => {
    runOp.mockResolvedValue({ ok: false, stale: true, error: '보고가 갱신되었습니다 — 새 내용을 확인한 뒤 다시 처리하세요.' })
    refresh.mockResolvedValue({ ok: true, seatmap: waitSeat() })
    await act(async () => { root.render(<SeatmapView initial={waitSeat()} timeZone="Asia/Seoul" />) })
    await act(async () => { opButton('approve').click() })
    expect(document.querySelector('[data-op-error]')?.textContent).toContain('보고가 갱신되었습니다')
    expect(refresh).toHaveBeenCalledTimes(1)
  })
})

describe('SeatmapView — 완료 포함 보기', () => {
  // 진행 중 한 자리와 머지 완료 한 자리가 같은 구역에 있는 층.
  const withDoneSeat = (): Seatmap => map({
    floors: [{
      id: 'p1', name: 'proj-a', seatCount: 1, doneCount: 1, watchers: [],
      zones: [{ key: 'z1', code: 'WP-04', name: '주문 관리', summary: { work: 1, wait: 0, ready: 0, done: 1 }, seats: [
        makeSeat({ orderId: 'o1', id8: 'o1', projectId: 'p1', itemId: 'i1', code: 'TSK-04-01', name: '도는 중', state: 'ACTIVE', phase: 'build', anim: 'typing', character: 'cat', agent: 'hong/mbp/w1', progress: 40, lastSignalAt: new Date(NOW - 5000).toISOString(), heartbeatAt: null, heartbeatPhase: 'typing', note: null, rejected: false, reviewNote: null, waitReason: null, canManage: true, assigneeMine: false }),
        makeSeat({ orderId: 'o2', id8: 'o2', projectId: 'p1', itemId: 'i2', code: 'TSK-04-02', name: '승인된 건', state: 'DONE', phase: 'verify', anim: 'empty', character: 'bot', agent: null, progress: 100, lastSignalAt: null, heartbeatAt: null, heartbeatPhase: null, note: null, rejected: false, reviewNote: null, waitReason: null, canManage: true, assigneeMine: false }),
      ] }],
    }],
    attention: [],
  })
  const toggle = () => host.querySelector('[data-done-toggle]') as HTMLButtonElement

  it('기본은 꺼짐 — 완료 좌석은 평면도에 없고, 안내가 켜는 길을 준다', () => {
    act(() => root.render(<SeatmapView initial={withDoneSeat()} timeZone="Asia/Seoul" />))
    expect(host.textContent).toContain('TSK-04-01')
    expect(host.textContent).not.toContain('TSK-04-02')
    expect(toggle().getAttribute('aria-pressed')).toBe('false')
    expect(host.querySelector('[data-goto-done]')).not.toBeNull()
  })
  it('켜면 완료 좌석이 평면도에 그려지고 안내가 사라진다', () => {
    act(() => root.render(<SeatmapView initial={withDoneSeat()} timeZone="Asia/Seoul" />))
    act(() => toggle().click())
    expect(host.textContent).toContain('TSK-04-02')
    expect(toggle().getAttribute('aria-pressed')).toBe('true')
    expect(host.querySelector('[data-goto-done]')).toBeNull()
  })
  it('켜면 구역 요약과 층 머리에 완료 수가 붙는다', () => {
    act(() => root.render(<SeatmapView initial={withDoneSeat()} timeZone="Asia/Seoul" />))
    act(() => toggle().click())
    expect(host.textContent).toContain('1 완료')
    expect(host.textContent).toContain('완료 1')
  })
  it('선택을 이 브라우저에 기억한다', () => {
    act(() => root.render(<SeatmapView initial={withDoneSeat()} timeZone="Asia/Seoul" />))
    act(() => toggle().click())
    expect(window.localStorage.getItem('dflow.office.done')).toBe('1')
    act(() => root.unmount())
    root = createRoot(host)
    act(() => root.render(<SeatmapView initial={withDoneSeat()} timeZone="Asia/Seoul" />))
    expect(toggle().getAttribute('aria-pressed')).toBe('true')
    expect(host.textContent).toContain('TSK-04-02')
  })
  it('상태 레인 보기에서는 토글을 쓸 수 없다 — 그 보기는 완료 레인을 늘 안고 있다', () => {
    act(() => root.render(<SeatmapView initial={withDoneSeat()} timeZone="Asia/Seoul" />))
    const lane = [...host.querySelectorAll('button')].find(b => b.getAttribute('data-view') === 'lane') as HTMLButtonElement
    act(() => lane.click())
    expect(document.querySelector('[data-done-toggle]')).toBeNull()
  })
  it('프로젝트 스튜디오에서는 상태 레인일 때 토글을 아예 뺀다 — 보기 전환은 왼쪽에 고정돼 밀리지 않는다', () => {
    act(() => root.render(<SeatmapView initial={withDoneSeat()} projectId="11111111-1111-4111-8111-111111111111" projectName="P" timeZone="Asia/Seoul" />))
    const lane = [...host.querySelectorAll('button')].find(b => b.getAttribute('data-view') === 'lane') as HTMLButtonElement
    act(() => lane.click())
    expect(document.querySelector('[data-done-toggle]')).toBeNull()
  })
})

describe('SeatmapView — 잡담 켬/끔(2026-09-18)', () => {
  // 작업 중(ACTIVE)이고 보고가 없는 자리 — 켜 두면 세 칸에 한 칸 한마디를 한다.
  const working = (): Seatmap => map({
    floors: [{
      id: 'p1', name: 'proj-a', seatCount: 1, doneCount: 0, watchers: [],
      zones: [{ key: 'z1', code: 'WP-04', name: '주문 관리', summary: { work: 1, wait: 0, ready: 0, done: 0 }, seats: [
        makeSeat({ orderId: 'o1', id8: 'o1', projectId: 'p1', itemId: 'i1', code: 'TSK-04-01', name: '도는 중', state: 'ACTIVE', phase: 'build', anim: 'typing', character: 'cat', agent: 'hong/mbp/w1', progress: 40, lastSignalAt: new Date(NOW - 5000).toISOString(), heartbeatAt: null, heartbeatPhase: 'build', note: null, rejected: false, reviewNote: null, waitReason: null, canManage: true, assigneeMine: false }),
      ] }],
    }],
    attention: [],
  })
  const toggle = () => host.querySelector('[data-chatter-toggle]') as HTMLButtonElement
  /** 8초 칸을 여섯 번 넘기며 잡담 말풍선이 한 번이라도 뜨는지 본다. */
  const chatSeen = () => {
    let seen = false
    for (let k = 0; k < 6; k++) {
      act(() => { vi.advanceTimersByTime(8_000) })
      if (host.querySelector('[data-chat-bubble="chat"]')) seen = true
    }
    return seen
  }

  it('세 보기 모두에 토글이 있고 기본은 켬이다', () => {
    act(() => root.render(<SeatmapView initial={working()} timeZone="Asia/Seoul" />))
    for (const v of ['floor', 'lane', 'agent']) {
      act(() => (host.querySelector(`button[data-view="${v}"]`) as HTMLButtonElement).click())
      expect(toggle()?.getAttribute('aria-pressed')).toBe('true')
    }
  })
  it('켬이면 작업 중 팀원의 한마디가 뜨고, 끄면 사라진다', () => {
    act(() => root.render(<SeatmapView initial={working()} timeZone="Asia/Seoul" />))
    expect(chatSeen()).toBe(true)
    act(() => toggle().click())
    expect(toggle().getAttribute('aria-pressed')).toBe('false')
    expect(toggle().textContent).toContain('잡담 끔')
    expect(chatSeen()).toBe(false)
  })
  it('상태 레인에서도 끄면 한마디가 사라진다', () => {
    act(() => root.render(<SeatmapView initial={working()} timeZone="Asia/Seoul" />))
    act(() => (host.querySelector('button[data-view="lane"]') as HTMLButtonElement).click())
    expect(chatSeen()).toBe(true)
    act(() => toggle().click())
    expect(chatSeen()).toBe(false)
  })
  it('상태 레인의 승인 대기 카드도 승인을 조르고, 끄면 조용하다', () => {
    const w = working()
    Object.assign(w.floors[0].zones[0].seats[0], { state: 'WAIT', phase: 'reported', anim: 'idle_coffee' })
    act(() => root.render(<SeatmapView initial={w} timeZone="Asia/Seoul" />))
    act(() => (host.querySelector('button[data-view="lane"]') as HTMLButtonElement).click())
    expect(chatSeen()).toBe(true)
    act(() => toggle().click())
    expect(chatSeen()).toBe(false)
  })
  it('에이전트 보기의 빈 팀원 자리는 켬이면 부재 사유를, 끄면 빈자리만 보인다(2026-09-19)', () => {
    const w = working()
    w.floors[0].watchers = [{ agent: 'hong/mbp/lead', host: 'mbp', slots: 3, busy: 1, untilLabel: null, lastSeenAt: new Date(NOW - 5000).toISOString(), projectId: null }]
    act(() => root.render(<SeatmapView initial={w} timeZone="Asia/Seoul" />))
    act(() => (host.querySelector('button[data-view="agent"]') as HTMLButtonElement).click())
    const empties = () => [...host.querySelectorAll('[data-roster-desk="w2"], [data-roster-desk="w3"]')]
    expect(empties()).toHaveLength(2)
    for (const d of empties()) expect(d.textContent).toContain('자리 비움 · ')
    // 세 칸에 한 칸 말풍선 — 여섯 칸 안에 빈자리 말풍선이 한 번은 뜬다
    let seen = false
    for (let k = 0; k < 6; k++) {
      act(() => { vi.advanceTimersByTime(8_000) })
      if (empties().some(d => d.querySelector('[data-chat-bubble="empty"]'))) seen = true
    }
    expect(seen).toBe(true)
    act(() => toggle().click())
    for (const d of empties()) {
      expect(d.textContent).not.toContain('자리 비움')
      expect(d.textContent).toContain('빈자리')
      expect(d.querySelector('[data-chat-bubble]')).toBeNull()
    }
  })
  it('선택을 이 브라우저에 기억한다', () => {
    act(() => root.render(<SeatmapView initial={working()} timeZone="Asia/Seoul" />))
    act(() => toggle().click())
    expect(window.localStorage.getItem('dflow.office.chatter')).toBe('0')
    act(() => root.unmount())
    root = createRoot(host)
    act(() => root.render(<SeatmapView initial={working()} timeZone="Asia/Seoul" />))
    expect(toggle().getAttribute('aria-pressed')).toBe('false')
  })
})


describe('팀장 브리핑', () => {
  it('현재 범위의 병목을 보고 좌석과 선행 WBS 행을 열 수 있다', async () => {
    const data = map()
    data.floors[0].zones[0].seats[1].waitReason = { kind: 'dependency', label: '선행 대기', text: '대기', unmet: [
      { ref: 'missing', found: false }, { ref: 'list', found: true, code: 'TSK-04-01', name: '목록', itemId: 'i1' },
    ] }
    act(() => root.render(<SeatmapView initial={data} timeZone="Asia/Seoul" />))
    const panel = host.querySelector<HTMLDetailsElement>('[data-office-brief]')!
    expect(panel.textContent).toContain('선행 대기 1건')
    act(() => { panel.open = true; panel.dispatchEvent(new Event('toggle')) })
    expect(panel.textContent).toContain('내 작업 · 2026-09-14 18:00')
    expect(panel.textContent).toContain('참조를 찾을 수 없음 · missing')
    expect(panel.querySelectorAll('a')).toHaveLength(1)
    expect(panel.querySelector('a')?.getAttribute('href')).toBe('/p/p1/wbs?view=sheet&focus=i1')
    const copy = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: copy } })
    try {
      await act(async () => panel.querySelector('button')!.click())
      expect(copy.mock.calls[0][0]).toContain('후속 1건 대기 · TSK-04-02')
      expect(copy.mock.calls[0][0]).toContain('내 작업')
    } finally { Reflect.deleteProperty(navigator, 'clipboard') }
    act(() => panel.querySelector<HTMLButtonElement>('li button')!.click())
    expect(host.querySelector('[data-panel]')?.textContent).toContain('TSK-04-01')
  })
  // 클립보드를 못 쓰는 환경(HTTP 자체 설치·권한 거부)에서는 선택 창이 유일한 복사 길이다 — 30초 갱신이 그 창을 지우면 안 된다.
  it('복사가 거절돼 뜬 선택 창은 좌석표가 갱신돼도 누른 시점의 본문으로 남는다', async () => {
    refresh.mockResolvedValue({ ok: true, seatmap: map({ fetchedAt: new Date(NOW + 61_000).toISOString() }) })
    act(() => root.render(<SeatmapView initial={map()} pollMs={1000} timeZone="Asia/Seoul" />))
    const panel = host.querySelector<HTMLDetailsElement>('[data-office-brief]')!
    act(() => { panel.open = true; panel.dispatchEvent(new Event('toggle')) })
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } })
    try {
      await act(async () => panel.querySelector('button')!.click())
      expect(panel.querySelector('textarea')?.value).toContain('2026-09-14 18:00')
      await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
      expect(refresh).toHaveBeenCalled()
      expect(panel.querySelector('p')?.textContent).toContain('2026-09-14 18:01')   // 화면의 기준 시각은 새 조회로 바뀌었다
      expect(panel.querySelector('textarea')?.value).toContain('2026-09-14 18:00')   // 선택 창은 누른 시점 그대로
    } finally { Reflect.deleteProperty(navigator, 'clipboard') }
  })
})

describe('에이전트 보기 — 프로필 고정', () => {
  const blocked = { state: 'BLOCKED', phase: 'blocked', anim: 'blocked', heartbeatPhase: 'blocked', note: '어느 DB?' } as const
  const active = { state: 'ACTIVE', phase: 'build', anim: 'typing', heartbeatPhase: 'build', note: null } as const
  const two = (at: number, a: Parameters<typeof makeSeat>[0], b: Parameters<typeof makeSeat>[0]) => map({
    fetchedAt: new Date(at).toISOString(),
    floors: [{ id: 'p1', name: 'proj-a', seatCount: 2, doneCount: 0, watchers: [], zones: [{ key: 'z1', code: 'WP-04', name: '주문 관리', summary: { work: 2, wait: 0, ready: 0, done: 0 }, seats: [
      makeSeat({ orderId: 'oA', id8: 'oA', projectId: 'p1', itemId: 'iA', code: 'TSK-A', name: '에이', agent: 'hong/mbp/w1', lastSignalAt: new Date(at - 5000).toISOString(), ...a }),
      makeSeat({ orderId: 'oB', id8: 'oB', projectId: 'p1', itemId: 'iB', code: 'TSK-B', name: '비', agent: 'hong/mbp/w2', lastSignalAt: new Date(at - 5000).toISOString(), ...b }),
    ] }] }],
  })
  const profile = () => host.querySelector('[data-roster-profile]')!
  beforeEach(() => {
    journal.mockReset().mockResolvedValue({ ok: true, entries: [], hasMore: false })
    window.localStorage.setItem('dflow.office.view', 'agent')
    // 갱신 뒤: A 는 답을 받아 작업 중, B 가 새로 결정 대기
    refresh.mockResolvedValue({ ok: true, seatmap: two(NOW + 1000, active, blocked) })
  })

  it('기본으로 뜬 프로필에서 일지를 펼치면 그 자리가 고정돼, 갱신으로 결정 대기 자리가 바뀌어도 읽던 일지가 열린 채 남는다', async () => {
    act(() => root.render(<SeatmapView initial={two(NOW, blocked, active)} pollMs={1000} timeZone="Asia/Seoul" />))
    await act(async () => profile().querySelector<HTMLButtonElement>('[data-journal="oA"] button[aria-expanded]')!.click())
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    expect(refresh).toHaveBeenCalled()
    expect(profile().querySelector('[data-journal="oA"] button[aria-expanded]')?.getAttribute('aria-expanded')).toBe('true')
  })
  it('프로필을 건드리지 않았으면 갱신 때 새 결정 대기 자리로 넘어간다(질문을 먼저 보여 주는 기존 동작)', async () => {
    act(() => root.render(<SeatmapView initial={two(NOW, blocked, active)} pollMs={1000} timeZone="Asia/Seoul" />))
    expect(profile().querySelector('[data-journal="oA"]')).not.toBeNull()
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    expect(profile().querySelector('[data-journal="oB"]')).not.toBeNull()
    expect(profile().querySelector('[data-journal="oA"]')).toBeNull()
  })
})
