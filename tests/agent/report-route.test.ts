import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const ORDER_ID = '12345678-1234-1234-1234-123456789abc'
const PROJECT_ID = '87654321-4321-4321-4321-987654321def'
const WBS_ITEM_ID = 'abcdef00-1111-2222-3333-444455556666'

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  recordProgressSnapshot: vi.fn(async () => {}),
  emitNotification: vi.fn(async () => ({ ok: true })),
}))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: mocks.createAdminClient }))
vi.mock('@/lib/notify/emit', () => ({ emitNotification: mocks.emitNotification }))
vi.mock('@/lib/data/snapshots', () => ({ recordProgressSnapshot: mocks.recordProgressSnapshot }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/server', async (orig) => {
  const m = await orig() as Record<string, unknown>
  return { ...m, after: (fn: () => unknown) => { void fn() } }
})

import { POST as reportPOST } from '@/app/api/v1/agent/work/[id]/report/route'
import { credAxes, roster, rosterRow } from '../fixtures/actorQueues'
import { agentCredential, CRED_OWNER, ownerLookup } from '../fixtures/credentials'

// 보고의 신원은 자격증명(integration_credentials 의 agent_runner 행) 소유자다(SP7 §5.1.4 — 배포 전역 시크릿과 body user_email 신원·
// 라벨 소유 판정은 삭제됐다). 새 점유는 소유자와 착수 키를 모두 확인한다.
const LEGACY_SECRET = 'test-agent-secret'
const CRED = agentCredential()
type Resp = { data?: unknown; error?: { message: string } | null; count?: number | null }
/** 전이 RPC 기본 응답 — 부수효과(스냅샷·도달 알림)가 없는 성공. 케이스마다 queues.rpc 로 덮는다. */
const RPC_OK = { ok: true, order_status: 'reported', stage: 'im', actual_pct: null, stage_changed: false, actual_changed: false, reached_first: false, skipped: null }

/** 큐에 integration_credentials 가 없으면 유효한 자격증명(CRED)으로 인증된다 — 조회 → last_used_at 갱신 두 응답. */
function useAdmin(queues: Record<string, Resp[]>) {
  queues = { integration_credentials: CRED.queue(), ...queues }
  /** from(table) 마다 체인 호출(select·eq…)을 남긴다 — 알림 수신자 조회의 필터 계약을 단언한다. */
  const chains: Array<{ table: string; ops: Array<[string, unknown[]]> }> = []
  const admin = {
    chains,
    from: vi.fn((table: string) => {
      const resp: Resp = (queues[table] ?? []).shift() ?? { data: null, error: null }
      const b: Record<string, unknown> = {}
      const rec = { table, ops: [] as Array<[string, unknown[]]> }
      chains.push(rec)
      for (const k of ['is', 'select', 'update', 'insert', 'delete', 'eq', 'in', 'limit', 'order', 'range']) b[k] = (...a: unknown[]) => { rec.ops.push([k, a]); return b }
      b.maybeSingle = async () => ({ data: resp.data ?? null, error: resp.error ?? null })
      b.then = (r: (v: unknown) => unknown) =>
        Promise.resolve({ data: resp.data ?? null, error: resp.error ?? null, count: resp.count ?? (Array.isArray(resp.data) ? resp.data.length : 0) }).then(r)
      return b
    }),
    rpc: vi.fn(async () => {
      const resp = (queues.rpc ?? []).shift() ?? { data: RPC_OK }
      return { data: resp.data ?? null, error: resp.error ?? null }
    }),
    auth: { admin: { getUserById: vi.fn(ownerLookup()) } },
  }
  mocks.createAdminClient.mockReturnValue(admin)
  return admin
}

const CLAIMED = { id: ORDER_ID, project_id: PROJECT_ID, status: 'claimed', claimed_by: 'cli-1', claimed_by_user_id: CRED_OWNER as string | null, wbs_item_id: WBS_ITEM_ID }
const post = (body: unknown, bearer: string = CRED.token) => new NextRequest(`http://l/api/v1/agent/work/${ORDER_ID}/report`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bearer}` },
  body: JSON.stringify(body),
})
const BASE = { user_email: 'dev@example.com', agent: 'cli-1', summary: '요약', links: [{ url: 'https://github.com/x/pr/1' }] }
const ctx = { params: Promise.resolve({ id: ORDER_ID }) }
const member = () => ({
  ...credAxes([PROJECT_ID]),
  project_members: [roster(rosterRow(PROJECT_ID, 'member'))],
})

beforeEach(() => {
  process.env.AGENT_API_ENABLED = 'true'
  process.env.AGENT_API_SECRET = LEGACY_SECRET // 설정돼 있어도 인증에 쓰이지 않는다(SP7)
  vi.clearAllMocks()
})

describe('POST report', () => {
  it('progress — 보고 행만 기록하고 WBS 실적은 건드리지 않는다(계약 v2.3)', async () => {
    const admin = useAdmin({
      agent_work_orders: [{ data: CLAIMED }, { data: [{ id: ORDER_ID }] }], // 조회, updated_at 갱신
      agent_work_reports: [{ data: [{ id: 'r1' }] }],
      ...member(),
    })
    const res = await reportPOST(post({ ...BASE, kind: 'progress', percent: 40 }), ctx)
    expect(res.status).toBe(200)
    expect((await res.json()).applied_to_wbs).toBe(false)
    expect(admin.rpc).not.toHaveBeenCalled()
    expect(admin.from.mock.calls.map(c => c[0])).not.toContain('wbs_items')
    expect(mocks.recordProgressSnapshot).not.toHaveBeenCalled()
  })
  it('completion 알림 수신자 = 이 프로젝트 활성 명단의 admin 권한 · 활성 인물 · 계정 연결(people.user_id)', async () => {
    const admin = useAdmin({
      agent_work_orders: [{ data: CLAIMED }],
      agent_work_reports: [{ data: [{ id: 'r1' }] }],
      ...member(),
      project_members: [
        roster(rosterRow(PROJECT_ID, 'member')), // 보고자 멤버 게이트
        { data: [ // 관리자 수신자 — 계정 없는 인물(user_id null)은 받을 수 없다
          { people: { user_id: 'admin-1', active: true } },
          { people: [{ user_id: 'admin-2', active: true }] },
          { people: { user_id: null, active: true } },
        ] },
      ],
    })
    const res = await reportPOST(post({ ...BASE, kind: 'completion', percent: 100 }), ctx)
    expect(res.status).toBe(200)
    expect(mocks.emitNotification).toHaveBeenCalledWith(expect.objectContaining({
      type: 'work.reported', projectId: PROJECT_ID, recipientUserIds: ['admin-1', 'admin-2'],
    }))
    const recipients = admin.chains.filter(c => c.table === 'project_members')[1].ops
    expect(String(recipients.find(([k]) => k === 'select')?.[1][0])).toContain('people!inner(user_id, active)')
    expect(recipients).toEqual(expect.arrayContaining([
      ['eq', ['project_id', PROJECT_ID]], ['eq', ['access_role', 'admin']],
      ['eq', ['active', true]], ['eq', ['people.active', true]],
    ]))
    expect(admin.chains.map(c => c.table)).not.toContain('project_roles')
  })
  // 2026-12-23 점검 4.2-② — 보고의 행위자는 에이전트다. 그 계정의 사람이 직접 누른 것이 아니므로 그 사람도 알림을 받아야 한다.
  // 빼면 관리자가 한 명이고 그 사람 PC 가 작업한 프로젝트에서 완료 보고가 아무에게도 알려지지 않는다(승인은 그 관리자만 할 수 있다).
  it('completion 알림 — 보고한 계정이 유일한 관리자여도 그 계정이 받는다(행위자를 수신자에서 빼지 않는다)', async () => {
    useAdmin({
      agent_work_orders: [{ data: CLAIMED }],
      agent_work_reports: [{ data: [{ id: 'r1' }] }],
      ...credAxes([PROJECT_ID]),
      project_members: [
        roster(rosterRow(PROJECT_ID, 'admin')),
        { data: [{ people: { user_id: CRED_OWNER, active: true } }] },
      ],
    })
    const res = await reportPOST(post({ ...BASE, kind: 'completion', percent: 100 }), ctx)
    expect(res.status).toBe(200)
    expect(mocks.emitNotification).toHaveBeenCalledWith(expect.objectContaining({
      type: 'work.reported', actorUserId: CRED_OWNER, includeActor: true, recipientUserIds: [CRED_OWNER],
    }))
  })
  it('progress 100 은 400 — 완료는 승인 경로로', async () => {
    const admin = useAdmin({ agent_work_orders: [{ data: CLAIMED }], ...member() })
    const res = await reportPOST(post({ ...BASE, kind: 'progress', percent: 100 }), ctx)
    expect(res.status).toBe(400)
    expect(admin.rpc).not.toHaveBeenCalled()
  })
  it('completion — 전이 RPC 한 번으로 reported(점유자 계정 일치 조건 — 라벨은 넘기지 않는다)', async () => {
    const admin = useAdmin({
      agent_work_orders: [{ data: CLAIMED }],
      agent_work_reports: [{ data: [{ id: 'r1' }] }],
      ...member(),
    })
    const res = await reportPOST(post({ ...BASE, kind: 'completion', percent: 100 }), ctx)
    expect(res.status).toBe(200)
    expect((await res.json()).status).toBe('reported')
    expect(admin.rpc).toHaveBeenCalledTimes(1)
    expect(admin.rpc).toHaveBeenCalledWith('apply_pc_workflow_event', expect.objectContaining({
      p_event: 'report_completion', p_order_id: ORDER_ID, p_agent: null, p_agent_user_id: CRED_OWNER, p_actor: CRED_OWNER,
    }))
  })
  it('completion 이 실적을 바꾸고 im 에 처음 도달하면 스냅샷을 남기고 도달 알림용 항목을 읽는다', async () => {
    const admin = useAdmin({
      agent_work_orders: [{ data: CLAIMED }],
      agent_work_reports: [{ data: [{ id: 'r1' }] }],
      ...member(),
      wbs_items: [
        { data: { name: '항목1' } }, // 보고 알림용 이름
        { data: { id: WBS_ITEM_ID, project_id: PROJECT_ID, name: '항목1', external_ref: null } }, // 도달 알림용 항목
      ],
      rpc: [{ data: { ...RPC_OK, stage_changed: true, actual_changed: true, actual_pct: 80, reached_first: true } }],
    })
    const res = await reportPOST(post({ ...BASE, kind: 'completion', percent: 100 }), ctx)
    expect(res.status).toBe(200)
    expect(mocks.recordProgressSnapshot).toHaveBeenCalledWith(PROJECT_ID, admin)
    // 항목 로드 + 도달 알림용 항목 + 화면 선의 후행을 찾으려는 조상 읽기(계약 v2.8 — external_ref 가 없어도 선으로 이어진 후행에 알린다)
    expect(admin.from.mock.calls.filter(c => c[0] === 'wbs_items')).toHaveLength(3)
    expect(admin.from.mock.calls.filter(c => c[0] === 'task_dependencies')).toHaveLength(1)
  })
  it('reported 상태에서 추가 보고 409 — 판정 전 원장 동결', async () => {
    useAdmin({ agent_work_orders: [{ data: { ...CLAIMED, status: 'reported' } }], ...member() })
    const res = await reportPOST(post({ ...BASE, kind: 'progress', percent: 50 }), ctx)
    expect(res.status).toBe(409)
  })
  it.each([
    ['progress', { kind: 'progress', percent: 50 }],
    ['completion', { kind: 'completion', percent: 100 }],
  ])('중단된(cancelled) 주문에 %s 보고하면 409 code=cancelled', async (_k, extra) => {
    useAdmin({ agent_work_orders: [{ data: { ...CLAIMED, status: 'cancelled', claimed_by: null } }], ...member() })
    const res = await reportPOST(post({ ...BASE, ...extra }), ctx)
    expect(res.status).toBe(409)
    const j = await res.json()
    expect(j.code).toBe('cancelled')
    expect(j.error).toBe('작업이 중단되었습니다.')
  })
  it('reported 등 다른 상태 불일치는 409 conflict 그대로', async () => {
    useAdmin({ agent_work_orders: [{ data: { ...CLAIMED, status: 'reported' } }], ...member() })
    expect((await (await reportPOST(post({ ...BASE, kind: 'progress', percent: 50 }), ctx)).json()).code).toBe('conflict')
  })
  it('같은 계정의 다른 PC 요청도 거부한다', async () => {
    const admin = useAdmin({ agent_work_orders: [{ data: { ...CLAIMED, claimed_by: 'other', claimed_by_user_id: CRED_OWNER, claimed_by_credential_id: 'second-pc' } }], ...member() })
    const res = await reportPOST(post({ ...BASE, kind: 'progress', percent: 50 }), ctx)
    expect(res.status).toBe(403)
    expect((await res.json()).code).toBe('not_claim_owner')
    expect(admin.from.mock.calls.map(c => c[0])).not.toContain('agent_work_reports')
  })
  it('타 사용자 점유 주문에 보고 403 not_claim_owner — 보고 행을 남기지 않는다', async () => {
    const admin = useAdmin({ agent_work_orders: [{ data: { ...CLAIMED, claimed_by: 'other', claimed_by_user_id: 'u-other' } }], ...member() })
    const res = await reportPOST(post({ ...BASE, kind: 'progress', percent: 50 }), ctx)
    expect(res.status).toBe(403)
    expect((await res.json()).code).toBe('not_claim_owner')
    expect(admin.from.mock.calls.map(c => c[0])).not.toContain('agent_work_reports')
  })
  // 옛 시크릿 경로는 라벨(claimed_by)이 같으면 소유로 봤다 — 그 길은 시크릿 principal 과 함께 사라졌다.
  it('점유자 계정이 없는 옛 점유(claimed_by_user_id null)는 라벨이 같아도 보고 403 not_claim_owner', async () => {
    const admin = useAdmin({ agent_work_orders: [{ data: { ...CLAIMED, claimed_by_user_id: null } }], ...member() })
    const res = await reportPOST(post({ ...BASE, kind: 'progress', percent: 50 }), ctx)
    expect(res.status).toBe(403)
    expect((await res.json()).code).toBe('not_claim_owner')
    expect(admin.from.mock.calls.map(c => c[0])).not.toContain('agent_work_reports')
  })
  it('옛 시크릿 값 Bearer 는 401 — env 에 AGENT_API_SECRET 이 있고 body user_email 이 멤버여도 보고하지 못한다', async () => {
    const admin = useAdmin({ agent_work_orders: [{ data: CLAIMED }], agent_work_reports: [{ data: [{ id: 'r1' }] }], ...member() })
    const res = await reportPOST(post({ ...BASE, kind: 'completion', percent: 100 }, LEGACY_SECRET), ctx)
    expect(res.status).toBe(401)
    expect(admin.from).not.toHaveBeenCalled()
    expect(admin.rpc).not.toHaveBeenCalled()
  })
  it('wbs_item 이 삭제된 주문의 progress 도 보고 행은 기록한다 — 반영할 실적이 없으니 막을 이유도 없다', async () => {
    useAdmin({
      agent_work_orders: [{ data: { ...CLAIMED, wbs_item_id: null } }, { data: [{ id: ORDER_ID }] }],
      agent_work_reports: [{ data: [{ id: 'r1' }] }],
      ...member(),
    })
    const res = await reportPOST(post({ ...BASE, kind: 'progress', percent: 50 }), ctx)
    expect(res.status).toBe(200)
  })
  it('비형식 id → 400', async () => {
    useAdmin({ agent_work_orders: [{ data: CLAIMED }], ...member() })
    const badCtx = { params: Promise.resolve({ id: 'not-a-uuid' }) }
    const res = await reportPOST(post({ ...BASE, kind: 'progress', percent: 40 }), badCtx)
    expect(res.status).toBe(400)
  })
  it('summary 누락 → 400', async () => {
    useAdmin({ agent_work_orders: [{ data: CLAIMED }], ...member() })
    const res = await reportPOST(post({ ...BASE, summary: '' }), ctx)
    expect(res.status).toBe(400)
  })
  it('links 비배열 → 400', async () => {
    useAdmin({ agent_work_orders: [{ data: CLAIMED }], ...member() })
    const res = await reportPOST(post({ ...BASE, kind: 'progress', percent: 40, links: 'not-array' }), ctx)
    expect(res.status).toBe(400)
  })
  it('링크 비http(s) URL → 400', async () => {
    useAdmin({ agent_work_orders: [{ data: CLAIMED }], ...member() })
    const res = await reportPOST(post({ ...BASE, kind: 'progress', percent: 40, links: [{ url: 'ftp://example.com' }] }), ctx)
    expect(res.status).toBe(400)
  })
  it('completion insert 실패 500 — 전이 RPC 미호출', async () => {
    const admin = useAdmin({
      agent_work_orders: [{ data: CLAIMED }], // loadGatedOrderForUser 만
      agent_work_reports: [{ data: null, error: { message: 'unique violation' } }],
      ...member(),
    })
    const res = await reportPOST(post({ ...BASE, kind: 'completion', percent: 100 }), ctx)
    expect(res.status).toBe(500)
    expect(admin.rpc).not.toHaveBeenCalled()
  })
  it('completion 경합 — 보고 insert 후 RPC conflict 면 보고 행을 지우고 409', async () => {
    const admin = useAdmin({
      agent_work_orders: [{ data: CLAIMED }],
      agent_work_reports: [
        { data: [{ id: 'r-new' }] }, // insert 성공
        { data: [{ id: 'r-new' }] }, // cleanup delete
      ],
      ...member(),
      rpc: [{ data: { ok: false, conflict: true, order_status: 'reported' } }],
    })
    const res = await reportPOST(post({ ...BASE, kind: 'completion', percent: 100 }), ctx)
    expect(res.status).toBe(409)
    expect(admin.from.mock.calls.filter(c => c[0] === 'agent_work_reports')).toHaveLength(2)
  })
  it('completion 전이 RPC 오류면 보고 행을 지우고 500 — 반쪽 상태를 남기지 않는다', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const admin = useAdmin({
      agent_work_orders: [{ data: CLAIMED }],
      agent_work_reports: [{ data: [{ id: 'r-new' }] }, { data: [{ id: 'r-new' }] }],
      ...member(),
      rpc: [{ error: { message: 'db down' } }],
    })
    const res = await reportPOST(post({ ...BASE, kind: 'completion', percent: 100 }), ctx)
    expect(res.status).toBe(500)
    expect(admin.from.mock.calls.filter(c => c[0] === 'agent_work_reports')).toHaveLength(2)
    errSpy.mockRestore()
  })
})
