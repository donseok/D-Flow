import { beforeEach, describe, expect, it, vi } from 'vitest'
import { matchesOr } from '../fixtures/postgrestOr'

// 프로젝트 강제 완료와 화면에 보이지 않는 에이전트 주문(2026-12-23 점검).
// RPC force_complete_project(0070)는 프로젝트에 살아 있는 주문(ready·claimed·reported)이 하나라도 있으면 거부하고, 화면은 "승인 또는 위임을
// 정리한 뒤 다시 시도하세요" 라고 답한다. 그런데 두 가지 주문은 어느 화면에도 나오지 않는다 — 끝난 작업에 남은 착수 대기 주문(위임 표·좌석표가
// 그리지 않는다)과 작업이 지워져 주인이 없는 주문. 사람은 무엇을 정리해야 하는지 알 길이 없다. 그래서 막혔을 때 그 둘만 치우고 한 번 더 시도한다.
// 가짜 DB 는 조건을 실제로 적용하고, 가짜 RPC 는 0070 과 같은 순서(이름 → 주문)로 거부한다.
const mocks = vi.hoisted(() => ({ createServerClient: vi.fn(), adminFor: vi.fn(), requireProjectAdmin: vi.fn(), revalidatePath: vi.fn(), rpc: vi.fn() }))
vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidatePath }))
vi.mock('next/server', async (orig) => ({ ...(await orig<typeof import('next/server')>()), after: vi.fn() }))
vi.mock('@/lib/authz', () => ({ requireProjectAdmin: mocks.requireProjectAdmin, requireWorkspaceAdmin: vi.fn(), getActorViewState: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createServerClient: mocks.createServerClient }))
vi.mock('@/lib/supabase/adminFor', () => ({ adminFor: mocks.adminFor }))
vi.mock('@/lib/data/snapshots', () => ({ recordProgressSnapshot: vi.fn() }))

import { forceCompleteProject } from '@/app/actions/project'
import { makeAdminActor } from '../fixtures/actor'

const P1 = '11111111-1111-4111-8111-111111111111'
const P2 = '22222222-2222-4222-8222-222222222222'
const NAME = '점심 앱'
const LOCKED = '승인이 필요하거나 에이전트에 위임된 작업이 있습니다. 승인 또는 위임을 정리한 뒤 다시 시도하세요. 변경된 작업은 없습니다.'
const LIVE = ['ready', 'claimed', 'reported']
type Row = Record<string, unknown>
type Item = { stage: string | null; actual_pct: number | null }
type Order = { id: string; project_id: string; wbs_item_id: string | null; status: string; claimed_by?: string | null }

let items: Record<string, Item> = {}
let orders: Order[] = []
/** 그 종류의 호출이 차례로 낼 오류(null 은 그 차례를 성공으로 넘긴다) */
let fail: { select?: Array<{ message: string } | null>; update?: Array<{ message: string } | null> } = {}
/** 서버가 한 응답에 싣는 행 수의 상한(PostgREST max_rows 흉내) */
let cap = Infinity
let inSizes: number[] = []
let err: ReturnType<typeof vi.spyOn>

const admin = {
  from(table: string) {
    if (table !== 'agent_work_orders') throw new Error(`이 경로가 읽을 표가 아니다: ${table}`)
    let op: 'select' | 'update' = 'select'
    let patch: Row = {}
    let limit = Infinity
    let inner = false
    // 실제 서버처럼 건수는 청한 때만(count: 'exact') 주고, 정렬은 청한 열로만 한다 — 늘 주면 코드에서 그것이 빠져도 검사가 모른다
    let wantsCount = false
    let orderBy: string | null = null
    const preds: Array<(o: Order) => boolean> = []
    const b: Record<string, unknown> = {}
    b.select = (cols: string, opts?: { count?: string }) => { inner = cols.includes('wbs_items!inner'); wantsCount = opts?.count === 'exact'; return b }
    b.update = (p: Row, opts?: { count?: string }) => { op = 'update'; patch = p; wantsCount = opts?.count === 'exact'; return b }
    b.eq = (c: string, v: unknown) => { preds.push(o => (o as Row)[c] === v); return b }
    b.is = (c: string, v: unknown) => { preds.push(o => ((o as Row)[c] ?? null) === v); return b }
    b.gt = (c: string, v: string) => { preds.push(o => String((o as Row)[c]) > v); return b }
    b.in = (c: string, vs: unknown[]) => { inSizes.push(vs.length); preds.push(o => vs.includes((o as Row)[c])); return b }
    b.or = (f: string, opts?: { referencedTable?: string }) => {
      if (opts?.referencedTable !== 'wbs_items' || !inner) throw new Error('작업의 열은 안쪽 조인을 붙이고 그 표로 걸러야 한다')
      preds.push(o => o.wbs_item_id !== null && matchesOr(items[o.wbs_item_id] as unknown as Row, f))
      return b
    }
    b.order = (c: string) => { orderBy = c; return b }
    b.limit = (n: number) => { limit = n; return b }
    const exec = () => {
      const error = fail[op]?.shift() ?? null
      if (error) return { data: null, error, count: null }
      const hit = orders.filter(o => (!inner || o.wbs_item_id !== null) && preds.every(p => p(o)))
      const count = wantsCount ? hit.length : null
      if (op === 'update') { for (const o of hit) Object.assign(o, patch); return { data: null, error: null, count } }
      const sorted = orderBy ? [...hit].sort((a, z) => String((a as Row)[orderBy!]).localeCompare(String((z as Row)[orderBy!]))) : hit
      return { data: sorted.slice(0, Math.min(limit, cap)).map(o => ({ ...o })), error: null, count }
    }
    b.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve().then(exec).then(res, rej)
    return b
  },
}
const order = (id: string, itemId: string | null, status: string, project = P1): Order => ({ id, project_id: project, wbs_item_id: itemId, status })
const statusOf = (id: string) => orders.find(o => o.id === id)?.status

beforeEach(() => {
  vi.clearAllMocks()
  items = {}; orders = []; fail = {}; cap = Infinity; inSizes = []
  err = vi.spyOn(console, 'error').mockImplementation(() => {})
  mocks.requireProjectAdmin.mockResolvedValue({ ok: true, actor: makeAdminActor(P1) })
  mocks.adminFor.mockImplementation((scope: Record<string, string>) => ({ ...scope, admin }))
  mocks.rpc.mockImplementation(async (_fn: string, args: { p_project_id: string; p_expected_name: string }) => {
    if (args.p_expected_name !== NAME) return { data: null, error: { message: 'PROJECT_NAME_MISMATCH' } }
    if (orders.some(o => o.project_id === args.p_project_id && LIVE.includes(o.status))) return { data: null, error: { message: 'WORKFLOW_ACTUAL_LOCKED' } }
    return { data: 3, error: null }
  })
  mocks.createServerClient.mockResolvedValue({ rpc: mocks.rpc })
})

describe('프로젝트 강제 완료 — 화면에 보이지 않는 에이전트 주문', () => {
  it('막는 주문이 없으면 한 번에 끝나고 주문을 건드리지 않는다', async () => {
    items = { a: { stage: 'xx', actual_pct: 100 } }
    orders = [order('o-a', 'a', 'approved')]
    expect(await forceCompleteProject(P1, NAME)).toEqual({ ok: true, changed: 3 })
    expect(mocks.rpc).toHaveBeenCalledTimes(1)
    expect(mocks.adminFor).not.toHaveBeenCalled()
  })
  it('끝난 작업에 남은 착수 대기 주문과 주인 없는 주문만 막고 있으면 치우고 끝낸다 — 승인·취소된 주문과 다른 프로젝트는 그대로다', async () => {
    items = { a: { stage: 'xx', actual_pct: 100 }, b: { stage: null, actual_pct: 100 }, c: { stage: 'xx', actual_pct: null }, z: { stage: 'xx', actual_pct: 100 } }
    orders = [
      order('o-a', 'a', 'ready'), order('o-a-old', 'a', 'approved'), order('o-b', 'b', 'ready'), order('o-c', 'c', 'ready'),
      { ...order('o-gone', null, 'claimed'), claimed_by: 'pc-a' }, order('o-gone-old', null, 'approved'),
      order('o-z', 'z', 'ready', P2), order('o-z-gone', null, 'ready', P2),
    ]
    expect(await forceCompleteProject(P1, NAME)).toEqual({ ok: true, changed: 3 })
    expect(['o-a', 'o-b', 'o-c', 'o-gone'].map(statusOf)).toEqual(['cancelled', 'cancelled', 'cancelled', 'cancelled'])
    expect(orders.find(o => o.id === 'o-gone')?.claimed_by).toBeNull()
    expect([statusOf('o-a-old'), statusOf('o-gone-old')]).toEqual(['approved', 'approved'])
    expect([statusOf('o-z'), statusOf('o-z-gone')]).toEqual(['ready', 'ready'])
    expect(mocks.adminFor).toHaveBeenCalledWith({ projectId: P1 })   // 가드가 판정한 그 프로젝트로만
    expect(mocks.rpc).toHaveBeenCalledTimes(2)
  })
  it('끝나지 않은 작업의 주문이 함께 있으면 거부한다 — 그 주문은 건드리지 않고, 다시 시도는 한 번뿐이다', async () => {
    items = { a: { stage: 'xx', actual_pct: 100 }, open: { stage: 'as', actual_pct: 0 }, fresh: { stage: null, actual_pct: null } }
    orders = [order('o-a', 'a', 'ready'), order('o-open', 'open', 'ready'), order('o-fresh', 'fresh', 'ready')]
    expect(await forceCompleteProject(P1, NAME)).toEqual({ ok: false, error: LOCKED })
    expect([statusOf('o-open'), statusOf('o-fresh')]).toEqual(['ready', 'ready'])
    expect(mocks.rpc).toHaveBeenCalledTimes(2)
  })
  it('끝난 작업이라도 에이전트가 쥔 주문은 건드리지 않는다 — 결과가 바뀌는 중이다. 치운 것이 없으면 다시 부르지 않는다', async () => {
    items = { a: { stage: 'xx', actual_pct: 100 }, b: { stage: 'im', actual_pct: 100 } }
    orders = [order('o-a', 'a', 'claimed'), order('o-b', 'b', 'reported')]
    expect(await forceCompleteProject(P1, NAME)).toEqual({ ok: false, error: LOCKED })
    expect([statusOf('o-a'), statusOf('o-b')]).toEqual(['claimed', 'reported'])
    expect(mocks.rpc).toHaveBeenCalledTimes(1)
  })
  it('이름이 다르면 아무것도 치우지 않는다', async () => {
    items = { a: { stage: 'xx', actual_pct: 100 } }
    orders = [order('o-a', 'a', 'ready')]
    expect((await forceCompleteProject(P1, '다른 이름')).ok).toBe(false)
    expect(statusOf('o-a')).toBe('ready')
    expect(mocks.adminFor).not.toHaveBeenCalled()
  })
  it('관리자가 아니면 RPC 도 주문도 부르지 않는다', async () => {
    mocks.requireProjectAdmin.mockResolvedValue({ ok: false, error: '권한이 없습니다.' })
    expect(await forceCompleteProject(P1, NAME)).toEqual({ ok: false, error: '권한이 없습니다.' })
    expect(mocks.rpc).not.toHaveBeenCalled()
    expect(mocks.adminFor).not.toHaveBeenCalled()
  })
  const BOOM = { message: 'relation "x" boom' }
  it.each([
    ['주인 없는 주문의 취소', { update: [BOOM] }],
    ['끝난 작업의 주문 읽기', { select: [BOOM] }],
    ['끝난 작업의 주문 취소', { update: [null, BOOM] }],
  ])('치우지 못하면(%s 실패) 다시 시도하지 않는다 — 고정 문구로 답하고 원문은 로그에만 남긴다', async (_name, failing) => {
    items = { a: { stage: 'xx', actual_pct: 100 } }
    orders = [order('o-a', 'a', 'ready')]
    fail = failing
    const r = await forceCompleteProject(P1, NAME)
    expect(r).toEqual({ ok: false, error: '끝났거나 지워진 작업에 남은 에이전트 주문을 정리하지 못해 완료하지 않았습니다. 변경된 작업은 없습니다. 잠시 뒤 다시 시도하세요.' })
    expect(mocks.rpc).toHaveBeenCalledTimes(1)
    expect(err.mock.calls.flat().map((a: unknown) => String(JSON.stringify(a) ?? a)).join(' ')).toContain('boom')
  })
  it('주문이 많아 한 응답에 다 담기지 않아도 끝까지 치운다 — 하나라도 남으면 또 거부된다', async () => {
    cap = 40
    const pad = (n: number) => String(n).padStart(4, '0')
    // 거꾸로 넣는다 — 정렬을 청하지 않으면 쪽 사이에서 행이 빠진다
    for (let i = 129; i >= 0; i--) { items[`i${pad(i)}`] = { stage: 'xx', actual_pct: 100 }; orders.push(order(`o${pad(i)}`, `i${pad(i)}`, 'ready')) }
    expect(await forceCompleteProject(P1, NAME)).toEqual({ ok: true, changed: 3 })
    expect(orders.every(o => o.status === 'cancelled')).toBe(true)
    expect(Math.max(...inSizes)).toBeLessThanOrEqual(100)
  })
})
