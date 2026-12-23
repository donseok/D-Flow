// 끝난 작업의 착수 거부(2026-12-23) — 착수 사건(apply_workflow_event 'claim')은 이전 단계를 보지 않고 단계를 '작업 중'으로,
// 실적을 그 단계의 크레딧으로 쓴다. ready 주문은 dev_workflow 리프마다 상주하고(스펙 §3.5) 끝남으로 가는 길은 여럿이라
// (승인 뒤 다시 생긴 주문·사람의 단계 지정·실적 100 입력) 끝난 작업에도 착수 대기 주문이 남을 수 있다.
// 그 주문을 PC 가 집으면 끝난 작업이 다시 열리고 실적이 깎인다(임시 DB 재현: xx·100% → ip·30%). 착수 사건의 호출처는 이 라우트 하나다.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  emitNotification: vi.fn().mockResolvedValue({ ok: true }),
}))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: mocks.createAdminClient }))
vi.mock('@/lib/notify/emit', () => ({ emitNotification: mocks.emitNotification }))

import { POST as claimPOST } from '@/app/api/v1/agent/work/[id]/claim/route'
import { credAxes, roster, rosterRow } from '../fixtures/actorQueues'
import { agentCredential, ownerLookup } from '../fixtures/credentials'

const P1 = '11111111-1111-4111-8111-111111111111'
const O1 = '22222222-2222-4222-8222-222222222222'
const W1 = '33333333-3333-4333-8333-333333333333'
type Resp = { data?: unknown; error?: { message: string } | null; count?: number | null }

const RUNNER = agentCredential({ scopes: ['work:read', 'work:claim'] })
const ORDER = { id: O1, project_id: P1, status: 'ready', claimed_by: null, claimed_by_user_id: null, wbs_item_id: W1 }
const ITEM = {
  id: W1, code: 'C1', name: '항목1', external_ref: null, stage: 'as', category: null, domain: null,
  priority: null, model: null, tags: ['agent'], depends: [], prd_ref: null, entry_point: null,
  acceptance: [], spec: null, agent_prompt: null, assignee_member_id: null, planned_start: null, planned_end: null,
  actual_pct: 0,
}
const ctx = { params: Promise.resolve({ id: O1 }) }

function mockAdmin(item: unknown, extra: Record<string, Resp[]> = {}) {
  // agent_work_orders: 주문 읽기 → 착수 뒤 재개 표식 정리
  const queues: Record<string, Resp[]> = {
    integration_credentials: RUNNER.queue(),
    agent_work_orders: [{ data: ORDER }, { data: null }],
    ...credAxes([P1]),
    project_members: [roster(rosterRow(P1, 'member'))],
    wbs_items: [{ data: item }],
    ...extra,
  }
  const selects: Record<string, string[]> = {}
  const admin = {
    from: vi.fn((table: string) => {
      const resp: Resp = (queues[table] ?? []).shift() ?? { data: null, error: null }
      const b: Record<string, unknown> = {}
      for (const k of ['update', 'eq', 'in', 'limit', 'order', 'range', 'gt']) b[k] = () => b
      b.select = (cols: string) => { (selects[table] ??= []).push(cols); return b }
      b.maybeSingle = async () => ({ data: resp.data ?? null, error: resp.error ?? null })
      b.then = (r: (v: unknown) => unknown) =>
        Promise.resolve({ data: resp.data ?? null, error: resp.error ?? null, count: resp.count ?? (Array.isArray(resp.data) ? resp.data.length : 0) }).then(r)
      return b
    }),
    rpc: vi.fn(async () => ({ data: { ok: true, order_status: 'claimed', stage: 'ip', actual_pct: 30, stage_changed: true, actual_changed: false, reached_first: false, skipped: null }, error: null })),
    auth: { admin: { getUserById: vi.fn(ownerLookup()) } },
  }
  mocks.createAdminClient.mockReturnValue(admin)
  return { admin, selects }
}

const claim = () => claimPOST(new NextRequest(`http://l/api/v1/agent/work/${O1}/claim`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${RUNNER.token}` },
  body: JSON.stringify({ agent: 'a' }),
}), ctx)

beforeEach(() => {
  process.env.AGENT_API_ENABLED = 'true'
  vi.clearAllMocks()
  mocks.emitNotification.mockResolvedValue({ ok: true })
})

describe('claim — 끝난 작업은 착수를 받지 않는다', () => {
  it('단계가 끝남(xx)인 작업 → 409 item_finished, 전이 RPC 를 부르지 않는다(단계·실적이 그대로 남는다)', async () => {
    const { admin } = mockAdmin({ ...ITEM, stage: 'xx', actual_pct: 100 })
    const res = await claim()
    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body.code).toBe('item_finished')
    expect(body.error).toContain('이미 끝난 작업')
    expect(admin.rpc).not.toHaveBeenCalled()
    expect(mocks.emitNotification).not.toHaveBeenCalled()
  })

  it.each([0, null])('단계만 끝난 작업(xx, 실적 %s) → 409 item_finished — 실적 축으로는 잡히지 않는다', async (actual_pct) => {
    const { admin } = mockAdmin({ ...ITEM, stage: 'xx', actual_pct })
    const res = await claim()
    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe('item_finished')
    expect(admin.rpc).not.toHaveBeenCalled()
  })

  it('실적으로 끝낸 작업(단계는 착수 전, 실적 100%) → 409 item_finished', async () => {
    const { admin } = mockAdmin({ ...ITEM, stage: 'as', actual_pct: '100' })
    const res = await claim()
    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe('item_finished')
    expect(admin.rpc).not.toHaveBeenCalled()
  })

  it('끝나지 않은 작업은 종전대로 착수된다 — 실적을 읽되 응답의 item 에는 싣지 않는다(에이전트 응답 키 동결)', async () => {
    const { admin, selects } = mockAdmin({ ...ITEM, stage: 'im', actual_pct: 80 })
    const res = await claim()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(Object.keys(body)).toEqual(['ok', 'status', 'item', 'depends_evidence'])
    expect(body.item).not.toHaveProperty('actual_pct')
    expect(body.item).toMatchObject({ id: W1, stage: 'im', name: '항목1' })
    expect(admin.rpc).toHaveBeenCalledTimes(1)
    // 끝남 판정의 두 축(단계·실적)을 항목 조회 한 번에 읽는다
    const cols = selects.wbs_items[0].split(',').map(c => c.trim())
    expect(cols).toContain('stage')
    expect(cols).toContain('actual_pct')
  })

  it('담당자가 아닌 사람에게는 끝남보다 배정 거부가 먼저다(403 not_assignee — 종전 응답 그대로)', async () => {
    const { admin } = mockAdmin({ ...ITEM, stage: 'xx', actual_pct: 100, assignee_member_id: '99999999-9999-4999-8999-999999999999' })
    const res = await claim()
    expect(res.status).toBe(403)
    expect((await res.json()).code).toBe('not_assignee')
    expect(admin.rpc).not.toHaveBeenCalled()
  })

})

describe('claim — 지워진 작업의 주문은 착수를 받지 않는다', () => {
  // 주문의 항목 칸은 작업이 지워지면 비워진다(ON DELETE SET NULL). 그 주문을 착수하면 전이는 주문만 바꾸고(skipped:'no_item') 단계·실적이 갈 곳이 없다 —
  // PC 는 없는 작업을 하고, 위임·승인 화면은 작업을 축으로 그리므로 그 일은 아무에게도 보이지 않는다. 계약의 409 wbs_item_missing 이다.
  it('항목 칸이 비어 있으면(작업이 지워짐) → 409 wbs_item_missing, 전이 RPC 를 부르지 않는다', async () => {
    const { admin } = mockAdmin(null, { agent_work_orders: [{ data: { ...ORDER, wbs_item_id: null } }, { data: null }], wbs_items: [] })
    const res = await claim()
    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body.code).toBe('wbs_item_missing')
    expect(body.error).toContain('지워진 작업')
    expect(admin.rpc).not.toHaveBeenCalled()
    expect(mocks.emitNotification).not.toHaveBeenCalled()
  })

  it('항목 칸은 있는데 행이 없으면(읽는 사이에 지워짐) 같은 답이다 — 모르는 채로 착수시키지 않는다', async () => {
    const { admin } = mockAdmin(null)
    const res = await claim()
    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe('wbs_item_missing')
    expect(admin.rpc).not.toHaveBeenCalled()
  })
})
