// /api/shell 새 계약(D34) — ?ws=<wid>&project=<pid>(둘 다 ShellScope 에서). 배지 셋, 실패는 0 이 아니라 null(로그), 티커 필드 없음, no-store.
// 적대적 탐색 고정(U2b-3): 비소속·형식 밖 ws 는 세지 않는다, 볼 수 없는 프로젝트·다른 워크스페이스의 프로젝트는 조회하지 않는다(E10 — 남의 수를 흘리지 않는다).
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  getInboxFeed: vi.fn(), getNotifications: vi.fn(), getUnreadAnnouncementSummary: vi.fn(), getPendingApprovalCount: vi.fn(),
  countMyReview: vi.fn(), getActorViewState: vi.fn(), getHiddenProjectIds: vi.fn(),
  after: vi.fn(), sweep: vi.fn(),
}))
// after 는 요청 범위 밖(테스트)에서 던진다 — 맡긴 일을 모아 두기만 하고, 돌리는 것은 검사가 정한다(응답이 그 일을 기다리지 않음을 보려고)
vi.mock('next/server', async (orig) => ({ ...(await orig() as Record<string, unknown>), after: h.after }))
vi.mock('@/lib/agent/offlineAlert', () => ({ sweepOfflineAlerts: h.sweep }))
vi.mock('@/lib/authz/visibility', () => ({ getHiddenProjectIds: h.getHiddenProjectIds }))
vi.mock('@/app/actions/inbox', () => ({ getInboxFeed: h.getInboxFeed }))
vi.mock('@/app/actions/notifications', () => ({ getNotifications: h.getNotifications }))
vi.mock('@/lib/announcements/unread', () => ({ getUnreadAnnouncementSummary: h.getUnreadAnnouncementSummary }))
vi.mock('@/lib/data/agentApprovals', () => ({ getPendingApprovalCount: h.getPendingApprovalCount }))
vi.mock('@/lib/data/portal', () => ({ countMyReview: h.countMyReview }))
vi.mock('@/lib/authz', () => ({ getActorViewState: h.getActorViewState }))

import { GET } from '@/app/api/shell/route'
import { moduleState, projectsWithModule, requireModule, requireSessionModule, workspacesWithModule } from '@/lib/modules/gate'
import { makeActor, makeSuperuser } from '../fixtures/actor'

const WA = '00000000-0000-0000-7e57-000000001741', WB = '00000000-0000-0000-7e57-000000001742'
const P = '00000000-0000-0000-7e57-000000001743', PB = '00000000-0000-0000-7e57-000000001744'
const get = (q: string) => GET(new NextRequest(new URL(`/api/shell?${q}`, 'http://127.0.0.1:3201')))
const NEWEST = { projectId: '00000000-0000-0000-7e57-000000001743', id: 'a1', title: '정기 점검', category: 'important', isPinned: true, createdAt: '2026-12-20T01:00:00.123456+00:00', publishFrom: '2026-12-20' }
const member = () => makeActor({ workspaceRoles: new Map([[WA, 'member']]), projectWorkspace: new Map([[P, WA]]), projectRoles: new Map([[P, 'member']]) })

let errSpy: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  vi.clearAllMocks()
  errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  h.getActorViewState.mockResolvedValue({ actor: member(), degraded: false })
  h.getInboxFeed.mockResolvedValue({ items: [], unseen: 0 })
  h.getNotifications.mockResolvedValue({ items: [], count: 0 })
  h.getUnreadAnnouncementSummary.mockResolvedValue({ count: 2, newest: NEWEST })
  h.getPendingApprovalCount.mockResolvedValue(1)
  h.countMyReview.mockResolvedValue(4)
  h.getHiddenProjectIds.mockResolvedValue(new Set())
  h.sweep.mockResolvedValue({ offline: 0, emitted: 0 })
})
afterEach(() => errSpy.mockRestore())
// 관문 mock 값을 바꾸는 파일 — 전역 통과 구현으로 되돌린다(공통 규칙)
afterEach(() => { for (const f of [requireModule, requireSessionModule, moduleState, projectsWithModule, workspacesWithModule]) vi.mocked(f).mockReset() })

describe('/api/shell 새 계약(D34)', () => {
  it('?ws=&project= — 프로젝트 배지만, 티커·옛 필드 없음, no-store', async () => {
    const res = await get(`ws=${WA}&project=${P}`)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const body = await res.json()
    expect(body.badges).toEqual({ myWorkReview: null, projectApprovals: 1, projectUnreadAnnouncements: 2, projectAnnouncementNewest: NEWEST })
    for (const k of ['headerAnnouncements', 'headerAnnouncementsFailed', 'unreadAnnouncements', 'pendingApprovals']) expect(body).not.toHaveProperty(k)
    expect(h.countMyReview).not.toHaveBeenCalled()
    expect(h.getNotifications).toHaveBeenCalledWith(P)
  })
  it('배지 실패는 0 이 아니라 null(로그)', async () => {
    h.getUnreadAnnouncementSummary.mockRejectedValue(new Error('x')); h.getPendingApprovalCount.mockRejectedValue(new Error('y')); h.countMyReview.mockResolvedValue(null)
    const body = await (await get(`ws=${WA}&project=${P}`)).json()
    expect(body.badges).toEqual({ myWorkReview: null, projectApprovals: null, projectUnreadAnnouncements: null, projectAnnouncementNewest: null })
    expect(errSpy).toHaveBeenCalledWith(expect.stringContaining('[shell]'), 'x')
  })
  it('countMyReview 가 던져도 null(셸 전체를 죽이지 않는다)', async () => {
    h.countMyReview.mockRejectedValue(new Error('boom'))
    const res = await get(`ws=${WA}`)
    expect(res.status).toBe(200); expect((await res.json()).badges.myWorkReview).toBeNull()
  })
  it('agents 가 꺼진 프로젝트면 결재 배지 0(꺼짐은 실패가 아니다)이고 조회하지 않는다', async () => {
    vi.mocked(projectsWithModule).mockResolvedValueOnce([])
    const body = await (await get(`ws=${WA}&project=${P}`)).json()
    expect(body.badges.projectApprovals).toBe(0); expect(h.getPendingApprovalCount).not.toHaveBeenCalled()
  })
  it('파생 알림 실패는 null(벨은 직전 값을 유지 — 옛 시맨틱)', async () => {
    h.getNotifications.mockRejectedValue(new Error('n'))
    const body = await (await get(`ws=${WA}&project=${P}`)).json()
    expect(body.notifications).toBeNull(); expect(body.badges.projectApprovals).toBe(1)
  })
  it('범위가 없으면(첫 게시 전) 인박스만 — 배지 셋 null, 범위 조회 없음', async () => {
    const body = await (await get('')).json()
    expect(body.badges).toEqual({ myWorkReview: null, projectApprovals: null, projectUnreadAnnouncements: null, projectAnnouncementNewest: null })
    expect(h.getInboxFeed).toHaveBeenCalledTimes(1)
    expect(h.countMyReview).not.toHaveBeenCalled(); expect(h.getNotifications).not.toHaveBeenCalled()
  })
})

describe('/api/shell — 적대적(E10, fail-closed)', () => {
  it('비소속 ws 는 세지 않는다(null) — 남의 워크스페이스 수를 흘리지 않는다', async () => {
    const body = await (await get(`ws=${WB}`)).json()
    expect(body.badges.myWorkReview).toBeNull(); expect(h.countMyReview).not.toHaveBeenCalled()
  })
  it.each(['acme', '../x', `${WA},${WB}`, `${WA.toUpperCase()}x`, ' '])('형식 밖 ws %j → null, 조회 없음', async (bad) => {
    const body = await (await get(`ws=${encodeURIComponent(bad)}`)).json()
    expect(body.badges.myWorkReview).toBeNull(); expect(h.countMyReview).not.toHaveBeenCalled()
  })
  it('중복 키 ws — 첫 값만 본다(뒤에 남의 ws 를 붙여도 그 수를 세지 않는다)', async () => {
    await get(`ws=${WA}&ws=${WB}`)
    expect(h.countMyReview).toHaveBeenCalledTimes(1); expect(h.countMyReview).toHaveBeenCalledWith(WA, expect.anything())
  })
  it('볼 수 없는 프로젝트(타 워크스페이스·미존재) → 프로젝트 배지·파생 알림 null, 어떤 조회도 하지 않는다', async () => {
    const body = await (await get(`ws=${WA}&project=${PB}`)).json()
    expect(body.badges.projectApprovals).toBeNull(); expect(body.badges.projectUnreadAnnouncements).toBeNull(); expect(body.notifications).toBeNull()
    expect(h.getNotifications).not.toHaveBeenCalled(); expect(h.getUnreadAnnouncementSummary).not.toHaveBeenCalled(); expect(h.getPendingApprovalCount).not.toHaveBeenCalled()
  })
  it('프로젝트가 ws 와 다른 워크스페이스면(섞인 범위) 프로젝트 배지를 세지 않는다', async () => {
    h.getActorViewState.mockResolvedValue({ actor: makeActor({ workspaceRoles: new Map([[WA, 'member'], [WB, 'member']]), projectWorkspace: new Map([[P, WA], [PB, WB]]), projectRoles: new Map([[P, 'member'], [PB, 'member']]) }), degraded: false })
    const body = await (await get(`ws=${WA}&project=${PB}`)).json()
    expect(body.badges.projectApprovals).toBeNull(); expect(h.getPendingApprovalCount).not.toHaveBeenCalled()
    expect(body.badges.myWorkReview).toBe(4)
  })
  it('형식 밖 project 는 조회하지 않는다', async () => {
    const body = await (await get(`ws=${WA}&project=${encodeURIComponent("p1' or 1=1")}`)).json()
    expect(body.badges.projectApprovals).toBeNull(); expect(h.getNotifications).not.toHaveBeenCalled()
  })
  it('열화(actor null) → 배지 셋 null, 범위 조회 없음(인박스만)', async () => {
    h.getActorViewState.mockResolvedValue({ actor: null, degraded: true })
    const body = await (await get(`ws=${WA}&project=${P}`)).json()
    expect(body.badges).toEqual({ myWorkReview: null, projectApprovals: null, projectUnreadAnnouncements: null, projectAnnouncementNewest: null })
    expect(h.countMyReview).not.toHaveBeenCalled(); expect(h.getPendingApprovalCount).not.toHaveBeenCalled(); expect(h.getNotifications).not.toHaveBeenCalled()
  })
  it('권한 조회가 던져도 인박스는 응답하고 배지는 null', async () => {
    h.getActorViewState.mockRejectedValue(new Error('auth down'))
    const res = await get(`ws=${WA}&project=${P}`)
    expect(res.status).toBe(200)
    expect((await res.json()).badges).toEqual({ myWorkReview: null, projectApprovals: null, projectUnreadAnnouncements: null, projectAnnouncementNewest: null })
  })
  it('플랫폼 관리자는 비소속 워크스페이스도 센다(그 워크스페이스를 보는 화면과 같은 축 — 칩으로 표시)', async () => {
    h.getActorViewState.mockResolvedValue({ actor: makeSuperuser({ workspaceRoles: new Map(), projectWorkspace: new Map([[PB, WB]]) }), degraded: false })
    const body = await (await get(`ws=${WB}&project=${PB}`)).json()
    expect(body.badges).toEqual({ myWorkReview: null, projectApprovals: 1, projectUnreadAnnouncements: 2, projectAnnouncementNewest: NEWEST })
  })
  // SP4 A2 RF5(main 4994d40)를 새 계약으로 옮김 — 끝까지 읽지 못하면 throw 하는 결재 대기 조회는 그 배지만 null + 로그(새 계약: 실패는 0 이 아니라 null)
  it('[RF5] 결재 대기 조회가 throw 하면 그 배지만 null + 로그 — 셸의 나머지(받은편지함·다른 배지)는 그대로', async () => {
    h.getPendingApprovalCount.mockRejectedValueOnce(new Error('[approvals] 결재 대기 목록을 끝까지 읽지 못했습니다(2/3건)'))
    const res = await get(`ws=${WA}&project=${P}`)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.badges).toEqual({ myWorkReview: null, projectApprovals: null, projectUnreadAnnouncements: 2, projectAnnouncementNewest: NEWEST })
    expect(body.inbox).toEqual({ items: [], unseen: 0 })
    expect(errSpy).toHaveBeenCalledWith(expect.stringContaining('[shell] 결재 대기 수'), expect.stringContaining('끝까지 읽지 못했습니다'))
  })
})

// 2026-12-23 끊김 알림 — 누군가 화면을 열 때 그 사람의 명단 프로젝트를 훑는다(크론은 하루 한 번이라 30분 끊김을 알릴 수 없다)
describe('/api/shell — 끊김 알림 훑기', () => {
  const P3 = '00000000-0000-0000-7e57-000000001745'
  // P·PB 는 명단에 있고, P3 은 같은 워크스페이스라 보이기만 한다(명단 밖)
  const rosterActor = () => makeActor({
    workspaceRoles: new Map([[WA, 'member']]), projectWorkspace: new Map([[P, WA], [PB, WA], [P3, WA]]),
    projectRoles: new Map([[P, 'member'], [PB, 'admin']]), memberIds: new Map([[P, 'm-1'], [PB, 'm-2']]),
  })
  const runAfter = async () => { for (const [task] of h.after.mock.calls) await (task as () => unknown)() }

  it('응답 뒤에 내 명단 프로젝트를 훑는다 — 보고 있는 프로젝트만이 아니고, 명단 밖 프로젝트는 아니다', async () => {
    h.getActorViewState.mockResolvedValue({ actor: rosterActor(), degraded: false })
    const res = await get(`ws=${WA}&project=${P}`)
    expect(res.status).toBe(200)
    expect(h.sweep).not.toHaveBeenCalled() // 응답은 훑기를 기다리지 않는다 — 맡겼을 뿐이다
    await runAfter()
    expect(h.sweep).toHaveBeenCalledTimes(1)
    expect([...h.sweep.mock.calls[0][0]].sort()).toEqual([P, PB])
  })
  it('범위 없이 연 화면(첫 화면)에서도 훑는다', async () => {
    h.getActorViewState.mockResolvedValue({ actor: rosterActor(), degraded: false })
    await get('')
    await runAfter()
    expect([...h.sweep.mock.calls[0][0]].sort()).toEqual([P, PB])
  })
  it('훑기가 실패하면 로그를 남긴다 — 던지지 않는다', async () => {
    h.getActorViewState.mockResolvedValue({ actor: rosterActor(), degraded: false })
    h.sweep.mockRejectedValue(new Error('끊긴 주문 조회 실패: down'))
    expect((await get(`ws=${WA}`)).status).toBe(200)
    await expect(runAfter()).resolves.toBeUndefined()
    expect(errSpy).toHaveBeenCalledWith(expect.stringContaining('[shell] 끊김 알림'), '끊긴 주문 조회 실패: down')
  })
  it('명단에 든 프로젝트가 없으면 훑지 않는다', async () => {
    await get(`ws=${WA}&project=${P}`) // 기본 행위자: P 가 보이지만 명단 행은 없다
    await runAfter()
    expect(h.sweep).not.toHaveBeenCalled()
  })
  it('권한 조회가 실패했으면(열화) 훑지 않는다 — 누구의 프로젝트인지 모른다', async () => {
    h.getActorViewState.mockResolvedValue({ actor: null, degraded: true })
    await get(`ws=${WA}&project=${P}`)
    await runAfter()
    expect(h.sweep).not.toHaveBeenCalled()
  })
})

// GG1 — 프로젝트 배지는 프로젝트 화면과 같은 판정자로 거른다: 명단 밖 비공개면 조회하지 않고, 판정이 실패해도 조회하지 않는다(null + 로그)
describe('/api/shell — 명단 밖 비공개 프로젝트(GG1)', () => {
  const offRoster = () => makeActor({ workspaceRoles: new Map([[WA, 'member']]), projectWorkspace: new Map([[P, WA]]) })
  it('명단 밖 비공개 프로젝트의 배지·파생 알림을 계산하지 않는다(워크스페이스 배지는 그대로)', async () => {
    h.getActorViewState.mockResolvedValue({ actor: offRoster(), degraded: false })
    h.getHiddenProjectIds.mockResolvedValue(new Set([P]))
    const body = await (await get(`ws=${WA}&project=${P}`)).json()
    expect(body.badges).toEqual({ myWorkReview: 4, projectApprovals: null, projectUnreadAnnouncements: null, projectAnnouncementNewest: null })
    expect(body.notifications).toBeNull()
    expect(h.getNotifications).not.toHaveBeenCalled(); expect(h.getUnreadAnnouncementSummary).not.toHaveBeenCalled(); expect(h.getPendingApprovalCount).not.toHaveBeenCalled()
  })
  it('비공개 판정이 실패하면 프로젝트 배지를 계산하지 않는다(fail-closed, 로그)', async () => {
    h.getHiddenProjectIds.mockRejectedValue(new Error('hidden-boom'))
    const res = await get(`ws=${WA}&project=${P}`)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.badges.projectApprovals).toBeNull(); expect(body.badges.projectUnreadAnnouncements).toBeNull()
    expect(h.getNotifications).not.toHaveBeenCalled()
    expect(errSpy).toHaveBeenCalledWith(expect.stringContaining('[shell]'), 'hidden-boom')
  })
  it('대조 — 명단 멤버는 비공개 프로젝트여도 센다(숨김 집합에 없다)', async () => {
    h.getHiddenProjectIds.mockResolvedValue(new Set())
    const body = await (await get(`ws=${WA}&project=${P}`)).json()
    expect(body.badges.projectUnreadAnnouncements).toBe(2)
  })
})

describe('공지 배지 — 모름은 null(레인 B SP3b D34 계약 — 0 으로 위장하지 않고 별도 표지도 두지 않는다, A-5 리뷰 O5)', () => {
  it('액션이 null(달력·조회 실패 — 액션이 로그)이면 projectUnreadAnnouncements null, 실패 표지 필드는 없다', async () => {
    h.getUnreadAnnouncementSummary.mockResolvedValue(null)
    const body = await (await get(`ws=${WA}&project=${P}`)).json()
    expect(body.badges.projectUnreadAnnouncements).toBeNull()
    expect(body.badges.projectAnnouncementNewest).toBeNull()
    expect('unreadAnnouncementsFailed' in body).toBe(false)
    expect('unreadAnnouncementsFailed' in body.badges).toBe(false)
  })
  it('액션이 throw 해도 null + 로그', async () => {
    h.getUnreadAnnouncementSummary.mockRejectedValueOnce(new Error('boom'))
    const body = await (await get(`ws=${WA}&project=${P}`)).json()
    expect(body.badges.projectUnreadAnnouncements).toBeNull()
    expect(errSpy).toHaveBeenCalledWith('[shell] 공지 안읽음 실패:', 'boom')
    expect(body.badges.projectAnnouncementNewest).toBeNull()
  })
  it('정상이면 그 수', async () => {
    h.getUnreadAnnouncementSummary.mockResolvedValue({ count: 3, newest: NEWEST })
    const body = await (await get(`ws=${WA}&project=${P}`)).json()
    expect(body.badges.projectUnreadAnnouncements).toBe(3)
    expect(body.badges.projectAnnouncementNewest).toEqual(NEWEST)
    expect('unreadAnnouncementsFailed' in body.badges).toBe(false)              // 정상 응답에도 실패 표지 필드는 없다(merge 리뷰 P3 — merge 전 단언 복원)
  })
})

describe('알림 줄의 최신 안읽음 1건(projectAnnouncementNewest) — 공지 수와 같은 관문 뒤에서만', () => {
  it('명단 밖 비공개·볼 수 없는 프로젝트면 최신 건도 싣지 않고 조회하지 않는다', async () => {
    h.getActorViewState.mockResolvedValue({ actor: makeActor({ workspaceRoles: new Map([[WA, 'member']]), projectWorkspace: new Map([[P, WA]]) }), degraded: false })
    h.getHiddenProjectIds.mockResolvedValue(new Set([P]))
    const body = await (await get(`ws=${WA}&project=${P}`)).json()
    expect(body.badges.projectAnnouncementNewest).toBeNull()
    expect(h.getUnreadAnnouncementSummary).not.toHaveBeenCalled()
  })
  it('모듈이 꺼지면(액션이 0건) 수 0·최신 건 null', async () => {
    h.getUnreadAnnouncementSummary.mockResolvedValue({ count: 0, newest: null })
    const body = await (await get(`ws=${WA}&project=${P}`)).json()
    expect(body.badges.projectUnreadAnnouncements).toBe(0)
    expect(body.badges.projectAnnouncementNewest).toBeNull()
  })
  it('공지 조회는 이동당 한 번 — 수와 최신 건이 한 호출에서 온다', async () => {
    await get(`ws=${WA}&project=${P}`)
    expect(h.getUnreadAnnouncementSummary).toHaveBeenCalledTimes(1)
    expect(h.getUnreadAnnouncementSummary).toHaveBeenCalledWith(P)
  })
})
