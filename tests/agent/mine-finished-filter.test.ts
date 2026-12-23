// 끝난 작업의 착수 대기 주문은 PC 의 목록에 싣지 않는다(2026-12-23).
// ready 주문은 dev_workflow 리프마다 상주하므로(스펙 §3.5) 끝난 작업에도 남을 수 있다 — 승인 뒤 다시 생긴 주문(운영 5건),
// 사람이 끝낸 작업의 상주 주문. 감시(dflow-poll·dflow-team)는 `list --scope assigned` 의 착수 대기 행을 집으므로, 목록에 실리면
// 그 PC 가 집으러 가고 착수는 서버가 거부한다(409 item_finished) — 주기마다 헛걸음을 되풀이한다. 목록에서부터 뺀다.
// 주문·항목 두 표는 조건을 실제로 적용하는 모의 DB 로 준다(큐 방식은 "어떤 조건으로 읽었는가"를 보지 못한다).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({ createAdminClient: vi.fn() }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: mocks.createAdminClient }))

import { GET as mineGET } from '@/app/api/v1/agent/work/mine/route'
import { credAxes, roster, rosterRow } from '../fixtures/actorQueues'
import { agentCredential, CRED_OWNER, ownerLookup } from '../fixtures/credentials'
import { matchesOr } from '../fixtures/postgrestOr'

const P1 = '11111111-1111-4111-8111-111111111111'
const M1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const RUNNER = agentCredential({ scopes: ['work:read'] })
type Resp = { data?: unknown; error?: { message: string } | null; count?: number | null }
type Order = {
  id: string; project_id: string; status: string; priority: number; instructions: string; claimed_at: string | null
  wbs_item_id: string | null; created_at: string; claimed_by_user_id?: string | null
}
type Item = {
  id: string; project_id: string; assignee_member_id: string | null; stage: string | null; actual_pct: number | null
  code: string; name: string; planned_start: string | null; planned_end: string | null
}
type Query = {
  table: string; select: string; eq: Array<[string, unknown]>; in: Array<[string, unknown[]]>; gt: Array<[string, unknown]>
  /** 붙여 읽은 표(referencedTable)에 거는 or 조건 */
  itemOr: string[]
  range: [number, number] | null; limit: number | null
}

const item = (id: string, stage: string | null, pct: number | null, extra: Partial<Item> = {}): Item =>
  ({ id, project_id: P1, assignee_member_id: M1, stage, actual_pct: pct, code: id.toUpperCase(), name: `작업 ${id}`, planned_start: null, planned_end: null, ...extra })
const order = (id: string, itemId: string | null, status: string, extra: Partial<Order> = {}): Order =>
  ({ id, project_id: P1, status, priority: 0, instructions: '', claimed_at: null, wbs_item_id: itemId, created_at: '2026-12-01T00:00:00Z', ...extra })

/** 인증·명단은 큐로, 주문·항목은 조건을 적용하는 모의 DB 로 준다. queries 에 두 표로 간 조회가 순서대로 남는다. */
function useDb(orders: Order[], items: Item[]) {
  const queues: Record<string, Resp[]> = {
    integration_credentials: RUNNER.queue(),
    ...credAxes([P1]),
    project_members: [roster(rosterRow(P1, 'member')), { data: [{ id: M1 }] }],
  }
  const queries: Query[] = []
  const pick = (row: Record<string, unknown>, select: string) => {
    const cols = select.replace(/[\w!]+\([^)]*\)/g, '').split(',').map(c => c.trim()).filter(Boolean)
    return Object.fromEntries(cols.map(c => [c, row[c]]))
  }
  const run = (q: Query) => {
    const source = (q.table === 'agent_work_orders' ? orders : items) as unknown as Array<Record<string, unknown>>
    // 붙여 읽은 항목에 건 조건은 `!inner` 일 때만 주문 행을 거른다(PostgREST) — 아니면 붙은 값만 비고 주문은 그대로 온다
    const embed = /wbs_items(!inner)?\(([^)]*)\)/.exec(q.select)
    const embeddedItem = (r: Record<string, unknown>) => {
      const it = items.find(i => i.id === r.wbs_item_id) as unknown as Record<string, unknown> | undefined
      return it && q.itemOr.every(f => matchesOr(it, f)) ? it : null
    }
    if (q.itemOr.length > 0 && !embed) throw new Error('붙여 읽지 않은 표에 조건을 걸었다')
    let rows = source.filter(r =>
      q.eq.every(([c, v]) => r[c] === v) && q.in.every(([c, vs]) => vs.includes(r[c])) && q.gt.every(([c, v]) => String(r[c]) > String(v))
      && (!embed?.[1] || embeddedItem(r) !== null))
    rows = q.table === 'agent_work_orders'
      ? [...rows].sort((x, y) => Number(y.priority) - Number(x.priority) || String(x.created_at).localeCompare(String(y.created_at)) || String(x.id).localeCompare(String(y.id)))
      : [...rows].sort((x, y) => String(x.id).localeCompare(String(y.id)))
    const count = rows.length
    if (q.range) rows = rows.slice(q.range[0], q.range[1] + 1)
    else if (q.limit !== null) rows = rows.slice(0, q.limit)
    const data = rows.map((r) => {
      const out = pick(r, q.select)
      if (embed) { const it = embeddedItem(r); out.wbs_items = it ? pick(it, embed[2]) : null }
      return out
    })
    return { data, error: null, count }
  }
  const admin = {
    from: vi.fn((table: string) => {
      const b: Record<string, unknown> = {}
      if (table === 'agent_work_orders' || table === 'wbs_items') {
        const q: Query = { table, select: '', eq: [], in: [], gt: [], itemOr: [], range: null, limit: null }
        queries.push(q)
        b.select = (cols: string) => { q.select = cols; return b }
        b.eq = (c: string, v: unknown) => { q.eq.push([c, v]); return b }
        b.in = (c: string, v: unknown[]) => { q.in.push([c, v]); return b }
        b.gt = (c: string, v: unknown) => { q.gt.push([c, v]); return b }
        b.or = (f: string, o?: { referencedTable?: string }) => { if (o?.referencedTable === 'wbs_items') q.itemOr.push(f); return b }
        b.order = () => b
        b.limit = (n: number) => { q.limit = n; return b }
        b.range = (a: number, z: number) => { q.range = [a, z]; return b }
        b.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(run(q)).then(res, rej)
        return b
      }
      const resp: Resp = (queues[table] ?? []).shift() ?? { data: null, error: null }
      for (const k of ['or', 'select', 'update', 'eq', 'in', 'limit', 'order', 'range', 'gt']) b[k] = () => b
      b.maybeSingle = async () => ({ data: resp.data ?? null, error: resp.error ?? null })
      b.then = (r: (v: unknown) => unknown) =>
        Promise.resolve({ data: resp.data ?? null, error: resp.error ?? null, count: resp.count ?? (Array.isArray(resp.data) ? resp.data.length : 0) }).then(r)
      return b
    }),
    auth: { admin: { getUserById: vi.fn(ownerLookup()) } },
  }
  mocks.createAdminClient.mockReturnValue(admin)
  return { queries }
}

const get = (qs: string) => mineGET(new NextRequest(`http://l/api/v1/agent/work/mine?${qs}`, { headers: { Authorization: `Bearer ${RUNNER.token}` } }))
const ids = (rows: Array<{ id: string }>) => rows.map(r => r.id)
/** 착수 대기 주문을 읽은 조회들 */
const readyQueries = (queries: Query[]) => queries.filter(q => q.table === 'agent_work_orders' && q.eq.some(([c, v]) => c === 'status' && v === 'ready'))

beforeEach(() => {
  process.env.AGENT_API_ENABLED = 'true'
  vi.clearAllMocks()
})

describe('work/mine scope=assigned — 끝난 작업의 착수 대기 주문은 싣지 않는다', () => {
  it('단계가 끝남(xx)이거나 실적 100% 인 작업의 ready 주문은 빠지고, 끝나지 않은 작업의 것만 남는다', async () => {
    const { queries } = useDb(
      [
        order('o-open', 'w-open', 'ready'), order('o-done', 'w-done', 'ready'), order('o-pct', 'w-pct', 'ready'), order('o-live', 'w-live', 'claimed'),
        order('o-stage', 'w-stage', 'ready'), order('o-stage-null', 'w-stage-null', 'ready'),
      ],
      [
        item('w-open', 'as', 0), item('w-done', 'xx', 100), item('w-pct', 'as', 100), item('w-live', 'ip', 30),
        item('w-stage', 'xx', 80), item('w-stage-null', 'xx', null),   // 단계만 끝난 작업 — 실적 축으로는 잡히지 않는다
      ],
    )
    const res = await get('scope=assigned')
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(ids(body.assigned).sort()).toEqual(['o-live', 'o-open'])
    // 끝난 작업의 id 는 착수 대기 조회에 아예 싣지 않는다 — 읽고 나서 버리면 limit 을 그 주문들이 먼저 채운다
    const asked = readyQueries(queries).flatMap(q => q.in.filter(([c]) => c === 'wbs_item_id').flatMap(([, v]) => v))
    expect(asked.sort()).toEqual(['w-live', 'w-open'])
  })

  it('끝난 작업의 주문이 우선순위가 높아도 limit 을 먹지 않는다 — 끝나지 않은 작업의 착수 대기가 limit 까지 실린다', async () => {
    useDb(
      [
        order('g-1', 'd-1', 'ready', { priority: 100 }), order('g-2', 'd-2', 'ready', { priority: 100 }), order('g-3', 'd-3', 'ready', { priority: 100 }),
        order('r-1', 'w-1', 'ready', { created_at: '2026-12-02T00:00:00Z' }), order('r-2', 'w-2', 'ready', { created_at: '2026-12-03T00:00:00Z' }),
      ],
      [item('d-1', 'xx', 100), item('d-2', 'xx', 100), item('d-3', 'xx', 100), item('w-1', 'as', 0), item('w-2', null, null)],
    )
    const body = await (await get('scope=assigned&limit=2')).json()
    expect(ids(body.assigned)).toEqual(['r-1', 'r-2'])
  })

  it('배정된 작업이 전부 끝났으면 착수 대기 조회를 하지 않는다. 쥐고 있는 주문(작업 중·승인 대기)은 종전대로 읽는다', async () => {
    const { queries } = useDb(
      [order('g-1', 'd-1', 'ready'), order('rp-1', 'd-2', 'reported')],
      [item('d-1', 'xx', 100), item('d-2', 'xx', 100)],
    )
    const body = await (await get('scope=assigned')).json()
    expect(ids(body.assigned)).toEqual(['rp-1'])
    expect(readyQueries(queries)).toHaveLength(0)
  })

  it('응답의 item 은 종전 키 그대로다 — 끝남 판정에 읽은 단계·실적을 싣지 않는다', async () => {
    useDb([order('o-open', 'w-open', 'ready')], [item('w-open', 'as', 0)])
    const body = await (await get('scope=assigned')).json()
    expect(Object.keys(body.assigned[0].item)).toEqual(['id', 'code', 'name', 'planned_start', 'planned_end'])
    expect(Object.keys(body.assigned[0])).toEqual(['id', 'project_id', 'status', 'priority', 'instructions', 'claimed_at', 'wbs_item_id', 'created_at', 'item'])
  })
})

describe('work/mine scope=available — 끝난 작업·지워진 작업의 착수 대기 주문은 싣지 않는다', () => {
  it('끝나지 않은 작업의 주문만 남는다 — 끝난 작업도, 항목이 지워진 주문도 착수가 거부되므로(409) 싣지 않는다. 주문 행의 키는 종전 그대로다', async () => {
    useDb(
      [
        order('o-open', 'w-open', 'ready'), order('o-new', 'w-new', 'ready'), order('o-done', 'w-done', 'ready'), order('o-pct', 'w-pct', 'ready'), order('o-orphan', null, 'ready'),
        order('o-stage', 'w-stage', 'ready'), order('o-stage-null', 'w-stage-null', 'ready'),
      ],
      [
        item('w-open', 'ip', 30), item('w-new', null, null), item('w-done', 'xx', 100), item('w-pct', null, 100),
        item('w-stage', 'xx', 80), item('w-stage-null', 'xx', null),   // 단계만 끝난 작업
      ],
    )
    const res = await get('scope=available')
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(ids(body.available).sort()).toEqual(['o-new', 'o-open'])
    for (const row of body.available) {
      expect(Object.keys(row)).toEqual(['id', 'project_id', 'status', 'priority', 'instructions', 'claimed_at', 'wbs_item_id', 'created_at', 'item'])
    }
  })

  it('앞쪽에 끝난 작업·지워진 작업의 주문이 아무리 많아도 뒤의 진짜 착수 대기가 limit 까지 실린다 — 조회 한 번으로 거른다', async () => {
    // 읽고 나서 버리면 limit 을 그 주문들이 먼저 채운다. 쪽을 넘겨 채우면 훑는 양에 상한이 필요하고, 상한을 넘으면 "착수 대기 없음" 으로 보인다
    const ghosts = Array.from({ length: 300 }, (_, i) => order(`g-${i}`, i % 2 ? `d-${i}` : null, 'ready', { priority: 100, created_at: '2026-11-01T00:00:00Z' }))
    const real = [order('r-1', 'w-1', 'ready', { created_at: '2026-12-01T00:00:00Z' }), order('r-2', 'w-2', 'ready', { created_at: '2026-12-02T00:00:00Z' }), order('r-3', 'w-3', 'ready', { created_at: '2026-12-03T00:00:00Z' })]
    const { queries } = useDb(
      [...ghosts, ...real],
      [...ghosts.filter(g => g.wbs_item_id).map(g => item(g.wbs_item_id as string, 'xx', 100)), item('w-1', 'as', 0), item('w-2', 'as', 0), item('w-3', 'as', 0)],
    )
    const body = await (await get('scope=available&limit=2')).json()
    expect(ids(body.available)).toEqual(['r-1', 'r-2'])
    expect(readyQueries(queries)).toHaveLength(1)
    expect(readyQueries(queries)[0].limit).toBe(2)
  })
})

describe('work/mine scope=claimed — 쥐고 있는 주문은 작업 상태와 무관하게 보인다', () => {
  it('claimed 구획은 끝남 판정을 하지 않는다 — 내가 쥔 주문은 그 작업이 끝난 상태여도 보여야 정리할 수 있다', async () => {
    useDb(
      [order('c-1', 'w-1', 'claimed', { claimed_by_user_id: CRED_OWNER }), order('c-2', 'w-2', 'reported', { claimed_by_user_id: CRED_OWNER })],
      [item('w-1', 'xx', 100), item('w-2', 'im', 80)],
    )
    const res = await get('scope=claimed')
    expect(res.status).toBe(200)
    expect(ids((await res.json()).claimed).sort()).toEqual(['c-1', 'c-2'])
  })
})
