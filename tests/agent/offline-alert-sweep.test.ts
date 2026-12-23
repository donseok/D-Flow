// 끊김 알림 훑기(sweepOfflineAlerts) — 끊긴 주문을 찾아 아직 알리지 않은 끊김마다 알림을 한 번 만든다.
// DB 는 요청을 보고 답하는 대역이고, 발행(emitNotification)은 경계라 넘긴 입력을 본다(발행 자체의 검사는 tests/notify).
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ emit: vi.fn(), admin: { current: null as unknown } }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => h.admin.current }))
vi.mock('@/lib/notify/emit', () => ({ emitNotification: h.emit }))

import { sweepOfflineAlerts } from '@/lib/agent/offlineAlert'
import { projectsWithModule } from '@/lib/modules/gate'

const NOW = Date.parse('2026-12-23T03:00:00Z')
const CUTOFF = '2026-12-23T02:30:00.000Z' // 30분 전
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString()

type Ask = {
  table: string; select: string; eq: Record<string, unknown>; in: Record<string, unknown[]>; lt: Record<string, unknown>; gt: Record<string, unknown>
  or: string[]; order: { col: string; ascending: boolean }[]; limit: number | null
}
/** 행 배열(행 수 = 길이), 또는 한 쪽과 조건에 맞는 전체 행 수(쪽을 나눠 읽는 조회용), 또는 오류 */
type Reply = unknown[] | { rows: unknown[]; count: number } | { error: string }
function fakeAdmin(reply: (ask: Ask) => Reply, asks: Ask[] = []) {
  return {
    from: (table: string) => {
      const ask: Ask = { table, select: '', eq: {}, in: {}, lt: {}, gt: {}, or: [], order: [], limit: null }
      asks.push(ask)
      const b: Record<string, unknown> = {}
      b.select = (cols: string) => { ask.select = cols; return b }
      b.eq = (k: string, v: unknown) => { ask.eq[k] = v; return b }
      b.in = (k: string, v: unknown[]) => { ask.in[k] = v; return b }
      b.lt = (k: string, v: unknown) => { ask.lt[k] = v; return b }
      b.gt = (k: string, v: unknown) => { ask.gt[k] = v; return b }
      b.or = (s: string) => { ask.or.push(s); return b }
      b.order = (col: string, opts?: { ascending?: boolean }) => { ask.order.push({ col, ascending: opts?.ascending ?? true }); return b }
      b.limit = (n: number) => { ask.limit = n; return b }
      b.then = (res: (v: unknown) => unknown) => {
        const out = reply(ask)
        const result = Array.isArray(out) ? { data: out, error: null, count: out.length }
          : 'error' in out ? { data: null, error: { message: out.error }, count: null }
          : { data: out.rows, error: null, count: out.count }
        return Promise.resolve(result).then(res)
      }
      return b
    },
  }
}

const order = (over: Record<string, unknown> = {}) => ({
  id: 'o1', project_id: 'p1', wbs_item_id: 'i1', status: 'claimed',
  last_heartbeat_at: ago(45), heartbeat_phase: 'build', updated_at: ago(90),
  claimed_by: 'worker/mbp-1', claimed_by_user_id: 'u-claimer', heartbeat_agent: null, ...over,
})
const member = (id: string, userId: string | null, role: string | null, projectId = 'p1', name = `이름-${id}`) =>
  ({ id, project_id: projectId, access_role: role, people: { user_id: userId, active: true, display_name: name } })
/** 기본 자료: p1 에 끊긴 주문 하나(o1 → 항목 i1, 담당자 m-assignee), 관리자 한 명 */
function world(over: Partial<Record<string, (ask: Ask) => Reply>> = {}) {
  const base: Record<string, (ask: Ask) => Reply> = {
    agent_work_orders: () => [order()],
    notification_events: () => [],
    wbs_items: () => [{ id: 'i1', name: '도서 검색 화면', assignee_member_id: 'm-assignee' }],
    project_members: () => [member('m-admin', 'u-admin', 'admin'), member('m-assignee', 'u-assignee', 'member'), member('m-claimer', 'u-claimer', 'member'), member('m-other', 'u-other', 'member')],
  }
  return (ask: Ask): Reply => (over[ask.table] ?? base[ask.table] ?? (() => []))(ask)
}
const use = (reply: (ask: Ask) => Reply) => { const asks: Ask[] = []; h.admin.current = fakeAdmin(reply, asks); return asks }

beforeEach(() => {
  vi.clearAllMocks()
  h.emit.mockResolvedValue({ ok: true, recipients: 3 })
  vi.mocked(projectsWithModule).mockImplementation(async (ids: readonly string[]) => [...new Set(ids)])
})

describe('sweepOfflineAlerts', () => {
  it('끊긴 주문마다 담당자·점유자·관리자에게 알림을 만든다 — 열쇠는 주문과 마지막 신호 시각', async () => {
    use(world())
    const out = await sweepOfflineAlerts(['p1'], NOW)
    expect(out).toEqual({ offline: 1, emitted: 1 })
    expect(h.emit).toHaveBeenCalledTimes(1)
    const input = h.emit.mock.calls[0][0]
    expect(input).toMatchObject({
      type: 'work.offline', projectId: 'p1', actorUserId: null, entityType: 'agent_order', entityId: 'o1',
      dedupeKey: `work.offline:o1:${Date.parse('2026-12-23T02:15:00Z')}`, // 마지막 신호 = 45분 전의 심박
    })
    expect(input.payload.title).toBe('도서 검색 화면')
    expect(input.payload.href).toBe('/p/p1/agents/office')
    expect(input.payload.detail).toBe('에이전트 끊김 — 이름-m-claimer의 에이전트(worker/mbp-1) 신호가 30분 넘게 없습니다') // 주인 이름은 명단에서
    expect([...input.recipientUserIds].sort()).toEqual(['u-admin', 'u-assignee', 'u-claimer'])
    expect(input.recipientMemberIds ?? []).toEqual([]) // 계정으로만 보낸다 — 한 사람에게 수신자 행이 둘 생기지 않게
  })

  it('알림 문장의 에이전트 이름은 좌석과 같다 — 심박이 알린 이름이 먼저, 없으면 착수 때 이름, 둘 다 없으면 "작업 PC"', async () => {
    // 주인을 모르는 주문(옛 행 — 점유자 계정 없음)으로 에이전트 이름만 본다
    use(world({ agent_work_orders: () => [
      order({ id: 'o-beat', wbs_item_id: null, claimed_by_user_id: null, claimed_by: 'pat-2d668630', heartbeat_agent: 'kim/mbp-1/w2' }),
      order({ id: 'o-claim', wbs_item_id: null, claimed_by_user_id: null, claimed_by: 'pat-2d668630', heartbeat_agent: null }),
      order({ id: 'o-none', wbs_item_id: null, claimed_by_user_id: null, claimed_by: null, heartbeat_agent: null }),
    ] }))
    await sweepOfflineAlerts(['p1'], NOW)
    const detail = Object.fromEntries(h.emit.mock.calls.map(c => [c[0].entityId, c[0].payload.detail]))
    expect(detail['o-beat']).toBe('에이전트 끊김 — kim/mbp-1/w2 의 신호가 30분 넘게 없습니다')
    expect(detail['o-claim']).toBe('에이전트 끊김 — pat-2d668630 의 신호가 30분 넘게 없습니다')
    expect(detail['o-none']).toBe('에이전트 끊김 — 작업 PC 의 신호가 30분 넘게 없습니다')
  })

  it('이미 알린 끊김은 다시 알리지 않는다 — 화면을 열 때마다 훑어도 한 번뿐', async () => {
    const key = `work.offline:o1:${Date.parse('2026-12-23T02:15:00Z')}`
    const asks = use(world({ notification_events: () => [{ dedupe_key: key }] }))
    expect(await sweepOfflineAlerts(['p1'], NOW)).toEqual({ offline: 1, emitted: 0 })
    expect(h.emit).not.toHaveBeenCalled()
    expect(asks.find(a => a.table === 'notification_events')?.in.dedupe_key).toEqual([key])
    // 알릴 것이 없으면 조회 두 번으로 끝난다 — 끊긴 채 남은 주문이 있는 동안 화면을 열 때마다 도는 길이다.
    // 모듈 판정(프로젝트마다 설정 조회)·항목·명단은 새 끊김이 있을 때만 읽는다
    expect(asks.map(a => a.table)).toEqual(['agent_work_orders', 'notification_events'])
    expect(vi.mocked(projectsWithModule)).not.toHaveBeenCalled()
  })

  it('에이전트 모듈이 꺼진 프로젝트의 주문은 알리지 않는다', async () => {
    use(world({ agent_work_orders: () => [order(), order({ id: 'o2', project_id: 'p2', wbs_item_id: 'i2' })] }))
    vi.mocked(projectsWithModule).mockResolvedValue(['p1'])
    expect(await sweepOfflineAlerts(['p1', 'p2'], NOW)).toEqual({ offline: 2, emitted: 1 })
    expect(h.emit.mock.calls.map(c => c[0].entityId)).toEqual(['o1'])
    expect(vi.mocked(projectsWithModule).mock.calls[0].slice(0, 2)).toEqual([['p1', 'p2'], 'agents'])
  })

  it('모듈이 꺼진 프로젝트의 끊김뿐이면 항목·명단을 읽지 않는다', async () => {
    const asks = use(world())
    vi.mocked(projectsWithModule).mockResolvedValue([])
    expect(await sweepOfflineAlerts(['p1'], NOW)).toEqual({ offline: 1, emitted: 0 })
    expect(asks.map(a => a.table)).toEqual(['agent_work_orders', 'notification_events'])
    expect(h.emit).not.toHaveBeenCalled()
  })

  it('끊긴 주문이 없으면 주문 조회 한 번으로 끝난다 — 화면을 열 때마다 도는 길이다', async () => {
    const asks = use(world({ agent_work_orders: () => [] }))
    expect(await sweepOfflineAlerts(['p1'], NOW)).toEqual({ offline: 0, emitted: 0 })
    expect(asks.map(a => a.table)).toEqual(['agent_work_orders'])
    expect(vi.mocked(projectsWithModule)).not.toHaveBeenCalled()
  })

  it('조회는 30분 넘게 조용한 점유 주문만 묻는다', async () => {
    const asks = use(world({ agent_work_orders: () => [] }))
    await sweepOfflineAlerts(['p1'], NOW)
    const q = asks[0]
    expect(q.in.project_id).toEqual(['p1'])
    expect(q.eq.status).toBe('claimed')
    expect(q.lt.updated_at).toBe(CUTOFF)
    expect(q.or).toEqual([`last_heartbeat_at.is.null,last_heartbeat_at.lt.${CUTOFF}`])
  })

  it('주문은 가장 최근에 조용해진 것부터 읽는다 — 상한(100건)에 걸려도 새로 끊긴 주문은 늘 보인다', async () => {
    const asks = use(world({ agent_work_orders: () => [] }))
    await sweepOfflineAlerts(['p1'], NOW)
    expect(asks[0].order).toEqual([{ col: 'updated_at', ascending: false }])
    expect(asks[0].limit).toBe(100)
  })

  it('명단은 활성 행·활성 인물만 묻는다 — 빠진 사람과 비활성 인물은 받지 않는다', async () => {
    const asks = use(world())
    await sweepOfflineAlerts(['p1'], NOW)
    const roster = asks.filter(a => a.table === 'project_members')
    expect(roster).toHaveLength(1)
    expect(roster[0].in.project_id).toEqual(['p1'])
    expect(roster[0].eq).toEqual({ active: true, 'people.active': true })
    // people 임베드가 !inner 가 아니면 people.active 조건이 임베드만 거르고 비활성 인물의 명단 행은 그대로 돌아온다
    expect(roster[0].select).toContain('people!inner(')
    expect(roster[0].order).toEqual([{ col: 'id', ascending: true }]) // 쪽을 나눠 읽는 열쇠(id) 순서
  })

  it('한 번에 보는 끊긴 주문은 100건까지다 — 상한에 닿으면 더 오래된 끊김을 못 봤을 수 있다고 경고한다', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const full = Array.from({ length: 100 }, (_, i) => order({ id: `o${i}`, wbs_item_id: null }))
      const asks = use(world({ agent_work_orders: () => full, notification_events: (ask) => (ask.in.dedupe_key ?? []).map(k => ({ dedupe_key: k })) }))
      expect(await sweepOfflineAlerts(['p1'], NOW)).toEqual({ offline: 100, emitted: 0 })
      expect(asks[0].limit).toBe(100)
      expect(warn).toHaveBeenCalledTimes(1)
      expect(warn.mock.calls[0][0]).toContain('[offline-alert]')

      warn.mockClear()
      use(world({ agent_work_orders: () => full.slice(0, 99), notification_events: (ask) => (ask.in.dedupe_key ?? []).map(k => ({ dedupe_key: k })) }))
      await sweepOfflineAlerts(['p1'], NOW)
      expect(warn).not.toHaveBeenCalled() // 상한 아래면 다 본 것이다
    } finally { warn.mockRestore() }
  })

  it('조회가 돌려준 행이라도 화면 기준으로 끊김이 아니면 알리지 않는다(결정 대기)', async () => {
    use(world({ agent_work_orders: () => [order({ heartbeat_phase: 'blocked' })] }))
    expect(await sweepOfflineAlerts(['p1'], NOW)).toEqual({ offline: 0, emitted: 0 })
    expect(h.emit).not.toHaveBeenCalled()
  })

  it('프로젝트가 없으면 아무것도 조회하지 않는다', async () => {
    const asks = use(world())
    expect(await sweepOfflineAlerts([], NOW)).toEqual({ offline: 0, emitted: 0 })
    expect(asks).toEqual([])
  })

  it('프로젝트가 100개를 넘으면 나눠 조회한다 — 한 주소에 다 싣지 않는다', async () => {
    const asks = use(world({ agent_work_orders: () => [] }))
    await sweepOfflineAlerts(Array.from({ length: 150 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`), NOW)
    expect(asks.map(a => a.in.project_id.length)).toEqual([100, 50])
  })

  it('받을 사람이 없는 끊김은 발행하지 않는다', async () => {
    use(world({ project_members: () => [member('m-other', 'u-other', 'member')], wbs_items: () => [{ id: 'i1', name: '도서 검색 화면', assignee_member_id: null }], agent_work_orders: () => [order({ claimed_by_user_id: null })] }))
    expect(await sweepOfflineAlerts(['p1'], NOW)).toEqual({ offline: 1, emitted: 0 })
    expect(h.emit).not.toHaveBeenCalled()
  })

  it('항목이 지워진 주문도 알린다 — 제목은 "작업", 점유자와 관리자에게', async () => {
    const asks = use(world({ agent_work_orders: () => [order({ wbs_item_id: null })] }))
    expect(await sweepOfflineAlerts(['p1'], NOW)).toEqual({ offline: 1, emitted: 1 })
    const input = h.emit.mock.calls[0][0]
    expect(input.payload.title).toBe('작업')
    expect([...input.recipientUserIds].sort()).toEqual(['u-admin', 'u-claimer'])
    expect(asks.some(a => a.table === 'wbs_items')).toBe(false) // 물을 항목이 없다
  })

  it('명단이 1,000행을 넘어도 끝까지 읽는다 — 서버가 자른 앞쪽만 보고 일부에게만 보내지 않는다', async () => {
    // id 순서로 평범한 멤버 1,000명이 앞에 있고, 받을 세 사람(담당자·점유자·관리자)은 그 뒤에 있다
    const roster = [
      ...Array.from({ length: 1000 }, (_, i) => member(`m-${String(i).padStart(4, '0')}`, `u-${i}`, 'member')),
      member('m-assignee', 'u-assignee', 'member'), member('m-claimer', 'u-claimer', 'member'), member('m-zadmin', 'u-admin', 'admin'),
    ]
    const SERVER_MAX_ROWS = 1000 // PostgREST 는 한 응답을 여기서 조용히 자른다
    use(world({
      project_members: (ask) => {
        const after = ask.gt.id as string | undefined
        const rest = roster.filter(m => !after || m.id > after)
        return { rows: rest.slice(0, Math.min(ask.limit ?? SERVER_MAX_ROWS, SERVER_MAX_ROWS)), count: rest.length }
      },
    }))
    expect(await sweepOfflineAlerts(['p1'], NOW)).toEqual({ offline: 1, emitted: 1 })
    expect([...h.emit.mock.calls[0][0].recipientUserIds].sort()).toEqual(['u-admin', 'u-assignee', 'u-claimer'])
  })

  it('명단은 그 프로젝트 것만 쓴다 — 다른 프로젝트의 관리자에게 가지 않는다', async () => {
    use(world({
      agent_work_orders: () => [order(), order({ id: 'o2', project_id: 'p2', wbs_item_id: null, claimed_by_user_id: null })],
      project_members: () => [member('m-admin', 'u-admin', 'admin', 'p1'), member('m-admin2', 'u-admin2', 'admin', 'p2')],
    }))
    await sweepOfflineAlerts(['p1', 'p2'], NOW)
    const byOrder = Object.fromEntries(h.emit.mock.calls.map(c => [c[0].entityId, [...c[0].recipientUserIds].sort()]))
    expect(byOrder).toEqual({ o1: ['u-admin'], o2: ['u-admin2'] })
  })

  it('발행이 실패했거나 정책으로 꺼져 있으면 보낸 수에 세지 않는다', async () => {
    use(world({ agent_work_orders: () => [order(), order({ id: 'o2', wbs_item_id: null }), order({ id: 'o3', wbs_item_id: null })] }))
    h.emit.mockResolvedValueOnce({ ok: false }).mockResolvedValueOnce({ ok: true, recipients: 0, suppressed: true }).mockResolvedValueOnce({ ok: true, recipients: 2 })
    expect(await sweepOfflineAlerts(['p1'], NOW)).toEqual({ offline: 3, emitted: 1 })
  })

  it('주문 조회가 실패하면 던진다 — 끊김 없음으로 넘기지 않는다', async () => {
    use(world({ agent_work_orders: () => ({ error: 'down' }) }))
    await expect(sweepOfflineAlerts(['p1'], NOW)).rejects.toThrow('끊긴 주문 조회 실패: down')
    expect(h.emit).not.toHaveBeenCalled()
  })

  it('명단 조회가 실패하면 던지고 아무에게도 보내지 않는다 — 일부에게만 가지 않게', async () => {
    use(world({ project_members: () => ({ error: 'down' }) }))
    await expect(sweepOfflineAlerts(['p1'], NOW)).rejects.toThrow('명단 조회 실패: down')
    expect(h.emit).not.toHaveBeenCalled()
  })
})
