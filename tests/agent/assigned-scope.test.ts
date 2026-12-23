import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  emitNotification: vi.fn().mockResolvedValue({ ok: true }),
}))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: mocks.createAdminClient }))
vi.mock('@/lib/notify/emit', () => ({ emitNotification: mocks.emitNotification }))

import { myMemberIds } from '@/lib/agent/assignee'
import { GET as mineGET } from '@/app/api/v1/agent/work/mine/route'
import { POST as claimPOST } from '@/app/api/v1/agent/work/[id]/claim/route'
import { credAxes, roster, rosterRow } from '../fixtures/actorQueues'
import { agentCredential, CRED_OWNER, ownerLookup } from '../fixtures/credentials'

const P1 = '11111111-1111-4111-8111-111111111111'
const O1 = '22222222-2222-4222-8222-222222222222'
const W1 = '33333333-3333-4333-8333-333333333333'
type Resp = { data?: unknown; error?: { message: string } | null; count?: number | null }

// 인증 원천은 integration_credentials(agent_runner) 행 하나다(SP7 §5.1.4) — 소유자(CRED_OWNER)가 요청의 신원.
const RUNNER = agentCredential({ scopes: ['work:read', 'work:claim'] })
const PAT = { token: RUNNER.token }
const LEGACY_SECRET = 'legacy-secret'
const ORDER = { id: O1, project_id: P1, status: 'ready', claimed_by: null, claimed_by_user_id: null, wbs_item_id: W1 }
const ITEM_COMMON = {
  id: W1, code: 'C1', name: '항목1', external_ref: null, stage: null, category: null, domain: null,
  priority: null, model: null, tags: null, depends: null, prd_ref: null, entry_point: null,
  acceptance: [], spec: null, planned_start: null, planned_end: null,
}
const ctx = { params: Promise.resolve({ id: O1 }) }

function useAdmin(queues: Record<string, Resp[]>) {
  const admin = {
    from: vi.fn((table: string) => {
      const resp: Resp = (queues[table] ?? []).shift() ?? { data: null, error: null }
      const b: Record<string, unknown> = {}
      for (const k of ['select', 'update', 'eq', 'in', 'limit', 'order', 'range']) b[k] = () => b
      b.maybeSingle = async () => ({ data: resp.data ?? null, error: resp.error ?? null })
      b.then = (r: (v: unknown) => unknown) =>
        Promise.resolve({ data: resp.data ?? null, error: resp.error ?? null, count: resp.count ?? (Array.isArray(resp.data) ? resp.data.length : 0) }).then(r)
      return b
    }),
    rpc: vi.fn(async () => ({ data: { ok: true, order_status: 'claimed', stage: null, actual_pct: null, stage_changed: false, actual_changed: false, reached_first: false, skipped: null }, error: null })),
    auth: {
      admin: {
        getUserById: vi.fn(ownerLookup()),
      },
    },
  }
  mocks.createAdminClient.mockReturnValue(admin)
  return admin
}

const get = (url: string, bearer: string) =>
  new NextRequest(url, { headers: { Authorization: `Bearer ${bearer}` } })
const post = (url: string, body: unknown, bearer: string) => new NextRequest(url, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bearer}` },
  body: JSON.stringify(body),
})

beforeEach(() => {
  process.env.AGENT_API_ENABLED = 'true'
  process.env.AGENT_API_SECRET = LEGACY_SECRET // 설정돼 있어도 인증에 쓰이지 않는다(SP7)
  vi.clearAllMocks()
  mocks.emitNotification.mockResolvedValue({ ok: true })
})

describe('myMemberIds — people.user_id 한 축(이메일 폴백 없음)·활성 명단 행·활성 인물만', () => {
  /** select/eq 호출을 기록하는 전용 스텁 — DB 필터가 계약이므로 필터 호출 자체를 단언한다. */
  function rosterStub(resp: Resp) {
    const calls: Array<[string, unknown[]]> = []
    const b: Record<string, unknown> = {}
    for (const k of ['select', 'eq', 'in', 'order', 'range']) b[k] = (...args: unknown[]) => { calls.push([k, args]); return b }
    b.then = (r: (v: unknown) => unknown, j: (e: unknown) => unknown) =>
      Promise.resolve({ data: resp.data ?? null, error: resp.error ?? null, count: resp.count ?? null }).then(r, j)
    return { admin: { from: vi.fn(() => b) } as never, calls }
  }

  it('DB 필터로 내 활성 행만 읽고 id 를 중복 없이 반환한다', async () => {
    const { admin, calls } = rosterStub({ data: [{ id: 'm1' }, { id: 'm2' }, { id: 'm1' }] })
    expect(await myMemberIds(admin, { userId: 'u-1', projectId: P1 })).toEqual(['m1', 'm2'])
    expect(calls).toEqual([
      ['select', ['id, people!inner(user_id, active)']],
      ['eq', ['project_id', P1]],
      ['eq', ['people.user_id', 'u-1']],
      ['eq', ['active', true]],
      ['eq', ['people.active', true]],
    ])
    // 이메일은 판정 재료가 아니다 — select 절에도 없다.
    expect(String(calls[0][1][0])).not.toContain('email')
  })

  it('조회 실패는 throw (보안 판정 재료 — 위장 금지)', async () => {
    const { admin } = rosterStub({ error: { message: 'db down' } })
    await expect(myMemberIds(admin, { userId: 'u-1', projectId: P1 })).rejects.toThrow(/db down/)
  })
})

describe('scope=assigned', () => {
  it('내 배정 항목의 활성 주문만 반환', async () => {
    useAdmin({
      integration_credentials: RUNNER.queue(),
      ...credAxes([P1]),
      project_members: [roster(rosterRow(P1, 'member')), { data: [{ id: 'm1' }] }],
      wbs_items: [
        { data: [{ id: W1 }] }, // assignee_member_id in (myMemberIds) 항목 조회
        { data: [{ id: W1, code: 'C1', name: '항목1', planned_start: null, planned_end: null }] }, // 컨텍스트
      ],
      agent_work_orders: [{ data: [
        { id: O1, project_id: P1, status: 'ready', priority: 0, instructions: '', claimed_at: null, wbs_item_id: W1, created_at: '2026-08-01T00:00:00Z' },
      ] }],
    })
    const res = await mineGET(get('http://l/api/v1/agent/work/mine?scope=assigned', PAT.token))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.scope).toBe('assigned')
    expect(body.assigned).toHaveLength(1)
    expect(body.assigned[0].id).toBe(O1)
    expect(body.claimed).toBeUndefined()
    expect(body.available).toBeUndefined()
  })

  // 2026-12-23 점검 4.4-① — 한 질의로 섞어 limit 에서 자르면 승인 대기가 쌓인 사람의 새 착수 대기가 밀려 PC 에 보이지 않았다.
  it('착수 대기와 진행 중·승인 대기를 따로 limit 까지 읽어 합친다 — 정렬은 priority desc, created_at asc', async () => {
    const order = (id: string, status: string, priority: number, day: string) =>
      ({ id, project_id: P1, status, priority, instructions: '', claimed_at: null, wbs_item_id: W1, created_at: `2026-08-${day}T00:00:00Z` })
    const filters: Array<Array<[string, unknown[]]>> = []
    const queues: Record<string, Resp[]> = {
      integration_credentials: RUNNER.queue(),
      ...credAxes([P1]),
      project_members: [roster(rosterRow(P1, 'member')), { data: [{ id: 'm1' }] }],
      wbs_items: [{ data: [{ id: W1 }] }, { data: [{ id: W1, code: 'C1', name: '항목1', planned_start: null, planned_end: null }] }],
      agent_work_orders: [
        { data: [order('ready-new', 'ready', 0, '20')] },                                       // 착수 대기
        { data: [order('reported-old', 'reported', 0, '01'), order('claimed-hi', 'claimed', 50, '10')] }, // 진행 중·승인 대기
      ],
    }
    mocks.createAdminClient.mockReturnValue({
      from: vi.fn((table: string) => {
        const resp: Resp = (queues[table] ?? []).shift() ?? { data: null, error: null }
        const calls: Array<[string, unknown[]]> = []
        if (table === 'agent_work_orders') filters.push(calls)
        const b: Record<string, unknown> = {}
        for (const k of ['select', 'eq', 'in', 'limit', 'order', 'range']) b[k] = (...args: unknown[]) => { calls.push([k, args]); return b }
        b.maybeSingle = async () => ({ data: resp.data ?? null, error: resp.error ?? null })
        b.then = (r: (v: unknown) => unknown) =>
          Promise.resolve({ data: resp.data ?? null, error: resp.error ?? null, count: resp.count ?? (Array.isArray(resp.data) ? resp.data.length : 0) }).then(r)
        return b
      }),
      auth: { admin: { getUserById: vi.fn(ownerLookup()) } },
    })
    const res = await mineGET(get('http://l/api/v1/agent/work/mine?scope=assigned&limit=7', PAT.token))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.assigned.map((o: { id: string }) => o.id)).toEqual(['claimed-hi', 'reported-old', 'ready-new'])
    expect(filters).toHaveLength(2)
    expect(filters[0]).toContainEqual(['eq', ['status', 'ready']])
    expect(filters[1]).toContainEqual(['in', ['status', ['claimed', 'reported']]])
    for (const f of filters) expect(f).toContainEqual(['limit', [7]])
  })

  // DB 는 시각의 끝자리 0 을 떼고 준다("…03+00:00", "…03.5+00:00"). 문자열 정렬로 견주면 정각 초가 같은 초의 소수 초보다 뒤로 간다(2026-12-23 검토).
  it('합친 뒤의 created_at 정렬은 시각 값으로 한다 — 소수 초가 없는 값이 뒤로 밀리지 않는다', async () => {
    const order = (id: string, status: string, created_at: string) =>
      ({ id, project_id: P1, status, priority: 0, instructions: '', claimed_at: null, wbs_item_id: W1, created_at })
    const queues: Record<string, Resp[]> = {
      integration_credentials: RUNNER.queue(),
      ...credAxes([P1]),
      project_members: [roster(rosterRow(P1, 'member')), { data: [{ id: 'm1' }] }],
      wbs_items: [{ data: [{ id: W1 }] }, { data: [{ id: W1, code: 'C1', name: '항목1', planned_start: null, planned_end: null }] }],
      agent_work_orders: [
        { data: [order('t-1234', 'ready', '2026-08-01T00:00:03.1234+00:00'), order('t-5', 'ready', '2026-08-01T00:00:03.5+00:00')] },
        { data: [order('t-whole', 'claimed', '2026-08-01T00:00:03+00:00'), order('t-123456', 'reported', '2026-08-01T00:00:03.123456+00:00')] },
      ],
    }
    mocks.createAdminClient.mockReturnValue({
      from: vi.fn((table: string) => {
        const resp: Resp = (queues[table] ?? []).shift() ?? { data: null, error: null }
        const b: Record<string, unknown> = {}
        for (const k of ['select', 'eq', 'in', 'limit', 'order', 'range', 'gt']) b[k] = () => b
        b.maybeSingle = async () => ({ data: resp.data ?? null, error: resp.error ?? null })
        b.then = (r: (v: unknown) => unknown) =>
          Promise.resolve({ data: resp.data ?? null, error: resp.error ?? null, count: resp.count ?? (Array.isArray(resp.data) ? resp.data.length : 0) }).then(r)
        return b
      }),
      auth: { admin: { getUserById: vi.fn(ownerLookup()) } },
    })
    const res = await mineGET(get('http://l/api/v1/agent/work/mine?scope=assigned&limit=10', PAT.token))
    expect(res.status).toBe(200)
    // 정각 초 → .1234 → .123456(밀리초까지 같다 — 원문 순서로 가른다) → .5
    expect((await res.json()).assigned.map((o: { id: string }) => o.id)).toEqual(['t-whole', 't-1234', 't-123456', 't-5'])
  })

  // 배정 항목이 수백 개인 사람 — 항목 id 를 한 번에 주소에 실으면 길이 한도에 걸린다(운영에 183개 배정된 사람이 있다, 2026-12-23).
  // 묶음은 100개다 — 이 조회는 프로젝트 목록도 같이 실어서, 200개 묶음은 접근 가능한 프로젝트 4개부터 로컬 게이트웨이 한도(8,177자)를 넘었다.
  it('배정 항목 id 는 100개씩 나눠 조회하고, 묶음을 합쳐 앞 limit 건만 남긴다', async () => {
    const ids = Array.from({ length: 250 }, (_, i) => `w-${String(i).padStart(3, '0')}`)
    const order = (id: string, status: string, day: string) =>
      ({ id, project_id: P1, status, priority: 0, instructions: '', claimed_at: null, wbs_item_id: ids[0], created_at: `2026-08-${day}T00:00:00Z` })
    const inLists: unknown[][] = []
    const queues: Record<string, Resp[]> = {
      integration_credentials: RUNNER.queue(),
      ...credAxes([P1]),
      project_members: [roster(rosterRow(P1, 'member')), { data: [{ id: 'm1' }] }],
      wbs_items: [{ data: ids.map(id => ({ id })) }, { data: [] }],
      agent_work_orders: [
        { data: [order('r-02', 'ready', '02'), order('r-04', 'ready', '04')] }, { data: [] }, // 첫 묶음: 착수 대기, 진행 중
        { data: [order('r-01', 'ready', '01')] }, { data: [order('c-01', 'claimed', '05')] },  // 둘째 묶음
        { data: [order('r-03', 'ready', '03')] }, { data: [] },                               // 셋째 묶음
      ],
    }
    mocks.createAdminClient.mockReturnValue({
      from: vi.fn((table: string) => {
        const resp: Resp = (queues[table] ?? []).shift() ?? { data: null, error: null }
        const b: Record<string, unknown> = {}
        for (const k of ['select', 'eq', 'limit', 'order', 'range', 'gt']) b[k] = () => b
        b.in = (col: string, list: unknown[]) => { if (table === 'agent_work_orders' && col === 'wbs_item_id') inLists.push(list); return b }
        b.maybeSingle = async () => ({ data: resp.data ?? null, error: resp.error ?? null })
        b.then = (r: (v: unknown) => unknown) =>
          Promise.resolve({ data: resp.data ?? null, error: resp.error ?? null, count: resp.count ?? (Array.isArray(resp.data) ? resp.data.length : 0) }).then(r)
        return b
      }),
      auth: { admin: { getUserById: vi.fn(ownerLookup()) } },
    })
    const res = await mineGET(get('http://l/api/v1/agent/work/mine?scope=assigned&limit=3', PAT.token))
    expect(res.status).toBe(200)
    expect(inLists.map(l => l.length)).toEqual([100, 100, 100, 100, 50, 50]) // 묶음마다 착수 대기·진행 중 한 번씩
    // 착수 대기 4건 중 먼저 만든 3건 + 진행 중 1건 — 구획 정렬(priority desc, created_at asc)
    expect((await res.json()).assigned.map((o: { id: string }) => o.id)).toEqual(['r-01', 'r-02', 'r-03', 'c-01'])
  })

  it('둘 중 한 조회라도 실패하면 500 — 빈 목록으로 위장하지 않는다', async () => {
    useAdmin({
      integration_credentials: RUNNER.queue(),
      ...credAxes([P1]),
      project_members: [roster(rosterRow(P1, 'member')), { data: [{ id: 'm1' }] }],
      wbs_items: [{ data: [{ id: W1 }] }],
      agent_work_orders: [{ data: [] }, { error: { message: 'db down' } }],
    })
    const res = await mineGET(get('http://l/api/v1/agent/work/mine?scope=assigned', PAT.token))
    expect(res.status).toBe(500)
  })
})

describe('claim 배정 제한', () => {
  it('배정 항목 + 본인 → 200', async () => {
    useAdmin({
      integration_credentials: RUNNER.queue(),
      agent_work_orders: [{ data: ORDER }, { data: [{ id: O1 }] }], // 로드, CAS
      ...credAxes([P1]),
      wbs_items: [{ data: { ...ITEM_COMMON, assignee_member_id: 'm1' } }],
      project_members: [roster(rosterRow(P1, 'member')), { data: [{ id: 'm1' }] }], // myMemberIds → 내 것(DB 가 people.user_id·active 로 거른 결과)
    })
    const res = await claimPOST(post(`http://l/api/v1/agent/work/${O1}/claim`, { agent: 'a' }, PAT.token), ctx)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.status).toBe('claimed')
    expect(mocks.emitNotification).toHaveBeenCalledWith(expect.objectContaining({
      type: 'work.claimed', projectId: P1, entityType: 'agent_order', entityId: O1,
      actorUserId: CRED_OWNER, recipientMemberIds: ['m1'],
    }))
  })

  it('배정 항목 + 타인 → 403 not_assignee', async () => {
    useAdmin({
      integration_credentials: RUNNER.queue(),
      agent_work_orders: [{ data: ORDER }], // 로드만 — CAS 도달 안 함
      ...credAxes([P1]),
      wbs_items: [{ data: { ...ITEM_COMMON, assignee_member_id: 'm1' } }],
      project_members: [roster(rosterRow(P1, 'member')), { data: [] }], // m1 은 다른 사용자 — people.user_id 필터에 걸리는 내 활성 행이 없다
    })
    const res = await claimPOST(post(`http://l/api/v1/agent/work/${O1}/claim`, { agent: 'a' }, PAT.token), ctx)
    expect(res.status).toBe(403)
    expect((await res.json()).code).toBe('not_assignee')
    expect(mocks.emitNotification).not.toHaveBeenCalled()
  })

  it('무배정 항목 → 선착순 그대로 200', async () => {
    useAdmin({
      integration_credentials: RUNNER.queue(),
      agent_work_orders: [{ data: ORDER }, { data: [{ id: O1 }] }], // 로드, CAS
      ...credAxes([P1]),
      project_members: [roster(rosterRow(P1, 'member'))],
      wbs_items: [{ data: { ...ITEM_COMMON, assignee_member_id: null } }],
      // project_members 큐는 권한 판정 1건뿐 — 무배정이면 myMemberIds 를 호출하지 않는다.
    })
    const res = await claimPOST(post(`http://l/api/v1/agent/work/${O1}/claim`, { agent: 'a' }, PAT.token), ctx)
    expect(res.status).toBe(200)
  })

  // 옛 케이스 '레거시 경로 + 배정 항목 + 타인 → 403 not_assignee(동일 게이트 적용)' 의 후신 — 시크릿 경로가 삭제돼 배정 게이트로 가는 길은
  // 위 토큰 경로 하나다. 옛 시크릿 Bearer 는 게이트에 닿기 전에 401 이다.
  it('옛 시크릿 Bearer(env 에 AGENT_API_SECRET 설정) + body user_email → 401 — 배정 판정·전이에 닿지 않는다', async () => {
    const admin = useAdmin({
      integration_credentials: RUNNER.queue(),
      agent_work_orders: [{ data: ORDER }, { data: [{ id: O1 }] }],
      ...credAxes([P1]),
      wbs_items: [{ data: { ...ITEM_COMMON, assignee_member_id: null } }],
      project_members: [roster(rosterRow(P1, 'member'))],
    })
    const res = await claimPOST(
      post(`http://l/api/v1/agent/work/${O1}/claim`, { user_email: 'dev@example.com', agent: 'claude-cli-dev1' }, LEGACY_SECRET),
      ctx,
    )
    expect(res.status).toBe(401)
    expect(admin.from).not.toHaveBeenCalled()
    expect(admin.rpc).not.toHaveBeenCalled()
    expect(mocks.emitNotification).not.toHaveBeenCalled()
  })

  // 옛 케이스 '레거시 경로 + 무배정 항목 → 200 + 알림 actorUserId=loaded.userId' 의 후신 — 자기제외 근거(actorUserId)는 토큰 소유자다.
  it('무배정 항목 → 200 + 알림 actorUserId=토큰 소유자(자기제외 근거 — null 로 새지 않는다)', async () => {
    useAdmin({
      integration_credentials: RUNNER.queue(),
      agent_work_orders: [{ data: ORDER }, { data: [{ id: O1 }] }], // 로드, 재개 표식 정리
      ...credAxes([P1]),
      project_members: [roster(rosterRow(P1, 'member'))],
      wbs_items: [{ data: { ...ITEM_COMMON, assignee_member_id: null } }],
    })
    const res = await claimPOST(
      post(`http://l/api/v1/agent/work/${O1}/claim`, { user_email: 'dev@example.com', agent: 'claude-cli-dev1' }, PAT.token),
      ctx,
    )
    expect(res.status).toBe(200)
    expect(mocks.emitNotification).toHaveBeenCalledWith(expect.objectContaining({
      type: 'work.claimed', actorUserId: CRED_OWNER,
    }))
  })
})
