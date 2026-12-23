// tests/domain/agent-hub.test.ts
import { describe, expect, it } from 'vitest'
import { OFFLINE_MS, STALE_MS } from '@/lib/domain/seatState'
import type { OrderRow, WatcherRow } from '@/lib/domain/seatmap'
import { assembleAgentHub, type AgentHubRows, type HubItemRow } from '@/lib/domain/agentHub'

const NOW = Date.parse('2026-09-14T09:00:00Z')
const ago = (ms: number) => new Date(NOW - ms).toISOString()
const P1 = 'p1'
const item = (over: Partial<HubItemRow>): HubItemRow => ({
  id: 'i1', project_id: P1, parent_id: null, code: 'WP-01', name: '루트', sort_order: 0, milestone: false,
  dev_workflow: false, tags: null, assignee_member_id: null, agent_prompt: null, actual_pct: null, stage: null, external_ref: null, depends: null, ...over,
})
const order = (over: Partial<OrderRow>): OrderRow => ({
  id: '11111111-aaaa-4aaa-8aaa-000000000001', project_id: P1, wbs_item_id: 'i1', status: 'claimed',
  claimed_by: 'claude-mbp', claimed_by_user_id: 'u1', claimed_at: ago(3600_000), created_at: ago(7200_000),
  updated_at: ago(60_000), last_heartbeat_at: ago(1000), heartbeat_phase: 'build', heartbeat_agent: 'hong/mbp/w1',
  heartbeat_note: null, ...over,
})
const VIEWER = { userId: 'u1', isAdmin: false }
const rows = (over: Partial<AgentHubRows> = {}): AgentHubRows => ({
  project: { id: P1, name: 'proj-a' }, agentProject: { enabled: true },
  items: [
    item({ id: 'root', code: 'SYS-OP', name: '조업', sort_order: 1 }),
    item({ id: 'b', parent_id: 'root', code: 'SUB-B', name: '둘째', sort_order: 2 }),
    item({ id: 'a', parent_id: 'root', code: 'SUB-A', name: '첫째', sort_order: 1 }),
    item({ id: 'a1', parent_id: 'a', code: 'TSK-A-01', name: '리프1', sort_order: 1, dev_workflow: true, tags: ['agent'], assignee_member_id: 'm1' }),
    item({ id: 'a2', parent_id: 'a', code: 'TSK-A-02', name: '리프2', sort_order: 2, dev_workflow: true, assignee_member_id: 'm9' }),
    item({ id: 'ms', parent_id: 'b', code: 'MS-1', name: '마일스톤', sort_order: 1, milestone: true }),
    item({ id: 'orphan', parent_id: 'ghost', code: 'TSK-X', name: '고아', sort_order: 0 }),
  ],
  orders: [order({ wbs_item_id: 'a1' })],
  reports: [], watchers: [], approvedItemIds: [],
  members: [
    { id: 'm1', name: '홍길동1', user_id: 'u1', active: true },
    { id: 'm9', name: '남', user_id: 'u9', active: true },
  ],
  ...over,
})

describe('assembleAgentHub — 트리·행', () => {
  it('전위 순서(부모→자식), 형제는 sort_order 오름차순, 고아는 루트 뒤', () => {
    const hub = assembleAgentHub(rows(), NOW, VIEWER)
    expect(hub.rows.map(r => r.code)).toEqual(['SYS-OP', 'SUB-A', 'TSK-A-01', 'TSK-A-02', 'SUB-B', 'MS-1', 'TSK-X'])
    expect(hub.rows.map(r => r.depth)).toEqual([0, 1, 2, 2, 1, 2, 0])
    expect(hub.rows.find(r => r.code === 'SUB-A')!.isLeaf).toBe(false)
    expect(hub.rows.find(r => r.code === 'TSK-A-01')!.isLeaf).toBe(true)
  })
  it('sort_order 가 같으면 code 사전순', () => {
    const hub = assembleAgentHub(rows({ items: [item({ id: 'x', code: 'B' }), item({ id: 'y', code: 'A' })] }), NOW, VIEWER)
    expect(hub.rows.map(r => r.code)).toEqual(['A', 'B'])
  })
  it('행은 정렬값과 완료 여부를 싣는다 — 완료는 잎의 실적 원시값 100% 이상만(묶음은 하위로 판정하므로 늘 false)', () => {
    const hub = assembleAgentHub(rows({ items: [
      item({ id: 'p', code: 'P', sort_order: 3, actual_pct: 100 }),
      item({ id: 'a', parent_id: 'p', code: 'A', sort_order: 1, actual_pct: 100 }),
      item({ id: 'b', parent_id: 'p', code: 'B', sort_order: 2, actual_pct: 99.96 }),
      item({ id: 'c', parent_id: 'p', code: 'C', sort_order: 4, actual_pct: null }),
    ] }), NOW, VIEWER)
    expect(hub.rows.map(r => [r.itemId, r.sortOrder, r.done])).toEqual([['p', 3, false], ['a', 1, true], ['b', 2, false], ['c', 4, false]])
  })
  it('canToggle = 리프 && 마일스톤 아님 && (관리자 || 담당자 본인) — 본인은 people.user_id 로 판정', () => {
    const hub = assembleAgentHub(rows(), NOW, VIEWER)
    const by = (c: string) => hub.rows.find(r => r.code === c)!
    expect(by('TSK-A-01').assigneeMine).toBe(true)
    expect(by('TSK-A-01').canToggle).toBe(true)
    expect(by('TSK-A-02').assigneeMine).toBe(false)
    expect(by('TSK-A-02').canToggle).toBe(false)
    expect(by('MS-1').canToggle).toBe(false)
    expect(by('SUB-A').canToggle).toBe(false)
    expect(by('TSK-A-01').assigneeName).toBe('홍길동1')
    const admin = assembleAgentHub(rows(), NOW, { ...VIEWER, isAdmin: true })
    expect(admin.rows.find(r => r.code === 'TSK-A-02')!.canToggle).toBe(true)
    expect(admin.viewer.isAdmin).toBe(true)
    expect(hub.viewer.memberIds).toEqual(['m1'])
  })
  it('다른 뷰어는 자기 user_id 의 명단 행만 본인이다', () => {
    const hub = assembleAgentHub(rows(), NOW, { userId: 'u9', isAdmin: false })
    expect(hub.rows.find(r => r.code === 'TSK-A-02')!.assigneeMine).toBe(true)
    expect(hub.rows.find(r => r.code === 'TSK-A-01')!.assigneeMine).toBe(false)
  })
  it('비활성 명단 행(명단 행·인물 중 하나라도 비활성)은 user_id 가 같아도 본인이 아니다 — 이름은 그대로', () => {
    const hub = assembleAgentHub(rows({ members: [
      { id: 'm1', name: '홍길동1', user_id: 'u1', active: false },
      { id: 'm9', name: '남', user_id: 'u9', active: true },
    ] }), NOW, VIEWER)
    const a1 = hub.rows.find(r => r.code === 'TSK-A-01')!
    expect(a1.assigneeMine).toBe(false)
    expect(a1.canToggle).toBe(false)
    expect(a1.assigneeName).toBe('홍길동1')
    expect(hub.viewer.memberIds).toEqual([])
  })
})

describe('assembleAgentHub — 주문 상태', () => {
  const by = (hub: ReturnType<typeof assembleAgentHub>, c: string) => hub.rows.find(r => r.code === c)!
  it('claimed + 신호 5분 이내 → ACTIVE, 에이전트·마지막 신호', () => {
    const r = by(assembleAgentHub(rows(), NOW, VIEWER), 'TSK-A-01')
    expect(r.order?.state).toBe('ACTIVE')
    expect(r.order?.agent).toBe('hong/mbp/w1')
    expect(r.order?.lastSignalAt).toBe(ago(1000))
    expect(r.delegated).toBe(true)
  })
  it('무응답 5분·30분, blocked, reported, ready, approved 7일 이내', () => {
    const mk = (o: Partial<OrderRow>) => by(assembleAgentHub(rows({ orders: [order({ wbs_item_id: 'a1', ...o })] }), NOW, VIEWER), 'TSK-A-01').order
    expect(mk({ last_heartbeat_at: ago(STALE_MS + 1), updated_at: ago(STALE_MS + 1) })?.state).toBe('STALE')
    expect(mk({ last_heartbeat_at: ago(OFFLINE_MS + 1), updated_at: ago(OFFLINE_MS + 1) })?.state).toBe('OFFLINE')
    expect(mk({ heartbeat_phase: 'blocked' })?.state).toBe('BLOCKED')
    expect(mk({ status: 'reported' })?.state).toBe('WAIT')
    expect(mk({ status: 'ready', claimed_by: null, last_heartbeat_at: null })?.state).toBe('READY')
    expect(mk({ status: 'ready', claimed_by: null, last_heartbeat_at: null })?.lastSignalAt).toBeNull()
    expect(mk({ status: 'approved' })?.state).toBe('DONE')
  })
  it('마지막 completion 보고가 reject 면 claimed 는 REJECTED', () => {
    const hub = assembleAgentHub(rows({ reports: [{ id: 'rep-1', work_order_id: '11111111-aaaa-4aaa-8aaa-000000000001', percent: 40, summary: '1차', links: [], agent: 'hong/mbp/w1', review_action: 'reject', review_note: '다시', created_at: ago(30_000) }] }), NOW, VIEWER)
    expect(by(hub, 'TSK-A-01').order?.state).toBe('REJECTED')
  })
  it('살아 있는 주문이 둘이면 updated_at 최신, 주문 없는 리프는 order null', () => {
    const hub = assembleAgentHub(rows({ orders: [
      order({ id: '11111111-aaaa-4aaa-8aaa-000000000001', wbs_item_id: 'a1', updated_at: ago(600_000), status: 'ready', claimed_by: null }),
      order({ id: '11111111-aaaa-4aaa-8aaa-000000000002', wbs_item_id: 'a1', updated_at: ago(10_000) }),
    ] }), NOW, VIEWER)
    expect(by(hub, 'TSK-A-01').order?.id).toBe('11111111-aaaa-4aaa-8aaa-000000000002')
    expect(by(hub, 'TSK-A-02').order).toBeNull()
  })
})

describe('assembleAgentHub — 카운터·큐·상태', () => {
  it('counters: delegated(agent 태그 리프)·ready·working·waiting·stuck', () => {
    const hub = assembleAgentHub(rows({ orders: [
      order({ id: '11111111-aaaa-4aaa-8aaa-000000000001', wbs_item_id: 'a1' }),
      order({ id: '11111111-aaaa-4aaa-8aaa-000000000002', wbs_item_id: 'a2', status: 'reported' }),
    ] }), NOW, VIEWER)
    expect(hub.counters).toEqual({ delegated: 1, ready: 0, working: 1, waiting: 1, stuck: 0 })
  })
  it('queue: reported 주문마다 최신 completion 보고 1건, 오래된 것 먼저, 보고 없으면 빈 요약', () => {
    const o1 = '11111111-aaaa-4aaa-8aaa-000000000001', o2 = '11111111-aaaa-4aaa-8aaa-000000000002'
    const hub = assembleAgentHub(rows({
      orders: [order({ id: o1, wbs_item_id: 'a1', status: 'reported', updated_at: ago(1000) }), order({ id: o2, wbs_item_id: 'a2', status: 'reported', updated_at: ago(5000) })],
      reports: [
        { id: 'rep-old', work_order_id: o1, percent: 90, summary: '옛', links: [], agent: 'x', review_action: null, review_note: null, created_at: ago(9000) },
        { id: 'rep-new', work_order_id: o1, percent: 100, summary: '최신', links: [{ url: 'https://x' }], agent: 'x', review_action: null, review_note: null, created_at: ago(2000) },
      ],
    }), NOW, VIEWER)
    expect(hub.queue.map(q => q.orderId)).toEqual([o2, o1])
    expect(hub.queue[1]).toMatchObject({ code: 'TSK-A-01', summary: '최신', percent: 100, agent: 'x', reportedAt: ago(2000) })
    expect(hub.queue[0]).toMatchObject({ code: 'TSK-A-02', summary: '', percent: 0 })
    // 카드가 보여 준 보고 id — 승인·반려가 expectedReportId 로 싣는다. 보고가 없으면 null(H1 Task 11).
    expect(hub.queue[1].reportId).toBe('rep-new')
    expect(hub.queue[0].reportId).toBeNull()
    // 표의 행 주문도 같은 보고를 가리킨다 — 표에서 누른 승인·반려도 같은 대조를 받는다.
    const row = (c: string) => hub.rows.find(r => r.code === c)!
    expect(row('TSK-A-01').order?.reportId).toBe('rep-new')
    expect(row('TSK-A-02').order?.reportId).toBeNull()
    // assigneeMine — a1 담당(m1)이 뷰어(이메일 일치)라 true, a2 담당(m9)은 남이라 false. 카드의 반려 버튼 노출 축(§11).
    expect(hub.queue[1].assigneeMine).toBe(true)
    expect(hub.queue[0].assigneeMine).toBe(false)
  })
  // 2026-12-23 점검 4.2-① — 승인 단계가 둘 이상이면 RPC 가 단계 없는 승인을 거부한다. 표의 승인 버튼도 대기 단계를 실어야 한다.
  it('결재 대기 행의 주문은 대기 승인 단계(approvalStep)를 싣는다 — 재료가 없거나 결재 대기가 아니면 없다', () => {
    const step = { step: 'qa', index: 1, total: 2, approver: 'admin' as const, label: 'QA', approvedBy: [], distinct: false }
    const reported = rows({ orders: [order({ wbs_item_id: 'a1', status: 'reported' })], queueApprovals: { a1: step } })
    const hub = assembleAgentHub(reported, NOW, VIEWER)
    expect(hub.rows.find(r => r.code === 'TSK-A-01')!.order?.approvalStep).toBe('qa')
    expect(hub.queue[0].approval?.step).toBe('qa') // 승인 대기 카드와 같은 단계
    expect(assembleAgentHub(rows({ orders: [order({ wbs_item_id: 'a1', status: 'reported' })] }), NOW, VIEWER).rows.find(r => r.code === 'TSK-A-01')!.order)
      .not.toHaveProperty('approvalStep')
    expect(assembleAgentHub(rows({ queueApprovals: { a1: step } }), NOW, VIEWER).rows.find(r => r.code === 'TSK-A-01')!.order)
      .not.toHaveProperty('approvalStep') // claimed 주문 — 승인 대상이 아니다
  })
  it('registered·enabled·projectName·fetchedAt', () => {
    const on = assembleAgentHub(rows(), NOW, VIEWER)
    expect(on).toMatchObject({ registered: true, enabled: true, projectId: P1, projectName: 'proj-a', fetchedAt: new Date(NOW).toISOString() })
    const off = assembleAgentHub(rows({ agentProject: null, project: null }), NOW, VIEWER)
    expect(off).toMatchObject({ registered: false, enabled: false, projectName: '' })
  })
})

describe('assembleAgentHub — 감시자', () => {
  const w: WatcherRow = { id: 'w1', user_id: 'u1', project_id: P1, agent: 'hong/mbp', host: 'mbp', slots: 2, busy: 1, until_label: '18:00', last_seen_at: ago(60_000) }
  it('위임 주문이 0 이어도 이 프로젝트 감시자는 보이고, 결과에 floor 필드가 없다', () => {
    const noOrders = assembleAgentHub(rows({ orders: [], watchers: [w] }), NOW, VIEWER)
    expect(noOrders.watchers.map(x => x.agent)).toEqual(['hong/mbp'])
    expect('floor' in noOrders).toBe(false)
    const withOrders = assembleAgentHub(rows({ watchers: [w] }), NOW, VIEWER)
    expect(withOrders.watchers.map(x => x.agent)).toEqual(['hong/mbp'])
  })
  it('다른 프로젝트 감시자·70분 지난 감시자는 빠지고, 전역(project_id null)은 보인다', () => {
    const hub = assembleAgentHub(rows({ orders: [], watchers: [
      { ...w, id: 'w2', agent: 'other', project_id: 'p2' },
      { ...w, id: 'w3', agent: 'old', last_seen_at: ago(71 * 60_000) },
      { ...w, id: 'w4', agent: 'global', project_id: null },
    ] }), NOW, VIEWER)
    expect(hub.watchers.map(x => x.agent)).toEqual(['global'])
  })
})

describe('assembleAgentHub — 착수 대기 사유(waitReason)', () => {
  const ready = () => order({ wbs_item_id: 'a1', status: 'ready', claimed_by: null, claimed_by_user_id: null, claimed_at: null, last_heartbeat_at: null, heartbeat_phase: null, heartbeat_agent: null })
  const withDep = (over: Partial<AgentHubRows> = {}) => rows({
    items: [
      item({ id: 'a', code: 'SUB-A', name: '첫째', sort_order: 1 }),
      item({ id: 'a1', parent_id: 'a', code: 'TSK-A-01', name: '리프1', sort_order: 1, dev_workflow: true, tags: ['agent'], depends: ['M/T0', 'M/T9'] }),
      item({ id: 'a0', parent_id: 'a', code: 'TSK-A-00', name: '선행', sort_order: 0, dev_workflow: true, external_ref: 'M/T0', stage: 'ip' }),
    ],
    orders: [ready()], ...over,
  })
  const rowOf = (hub: ReturnType<typeof assembleAgentHub>, code: string) => hub.rows.find(r => r.code === code)!
  it('위임된 리프의 주문이 READY 이고 선행이 im 미만·미승인이면 dependency. 프로젝트에 없는 ref 도 미충족', () => {
    const hub = assembleAgentHub(withDep(), NOW, VIEWER)
    const wr = rowOf(hub, 'TSK-A-01').waitReason!
    expect(wr.kind).toBe('dependency')
    expect(wr.label).toBe('선행 대기')
    expect(wr.text).toContain('TSK-A-00 선행(현재 ip(작업 중)), M/T9(프로젝트에 없는 항목)')
    expect(rowOf(hub, 'TSK-A-00').waitReason).toBeNull()
    expect(rowOf(hub, 'SUB-A').waitReason).toBeNull()
  })
  it('선행이 im 이상이거나 승인 주문(approvedItemIds)이 있으면 dependency 가 아니다', () => {
    const im = assembleAgentHub(withDep({ items: [item({ id: 'a1', code: 'TSK-A-01', dev_workflow: true, tags: ['agent'], depends: ['M/T0'] }), item({ id: 'a0', code: 'TSK-A-00', external_ref: 'M/T0', stage: 'im' })] }), NOW, VIEWER)
    expect(rowOf(im, 'TSK-A-01').waitReason!.kind).not.toBe('dependency')
    const ok = assembleAgentHub(withDep({ items: [item({ id: 'a1', code: 'TSK-A-01', dev_workflow: true, tags: ['agent'], depends: ['M/T0'] }), item({ id: 'a0', code: 'TSK-A-00', external_ref: 'M/T0', stage: 'as' })], approvedItemIds: ['a0'] }), NOW, VIEWER)
    expect(rowOf(ok, 'TSK-A-01').waitReason!.kind).not.toBe('dependency')
  })
  it('화면에서 그은 선의 선행이 남았으면(manualUnmet) depends 가 없어도 dependency — claim 게이트와 같은 말을 한다', () => {
    const hub = assembleAgentHub(rows({
      orders: [ready()],
      manualUnmet: { a1: [{ ref: 'SUB-B', itemId: 'b', found: true, code: 'SUB-B', name: '둘째', stage: null }] },
    }), NOW, VIEWER)
    const wr = rowOf(hub, 'TSK-A-01').waitReason!
    expect(wr.kind).toBe('dependency')
    expect(wr.text).toContain('SUB-B 둘째')
    expect(hub.counters.stuck).toBe(1)
  })
  it('주문이 없어도(위임만 켬) 판정하고, 이미 claimed 면 null, 위임이 꺼져 있으면 null', () => {
    const noOrder = assembleAgentHub(withDep({ orders: [] }), NOW, VIEWER)
    expect(rowOf(noOrder, 'TSK-A-01').waitReason!.kind).toBe('dependency')
    const claimed = assembleAgentHub(withDep({ orders: [order({ wbs_item_id: 'a1' })] }), NOW, VIEWER)
    expect(rowOf(claimed, 'TSK-A-01').waitReason).toBeNull()
    const off = assembleAgentHub(withDep({ items: [item({ id: 'a1', code: 'TSK-A-01', dev_workflow: true, tags: [], depends: ['M/T0'] }), item({ id: 'a0', code: 'TSK-A-00', external_ref: 'M/T0', stage: 'ip' })] }), NOW, VIEWER)
    expect(rowOf(off, 'TSK-A-01').waitReason).toBeNull()
  })

  // 선행이 없는 리프 — 나머지 사유 셋(에이전트 꺼짐·바쁨·착수 대기)을 가른다.
  // 담당자 m1 은 PAT 계정(user_id)이 이어져 있어야 그 사람의 감시자만 자격을 얻는다(좌석표와 같은 축).
  const solo = (over: Partial<AgentHubRows> = {}) => rows({
    items: [
      item({ id: 'a', code: 'SUB-A', name: '첫째', sort_order: 1 }),
      item({ id: 'a1', parent_id: 'a', code: 'TSK-A-01', name: '리프1', sort_order: 1, dev_workflow: true, tags: ['agent'], assignee_member_id: 'm1' }),
    ],
    orders: [ready()],
    members: [{ id: 'm1', name: '홍길동1', user_id: 'u1', active: true }],
    ...over,
  })
  const watcher = (over: Partial<WatcherRow> = {}): WatcherRow => ({
    id: 'w1', user_id: 'u1', project_id: P1, agent: 'hong/mbp', host: 'mbp', slots: 2, busy: 0, until_label: null, last_seen_at: ago(60_000), ...over,
  })
  it('담당자의 감시자가 하나도 없으면 agent_off — 남의 감시자와 죽은 감시자는 세지 않는다', () => {
    const none = assembleAgentHub(solo({ watchers: [] }), NOW, VIEWER)
    const wr = rowOf(none, 'TSK-A-01').waitReason!
    expect(wr.kind).toBe('agent_off')
    expect(wr.label).toBe('에이전트 꺼짐')
    expect(wr.text).toContain('홍길동1')
    const others = assembleAgentHub(solo({ watchers: [watcher({ user_id: 'u9', agent: 'mina/pc' })] }), NOW, VIEWER)
    expect(rowOf(others, 'TSK-A-01').waitReason!.kind).toBe('agent_off')
    const dead = assembleAgentHub(solo({ watchers: [watcher({ last_seen_at: ago(71 * 60_000) })] }), NOW, VIEWER)
    expect(rowOf(dead, 'TSK-A-01').waitReason!.kind).toBe('agent_off')
  })
  it('담당자의 감시자가 켜져 있지만 자리가 다 찼으면 agents_busy', () => {
    const hub = assembleAgentHub(solo({ watchers: [watcher({ slots: 2, busy: 2 })] }), NOW, VIEWER)
    const wr = rowOf(hub, 'TSK-A-01').waitReason!
    expect(wr.kind).toBe('agents_busy')
    expect(wr.label).toBe('에이전트 바쁨')
  })
  it('빈자리가 있으면 pickup — 전역 감시자(project_id null)도 이 프로젝트를 본다', () => {
    const hub = assembleAgentHub(solo({ watchers: [watcher({ slots: 2, busy: 1 })] }), NOW, VIEWER)
    expect(rowOf(hub, 'TSK-A-01').waitReason!.kind).toBe('pickup')
    const global = assembleAgentHub(solo({ watchers: [watcher({ project_id: null })] }), NOW, VIEWER)
    expect(rowOf(global, 'TSK-A-01').waitReason!.kind).toBe('pickup')
    const otherProject = assembleAgentHub(solo({ watchers: [watcher({ project_id: 'p2' })] }), NOW, VIEWER)
    expect(rowOf(otherProject, 'TSK-A-01').waitReason!.kind).toBe('agent_off')
  })
  it('막힘(stuck) 은 사람이 손대야 풀리는 대기만 센다 — 선행 대기·담당자 없음·에이전트 꺼짐', () => {
    expect(assembleAgentHub(withDep(), NOW, VIEWER).counters.stuck).toBe(1) // dependency
    expect(assembleAgentHub(solo({ watchers: [] }), NOW, VIEWER).counters.stuck).toBe(1) // agent_off
    expect(assembleAgentHub(solo({ watchers: [watcher({ slots: 1, busy: 1 })] }), NOW, VIEWER).counters.stuck).toBe(0) // agents_busy
    expect(assembleAgentHub(solo({ watchers: [watcher()] }), NOW, VIEWER).counters.stuck).toBe(0) // pickup
  })
  // 감시 루프는 자기 담당 작업만 조회한다 — 담당자 없는 위임 작업은 켜진 에이전트가 있어도 아무도 집지 않는다(점검 보고 4.1-①).
  // 종전에는 감시자 아무나를 자격자로 쳐서 "착수 대기 — 곧 시작합니다" 라고 말했고 막힘에도 세지 않았다.
  it('담당자가 없는 위임 리프는 감시자가 있어도 담당자 없음이고 막힘에 센다', () => {
    const hub = assembleAgentHub(solo({
      items: [item({ id: 'a1', code: 'TSK-A-01', dev_workflow: true, tags: ['agent'] })],
      watchers: [watcher({ user_id: 'u9', agent: 'mina/pc' })],
    }), NOW, VIEWER)
    const wr = rowOf(hub, 'TSK-A-01').waitReason!
    expect(wr.kind).toBe('unassigned')
    expect(wr.label).toBe('담당자 없음')
    expect(hub.counters.stuck).toBe(1)
  })
})

describe('assembleAgentHub — 서브트리 관리자(canManage, 트랙 B 2026-09-15)', () => {
  // root → a(SUB-A, 비리프, 담당자 m1) → a1(TSK-A-01, 리프, 본인 미배정 — 조상 경로로만 canManage)
  // root → b(SUB-B, 비리프, 담당자 없음) → a2(TSK-A-02, 리프, 본인 담당 m1 — 조상엔 없다, "리프 본인만" 경로)
  const withManager = (over: Partial<AgentHubRows> = {}) => rows({
    items: [
      item({ id: 'root', code: 'SYS-OP', name: '조업', sort_order: 1 }),
      item({ id: 'a', parent_id: 'root', code: 'SUB-A', name: '첫째', sort_order: 1, assignee_member_id: 'm1' }),
      item({ id: 'a1', parent_id: 'a', code: 'TSK-A-01', name: '리프1', sort_order: 1, dev_workflow: true, tags: ['agent'] }),
      item({ id: 'b', parent_id: 'root', code: 'SUB-B', name: '둘째', sort_order: 2 }),
      item({ id: 'a2', parent_id: 'b', code: 'TSK-A-02', name: '리프2', sort_order: 1, dev_workflow: true, assignee_member_id: 'm1' }),
    ],
    ...over,
  })
  const by = (hub: ReturnType<typeof assembleAgentHub>, c: string) => hub.rows.find(r => r.code === c)!

  it('조상(비리프)의 담당자 = 나(VIEWER=m1) → 그 하위 리프는 canManage:true — 리프 자신은 미배정이어도(assigneeMine:false)', () => {
    const hub = assembleAgentHub(withManager(), NOW, VIEWER)
    expect(by(hub, 'TSK-A-01').canManage).toBe(true)
    expect(by(hub, 'TSK-A-01').assigneeMine).toBe(false)
  })
  it('리프 본인만 담당(조상 SUB-B 는 미배정) → 그 리프는 canManage:false — assigneeMine 과 분리', () => {
    const hub = assembleAgentHub(withManager(), NOW, VIEWER)
    expect(by(hub, 'TSK-A-02').assigneeMine).toBe(true)
    expect(by(hub, 'TSK-A-02').canManage).toBe(false)
  })
  it('무관한 멤버(조상 SUB-A 의 담당자와 다른 사람, m9) → canManage:false', () => {
    const hub = assembleAgentHub(withManager(), NOW, { userId: 'u9', isAdmin: false })
    expect(by(hub, 'TSK-A-01').canManage).toBe(false)
  })
  it('strict 조상만 본다 — 자기 자신의 담당은 canManage 에 안 잡힌다(비리프 SUB-A 자신의 행)', () => {
    const hub = assembleAgentHub(withManager(), NOW, VIEWER)
    expect(by(hub, 'SUB-A').canManage).toBe(false)
  })
  it('큐(HubQueueEntry) 도 같은 규칙 — reported 주문의 리프가 서브트리 관리 대상이면 canManage:true', () => {
    const oid = '11111111-aaaa-4aaa-8aaa-000000000009'
    const hub = assembleAgentHub(withManager({ orders: [order({ id: oid, wbs_item_id: 'a1', status: 'reported' })] }), NOW, VIEWER)
    expect(hub.queue).toHaveLength(1)
    expect(hub.queue[0]).toMatchObject({ itemId: 'a1', assigneeMine: false, canManage: true })
  })
  // 순환 parent_id 가드(isSubtreeManagerOf 의 visited Set) 자체는 tests/agent/subtree-manager.test.ts 의
  // isSubtreeManager(assignee.ts, 같은 순회 알고리즘)에서 직접 검증한다. 여기서는 그 가드를 다시 증명하지
  // 않고, assembleAgentHub 가 순환 섞인 items 를 받아도 죽지 않는지만 스모크로 확인한다.
  it('assembleAgentHub 자체는 items 배열에 순환(orphan 가지)이 섞여도 멈추거나 던지지 않는다', () => {
    expect(() => assembleAgentHub(withManager({
      items: [
        item({ id: 'root', code: 'SYS-OP', name: '조업', sort_order: 1 }),
        item({ id: 'x', parent_id: 'y', code: 'SYS-X', name: '순환1' }), // x ↔ y 순환 — 루트에 안 닿는 고아 가지
        item({ id: 'y', parent_id: 'x', code: 'SYS-Y', name: '순환2' }),
      ],
    }), NOW, VIEWER)).not.toThrow()
  })
})

describe('assembleAgentHub — 단계(§11)', () => {
  it('행에 wbs_items.stage 가 그대로 실린다(미지정은 null)', () => {
    const hub = assembleAgentHub(rows({ items: [
      item({ id: 'a', code: 'SYS-A', name: '부모', sort_order: 0 }),
      item({ id: 'a1', parent_id: 'a', code: 'TSK-A-01', name: '리프', sort_order: 0, stage: 'ip' }),
      item({ id: 'a2', parent_id: 'a', code: 'TSK-A-02', name: '리프2', sort_order: 1 }),
    ] }), NOW, VIEWER)
    expect(hub.rows.find(r => r.code === 'TSK-A-01')?.stage).toBe('ip')
    expect(hub.rows.find(r => r.code === 'TSK-A-02')?.stage).toBeNull()
    expect(hub.rows.find(r => r.code === 'SYS-A')?.stage).toBeNull()
  })
})

describe('assembleAgentHub — 단계 잠금(stageLocked, 스펙 2026-09-15 §3.5)', () => {
  const idle = { claimed_by: null, claimed_by_user_id: null, claimed_at: null, last_heartbeat_at: null, heartbeat_phase: null, heartbeat_agent: null }
  const lockRows = (orders: OrderRow[]) => rows({
    items: [
      item({ id: 'a', code: 'SUB-A', name: '부모', sort_order: 0 }),
      item({ id: 'd1', parent_id: 'a', code: 'TSK-D', name: '위임 ready', sort_order: 0, dev_workflow: true, tags: ['agent'] }),
      item({ id: 'h1', parent_id: 'a', code: 'TSK-H', name: '사람 ready', sort_order: 1, dev_workflow: true, tags: [] }),
      item({ id: 'h2', parent_id: 'a', code: 'TSK-R', name: '위임 끔 reported', sort_order: 2, dev_workflow: true, tags: [] }),
      item({ id: 'h3', parent_id: 'a', code: 'TSK-N', name: '주문 없음', sort_order: 3, dev_workflow: true, tags: [] }),
    ],
    orders,
  })
  it('위임 행은 잠기고, 미위임은 claimed·reported 주문일 때만 잠긴다(ready 는 dev_workflow 리프마다 상주하므로 제외)', () => {
    const hub = assembleAgentHub(lockRows([
      order({ id: '11111111-aaaa-4aaa-8aaa-00000000000a', wbs_item_id: 'd1', status: 'ready', ...idle }),
      order({ id: '11111111-aaaa-4aaa-8aaa-00000000000b', wbs_item_id: 'h1', status: 'ready', ...idle }),
      order({ id: '11111111-aaaa-4aaa-8aaa-00000000000c', wbs_item_id: 'h2', status: 'reported' }),
    ]), NOW, VIEWER)
    const locked = (code: string) => hub.rows.find(r => r.code === code)!.stageLocked
    expect(locked('TSK-D')).toBe(true)
    expect(locked('TSK-H')).toBe(false)
    expect(locked('TSK-R')).toBe(true)
    expect(locked('TSK-N')).toBe(false)
  })
})

describe('assembleAgentHub — 승인 어포던스(canApprove, AUTH-07a)', () => {
  // root → a(SUB-A, 담당 m1 = VIEWER) → a1(리프, 담당 leafAssignee). 주문은 a1 의 reported 1건.
  const OID = '11111111-aaaa-4aaa-8aaa-00000000000a'
  const managed = (leafAssignee: string | null, claimedBy: string | null) => rows({
    items: [
      item({ id: 'root', code: 'SYS-OP', name: '조업', sort_order: 1 }),
      item({ id: 'a', parent_id: 'root', code: 'SUB-A', name: '첫째', sort_order: 1, assignee_member_id: 'm1' }),
      item({ id: 'a1', parent_id: 'a', code: 'TSK-A-01', name: '리프1', sort_order: 1, dev_workflow: true, tags: ['agent'], assignee_member_id: leafAssignee }),
    ],
    orders: [order({ id: OID, wbs_item_id: 'a1', status: 'reported', claimed_by_user_id: claimedBy })],
  })
  const leaf = (hub: ReturnType<typeof assembleAgentHub>) => hub.rows.find(r => r.code === 'TSK-A-01')!

  it('서브트리 관리자가 리프 담당자이기도 하면 행·큐 모두 canManage:true, canApprove:false', () => {
    const hub = assembleAgentHub(managed('m1', 'u9'), NOW, VIEWER)
    expect(leaf(hub)).toMatchObject({ canManage: true, assigneeMine: true, canApprove: false })
    expect(hub.queue[0]).toMatchObject({ canManage: true, assigneeMine: true, canApprove: false })
  })
  it('주문 claimed_by_user_id 가 뷰어 userId 면 canApprove:false', () => {
    const hub = assembleAgentHub(managed(null, 'u1'), NOW, VIEWER)
    expect(leaf(hub)).toMatchObject({ canManage: true, canApprove: false })
    expect(hub.queue[0].canApprove).toBe(false)
  })
  it('남이 claim 한 미배정 리프는 canApprove:true', () => {
    const hub = assembleAgentHub(managed(null, 'u9'), NOW, VIEWER)
    expect(leaf(hub).canApprove).toBe(true)
    expect(hub.queue[0].canApprove).toBe(true)
  })
  it('관리자는 자기 담당·자기 착수여도 canApprove:true, 서브트리 관리자가 아닌 멤버는 false', () => {
    const admin = assembleAgentHub(managed('m1', 'u1'), NOW, { userId: 'u1', isAdmin: true })
    expect(leaf(admin).canApprove).toBe(true)
    expect(admin.queue[0].canApprove).toBe(true)
    const other = assembleAgentHub(managed(null, 'u1'), NOW, { userId: 'u9', isAdmin: false })
    expect(leaf(other).canApprove).toBe(false)
    expect(other.queue[0].canApprove).toBe(false)
  })
})

describe('assembleAgentHub — 최신 completion 보고의 동률(H1 Task 11 M4)', () => {
  const OID = '11111111-aaaa-4aaa-8aaa-00000000000b'
  const R_LO = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', R_HI = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2'
  const rep = (id: string, summary: string) => ({ id, work_order_id: OID, percent: 100, summary, links: [], agent: 'x', review_action: null, review_note: null, created_at: ago(3000) })
  it('created_at 이 같으면 id 가 큰 쪽 — 큐 카드와 표의 행이 입력 순서와 무관하게 서버와 같은 보고를 본다', () => {
    for (const reports of [[rep(R_LO, '작은 id'), rep(R_HI, '큰 id')], [rep(R_HI, '큰 id'), rep(R_LO, '작은 id')]]) {
      const hub = assembleAgentHub(rows({ orders: [order({ id: OID, wbs_item_id: 'a1', status: 'reported' })], reports }), NOW, VIEWER)
      expect(hub.queue[0]).toMatchObject({ reportId: R_HI, summary: '큰 id' })
      expect(hub.rows.find(r => r.code === 'TSK-A-01')!.order?.reportId).toBe(R_HI)
    }
  })
})

// 끝난 작업에 남은 착수 대기 주문은 표에서 없는 것으로 본다(2026-12-23). ready 주문은 dev_workflow 리프마다 상주하므로
// 끝난 작업에도 남을 수 있다(승인 뒤 다시 생긴 주문 — 운영 5건, 사람이 끝낸 작업의 상주 주문). 그 주문을 그대로 고르면
// 승인된 작업이 "대기(미착수) · 에이전트 꺼짐" 으로 보이고 승인 취소·재작업 버튼이 사라진다(임시 DB 재현).
describe('assembleAgentHub — 끝난 작업(단계 xx 또는 실적 100%)', () => {
  const READY = '11111111-aaaa-4aaa-8aaa-0000000000f1', APPROVED = '11111111-aaaa-4aaa-8aaa-0000000000f2'
  const finished = (over: Partial<HubItemRow> = {}) => item({ id: 'a1', code: 'TSK-A-01', name: '끝난 리프', dev_workflow: true, tags: ['agent'], assignee_member_id: 'm1', stage: 'xx', actual_pct: 100, ...over })
  const ready = (over: Partial<OrderRow> = {}) => order({ id: READY, wbs_item_id: 'a1', status: 'ready', claimed_by: null, claimed_by_user_id: null, claimed_at: null, last_heartbeat_at: null, heartbeat_phase: null, heartbeat_agent: null, updated_at: ago(1000), ...over })
  const approvedOrder = () => order({ id: APPROVED, wbs_item_id: 'a1', status: 'approved', updated_at: ago(3 * 86_400_000) })
  const leaf = (hub: ReturnType<typeof assembleAgentHub>) => hub.rows.find(r => r.itemId === 'a1')!

  it('승인된 주문과 뒤에 생긴 착수 대기 주문이 함께 있으면 승인된 주문을 보인다 — 대기로 세지 않고 사유도 없다', () => {
    const hub = assembleAgentHub(rows({ items: [finished()], orders: [ready(), approvedOrder()] }), NOW, VIEWER)
    expect(leaf(hub).order).toMatchObject({ id: APPROVED, status: 'approved', state: 'DONE' })
    expect(leaf(hub).waitReason).toBeNull()
    expect(hub.counters).toMatchObject({ ready: 0, stuck: 0, delegated: 1 })
  })
  it('착수 대기 주문만 남았으면(승인 주문이 7일 창 밖) 주문 없는 끝난 작업으로 보인다', () => {
    const hub = assembleAgentHub(rows({ items: [finished()], orders: [ready()] }), NOW, VIEWER)
    expect(leaf(hub).order).toBeNull()
    expect(leaf(hub).waitReason).toBeNull()
    expect(hub.counters).toMatchObject({ ready: 0, stuck: 0 })
  })
  it('주문이 하나도 없는 끝난 위임 작업(승인 7일 뒤)은 "막힘"으로 세지 않는다 — 착수를 기다리는 작업이 아니다', () => {
    const hub = assembleAgentHub(rows({ items: [finished()], orders: [] }), NOW, VIEWER)
    expect(leaf(hub).waitReason).toBeNull()
    expect(hub.counters.stuck).toBe(0)
  })
  it('실적으로 끝낸 작업(단계는 착수 전, 실적 100%)도 같다', () => {
    const hub = assembleAgentHub(rows({ items: [finished({ stage: 'as' })], orders: [ready()] }), NOW, VIEWER)
    expect(leaf(hub).order).toBeNull()
    expect(leaf(hub).waitReason).toBeNull()
    expect(hub.counters).toMatchObject({ ready: 0, stuck: 0 })
  })
  it('위임하지 않은, 사람이 끝낸 작업의 상주 주문도 "대기(미착수)"로 보이지 않는다', () => {
    const hub = assembleAgentHub(rows({ items: [finished({ tags: null })], orders: [ready()] }), NOW, VIEWER)
    expect(leaf(hub).order).toBeNull()
    expect(hub.counters.ready).toBe(0)
  })
  it('끝나지 않은 작업의 착수 대기 주문은 종전대로다 — 대기로 세고 사유를 낸다', () => {
    const hub = assembleAgentHub(rows({ items: [finished({ stage: 'as', actual_pct: 0 })], orders: [ready()] }), NOW, VIEWER)
    expect(leaf(hub).order).toMatchObject({ id: READY, state: 'READY' })
    expect(leaf(hub).waitReason).not.toBeNull()
    expect(hub.counters.ready).toBe(1)
  })
  it('끝난 작업이라도 쥐고 있는 주문(작업 중·승인 대기)은 그대로 보인다 — 정리할 수 있어야 한다', () => {
    const hub = assembleAgentHub(rows({ items: [finished()], orders: [order({ wbs_item_id: 'a1', status: 'claimed' })] }), NOW, VIEWER)
    expect(leaf(hub).order?.status).toBe('claimed')
  })
})

