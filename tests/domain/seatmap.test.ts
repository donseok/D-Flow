import { describe, expect, it } from 'vitest'
import { animFor, OFFLINE_MS, STALE_MS } from '@/lib/domain/seatState'
import { ageLabel, assembleSeatmap, canApproveCompletion, isLaterReport, seatmapChannelProjectIds, type OrderRow, type SeatmapRows, type WatcherRow } from '@/lib/domain/seatmap'

const NOW = Date.parse('2026-09-14T09:00:00Z')
const ago = (ms: number) => new Date(NOW - ms).toISOString()
const P1 = 'p1', P2 = 'p2'
const order = (over: Partial<OrderRow>): OrderRow => ({
  id: '11111111-aaaa-4aaa-8aaa-000000000001', project_id: P1, wbs_item_id: 'i1', status: 'claimed',
  claimed_by: 'claude-mbp', claimed_by_user_id: 'u1', claimed_at: ago(3600_000), created_at: ago(7200_000),
  updated_at: ago(60_000), last_heartbeat_at: ago(1000), heartbeat_phase: 'build', heartbeat_agent: 'hong/mbp/w1',
  heartbeat_note: null, ...over,
})
const rows = (over: Partial<SeatmapRows> = {}): SeatmapRows => ({
  orders: [order({})],
  items: [{ id: 'i1', project_id: P1, code: 'TSK-04-02', name: '주문 상세', parent_id: 'z1', actual_pct: 25, assignee_member_id: 'm1', tags: ['agent'] }],
  parents: [{ id: 'z1', project_id: P1, code: 'WP-04', name: '주문 관리', parent_id: null, actual_pct: null, assignee_member_id: null, tags: ['agent'] }],
  reviews: [], watchers: [], projects: [{ id: P1, name: 'proj-a' }, { id: P2, name: 'proj-b' }],
  members: [], predecessors: [],
  ...over,
})

// 2026-12-23 점검 4.2-① — 승인 단계가 둘 이상이면 RPC 가 단계 없는 승인을 거부한다. 좌석의 승인도 대기 단계를 실어야 한다.
describe('assembleSeatmap — 대기 승인 단계', () => {
  const step = { step: 'qa', approver: 'admin' as const, approvedBy: [], distinct: false }
  const seatOf = (r: SeatmapRows) => assembleSeatmap(r, NOW).floors[0].zones[0].seats[0]
  it('결재 대기 좌석은 approvalStep 을 싣는다', () => {
    expect(seatOf(rows({ orders: [order({ status: 'reported' })], stepApprovals: { i1: step } })).approvalStep).toBe('qa')
  })
  it('재료가 없거나 결재 대기가 아니면 없다', () => {
    expect(seatOf(rows({ orders: [order({ status: 'reported' })] }))).not.toHaveProperty('approvalStep')
    expect(seatOf(rows({ stepApprovals: { i1: step } }))).not.toHaveProperty('approvalStep')
  })
})

// 끝난 작업에 남은 착수 대기 주문은 좌석이 아니다(2026-12-23) — ready 주문은 dev_workflow 리프마다 상주하므로 끝난 작업에도 남을 수 있다
// (승인 뒤 다시 생긴 주문 — 운영 5건). 그대로 좌석으로 놓으면 끝난 작업이 "착수를 기다리는 자리"로 보인다. 위임 표·PC 목록·착수 관문과 같은 판정이다.
describe('assembleSeatmap — 끝난 작업의 착수 대기 주문', () => {
  const READY = '22222222-aaaa-4aaa-8aaa-000000000001', APPROVED = '33333333-aaaa-4aaa-8aaa-000000000001'
  const ready = () => order({ id: READY, status: 'ready', claimed_by: null, claimed_by_user_id: null, claimed_at: null, last_heartbeat_at: null, heartbeat_phase: null, heartbeat_agent: null })
  const it1 = (over: Record<string, unknown>) => ({ id: 'i1', project_id: P1, code: 'TSK-04-02', name: '주문 상세', parent_id: 'z1', actual_pct: 0, assignee_member_id: 'm1', tags: ['agent'], ...over })
  const seats = (r: SeatmapRows) => assembleSeatmap(r, NOW).floors.flatMap(f => f.zones.flatMap(z => z.seats))

  it('단계가 끝남(xx)인 작업의 착수 대기 주문은 좌석을 만들지 않는다', () => {
    expect(seats(rows({ orders: [ready()], items: [it1({ stage: 'xx', actual_pct: 100 })] }))).toEqual([])
  })
  it('실적 100% 인 작업도 같다', () => {
    expect(seats(rows({ orders: [ready()], items: [it1({ stage: 'as', actual_pct: 100 })] }))).toEqual([])
  })
  it('승인된 주문의 좌석은 남고, 뒤에 생긴 착수 대기 주문만 빠진다', () => {
    const got = seats(rows({ orders: [ready(), order({ id: APPROVED, status: 'approved' })], items: [it1({ stage: 'xx', actual_pct: 100 })] }))
    expect(got.map(s => [s.orderId, s.state])).toEqual([[APPROVED, 'DONE']])
  })
  it('끝나지 않은 작업의 착수 대기 주문은 종전대로 좌석이다', () => {
    expect(seats(rows({ orders: [ready()], items: [it1({ stage: 'as', actual_pct: 0 })] })).map(s => s.orderId)).toEqual([READY])
  })
})

describe('assembleSeatmap — 층·구역·책상', () => {
  it('주문 1건이 층(프로젝트)→구역(부모 항목)→책상으로 놓이고 상태·애니메이션·캐릭터가 붙는다', () => {
    const m = assembleSeatmap(rows(), NOW)
    expect(m.floors).toHaveLength(1) // 주문 없는 프로젝트는 층을 만들지 않는다
    const f = m.floors[0]
    expect(f.name).toBe('proj-a')
    expect(f.zones[0].code).toBe('WP-04')
    const s = f.zones[0].seats[0]
    expect(s.id8).toBe('11111111')
    expect(s.state).toBe('ACTIVE'); expect(s.anim).toBe('typing'); expect(s.progress).toBe(25)
    expect(s.agent).toBe('hong/mbp/w1')
    expect(['cat', 'human_m', 'human_f', 'dog', 'bot']).toContain(s.character)
  })
  it('부모가 없는 항목은 "구역 없음"에 놓이고, 항목이 지워진 주문(wbs_item_id null)과 agent 태그가 없는 항목의 주문은 보이지 않는다', () => {
    const m = assembleSeatmap(rows({
      orders: [
        order({ id: 'a'.repeat(8) + '-1', wbs_item_id: 'i2' }),
        order({ id: 'b'.repeat(8) + '-2', wbs_item_id: null }),
        order({ id: 'c'.repeat(8) + '-3', wbs_item_id: 'i3' }),
        order({ id: 'd'.repeat(8) + '-4', wbs_item_id: 'i4' }),
      ],
      items: [
        { id: 'i2', project_id: P1, code: 'TSK-99', name: '고아', parent_id: null, actual_pct: 0, assignee_member_id: null, tags: ['agent'] },
        { id: 'i3', project_id: P1, code: 'TSK-98', name: '사람이 하는 작업', parent_id: 'z1', actual_pct: 0, assignee_member_id: null, tags: [] },
        { id: 'i4', project_id: P1, code: 'TSK-97', name: '태그 없음(null)', parent_id: 'z1', actual_pct: 0, assignee_member_id: null, tags: null },
      ],
      parents: [],
    }), NOW)
    const names = m.floors[0].zones.map(z => z.name)
    expect(names).toEqual(['구역 없음'])
    expect(m.floors[0].seatCount).toBe(1)
    expect(m.counters.active + m.counters.idle + m.counters.offline).toBe(1)
  })
  it('책상은 구역 안에서 code 순', () => {
    const m = assembleSeatmap(rows({
      orders: [order({ id: 'c'.repeat(8) + '-3', wbs_item_id: 'i3' }), order({})],
      items: [
        { id: 'i3', project_id: P1, code: 'TSK-04-01', name: '먼저', parent_id: 'z1', actual_pct: 0, assignee_member_id: null, tags: ['agent'] },
        { id: 'i1', project_id: P1, code: 'TSK-04-02', name: '나중', parent_id: 'z1', actual_pct: 25, assignee_member_id: null, tags: ['agent'] },
      ],
    }), NOW)
    expect(m.floors[0].zones[0].seats.map(s => s.code)).toEqual(['TSK-04-01', 'TSK-04-02'])
  })
  it('마지막 completion 보고가 reject 면 rejected 와 reviewNote 가 붙고 상태는 REJECTED', () => {
    const m = assembleSeatmap(rows({
      reviews: [
        { id: 'rv-old', work_order_id: order({}).id, review_action: 'approve', review_note: null, created_at: ago(9000_000) },
        { id: 'rv-new', work_order_id: order({}).id, review_action: 'reject', review_note: '테스트 누락', created_at: ago(600_000) },
      ],
    }), NOW)
    const s = m.floors[0].zones[0].seats[0]
    expect(s.state).toBe('REJECTED'); expect(s.rejected).toBe(true); expect(s.reviewNote).toBe('테스트 누락')
    // 좌석의 승인·반려가 "본 보고"로 보내는 id — 마지막 completion 보고(H1 Task 11).
    expect(s.reportId).toBe('rv-new')
  })
  it('DONE(approved) 은 doneCount 로 세고 카운터에는 들어가지 않는다', () => {
    const m = assembleSeatmap(rows({ orders: [order({ status: 'approved' })] }), NOW)
    expect(m.floors[0].doneCount).toBe(1)
    expect(m.counters).toEqual({ active: 0, standby: 0, idle: 0, offline: 0 })
  })
  it('WAIT 좌석의 idle 애니메이션은 좌석 id 로 오프셋을 받아 서로 다르다', () => {
    const m = assembleSeatmap(rows({
      orders: [
        order({ id: 'o-1', status: 'reported' }),
        order({ id: 'o-3', status: 'reported' }),
        order({ id: 'o-5', status: 'reported' }),
      ],
    }), NOW)
    const seats = m.floors[0].zones[0].seats
    const byId = (id: string) => seats.find(s => s.orderId === id)!
    const anims = ['o-1', 'o-3', 'o-5'].map(id => byId(id).anim)
    expect(new Set(anims).size).toBe(3)
    const idleSlot = Math.floor(NOW / 10_000)
    expect(byId('o-1').anim).toBe(animFor('WAIT', byId('o-1').phase, idleSlot + 1))
    expect(byId('o-3').anim).toBe(animFor('WAIT', byId('o-3').phase, idleSlot + 2))
    expect(byId('o-5').anim).toBe(animFor('WAIT', byId('o-5').phase, idleSlot + 0))
  })
})

describe('assembleSeatmap — 카운터·확인 필요·watcher', () => {
  it('카운터: Active=ACTIVE+STALE+REJECTED+BLOCKED, Idle=WAIT, Offline=OFFLINE+READY', () => {
    const m = assembleSeatmap(rows({
      orders: [
        order({ id: '1'.repeat(8) + '-a' }),
        order({ id: '2'.repeat(8) + '-b', last_heartbeat_at: ago(STALE_MS + 1), updated_at: ago(STALE_MS + 1) }),
        order({ id: '3'.repeat(8) + '-c', heartbeat_phase: 'blocked', heartbeat_note: '어느 DB?' }),
        order({ id: '4'.repeat(8) + '-d', status: 'reported' }),
        order({ id: '5'.repeat(8) + '-e', last_heartbeat_at: ago(OFFLINE_MS + 1), updated_at: ago(OFFLINE_MS + 1) }),
        order({ id: '6'.repeat(8) + '-f', status: 'ready', claimed_by: null, claimed_by_user_id: null, heartbeat_agent: null }),
      ],
    }), NOW)
    expect(m.counters).toEqual({ active: 3, standby: 0, idle: 1, offline: 2 })
    expect(m.attention.map(a => a.state)).toEqual(['BLOCKED', 'STALE', 'OFFLINE'])
    expect(m.attention[0].why).toBe('어느 DB?')
  })
  it('watcher: 70분 안이면 살아 있고, project_id null 은 모든 층에, 지정이면 그 층에만', () => {
    const m = assembleSeatmap(rows({
      orders: [order({}), order({ id: '9'.repeat(8) + '-z', project_id: P2, wbs_item_id: 'i9' })],
      items: [
        { id: 'i1', project_id: P1, code: 'TSK-04-02', name: '주문 상세', parent_id: 'z1', actual_pct: 25, assignee_member_id: 'm1', tags: ['agent'] },
        { id: 'i9', project_id: P2, code: 'TSK-01', name: '런로그 항목', parent_id: null, actual_pct: 0, assignee_member_id: null, tags: ['agent'] },
      ],
      watchers: [
        { id: 'w1', user_id: 'u1', project_id: null, agent: 'hong/mbp/lead', host: 'mbp', slots: 3, busy: 1, until_label: '18:00', last_seen_at: ago(60_000) },
        { id: 'w2', user_id: 'u1', project_id: P2, agent: 'hong/mbp/poll', host: 'mbp', slots: null, busy: null, until_label: null, last_seen_at: ago(60_000) },
        { id: 'w3', user_id: 'u2', project_id: null, agent: 'kim/air/lead', host: 'air', slots: 2, busy: 0, until_label: null, last_seen_at: ago(71 * 60_000) },
      ],
    }), NOW)
    const byName = Object.fromEntries(m.floors.map(f => [f.name, f.watchers.map(w => w.agent)]))
    expect(byName['proj-a']).toEqual(['hong/mbp/lead'])
    expect(byName['proj-b']).toEqual(['hong/mbp/lead', 'hong/mbp/poll'])
    expect(m.counters.standby).toBe(2)
  })
  it('fetchedAt 은 nowMs 의 ISO', () => {
    expect(assembleSeatmap(rows(), NOW).fetchedAt).toBe(new Date(NOW).toISOString())
  })
  it('신호 시각을 둘 다 파싱 못하면(lastSignalMs=0) lastSignalAt 은 null 이다(끊김 56년 전 방지)', () => {
    const m = assembleSeatmap(rows({
      orders: [order({ updated_at: 'garbage', last_heartbeat_at: 'garbage' })],
    }), NOW)
    const s = m.floors[0].zones[0].seats[0]
    expect(s.state).toBe('OFFLINE')
    expect(s.lastSignalAt).toBeNull()
    expect(ageLabel(s.lastSignalAt, NOW)).toBe('—')
  })
})

describe('ageLabel', () => {
  it('초·분·시간 분·없음', () => {
    expect(ageLabel(ago(12_000), NOW)).toBe('12초 전')
    expect(ageLabel(ago(5 * 60_000), NOW)).toBe('5분 전')
    expect(ageLabel(ago(2 * 3600_000 + 3 * 60_000), NOW)).toBe('2시간 3분 전')
    expect(ageLabel(null, NOW)).toBe('—')
  })
})

describe('assembleSeatmap — 내 작업(scope=mine)', () => {
  const items = [
    { id: 'i1', project_id: P1, code: 'TSK-04-01', name: '내 담당', parent_id: 'z1', actual_pct: 0, assignee_member_id: 'm1', tags: ['agent'] },
    { id: 'i2', project_id: P1, code: 'TSK-04-02', name: '남 담당·내 에이전트', parent_id: 'z1', actual_pct: 10, assignee_member_id: 'm2', tags: ['agent'] },
    { id: 'i3', project_id: P1, code: 'TSK-04-03', name: '남 담당·남 에이전트', parent_id: 'z1', actual_pct: 10, assignee_member_id: 'm2', tags: ['agent'] },
    { id: 'i4', project_id: P1, code: 'TSK-04-04', name: '남 담당 완료', parent_id: 'z1', actual_pct: 100, assignee_member_id: 'm2', tags: ['agent'] },
  ]
  const orders = [
    order({ id: 'o1', wbs_item_id: 'i1', status: 'ready', claimed_by: null, claimed_by_user_id: null }),
    order({ id: 'o2', wbs_item_id: 'i2', claimed_by_user_id: 'u1' }),
    order({ id: 'o3', wbs_item_id: 'i3', claimed_by_user_id: 'u9' }),
    order({ id: 'o4', wbs_item_id: 'i4', status: 'approved', claimed_by_user_id: 'u9' }),
  ]
  it('담당자가 내 로스터 행이거나 내 계정이 잡은 주문만 남기고, 완료 수도 그 기준으로 센다', () => {
    const m = assembleSeatmap(rows({ items, orders }), NOW, { mine: { userId: 'u1', memberIds: new Set(['m1']) } })
    expect(m.scope).toBe('mine')
    const codes = m.floors.flatMap(f => f.zones.flatMap(z => z.seats.map(s => s.code)))
    expect(codes).toEqual(['TSK-04-01', 'TSK-04-02'])
    expect(m.floors[0].doneCount).toBe(0)
    expect(m.counters.offline + m.counters.active + m.counters.idle).toBe(2)
  })
  it('옵션이 없으면 전체(scope=all)', () => {
    const m = assembleSeatmap(rows({ items, orders }), NOW)
    expect(m.scope).toBe('all')
    expect(m.floors[0].seatCount).toBe(3)
    expect(m.floors[0].doneCount).toBe(1)
  })
  it('다른 계정의 팀장(감시자)은 층 watchers 와 standby 에서 빠진다', () => {
    const watchers = [
      { id: 'w1', user_id: 'u1', project_id: null, agent: 'me/mbp/lead', host: 'mbp', slots: 3, busy: 1, until_label: null, last_seen_at: ago(60_000) },
      { id: 'w2', user_id: 'u9', project_id: null, agent: 'other/air/lead', host: 'air', slots: 3, busy: 1, until_label: null, last_seen_at: ago(60_000) },
    ]
    const m = assembleSeatmap(rows({ items, orders, watchers }), NOW, { mine: { userId: 'u1', memberIds: new Set(['m1']) } })
    expect(m.floors[0].watchers.map(w => w.agent)).toEqual(['me/mbp/lead'])
    expect(m.counters.standby).toBe(1)
    const all = assembleSeatmap(rows({ items, orders, watchers }), NOW)
    expect(all.floors[0].watchers.map(w => w.agent)).toEqual(['me/mbp/lead', 'other/air/lead'])
    expect(all.counters.standby).toBe(2)
  })
  it('내 것이 하나도 없으면 층이 없다', () => {
    const m = assembleSeatmap(rows({ items, orders }), NOW, { mine: { userId: 'nobody', memberIds: new Set() } })
    expect(m.floors).toEqual([])
  })
})

describe('assembleSeatmap — 착수 대기 사유(waitReason)', () => {
  const ready = () => order({ status: 'ready', claimed_by: null, claimed_by_user_id: null, claimed_at: null, last_heartbeat_at: null, heartbeat_phase: null, heartbeat_agent: null })
  const w = (over: Partial<WatcherRow> = {}): WatcherRow => ({ id: 'w1', user_id: 'u1', project_id: null, agent: 'hong/mbp', host: null, slots: 2, busy: 0, until_label: null, last_seen_at: ago(60_000), ...over })
  const seatOf = (m: ReturnType<typeof assembleSeatmap>) => m.floors[0].zones[0].seats[0]
  /** 담당자(m1 = 계정 u1 — 감시자 w() 의 주인)가 지정된 위임 작업. 담당자가 없으면 사유가 '담당자 없음'으로 갈린다(아래 마지막 검사) */
  const ASSIGNED = { id: 'i1', project_id: P1, code: 'T', name: 'n', parent_id: 'z1', actual_pct: 0, assignee_member_id: 'm1', tags: ['agent'] }
  const MEMBERS = [{ id: 'm1', project_id: P1, user_id: 'u1', name: '홍길동' }]
  it('READY 가 아니면 null', () => {
    expect(seatOf(assembleSeatmap(rows(), NOW)).waitReason).toBeNull()
  })
  it('READY + 이 층을 보는 살아 있는 감시자 없음 → agent_off. TTL 지난 감시자와 다른 층만 보는 감시자는 세지 않는다', () => {
    const m = assembleSeatmap(rows({ orders: [ready()], items: [ASSIGNED], members: MEMBERS,
      watchers: [w({ last_seen_at: ago(71 * 60_000) }), w({ id: 'w2', project_id: P2 })] }), NOW)
    expect(seatOf(m).waitReason?.kind).toBe('agent_off')
  })
  it('READY + 감시자(project_id null) 있음 → pickup', () => {
    const m = assembleSeatmap(rows({ orders: [ready()], items: [ASSIGNED], members: MEMBERS, watchers: [w()] }), NOW)
    expect(seatOf(m).waitReason?.kind).toBe('pickup')
  })
  it('선행 대기(dependency)만 실루엣(waiting)으로 그리고, 다른 사유의 READY 는 빈 의자(empty)로 둔다', () => {
    const base = { orders: [ready()], items: [{ ...ASSIGNED, depends: ['M/T1'] }], members: MEMBERS, watchers: [w()] }
    const dep = assembleSeatmap(rows({ ...base, predecessors: [{ id: 'x', project_id: P1, external_ref: 'M/T1', code: 'X', name: 'x', stage: 'ip', order_approved: false }] }), NOW)
    expect(seatOf(dep).waitReason?.kind).toBe('dependency')
    expect(seatOf(dep).waitReason?.unmet).toMatchObject([{ itemId: 'x', ref: 'M/T1' }])
    expect(seatOf(dep).anim).toBe('waiting')
    const pick = assembleSeatmap(rows({ ...base, predecessors: [{ id: 'x', project_id: P1, external_ref: 'M/T1', code: 'X', name: 'x', stage: 'xx', order_approved: true }] }), NOW)
    expect(seatOf(pick).waitReason?.kind).toBe('pickup')
    expect(seatOf(pick).anim).toBe('empty')
  })
  it('화면에서 그은 선의 선행이 남았으면(manualUnmet) depends 가 없어도 dependency — 실루엣으로 그린다', () => {
    const m = assembleSeatmap(rows({
      orders: [ready()], watchers: [w()],
      items: [ASSIGNED], members: MEMBERS,
      manualUnmet: { i1: [{ ref: 'WP-2', itemId: 'p9', found: true, code: 'WP-2', name: '시스템 개발', stage: null }] },
    }), NOW)
    expect(seatOf(m).waitReason?.kind).toBe('dependency')
    expect(seatOf(m).waitReason?.unmet).toMatchObject([{ itemId: 'p9' }])
    expect(seatOf(m).anim).toBe('waiting')
  })
  it('선행은 같은 프로젝트의 external_ref 로만 맞춘다 — 다른 프로젝트의 같은 ref 는 무시(미충족 = dependency)', () => {
    const base = { orders: [ready()], items: [{ ...ASSIGNED, depends: ['M/T1'] }], members: MEMBERS, watchers: [w()] }
    const other = assembleSeatmap(rows({ ...base, predecessors: [{ id: 'x', project_id: P2, external_ref: 'M/T1', code: 'X', name: 'x', stage: 'xx', order_approved: true }] }), NOW)
    expect(seatOf(other).waitReason?.kind).toBe('dependency')
    expect(seatOf(other).waitReason?.unmet).toEqual([{ ref: 'M/T1', found: false }])
    expect(seatOf(other).waitReason?.text).toContain('M/T1(프로젝트에 없는 항목)')
    const same = assembleSeatmap(rows({ ...base, predecessors: [{ id: 'x', project_id: P1, external_ref: 'M/T1', code: 'X', name: 'x', stage: 'xx', order_approved: false }] }), NOW)
    expect(seatOf(same).waitReason?.kind).toBe('pickup')
  })
  // 감시 루프는 자기 담당 작업만 조회한다 — 담당자 없는 위임 작업은 켜진 에이전트가 있어도 아무도 집지 않는다(점검 보고 4.1-①)
  it('담당자 없는 위임 좌석은 감시자가 있어도 없어도 담당자 없음 — "곧 집어갑니다" 라고 말하지 않는다', () => {
    const items = [{ id: 'i1', project_id: P1, code: 'T', name: 'n', parent_id: 'z1', actual_pct: 0, assignee_member_id: null, tags: ['agent'] }]
    const on = assembleSeatmap(rows({ orders: [ready()], items, watchers: [w()] }), NOW)
    expect(seatOf(on).waitReason).toMatchObject({ kind: 'unassigned', label: '담당자 없음' })
    expect(seatOf(on).anim).toBe('empty')
    const off = assembleSeatmap(rows({ orders: [ready()], items, watchers: [] }), NOW)
    expect(seatOf(off).waitReason?.kind).toBe('unassigned')
  })
  it('담당자 항목은 담당자 로스터 행의 user_id 감시자만 자격 — 없으면 agent_off 에 담당자 이름, 로스터 행이 없으면 계정 미연결 취급', () => {
    const items = [{ id: 'i1', project_id: P1, code: 'T', name: 'n', parent_id: 'z1', actual_pct: 0, assignee_member_id: 'm1', tags: ['agent'] }]
    const off = assembleSeatmap(rows({ orders: [ready()], items, members: [{ id: 'm1', project_id: P1, user_id: 'u7', name: '홍길동' }], watchers: [w()] }), NOW)
    expect(off.floors[0].zones[0].seats[0].waitReason).toMatchObject({ kind: 'agent_off' })
    expect(seatOf(off).waitReason?.text).toContain('담당자 홍길동')
    const on = assembleSeatmap(rows({ orders: [ready()], items, members: [{ id: 'm1', project_id: P1, user_id: 'u1', name: '홍길동' }], watchers: [w()] }), NOW)
    expect(seatOf(on).waitReason?.kind).toBe('pickup')
    const missing = assembleSeatmap(rows({ orders: [ready()], items, members: [], watchers: [w()] }), NOW)
    expect(seatOf(missing).waitReason?.text).toContain('(로스터에 없음)')
    expect(seatOf(missing).waitReason?.text).toContain('계정이 로스터에 연결돼 있지 않아')
  })
})

describe('재개 요청 표식(0099) — 멈춘 좌석에서 사람이 누른 흔적', () => {
  const stale = (over: Partial<OrderRow> = {}) =>
    order({ last_heartbeat_at: ago(STALE_MS + 1), updated_at: ago(STALE_MS + 1), ...over })

  it('점유 중인 주문의 요청은 좌석에 그대로 실린다', () => {
    const m = assembleSeatmap(rows({
      orders: [stale({ resume_requested_at: ago(30_000), resume_requested_host: 'agent-host-1' })],
    }), NOW)
    const s = m.floors[0].zones[0].seats[0]
    expect(s.state).toBe('STALE')
    expect(s.resumeRequestedAt).toBe(ago(30_000))
    expect(s.resumeRequestedHost).toBe('agent-host-1')
  })
  it('확인 필요 밴드가 요청이 걸린 사실을 함께 말한다 — 같은 버튼을 다시 누르지 않도록', () => {
    const m = assembleSeatmap(rows({
      orders: [stale({ resume_requested_at: ago(30_000), resume_requested_host: 'agent-host-1' })],
    }), NOW)
    expect(m.attention[0].why).toContain('무응답')
    expect(m.attention[0].why).toContain('재개 요청됨')
  })
  it('요청이 없으면 밴드 문구는 종전 그대로다', () => {
    const m = assembleSeatmap(rows({ orders: [stale()] }), NOW)
    expect(m.attention[0].why).toBe(`무응답 ${ageLabel(ago(STALE_MS + 1), NOW)}`)
  })
  it('점유를 떠난 주문의 옛 요청은 화면에 남지 않는다', () => {
    const m = assembleSeatmap(rows({
      orders: [order({ status: 'approved', resume_requested_at: ago(30_000), resume_requested_host: 'agent-host-1' })],
    }), NOW)
    const s = m.floors[0].zones[0].seats[0]
    expect(s.state).toBe('DONE')
    expect(s.resumeRequestedAt).toBeNull()
    expect(s.resumeRequestedHost).toBeNull()
  })
})

describe('seatmapChannelProjectIds — 스튜디오가 들어야 할 실시간 채널', () => {
  it('프로젝트 스튜디오는 그 프로젝트 하나다', () => {
    expect(seatmapChannelProjectIds({ floors: [] }, 'px')).toEqual(['px'])
  })
  it('전체 스튜디오는 지금 그린 층들이며, 순서가 바뀌어도 같은 목록이다(재구독 방지)', () => {
    const a = seatmapChannelProjectIds({ floors: [{ id: P2 }, { id: P1 }] as never })
    const b = seatmapChannelProjectIds({ floors: [{ id: P1 }, { id: P2 }] as never })
    expect(a).toEqual([P1, P2])
    expect(b).toEqual(a)
  })
})

describe('assembleSeatmap — 명찰 모델(0100)', () => {
  const seat0 = (over: Partial<OrderRow>, itemModel: string | null = 'opus') =>
    assembleSeatmap(rows({ orders: [order(over)], items: [{ id: 'i1', project_id: P1, code: 'T', name: 'n', parent_id: 'z1', actual_pct: 0, assignee_member_id: null, tags: ['agent'], model: itemModel }] }), NOW)
      .floors[0].zones[0].seats[0]
  it('살아 있는 heartbeat 의 실행 모델이 지정 모델보다 먼저다 — 같은 팀원도 Phase 마다 바뀐다', () => {
    expect(seat0({ heartbeat_model: 'haiku', heartbeat_phase: 'verify' })).toMatchObject({ model: 'haiku', modelSource: 'run' })
  })
  it('실행 모델이 없으면 WBS 지정 모델, 둘 다 없으면 null', () => {
    expect(seat0({ heartbeat_model: null })).toMatchObject({ model: 'opus', modelSource: 'plan' })
    expect(seat0({ heartbeat_model: null }, null)).toMatchObject({ model: null, modelSource: null })
  })
  it('재위임으로 heartbeat 가 비워진 행(last_heartbeat_at null)의 옛 실행 모델은 쓰지 않는다', () => {
    expect(seat0({ heartbeat_model: 'haiku', last_heartbeat_at: null })).toMatchObject({ model: 'opus', modelSource: 'plan' })
  })
})

describe('assembleSeatmap — 보고 말풍선 재료(2026-09-18)', () => {
  const item = { id: 'i1', project_id: P1, code: 'T', name: 'n', parent_id: 'z1', actual_pct: 0, assignee_member_id: null, tags: ['agent'] }
  const seat0 = (over: Partial<OrderRow>, reports: Array<{ kind: 'progress' | 'completion'; summary: string; created_at: string }>) =>
    assembleSeatmap({ ...rows({ orders: [order(over)], items: [item] }), reports: reports.map(r => ({ work_order_id: order(over).id, ...r })) }, NOW)
      .floors[0].zones[0].seats[0]
  it('주문별 가장 늦은 보고를 싣는다', () => {
    const s = seat0({}, [
      { kind: 'progress', summary: '옛 보고', created_at: new Date(NOW - 600_000).toISOString() },
      { kind: 'progress', summary: ' 새 보고 ', created_at: new Date(NOW - 60_000).toISOString() },
    ])
    expect(s.lastReport).toMatchObject({ kind: 'progress', summary: '새 보고' })
  })
  it('점유·보고 중이 아닌 주문(승인 등)의 옛 보고는 싣지 않는다', () => {
    expect(seat0({ status: 'approved' }, [{ kind: 'completion', summary: 'x', created_at: new Date(NOW).toISOString() }]).lastReport).toBeNull()
  })
})

describe('assembleSeatmap — 내 에이전트·다른 계정 구분(2026-09-19)', () => {
  const U1 = 'u1', U2 = 'u2'
  const viewer = (userId: string) => ({ userId, memberIds: new Set<string>(), adminProjectIds: new Set<string>() })
  const seatOf = (m: ReturnType<typeof assembleSeatmap>) => m.floors[0].zones[0].seats[0]
  const w = (over: Partial<WatcherRow>): WatcherRow => ({
    id: 'w', user_id: U1, project_id: null, agent: 'hong/mbp/lead', host: 'mbp', slots: 2, busy: 0, until_label: null, last_seen_at: ago(1000), ...over,
  })

  it('전체 범위에서도 주문의 claimed_by_user_id 가 보는 사람이면 agentMine 이고 소유자 이름은 싣지 않는다', () => {
    const s = seatOf(assembleSeatmap(rows({ members: [{ id: 'm9', project_id: P1, user_id: U1, name: '나' }] }), NOW, { viewer: viewer(U1) }))
    expect(s.agentMine).toBe(true)
    expect(s.agentOwnerName).toBeNull()
  })
  it('다른 계정이 잡은 주문은 agentMine=false, 소유자 이름은 같은 층 로스터에서 먼저 찾는다', () => {
    const s = seatOf(assembleSeatmap(rows({
      orders: [order({ claimed_by_user_id: U2 })],
      members: [
        { id: 'mx', project_id: P2, user_id: U2, name: '홍길동(다른 층)' },
        { id: 'm2', project_id: P1, user_id: U2, name: '홍길동' },
      ],
    }), NOW, { viewer: viewer(U1) }))
    expect(s.agentMine).toBe(false)
    expect(s.agentOwnerName).toBe('홍길동')
  })
  it('같은 층에 없으면 다른 층 로스터 이름, 어디에도 없으면 null', () => {
    const other = seatOf(assembleSeatmap(rows({
      orders: [order({ claimed_by_user_id: U2 })],
      members: [{ id: 'mx', project_id: P2, user_id: U2, name: '홍길동' }],
    }), NOW, { viewer: viewer(U1) }))
    expect(other.agentOwnerName).toBe('홍길동')
    const none = seatOf(assembleSeatmap(rows({ orders: [order({ claimed_by_user_id: U2 })] }), NOW, { viewer: viewer(U1) }))
    expect(none.agentMine).toBe(false)
    expect(none.agentOwnerName).toBeNull()
  })
  it('레거시 주문(claimed_by_user_id null)은 mine=false·이름 null — 보는 사람 재료가 없어도 false(fail-closed)', () => {
    const legacy = seatOf(assembleSeatmap(rows({ orders: [order({ claimed_by_user_id: null })] }), NOW, { viewer: viewer(U1) }))
    expect(legacy.agentMine).toBe(false)
    expect(legacy.agentOwnerName).toBeNull()
    const noViewer = seatOf(assembleSeatmap(rows(), NOW))
    expect(noViewer.agentMine).toBe(false)
  })
  it('내 작업 범위에서도 담당자가 나지만 남의 에이전트가 잡은 주문은 agentMine=false', () => {
    const m = assembleSeatmap(rows({
      orders: [order({ claimed_by_user_id: U2 })],
      members: [{ id: 'm1', project_id: P1, user_id: U1, name: '나' }, { id: 'm2', project_id: P1, user_id: U2, name: '홍길동' }],
    }), NOW, { mine: { userId: U1, memberIds: new Set(['m1']) }, viewer: { ...viewer(U1), memberIds: new Set(['m1']) } })
    expect(seatOf(m).agentMine).toBe(false)
    expect(seatOf(m).agentOwnerName).toBe('홍길동')
  })
  it('팀장(감시자)도 user_id 로 mine 을 가리고 다른 계정이면 소유자 이름을 붙인다', () => {
    const m = assembleSeatmap(rows({
      watchers: [w({ id: 'a', user_id: U1, agent: 'me/mbp/lead' }), w({ id: 'b', user_id: U2, agent: 'hong/win/lead' }), w({ id: 'c', user_id: 'u3', agent: 'kim/lx/lead' })],
      members: [{ id: 'm2', project_id: P1, user_id: U2, name: '홍길동' }],
    }), NOW, { viewer: viewer(U1) })
    const byAgent = Object.fromEntries(m.floors[0].watchers.map(x => [x.agent, x]))
    expect(byAgent['me/mbp/lead']).toMatchObject({ mine: true, ownerName: null })
    expect(byAgent['hong/win/lead']).toMatchObject({ mine: false, ownerName: '홍길동' })
    expect(byAgent['kim/lx/lead']).toMatchObject({ mine: false, ownerName: null })
  })
})

describe('canApproveCompletion — 완료 승인 자격(서버 requireCompletionApprover 와 같은 축)', () => {
  const base = { isAdmin: false, subtreeManager: true, assigneeMine: false, claimedByMe: false }
  it('관리자는 늘 true — 자기 담당·자기 착수여도(관리자 자기 승인 금지는 비목표)', () => {
    for (const subtreeManager of [true, false]) for (const assigneeMine of [true, false]) for (const claimedByMe of [true, false]) {
      expect(canApproveCompletion({ isAdmin: true, subtreeManager, assigneeMine, claimedByMe })).toBe(true)
    }
  })
  it('비관리자는 서브트리 관리자 ∧ ¬담당 ∧ ¬claim 일 때만 true', () => {
    expect(canApproveCompletion(base)).toBe(true)
    expect(canApproveCompletion({ ...base, subtreeManager: false })).toBe(false)
    expect(canApproveCompletion({ ...base, assigneeMine: true })).toBe(false)
    expect(canApproveCompletion({ ...base, claimedByMe: true })).toBe(false)
    expect(canApproveCompletion({ ...base, assigneeMine: true, claimedByMe: true })).toBe(false)
  })
})

describe('assembleSeatmap — 승인 어포던스(canApprove, AUTH-07a)', () => {
  const seatOf = (m: ReturnType<typeof assembleSeatmap>) => m.floors[0].zones[0].seats[0]
  const viewer = (over: { adminProjectIds?: string[] } = {}) => ({
    userId: 'u1', memberIds: new Set(['m1']), adminProjectIds: new Set(over.adminProjectIds ?? []),
  })
  /** 구역 부모 z1 의 담당자가 m1(= 보는 사람) → 보는 사람은 i1 의 서브트리 관리자다. */
  const managed = (leafAssignee: string | null, claimedBy: string | null): SeatmapRows => rows({
    orders: [order({ status: 'reported', claimed_by_user_id: claimedBy })],
    items: [{ id: 'i1', project_id: P1, code: 'TSK-04-02', name: '주문 상세', parent_id: 'z1', actual_pct: 100, assignee_member_id: leafAssignee, tags: ['agent'] }],
    parents: [{ id: 'z1', project_id: P1, code: 'WP-04', name: '주문 관리', parent_id: null, actual_pct: null, assignee_member_id: 'm1', tags: null }],
  })

  it('부모·리프 담당자가 같은 뷰어면 canManage 는 true 지만 canApprove 는 false', () => {
    const s = seatOf(assembleSeatmap(managed('m1', 'u2'), NOW, { viewer: viewer() }))
    expect(s).toMatchObject({ canManage: true, assigneeMine: true, canApprove: false })
  })
  it('뷰어 계정이 claim 한 주문도 canApprove:false', () => {
    const s = seatOf(assembleSeatmap(managed(null, 'u1'), NOW, { viewer: viewer() }))
    expect(s).toMatchObject({ canManage: true, assigneeMine: false, canApprove: false })
  })
  it('남이 claim 한 미배정 리프는 서브트리 관리자가 승인할 수 있다', () => {
    expect(seatOf(assembleSeatmap(managed(null, 'u2'), NOW, { viewer: viewer() })).canApprove).toBe(true)
  })
  it('관리자 좌석은 자기 담당·자기 착수여도 canApprove:true', () => {
    expect(seatOf(assembleSeatmap(managed('m1', 'u1'), NOW, { viewer: viewer({ adminProjectIds: [P1] }) })).canApprove).toBe(true)
  })
  it('보는 사람 재료가 없으면 false(fail-closed)', () => {
    expect(seatOf(assembleSeatmap(managed(null, 'u2'), NOW)).canApprove).toBe(false)
  })
})

describe('assembleSeatmap — 최신 completion 보고의 동률(H1 Task 11 M4)', () => {
  const R_LO = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', R_HI = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2'
  const review = (id: string) => ({ id, work_order_id: order({}).id, review_action: null, review_note: null, created_at: ago(5000) })
  it('created_at 이 같으면 id 가 큰 쪽이 최신이다 — 입력 순서와 무관하게 서버(created_at desc, id desc)와 같은 보고', () => {
    for (const reviews of [[review(R_LO), review(R_HI)], [review(R_HI), review(R_LO)]]) {
      const m = assembleSeatmap(rows({ orders: [order({ status: 'reported' })], reviews }), NOW)
      expect(m.floors[0].zones[0].seats[0].reportId).toBe(R_HI)
    }
  })
})

describe('isLaterReport — µs 정밀도(DB timestamptz 와 같은 해상도)', () => {
  const R_LO = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', R_HI = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2'
  // 같은 ms(.123) 안에서 µs 순서(R_LO 가 늦다)가 id 순서(R_HI 가 크다)와 반대다 — Date.parse 는 둘을 같게 본다.
  const later = { id: R_LO, created_at: '2026-09-14T08:59:55.123999+00:00' }
  const earlier = { id: R_HI, created_at: '2026-09-14T08:59:55.123456+00:00' }
  it('같은 ms 안에서도 µs 가 늦은 쪽이 최신 — id 보조 정렬보다 먼저 본다', () => {
    expect(isLaterReport(later, earlier)).toBe(true)
    expect(isLaterReport(earlier, later)).toBe(false)
  })
  it('자릿수가 달라도(끝 0 생략·소수부 없음·Z 표기) µs 로 맞춰 비교한다', () => {
    expect(isLaterReport({ id: R_LO, created_at: '2026-09-14T08:59:55.1235+00:00' }, { id: R_HI, created_at: '2026-09-14T08:59:55.123456+00:00' })).toBe(true)
    expect(isLaterReport({ id: R_LO, created_at: '2026-09-14T08:59:55.000001Z' }, { id: R_HI, created_at: '2026-09-14T08:59:55+00:00' })).toBe(true)
    expect(isLaterReport({ id: R_HI, created_at: '2026-09-14T08:59:55.5Z' }, { id: R_LO, created_at: '2026-09-14T08:59:55.500000+00:00' })).toBe(true) // 정확한 동률 → id
  })
  it('좌석은 µs 가 늦은 보고를 "본 보고"로 싣는다 — 서버(created_at desc)와 같은 행', () => {
    for (const pair of [[later, earlier], [earlier, later]]) {
      const reviews = pair.map(r => ({ ...r, work_order_id: order({}).id, review_action: null, review_note: null }))
      const m = assembleSeatmap(rows({ orders: [order({ status: 'reported' })], reviews }), NOW)
      expect(m.floors[0].zones[0].seats[0].reportId).toBe(R_LO)
    }
  })
  it('승인 완료(DONE) 좌석은 말풍선(lastReport)은 비우되 브리핑용 완료 요약(completionSummary)과 선행 수(dependsCount)는 유지한다', () => {
    const m = assembleSeatmap(rows({
      orders: [order({ status: 'approved' })],
      items: [{ id: 'i1', project_id: P1, code: 'TSK-01', name: '통합', parent_id: null, actual_pct: 100, assignee_member_id: null, tags: ['agent'], depends: ['a/1', 'a/2'] }],
      reviews: [{ id: R_LO, work_order_id: order({}).id, review_action: 'approve', review_note: null, summary: '  완료 요약  ', created_at: '2026-09-14T08:59:55Z' }],
    }), NOW)
    const seat = m.floors[0].zones[0].seats[0]
    expect(seat.lastReport).toBeNull()
    expect(seat.completionSummary).toBe('완료 요약')
    expect(seat.dependsCount).toBe(2)
  })
})
