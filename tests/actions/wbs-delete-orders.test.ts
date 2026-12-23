import { beforeEach, describe, expect, it, vi } from 'vitest'

// 작업을 지울 때 그 작업(과 하위)에 걸린 에이전트 주문(2026-12-23 점검 4.2-③).
// 주문의 wbs_item_id 는 ON DELETE SET NULL 이라, 작업을 지우면 주문은 주인 없이 남는다 — 위임·승인 화면과 좌석표는 작업을 축으로
// 그리므로 그 주문은 사람 눈에서 사라지는데, 에이전트는 계속 일하고(쥔 주문) 아무 PC 나 집어갈 수 있다(착수 대기 주문).
//  - 에이전트가 쥔 주문(작업 중·승인 대기)이 범위 안에 있으면 지우지 않는다 — 쥔 작업은 사람이 바꾸지 못한다는 원칙과 같다.
//  - 단 에이전트 모듈이 꺼진 프로젝트는 막지 않는다 — 쥔 주문을 풀 화면(위임·승인)이 닫혀 있어, 막으면 그 작업을 영영 지울 수 없다.
//  - 남은 주문은 삭제가 끝난 뒤 취소한다(삭제가 실패하면 그대로 둔다 — 살아 있는 작업의 상주 주문을 잃지 않는다).
// 가짜 DB 는 조건(eq·in·is·gt·limit)을 실제로 적용하고 작업 삭제의 연쇄(하위 삭제 · 주문의 항목 칸 비움)를 흉내 낸다.
const mocks = vi.hoisted(() => ({
  createServerClient: vi.fn(), adminFor: vi.fn(), requireProjectAdmin: vi.fn(), requireProjectMember: vi.fn(), resolveProjectId: vi.fn(),
  revalidatePath: vi.fn(), enqueueIndexChange: vi.fn(async () => {}),
}))
vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidatePath }))
vi.mock('next/server', async (orig) => ({ ...(await orig<typeof import('next/server')>()), after: vi.fn() }))
vi.mock('@/lib/authz', () => ({
  requireProjectMember: mocks.requireProjectMember, requireProjectAdmin: mocks.requireProjectAdmin,
  requireSuperuser: vi.fn(), resolveProjectId: mocks.resolveProjectId, getActor: vi.fn(),
}))
vi.mock('@/lib/auth', () => ({ getSession: vi.fn(), getDisplayName: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createServerClient: mocks.createServerClient }))
vi.mock('@/lib/supabase/adminFor', () => ({ adminFor: mocks.adminFor }))
vi.mock('@/lib/data/snapshots', () => ({ recordProgressSnapshot: vi.fn() }))
vi.mock('@/lib/ai/index/enqueueChange', () => ({ enqueueIndexChange: mocks.enqueueIndexChange }))

import { deleteWbsItem } from '@/app/actions/wbs'
import { moduleState } from '@/lib/modules/gate'
import { makeAdminActor } from '../fixtures/actor'

const P1 = '11111111-1111-4111-8111-111111111111'
const P2 = '22222222-2222-4222-8222-222222222222'
type Item = {
  id: string; project_id: string; parent_id: string | null
  name?: string; dev_workflow?: boolean; tags?: string[]; stage?: string | null; actual_pct?: number | null
}
type Order = {
  id: string; project_id: string; wbs_item_id: string | null; status: string; updated_at?: string
  claimed_by?: string | null; claimed_by_user_id?: string | null; claimed_by_credential_id?: string | null; claimed_at?: string | null
}
type Row = Record<string, unknown>

let items: Item[] = []
let orders: Order[] = []
/** `<표>:<select|update|delete|insert>` → 그 호출이 낼 오류. 한 번 쓰면 지운다. 단건 읽기(maybeSingle)는 `<표>:select:one` 이다 —
 *  부르는 즉시 실행되어, 같은 열쇠를 쓰면 함께 나가는 목록 조회의 실패를 대신 가져간다 */
let fail: Record<string, { message: string }> = {}
/** 서버가 한 응답에 싣는 행 수의 상한(PostgREST max_rows 흉내) */
let cap = Infinity
/** 호출 기록 — `<client>:<op>:<표>` */
let calls: string[] = []
/** in() 에 실린 목록 길이 — 주소 길이 한도 때문에 나눠 실어야 한다 */
let inSizes: number[] = []
/** 삭제가 실행되기 직전에 끼어드는 일(다른 요청 흉내) */
let beforeDelete: (() => void) | null = null

function client(name: 'session' | 'admin') {
  return {
    from(table: 'wbs_items' | 'agent_work_orders') {
      let op: 'select' | 'update' | 'delete' | 'insert' = 'select'
      let patch: Row = {}
      let limit = Infinity
      let orderBy: string | null = null
      const preds: Array<(r: Row) => boolean> = []
      const b: Record<string, unknown> = {}
      b.select = () => b
      b.update = (p: Row) => { op = 'update'; patch = p; return b }
      b.delete = () => { op = 'delete'; return b }
      b.insert = (p: Row) => { op = 'insert'; patch = p; return b }
      b.eq = (c: string, v: unknown) => { preds.push(r => r[c] === v); return b }
      b.is = (c: string, v: unknown) => { preds.push(r => (r[c] ?? null) === v); return b }
      b.gt = (c: string, v: string) => { preds.push(r => String(r[c]) > v); return b }
      b.in = (c: string, vs: unknown[]) => { inSizes.push(vs.length); preds.push(r => vs.includes(r[c])); return b }
      b.order = (c: string) => { orderBy = c; return b }
      b.limit = (n: number) => { limit = n; return b }
      const exec = (one = false) => {
        calls.push(`${name}:${op}:${table}`)
        const key = `${table}:${op}${one && op === 'select' ? ':one' : ''}`
        if (fail[key]) { const error = fail[key]; delete fail[key]; return { data: null, error, count: null } }
        if (op === 'insert') {
          const row = { status: 'ready', ...patch, id: `new-${orders.length}` } as unknown as Order
          orders.push(row)
          return { data: [{ id: row.id }], error: null, count: null }
        }
        if (op === 'delete') beforeDelete?.()
        const all = (table === 'wbs_items' ? items : orders) as unknown as Row[]
        const hit = all.filter(r => preds.every(p => p(r)))
        if (op === 'select') {
          const sorted = orderBy ? [...hit].sort((a, z) => String(a[orderBy!]).localeCompare(String(z[orderBy!]))) : hit
          return { data: sorted.slice(0, Math.min(limit, cap)).map(r => ({ ...r })), error: null, count: hit.length }
        }
        if (op === 'update') { for (const r of hit) Object.assign(r, patch); return { data: null, error: null, count: null } }
        // delete — 작업 표만 지운다. 하위를 연쇄로 지우고(parent_id CASCADE) 그 주문의 항목 칸을 비운다(SET NULL)
        const gone = new Set(hit.map(r => r.id as string))
        for (let grew = true; grew;) {
          grew = false
          for (const it of items) if (it.parent_id && gone.has(it.parent_id) && !gone.has(it.id)) { gone.add(it.id); grew = true }
        }
        items = items.filter(it => !gone.has(it.id))
        for (const o of orders) if (o.wbs_item_id && gone.has(o.wbs_item_id)) o.wbs_item_id = null
        return { data: null, error: null, count: null }
      }
      b.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve().then(() => exec()).then(res, rej)
      b.maybeSingle = async () => { const r = exec(true); return { ...r, data: (r.data as Row[] | null)?.[0] ?? null } }
      b.single = b.maybeSingle
      return b
    },
  }
}
const item = (id: string, parent: string | null = null, project = P1): Item => ({ id, project_id: project, parent_id: parent })
const order = (id: string, itemId: string | null, status: string, project = P1): Order => ({ id, project_id: project, wbs_item_id: itemId, status })
const statusOf = (id: string) => orders.find(o => o.id === id)?.status
const RAW = 'relation "x" boom'
let err: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  vi.clearAllMocks()
  items = []; orders = []; fail = {}; cap = Infinity; calls = []; inSizes = []; beforeDelete = null
  vi.mocked(moduleState).mockResolvedValue('on')
  err = vi.spyOn(console, 'error').mockImplementation(() => {})
  mocks.resolveProjectId.mockResolvedValue({ ok: true, projectId: P1 })
  mocks.requireProjectAdmin.mockResolvedValue({ ok: true, actor: makeAdminActor(P1) })
  mocks.createServerClient.mockResolvedValue(client('session'))
  mocks.adminFor.mockImplementation((scope: Record<string, string>) => ({ ...scope, admin: client('admin') }))
})

describe('deleteWbsItem — 착수 대기 주문은 삭제 뒤 취소한다', () => {
  it('리프를 지우면 그 작업의 착수 대기 주문이 취소되고, 다른 작업의 주문은 그대로다', async () => {
    items = [item('a'), item('b')]
    orders = [order('o-a', 'a', 'ready'), order('o-b', 'b', 'ready')]
    expect(await deleteWbsItem('a')).toEqual({ ok: true })
    expect(items.map(i => i.id)).toEqual(['b'])
    expect(statusOf('o-a')).toBe('cancelled')
    expect(statusOf('o-b')).toBe('ready')
  })
  it('묶음을 지우면 몇 단계 아래 하위 작업의 착수 대기 주문까지 취소된다 — 범위 밖 형제는 그대로다', async () => {
    items = [item('root'), item('mid', 'root'), item('leaf1', 'mid'), item('leaf2', 'mid'), item('sib')]
    orders = [order('o1', 'leaf1', 'ready'), order('o2', 'leaf2', 'ready'), order('o3', 'sib', 'ready')]
    expect(await deleteWbsItem('root')).toEqual({ ok: true })
    expect(items.map(i => i.id)).toEqual(['sib'])
    expect([statusOf('o1'), statusOf('o2'), statusOf('o3')]).toEqual(['cancelled', 'cancelled', 'ready'])
  })
  it('끝난 주문(승인·취소)은 건드리지 않는다 — 이력이다', async () => {
    items = [item('a')]
    orders = [order('o-ok', 'a', 'approved'), order('o-x', 'a', 'cancelled')]
    expect(await deleteWbsItem('a')).toEqual({ ok: true })
    expect([statusOf('o-ok'), statusOf('o-x')]).toEqual(['approved', 'cancelled'])
    expect(calls).not.toContain('admin:update:agent_work_orders')   // 취소할 것이 없으면 쓰지 않는다
  })
  it('취소는 삭제 뒤에 한다 — 순서: 하위·주문 읽기 → 삭제 → 취소', async () => {
    items = [item('a')]
    orders = [order('o-a', 'a', 'ready')]
    await deleteWbsItem('a')
    const iDelete = calls.indexOf('session:delete:wbs_items'), iCancel = calls.indexOf('admin:update:agent_work_orders')
    expect(calls.indexOf('admin:select:agent_work_orders')).toBeLessThan(iDelete)
    expect(iDelete).toBeGreaterThanOrEqual(0)
    expect(iDelete).toBeLessThan(iCancel)
  })
  it('삭제가 실패하면 주문을 취소하지 않는다 — 살아 있는 작업의 상주 주문을 잃지 않는다', async () => {
    items = [item('a')]
    orders = [order('o-a', 'a', 'ready')]
    fail['wbs_items:delete'] = { message: RAW }
    const r = await deleteWbsItem('a')
    expect(r).toEqual({ ok: false, error: '삭제하지 못했습니다 — 잠시 후 다시 시도하세요.' })
    expect(statusOf('o-a')).toBe('ready')
    expect(calls).not.toContain('admin:update:agent_work_orders')
  })
  it('삭제가 0행이었으면(RLS 가 조용히 막음) 살아 있는 작업의 주문을 취소하지 않는다 — 항목 칸이 빈 주문만 취소한다', async () => {
    items = [item('a')]
    orders = [order('o-a', 'a', 'ready')]
    const session = client('session')
    // 삭제 조건에 아무것도 맞지 않게 한다 — 오류 없이 0행
    const from = session.from.bind(session)
    session.from = ((table: 'wbs_items' | 'agent_work_orders') => {
      const b = from(table) as Record<string, (...a: unknown[]) => unknown>
      const del = b.delete
      b.delete = () => { del(); b.eq('id', 'no-such-row'); b.eq = () => b; return b }
      return b
    }) as typeof session.from
    mocks.createServerClient.mockResolvedValue(session)
    await deleteWbsItem('a')
    expect(items.map(i => i.id)).toEqual(['a'])
    expect(statusOf('o-a')).toBe('ready')
  })
  it('취소가 실패해도 삭제는 끝났다 — 성공으로 답하고 실패는 로그에 남긴다', async () => {
    items = [item('a')]
    orders = [order('o-a', 'a', 'ready')]
    fail['agent_work_orders:update'] = { message: RAW }
    expect(await deleteWbsItem('a')).toEqual({ ok: true })
    expect(items).toEqual([])
    expect(err.mock.calls.some((c: unknown[]) => c.some((x: unknown) => String(JSON.stringify(x) ?? x).includes('boom')))).toBe(true)
  })
})

describe('deleteWbsItem — 에이전트가 쥔 주문이 있으면 지우지 않는다', () => {
  it('작업 중(claimed) 주문이 있는 리프는 지울 수 없다', async () => {
    items = [item('a')]
    orders = [order('o-a', 'a', 'claimed')]
    const r = await deleteWbsItem('a')
    expect(r.ok).toBe(false)
    expect(r.error).toContain('1건')
    expect(r.error).toContain('지울 수 없습니다')
    expect(items.map(i => i.id)).toEqual(['a'])
    expect(statusOf('o-a')).toBe('claimed')
    expect(calls).not.toContain('session:delete:wbs_items')
  })
  it('승인 대기(reported) 주문도 같다', async () => {
    items = [item('a')]
    orders = [order('o-a', 'a', 'reported')]
    expect((await deleteWbsItem('a')).ok).toBe(false)
    expect(calls).not.toContain('session:delete:wbs_items')
  })
  it('묶음의 하위에 쥔 주문이 하나라도 있으면 묶음 전체를 지우지 않고, 다른 착수 대기 주문도 건드리지 않는다', async () => {
    items = [item('root'), item('mid', 'root'), item('leaf1', 'mid'), item('leaf2', 'mid')]
    orders = [order('o1', 'leaf1', 'claimed'), order('o2', 'leaf2', 'ready')]
    const r = await deleteWbsItem('root')
    expect(r.ok).toBe(false)
    expect(items).toHaveLength(4)
    expect([statusOf('o1'), statusOf('o2')]).toEqual(['claimed', 'ready'])
  })
  it('범위 밖(형제·다른 프로젝트)의 쥔 주문은 막지 않는다', async () => {
    items = [item('a'), item('sib'), item('z', null, P2)]
    orders = [order('o-s', 'sib', 'claimed'), order('o-z', 'z', 'claimed', P2)]
    expect(await deleteWbsItem('a')).toEqual({ ok: true })
  })
})

describe('deleteWbsItem — 쥔 주문이 있을 때 에이전트 모듈의 상태', () => {
  const held = (id: string, itemId: string, status: 'claimed' | 'reported'): Order => ({
    ...order(id, itemId, status), claimed_by: 'pc-a', claimed_by_user_id: 'u-1', claimed_by_credential_id: 'k-1', claimed_at: '2026-12-23T00:00:00Z',
  })
  it('모듈이 꺼진 프로젝트는 막지 않는다 — 쥔 주문을 풀 화면이 닫혀 있다. 지우고 나서 그 주문까지 취소하고 점유 흔적을 지운다', async () => {
    vi.mocked(moduleState).mockResolvedValue('off')
    items = [item('root'), item('a', 'root'), item('b', 'root'), item('c', 'root'), item('sib')]
    orders = [held('o-a', 'a', 'claimed'), held('o-b', 'b', 'reported'), order('o-c', 'c', 'ready'), held('o-s', 'sib', 'claimed')]
    expect(await deleteWbsItem('root')).toEqual({ ok: true })
    expect(items.map(i => i.id)).toEqual(['sib'])
    expect(['o-a', 'o-b', 'o-c'].map(statusOf)).toEqual(['cancelled', 'cancelled', 'cancelled'])
    expect(orders.find(o => o.id === 'o-a')).toMatchObject({ claimed_by: null, claimed_by_user_id: null, claimed_by_credential_id: null, claimed_at: null })
    expect(statusOf('o-s')).toBe('claimed')   // 범위 밖
    // 모듈 판정은 그 프로젝트로, service_role 로 한다
    expect(vi.mocked(moduleState)).toHaveBeenCalledWith({ projectId: P1 }, 'agents', expect.objectContaining({ client: expect.anything() }))
  })
  it('모듈 상태를 판정하지 못하면 막는다 — 모르는 채로 에이전트가 쥔 작업을 지우지 않는다', async () => {
    vi.mocked(moduleState).mockResolvedValue('unknown')
    items = [item('a')]
    orders = [held('o-a', 'a', 'claimed')]
    expect((await deleteWbsItem('a')).ok).toBe(false)
    expect(items).toHaveLength(1)
    expect(statusOf('o-a')).toBe('claimed')
  })
  it('쥔 주문이 없으면 모듈을 묻지 않는다', async () => {
    items = [item('a')]
    orders = [order('o-a', 'a', 'ready')]
    expect(await deleteWbsItem('a')).toEqual({ ok: true })
    expect(vi.mocked(moduleState)).not.toHaveBeenCalled()
  })
  it('거부 문구는 두 상태의 푸는 길을 다 말한다 — 승인 대기는 바로 중단할 수 없다(반려한 뒤 중단)', async () => {
    items = [item('a')]
    orders = [held('o-a', 'a', 'reported')]
    const r = await deleteWbsItem('a')
    expect(r.error).toContain('반려한 뒤 중단')
    expect(r.error).toContain('승인하거나')
  })
  it('읽기와 삭제 사이에 착수된 주문도 취소한다 — 작업이 이미 없어 주인 없는 쥔 주문이 된다', async () => {
    items = [item('a')]
    orders = [order('o-a', 'a', 'ready')]
    beforeDelete = () => { Object.assign(orders[0], { status: 'claimed', claimed_by: 'pc-b', claimed_by_user_id: 'u-2' }) }
    expect(await deleteWbsItem('a')).toEqual({ ok: true })
    expect(orders[0]).toMatchObject({ status: 'cancelled', claimed_by: null, claimed_by_user_id: null })
  })
  it('읽기와 삭제 사이에 끝난(승인된) 주문은 건드리지 않는다 — 이력이다', async () => {
    items = [item('a')]
    orders = [order('o-a', 'a', 'ready')]
    beforeDelete = () => { orders[0].status = 'approved' }
    expect(await deleteWbsItem('a')).toEqual({ ok: true })
    expect(statusOf('o-a')).toBe('approved')
  })
})

// 첫 하위를 넣으면 부모의 실적은 비워진다(하위에서 계산하므로 — discardRolledUpActual). 실적 100% 인 채로 맡긴 작업은 주문이 없는데(끝난 작업에는
// 만들지 않는다), 거기에 하위를 넣었다 지우면 "위임됨 · 끝나지 않음 · 주문 없음" 이 된다 — 화면은 대기로 보이는데 집어갈 주문이 없어 아무도 시작하지 않는다.
describe('deleteWbsItem — 마지막 하위가 사라져 다시 맨 아래 작업이 된 부모', () => {
  const parent = (over: Partial<Item> = {}): Item => ({ ...item('p'), name: '화면 만들기', dev_workflow: true, tags: ['agent'], stage: 'as', actual_pct: null, ...over })
  const live = () => orders.filter(o => o.wbs_item_id === 'p' && o.status === 'ready')

  it('맡긴 부모에 주문이 없으면 만든다', async () => {
    items = [parent(), item('c', 'p')]
    expect(await deleteWbsItem('c')).toEqual({ ok: true })
    expect(live()).toHaveLength(1)
    expect(live()[0]).toMatchObject({ project_id: P1, instructions: '화면 만들기' })
    // 하위가 지워진 뒤에 만든다 — 먼저 만들면 아직 묶음이라 만들어지지 않는다
    expect(calls.indexOf('admin:insert:agent_work_orders')).toBeGreaterThan(calls.indexOf('session:delete:wbs_items'))
  })
  it('하위가 남아 있으면 아직 묶음이다 — 만들지 않는다', async () => {
    items = [parent(), item('c', 'p'), item('c2', 'p')]
    expect(await deleteWbsItem('c')).toEqual({ ok: true })
    expect(orders).toEqual([])
  })
  it('이미 살아 있는 주문이 있거나, 끝났거나, 개발 흐름이 아닌 부모에는 만들지 않는다', async () => {
    for (const [p, had] of [[parent(), 1], [parent({ stage: 'xx', actual_pct: null }), 0], [parent({ dev_workflow: false }), 0]] as const) {
      items = [p, item('c', 'p')]
      orders = had ? [order('o-p', 'p', 'ready')] : []
      calls = []
      expect(await deleteWbsItem('c')).toEqual({ ok: true })
      expect(orders).toHaveLength(had)
      expect(calls).not.toContain('admin:insert:agent_work_orders')
    }
  })
  it('위임을 해제했거나 맡긴 적이 없는 부모에는 만들지 않는다 — 개발 흐름이 켜져 있어도 에이전트의 일감이 아니다(주문이 생기면 담당자에게 알림까지 간다)', async () => {
    for (const tags of [[], ['backend'], undefined]) {
      items = [parent({ tags }), item('c', 'p')]
      orders = []
      expect(await deleteWbsItem('c')).toEqual({ ok: true })
      expect(orders).toEqual([])
    }
  })
  it('부모가 위임됐는지 읽지 못하면 만들지 않고 로그에 남긴다 — 삭제는 끝났으므로 성공으로 답한다', async () => {
    items = [parent(), item('c', 'p')]
    // 삭제 앞의 부모 조회는 성공하고, 삭제 뒤의 부모 조회만 실패한다
    beforeDelete = () => { fail['wbs_items:select:one'] = { message: RAW } }
    expect(await deleteWbsItem('c')).toEqual({ ok: true })
    expect(orders).toEqual([])
    expect(err.mock.calls.flat().map((x: unknown) => String(JSON.stringify(x) ?? x)).join(' ')).toContain('boom')
  })
  it('주문을 만들지 못해도 삭제는 끝났다 — 성공으로 답하고 실패는 로그에 남긴다', async () => {
    items = [parent(), item('c', 'p')]
    fail['agent_work_orders:insert'] = { message: RAW }
    expect(await deleteWbsItem('c')).toEqual({ ok: true })
    expect(items.map(i => i.id)).toEqual(['p'])
    expect(err.mock.calls.flat().map((x: unknown) => String(JSON.stringify(x) ?? x)).join(' ')).toContain('boom')
  })
  it('삭제가 실패하면 부모를 건드리지 않는다', async () => {
    items = [parent(), item('c', 'p')]
    fail['wbs_items:delete'] = { message: RAW }
    expect((await deleteWbsItem('c')).ok).toBe(false)
    expect(orders).toEqual([])
  })
})

describe('deleteWbsItem — 삭제 앞의 조회가 실패하면 지우지 않는다(모르는 채로 지우지 않는다)', () => {
  it.each([
    // 하위 목록을 못 읽었는데 "하위 없음" 으로 치면, 에이전트가 쥔 하위를 못 보고 통째로 지운다
    ['하위 목록', 'wbs_items:select'],
    ['부모', 'wbs_items:select:one'],
  ])('%s 조회 실패 → 고정 문구, 원문은 로그, 삭제하지 않음', async (_name, key) => {
    items = [item('root'), item('kid', 'root')]
    orders = [order('o-kid', 'kid', 'claimed')]
    fail[key] = { message: RAW }
    const r = await deleteWbsItem('root')
    expect(r).toEqual({ ok: false, error: '하위 항목을 확인하지 못했습니다 — 잠시 후 다시 시도하세요.' })
    expect(JSON.stringify(r)).not.toContain('boom')
    expect(err.mock.calls.flat().map((x: unknown) => String(x instanceof Error ? x.message : JSON.stringify(x) ?? x)).join(' ')).toContain('boom')
    expect(items).toHaveLength(2)
    expect(statusOf('o-kid')).toBe('claimed')
    expect(calls).not.toContain('session:delete:wbs_items')
  })
  it('주문 조회 실패 → 고정 문구, 삭제하지 않음', async () => {
    items = [item('a')]
    orders = [order('o-a', 'a', 'claimed')]
    fail['agent_work_orders:select'] = { message: RAW }
    const r = await deleteWbsItem('a')
    expect(r).toEqual({ ok: false, error: '에이전트 주문을 확인하지 못했습니다 — 잠시 후 다시 시도하세요.' })
    expect(JSON.stringify(r)).not.toContain('boom')
    expect(items).toHaveLength(1)
  })
})

describe('deleteWbsItem — 큰 묶음', () => {
  const pad = (n: number) => String(n).padStart(4, '0')
  it('하위가 수백 개여도 목록을 나눠 싣고(주소 길이 한도) 전부의 주문을 취소한다', async () => {
    items = [item('root'), ...Array.from({ length: 250 }, (_, i) => item(`c${pad(i)}`, 'root'))]
    orders = items.slice(1).map((it, i) => order(`o${pad(i)}`, it.id, 'ready'))
    expect(await deleteWbsItem('root')).toEqual({ ok: true })
    expect(orders.every(o => o.status === 'cancelled')).toBe(true)
    expect(Math.max(...inSizes)).toBeLessThanOrEqual(100)
  })
  it('한 응답에 다 담기지 않는 하위 목록도 끝까지 읽는다 — 잘린 목록으로 판정하지 않는다', async () => {
    cap = 40   // 서버 상한이 요청한 쪽 크기보다 작다
    items = [item('root'), ...Array.from({ length: 130 }, (_, i) => item(`c${pad(i)}`, 'root'))]
    // 마지막 하위(잘리면 못 보는 자리)를 에이전트가 쥐고 있다
    orders = [order('o-last', 'c0129', 'claimed')]
    const r = await deleteWbsItem('root')
    expect(r.ok).toBe(false)
    expect(items).toHaveLength(131)
  })
})
