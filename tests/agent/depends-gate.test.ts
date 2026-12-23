import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  emitNotification: vi.fn().mockResolvedValue({ ok: true }),
}))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: mocks.createAdminClient }))
vi.mock('@/lib/notify/emit', () => ({ emitNotification: mocks.emitNotification }))

import { loadDependsInfo } from '@/lib/agent/depends'
import { POST as claimPOST } from '@/app/api/v1/agent/work/[id]/claim/route'
import { credAxes, roster, rosterRow } from '../fixtures/actorQueues'
import { agentCredential, ownerLookup } from '../fixtures/credentials'

const P1 = '11111111-1111-4111-8111-111111111111'
const O1 = '22222222-2222-4222-8222-222222222222'
const W1 = '33333333-3333-4333-8333-333333333333'
const DEP_ID = '44444444-4444-4444-8444-444444444444'
const DEP_REF = 'MES/TSK-01-00'
type Resp = { data?: unknown; error?: { message: string } | null; count?: number | null }

// 인증 원천은 integration_credentials(agent_runner) 행 하나다(SP7 §5.1.4).
const RUNNER = agentCredential({ scopes: ['work:read', 'work:claim'] })
const PAT = { token: RUNNER.token }
const LEGACY_SECRET = 'legacy-secret'
const ORDER = { id: O1, project_id: P1, status: 'ready', claimed_by: null, claimed_by_user_id: null, wbs_item_id: W1 }
const TARGET_ITEM = {
  id: W1, code: 'C1', name: '항목1', external_ref: null, stage: null, category: null, domain: null,
  priority: null, model: null, tags: null, depends: [DEP_REF], prd_ref: null, entry_point: null,
  acceptance: [], spec: null, assignee_member_id: null, planned_start: null, planned_end: null,
}
const ctx = { params: Promise.resolve({ id: O1 }) }

/** 표마다 select 에 실린 열 — 가짜 응답은 청하지 않은 열도 돌려주므로, 판정 재료를 실제로 읽는지는 여기서 본다 */
let selects: Record<string, string[]> = {}
function mockAdmin(queues: Record<string, Resp[]>) {
  const admin = {
    from: vi.fn((table: string) => {
      const resp: Resp = (queues[table] ?? []).shift() ?? { data: null, error: null }
      const b: Record<string, unknown> = {}
      for (const k of ['update', 'eq', 'in', 'limit', 'order', 'range', 'gt']) b[k] = () => b
      b.select = (cols?: string) => { (selects[table] ??= []).push(cols ?? ''); return b }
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

const post = (url: string, body: unknown, bearer: string) => new NextRequest(url, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bearer}` },
  body: JSON.stringify(body),
})

beforeEach(() => {
  process.env.AGENT_API_ENABLED = 'true'
  process.env.AGENT_API_SECRET = LEGACY_SECRET // 설정돼 있어도 인증에 쓰이지 않는다(SP7)
  vi.clearAllMocks()
  selects = {}
  mocks.emitNotification.mockResolvedValue({ ok: true })
})

describe('claim 선행 게이트', () => {
  it('선행 stage=im → 통과(CAS 진행)', async () => {
    mockAdmin({
      integration_credentials: RUNNER.queue(),
      agent_work_orders: [
        { data: ORDER }, // 주문 로드
        { data: null }, // 선행의 approved 주문 없음
        { data: [{ id: O1 }] }, // CAS 성공
      ],
      ...credAxes([P1]),
      project_members: [roster(rosterRow(P1, 'member'))],
      wbs_items: [
        { data: TARGET_ITEM },
        { data: [{ id: DEP_ID, external_ref: DEP_REF, stage: 'im' }] },
      ],
    })
    const res = await claimPOST(post(`http://l/api/v1/agent/work/${O1}/claim`, { agent: 'a' }, PAT.token), ctx)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.depends_evidence).toEqual([{ external_ref: DEP_REF, stage: 'im', branch: null, head_sha: null, order_approved: false, actual_pct: null, reached: true }])
  })

  it('선행 stage=ip → 403 dependency_not_met + unmet 배열', async () => {
    mockAdmin({
      integration_credentials: RUNNER.queue(),
      agent_work_orders: [
        { data: ORDER },
        { data: null },
      ],
      ...credAxes([P1]),
      project_members: [roster(rosterRow(P1, 'member'))],
      wbs_items: [
        { data: TARGET_ITEM },
        { data: [{ id: DEP_ID, external_ref: DEP_REF, stage: 'ip' }] },
      ],
    })
    const res = await claimPOST(post(`http://l/api/v1/agent/work/${O1}/claim`, { agent: 'a' }, PAT.token), ctx)
    expect(res.status).toBe(403)
    const body = await res.json()
    expect(body.code).toBe('dependency_not_met')
    expect(body.unmet).toEqual([{ external_ref: DEP_REF, stage: 'ip' }])
    expect(mocks.emitNotification).not.toHaveBeenCalled()
  })

  // 옛 케이스 '레거시 경로 + 선행 stage=ip → 403 dependency_not_met(동일 게이트 적용)' 의 후신 — 시크릿 경로가 삭제돼 게이트로 가는 길은
  // 위 토큰 경로 하나다. 옛 시크릿 Bearer 는 게이트에 닿기 전에 401 이고 주문·항목을 읽지 않는다.
  it('옛 시크릿 Bearer(env 에 AGENT_API_SECRET 설정) + body user_email → 401 — 선행 게이트·전이에 닿지 않는다', async () => {
    const admin = mockAdmin({
      integration_credentials: RUNNER.queue(),
      agent_work_orders: [{ data: ORDER }, { data: null }],
      ...credAxes([P1]),
      project_members: [roster(rosterRow(P1, 'member'))],
      wbs_items: [
        { data: TARGET_ITEM },
        { data: [{ id: DEP_ID, external_ref: DEP_REF, stage: 'im' }] },
      ],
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

  it('선행 ref 가 프로젝트에 없음 → 미충족(403) — fail-closed', async () => {
    mockAdmin({
      integration_credentials: RUNNER.queue(),
      agent_work_orders: [{ data: ORDER }], // depends 조회에서 ref 미발견 → 추가 주문 조회 없음
      ...credAxes([P1]),
      project_members: [roster(rosterRow(P1, 'member'))],
      wbs_items: [
        { data: TARGET_ITEM },
        { data: [] }, // 프로젝트에 해당 external_ref 없음
      ],
    })
    const res = await claimPOST(post(`http://l/api/v1/agent/work/${O1}/claim`, { agent: 'a' }, PAT.token), ctx)
    expect(res.status).toBe(403)
    const body = await res.json()
    expect(body.code).toBe('dependency_not_met')
    expect(body.unmet).toEqual([{ external_ref: DEP_REF, stage: null }])
  })

  it('depends 빈 배열·null → 게이트 없이 통과', async () => {
    mockAdmin({
      integration_credentials: RUNNER.queue(),
      agent_work_orders: [{ data: ORDER }, { data: [{ id: O1 }] }],
      ...credAxes([P1]),
      project_members: [roster(rosterRow(P1, 'member'))],
      wbs_items: [{ data: { ...TARGET_ITEM, depends: null } }],
    })
    const res = await claimPOST(post(`http://l/api/v1/agent/work/${O1}/claim`, { agent: 'a' }, PAT.token), ctx)
    expect(res.status).toBe(200)

    mockAdmin({
      integration_credentials: RUNNER.queue(),
      agent_work_orders: [{ data: ORDER }, { data: [{ id: O1 }] }],
      ...credAxes([P1]),
      project_members: [roster(rosterRow(P1, 'member'))],
      wbs_items: [{ data: { ...TARGET_ITEM, depends: [] } }],
    })
    const res2 = await claimPOST(post(`http://l/api/v1/agent/work/${O1}/claim`, { agent: 'a' }, PAT.token), ctx)
    expect(res2.status).toBe(200)
  })
})

// 승인이 반쪽으로 끝난 선행(approved 인데 stage 미전이)이 후속을 영구히 막던 교착 —
// 자동 루프가 스스로 못 푸는 조건이었다(리허설에서 3회 재발).
describe('선행 게이트 — approved 주문을 도달로 인정', () => {
  it("선행 stage='ip' 인데 approved 주문 있음 → claim 통과", async () => {
    mockAdmin({
      integration_credentials: RUNNER.queue(),
      agent_work_orders: [
        { data: ORDER },                    // 대상 주문
        { data: { id: 'ao-approved' } },    // loadDependsInfo 의 선행 approved 주문 조회
        { data: [{ id: O1 }] },             // claim CAS
      ],
      ...credAxes([P1]),
      project_members: [roster(rosterRow(P1, 'member'))],
      wbs_items: [
        { data: TARGET_ITEM },
        { data: [{ id: DEP_ID, external_ref: DEP_REF, stage: 'ip' }] },
      ],
      agent_work_reports: [{ data: { evidence: {} } }],
    })
    const res = await claimPOST(post(`http://l/api/v1/agent/work/${O1}/claim`, { agent: 'a' }, PAT.token), ctx)
    expect(res.status).not.toBe(403)
  })
})

describe('depends_evidence', () => {
  it('선행의 최근 approved 주문 completion evidence 에서 branch·head_sha 추출, 없으면 null', async () => {
    const HEAD_SHA = 'a'.repeat(40)
    mockAdmin({
      wbs_items: [{ data: [{ id: DEP_ID, external_ref: DEP_REF, stage: 'im' }] }],
      agent_work_orders: [{ data: { id: 'ao-1' } }],
      agent_work_reports: [{ data: { evidence: { branch: 'main', head_sha: HEAD_SHA } } }],
    })
    const result1 = await loadDependsInfo(mocks.createAdminClient(), { projectId: P1, depends: [DEP_REF] })
    expect(result1).toEqual([{ external_ref: DEP_REF, stage: 'im', branch: 'main', head_sha: HEAD_SHA, order_approved: true, actual_pct: null, reached: true }])

    mockAdmin({
      wbs_items: [{ data: [{ id: DEP_ID, external_ref: DEP_REF, stage: 'im' }] }],
      agent_work_orders: [{ data: null }], // approved 주문 없음
    })
    const result2 = await loadDependsInfo(mocks.createAdminClient(), { projectId: P1, depends: [DEP_REF] })
    expect(result2).toEqual([{ external_ref: DEP_REF, stage: 'im', branch: null, head_sha: null, order_approved: false, actual_pct: null, reached: true }])
  })
})

describe('loadDependsInfo — reached(계약 v2.3, 스펙 2026-09-15 §3.7)', () => {
  it('stage 가 null 이어도 실적 100 이면 reached — 위임하지 않은 사람 Task', async () => {
    mockAdmin({
      wbs_items: [{ data: [{ id: DEP_ID, external_ref: DEP_REF, stage: null, actual_pct: 100 }] }],
      agent_work_orders: [{ data: null }],
    })
    const [d] = await loadDependsInfo(mocks.createAdminClient(), { projectId: P1, depends: [DEP_REF] })
    expect(d).toMatchObject({ stage: null, actual_pct: 100, order_approved: false, reached: true })
  })
  it('stage ip·실적 30·미승인이면 reached:false, 프로젝트에 없는 ref 도 false', async () => {
    mockAdmin({
      wbs_items: [{ data: [{ id: DEP_ID, external_ref: DEP_REF, stage: 'ip', actual_pct: 30 }] }],
      agent_work_orders: [{ data: null }],
    })
    const res = await loadDependsInfo(mocks.createAdminClient(), { projectId: P1, depends: [DEP_REF, 'MES/GONE'] })
    expect(res.map(d => d.reached)).toEqual([false, false])
    expect(res[1]).toMatchObject({ external_ref: 'MES/GONE', actual_pct: null, reached: false })
  })
})

// 조회 실패를 "데이터 없음"으로 위장하지 않는다(에러 처리 3원칙 ①). 같은 함수의 items 조회는
// 이미 던지는데 주문·보고 조회만 error 를 버려서, 조회가 깨진 것과 선행이 미승인인 것이
// 똑같이 order_approved:false·head_sha:null 로 나왔다 — 실제 추적이 여기서 헤맸다.
describe('loadDependsInfo — 조회 실패 위장 금지', () => {
  it('선행 주문 조회가 실패하면 던진다', async () => {
    mockAdmin({
      wbs_items: [{ data: [{ id: DEP_ID, external_ref: DEP_REF, stage: 'im' }] }],
      agent_work_orders: [{ data: null, error: { message: 'order boom' } }],
    })
    await expect(loadDependsInfo(mocks.createAdminClient(), { projectId: P1, depends: [DEP_REF] }))
      .rejects.toThrow('order boom')
  })

  it('선행 완료 보고 조회가 실패하면 던진다', async () => {
    mockAdmin({
      wbs_items: [{ data: [{ id: DEP_ID, external_ref: DEP_REF, stage: 'im' }] }],
      agent_work_orders: [{ data: { id: 'ao-1' } }],
      agent_work_reports: [{ data: null, error: { message: 'report boom' } }],
    })
    await expect(loadDependsInfo(mocks.createAdminClient(), { projectId: P1, depends: [DEP_REF] }))
      .rejects.toThrow('report boom')
  })
})

// 2026-12-23 점검 4.6 — 묶음 선행은 그 아래 맨 끝 작업으로 판정하므로 프로젝트의 나무 전체가 필요하다.
// 한 번에 읽으면 응답 상한(1,000행)에서 조용히 잘려, 남은 하위 작업이 잘린 쪽에 있으면 묶음이 "끝남" 으로 판정됐다(착수가 통과한다).
describe('loadDependsInfo — 1,000행을 넘는 나무', () => {
  const G = 'g0000000-0000-4000-8000-000000000000'
  const leaf = (i: number, over: Record<string, unknown> = {}) => ({ id: `leaf-${String(i).padStart(4, '0')}`, parent_id: G, stage: 'xx', actual_pct: 100, dev_workflow: true, ...over })
  const bundle = { id: G, parent_id: null, name: '묶음', external_ref: null, stage: null, actual_pct: null, dev_workflow: false }
  const read = (pages: Resp[]) => {
    const admin = mockAdmin({ wbs_items: [{ data: [bundle] }, ...pages], agent_work_orders: [{ data: [] }] })
    return { admin, info: loadDependsInfo(admin as never, { projectId: P1, depends: [], gate: 'reached', manualLinks: [{ predecessorId: G, type: 'FS' }] }) }
  }
  it('둘째 쪽에 남은 하위 작업이 있으면 묶음 선행은 미충족이다 — 나무를 끝까지 읽는다', async () => {
    const first = [bundle, ...Array.from({ length: 999 }, (_, i) => leaf(i))] // 1,000행 — 상한에서 잘린 응답과 같은 꼴
    const { admin, info } = read([{ data: first, count: 1001 }, { data: [leaf(9999, { stage: 'ip', actual_pct: 40 })] }, { data: [] }])
    expect((await info)[0]).toMatchObject({ origin: 'manual', reached: false })
    expect(admin.from.mock.calls.filter(c => c[0] === 'wbs_items')).toHaveLength(4) // 선행 행, 나무 첫 쪽·둘째 쪽·끝 확인
  })
  it('읽은 행 수가 총합과 다르면 던진다 — 잘린 나무로 판정하지 않는다(호출부 500)', async () => {
    const { info } = read([{ data: [bundle, leaf(1)], count: 7 }, { data: [] }])
    await expect(info).rejects.toThrow(/끝까지 읽지 못했습니다/)
  })
})

// 로컬 게이트웨이(Supabase CLI 의 Kong)는 경로+질의가 8,177자를 넘으면 414 로 거부한다 — UUID 로 200개 남짓(2026-12-23 실측). 큰 묶음(단계 전체 등)을
// 선행으로 건 작업은 끝나지 않은 하위 id 를 한 주소에 다 실어 조회하다가 착수 판정이 500 으로 죽었다(실제 로컬 DB: "URI too long").
describe('loadDependsInfo — 하위가 많은 묶음 선행', () => {
  it('끝나지 않은 하위의 승인 주문은 100개씩 나눠 조회하고, 묶음마다 받은 결과를 합친다', async () => {
    const G = 'g0000000-0000-4000-8000-000000000000'
    const bundle = { id: G, parent_id: null, name: '묶음', external_ref: null, stage: null, actual_pct: null, dev_workflow: false }
    const leaves = Array.from({ length: 450 }, (_, i) => ({ id: `leaf-${String(i).padStart(3, '0')}`, parent_id: G, stage: 'ip', actual_pct: 40, dev_workflow: true }))
    const approvedIn = (from: number, to: number) => ({ data: leaves.slice(from, to).map(l => ({ wbs_item_id: l.id })) })
    const queues: Record<string, Resp[]> = {
      wbs_items: [{ data: [bundle] }, { data: [bundle, ...leaves] }],
      agent_work_orders: [approvedIn(0, 100), approvedIn(100, 200), approvedIn(200, 300), approvedIn(300, 400), approvedIn(400, 450)],
    }
    const inSizes: number[] = []
    const admin = {
      from: vi.fn((table: string) => {
        const resp: Resp = (queues[table] ?? []).shift() ?? { data: null, error: null }
        const b: Record<string, unknown> = {}
        for (const k of ['select', 'eq', 'limit', 'order', 'gt']) b[k] = () => b
        b.in = (col: string, list: unknown[]) => { if (table === 'agent_work_orders' && col === 'wbs_item_id') inSizes.push(list.length); return b }
        b.maybeSingle = async () => ({ data: resp.data ?? null, error: resp.error ?? null })
        b.then = (r: (v: unknown) => unknown) =>
          Promise.resolve({ data: resp.data ?? null, error: resp.error ?? null, count: resp.count ?? (Array.isArray(resp.data) ? resp.data.length : 0) }).then(r)
        return b
      }),
    }
    const info = await loadDependsInfo(admin as never, { projectId: P1, depends: [], gate: 'reached', manualLinks: [{ predecessorId: G, type: 'FS' }] })
    expect(inSizes).toEqual([100, 100, 100, 100, 50])
    // 하위 450개가 모두 승인됐다 — 다섯 묶음의 결과를 다 합쳐야 묶음이 끝난 것으로 판정된다
    expect(info[0]).toMatchObject({ origin: 'manual', reached: true })
  })
})

// 계약 v2.9 — 선행이 승인을 기다리는 동안(검수 대기)에도 기본 선행 기준은 후속의 착수를 허용한다. 그때 선행의 코드는 기본 브랜치에 없어서,
// 킷이 "이 커밋이 현재 브랜치에 들어 있는가"를 확인할 재료를 싣는다(2026-12-23 점검 4.3-③ — 파일럿의 3.1 이 선행 승인 전에 시작했다).
describe('승인 대기 중인 선행의 증적(pending)', () => {
  const dep = { id: DEP_ID, external_ref: DEP_REF, stage: 'im' }
  const read = (queues: Record<string, Resp[]>, includePending = true) => {
    mockAdmin({ wbs_items: [{ data: [dep] }], ...queues })
    return loadDependsInfo(mocks.createAdminClient(), { projectId: P1, depends: [DEP_REF], includePending })
  }
  it('승인된 주문이 없고 승인 대기 주문의 완료 보고에 head_sha 가 있으면 싣는다', async () => {
    const [d] = await read({
      agent_work_orders: [{ data: null }, { data: { id: 'waiting' } }],
      agent_work_reports: [{ data: { evidence: { branch: 'agent/aaaa1111-login', head_sha: 'abc123' } } }],
    })
    expect(d).toMatchObject({ reached: true, order_approved: false, head_sha: null })
    expect(d.pending).toEqual({ order_id: 'waiting', branch: 'agent/aaaa1111-login', head_sha: 'abc123' })
  })
  it('승인 대기 주문이 없거나, 보고에 head_sha 가 없으면 싣지 않는다', async () => {
    expect((await read({ agent_work_orders: [{ data: null }, { data: null }] }))[0]).not.toHaveProperty('pending')
    const [d] = await read({ agent_work_orders: [{ data: null }, { data: { id: 'waiting' } }], agent_work_reports: [{ data: { evidence: { branch: 'b' } } }] })
    expect(d).not.toHaveProperty('pending')
  })
  it('승인된 주문이 있으면 싣지 않는다 — 그 선행의 커밋은 head_sha 다', async () => {
    const [d] = await read({
      agent_work_orders: [{ data: { id: 'approved' } }],
      agent_work_reports: [{ data: { evidence: { branch: 'b', head_sha: 'done999' } } }],
    })
    expect(d).toMatchObject({ order_approved: true, head_sha: 'done999' })
    expect(d).not.toHaveProperty('pending')
  })
  it('includePending 이 없으면 읽지 않는다(알림 경로는 이 재료가 필요 없다)', async () => {
    const admin = mockAdmin({ wbs_items: [{ data: [dep] }], agent_work_orders: [{ data: null }, { data: { id: 'waiting' } }] })
    const [d] = await loadDependsInfo(admin as never, { projectId: P1, depends: [DEP_REF] })
    expect(d).not.toHaveProperty('pending')
    expect(admin.from.mock.calls.filter(c => c[0] === 'agent_work_orders')).toHaveLength(1)
  })
  it('승인 대기 주문·보고 조회가 실패하면 던진다 — 없음으로 위장하지 않는다', async () => {
    await expect(read({ agent_work_orders: [{ data: null }, { error: { message: 'wait boom' } }] })).rejects.toThrow('wait boom')
    await expect(read({
      agent_work_orders: [{ data: null }, { data: { id: 'waiting' } }], agent_work_reports: [{ error: { message: 'rep boom' } }],
    })).rejects.toThrow('rep boom')
  })
})

describe('선행 인수인계', () => {
  async function read(includeHandoff: boolean, newer = false, review = 'approve') {
    const approved = { id: 'approved', wbs_item_id: DEP_ID, status: 'approved' }
    mockAdmin({
      wbs_items: [{ data: [{ id: DEP_ID, external_ref: DEP_REF, stage: 'xx' }] }],
      agent_work_orders: [{ data: approved }, { data: newer ? [{ ...approved, status: 'claimed', id: 'new' }, approved] : [approved] }],
      agent_work_reports: [{ data: {
        id: 'r1', created_at: '2026-12-14T08:00:00Z', summary: '테스트 통과', review_action: review,
        evidence: { branch: 'demo', checks: [{ name: 'test', status: 'pass' }] },
        links: [{ url: 'javascript:void(0)' }, { url: 'https://example.com/demo' }],
      } }],
    })
    const [result] = await loadDependsInfo(mocks.createAdminClient(), { projectId: P1, depends: [DEP_REF], includeHandoff })
    return result
  }
  it('최신 승인 보고와 검사 결과를 전달하고 비웹 링크를 제외한다', async () => {
    const { handoff } = await read(true)
    expect(handoff).toMatchObject({ order_id: 'approved', report_id: 'r1', summary: '테스트 통과' })
    expect(handoff?.artifacts.links.map(l => l.url)).toEqual(['https://example.com/demo'])
    expect(handoff?.artifacts.checks).toEqual([{ name: 'test', status: 'pass' }])
  })
  it('읽기 권한이 없거나 재발행·반려된 경우 인계 자료를 내리지 않는다', async () => {
    expect((await read(false)).handoff).toBeUndefined()
    expect((await read(true, true)).handoff).toBeUndefined()
    expect((await read(true, false, 'reject')).handoff).toBeUndefined()
  })
  // 끝난 작업에 더 새 주문이 남아 있을 수 있다(2026-12-23 점검 4.1-②): 끝난 뒤 생긴 착수 대기 주문, 그것을 정리한 취소 주문.
  // 둘 다 그 작업의 결과를 바꾼 적이 없다 — 최신이라는 이유로 승인된 보고를 밀어내면 후속 작업의 인수인계가 조용히 빠진다.
  describe('승인 뒤에 더 새 주문이 있을 때', () => {
    async function readWith(newerStatus: string, pred: { stage: string | null; actual_pct: number | null; dev_workflow?: boolean }, trace: object = {}) {
      const approved = { id: 'approved', wbs_item_id: DEP_ID, status: 'approved', last_heartbeat_at: null, agent_work_reports: [{ id: 'r1' }] }
      const newer = { ...approved, status: newerStatus, id: 'new', agent_work_reports: [], ...trace }
      mockAdmin({
        wbs_items: [{ data: [{ id: DEP_ID, external_ref: DEP_REF, ...pred }] }],
        agent_work_orders: [{ data: approved }, { data: [newer, approved] }],
        agent_work_reports: [{ data: { id: 'r1', created_at: '2026-12-14T08:00:00Z', summary: '테스트 통과', review_action: 'approve', evidence: {}, links: [] } }],
      })
      const [r] = await loadDependsInfo(mocks.createAdminClient(), { projectId: P1, depends: [DEP_REF], includeHandoff: true })
      return r.handoff?.order_id
    }
    it.each(['ready', 'cancelled'])('끝난 작업의 %s 주문은 지나친다 — 승인된 보고를 그대로 싣는다', async (status) => {
      expect(await readWith(status, { stage: 'xx', actual_pct: 100 })).toBe('approved')
      expect(await readWith(status, { stage: 'im', actual_pct: 100 })).toBe('approved')   // 실적으로 끝난 작업
    })
    it.each(['claimed', 'reported'])('끝난 작업이라도 %s 주문이 있으면 싣지 않는다 — 결과가 바뀌는 중이다', async (status) => {
      expect(await readWith(status, { stage: 'xx', actual_pct: 100 })).toBeUndefined()
    })
    // 승인 뒤 다시 시켰다가 중단하고 사람이 끝낸 작업 — 그 사이 에이전트가 코드를 바꿨을 수 있어 옛 보고가 지금의 결과라고 말할 수 없다
    it('끝난 작업이라도 에이전트가 손댄 흔적(신호·보고)이 있는 취소 주문이 더 새것이면 싣지 않는다', async () => {
      const done = { stage: 'xx', actual_pct: 100 }
      expect(await readWith('cancelled', done, { last_heartbeat_at: '2026-12-20T01:00:00Z' })).toBeUndefined()
      expect(await readWith('cancelled', done, { agent_work_reports: [{ id: 'r2' }] })).toBeUndefined()
    })
    it('판정 재료(상태·신호 시각·보고)를 실제로 읽는다', async () => {
      await readWith('cancelled', { stage: 'xx', actual_pct: 100 })
      const cols = (selects.agent_work_orders.at(-1) ?? '').split(',').map(c => c.trim())
      expect(cols).toEqual(expect.arrayContaining(['status', 'last_heartbeat_at', 'agent_work_reports(id)']))
    })
    it.each(['ready', 'cancelled'])('다시 연 작업의 %s 주문은 지나치지 않는다 — 옛 보고는 지금의 결과가 아니다', async (status) => {
      expect(await readWith(status, { stage: 'ip', actual_pct: 30 })).toBeUndefined()
    })
  })
})

// 화면에서 그은 선후행 선(task_dependencies)도 착수를 막는다(2026-12-22 결정, 계약 v2.8).
// 웹에서 만든 항목은 external_ref 가 없어 depends 를 쓸 수 없다 — 순서를 표현할 길이 그 선뿐인데 관문이 읽지 않으면
// 선행이 끝나기 전에 후속이 ready 로 뜨고 에이전트가 입력 없이 착수한다.
describe('claim 선행 게이트 — 화면에서 그은 선', () => {
  const WEB_ITEM = { ...TARGET_ITEM, depends: null }
  const link = (type: 'FS' | 'SS' = 'FS') => [{ data: [{ predecessor_id: DEP_ID, dependency_type: type }] }]
  const pred = (over: Record<string, unknown> = {}) =>
    ({ id: DEP_ID, name: '2.3 타격 판정', external_ref: null, stage: null, actual_pct: 0, dev_workflow: false, ...over })
  const claim = () => claimPOST(post(`http://l/api/v1/agent/work/${O1}/claim`, { agent: 'a' }, PAT.token), ctx)
  const base = (orders: Resp[], items: Resp[], links: Resp[]) => ({
    integration_credentials: RUNNER.queue(),
    agent_work_orders: [{ data: ORDER }, ...orders],
    ...credAxes([P1]),
    project_members: [roster(rosterRow(P1, 'member'))],
    wbs_items: [{ data: WEB_ITEM }, ...items],
    task_dependencies: links,
  })

  it('선행이 끝나지 않았으면 403 dependency_not_met — unmet 에 선행의 이름이 실린다', async () => {
    const admin = mockAdmin(base([{ data: null }], [{ data: [pred({ actual_pct: 40 })] }], link()))
    const res = await claim()
    expect(res.status).toBe(403)
    const body = await res.json()
    expect(body.code).toBe('dependency_not_met')
    expect(body.unmet).toEqual([{ external_ref: '2.3 타격 판정', stage: null, origin: 'manual', name: '2.3 타격 판정' }])
    expect(admin.rpc).not.toHaveBeenCalled()
  })

  it('선행 실적이 100 이면 통과하고 depends_evidence 에 그 선행이 실린다', async () => {
    mockAdmin(base([{ data: null }], [{ data: [pred({ actual_pct: 100 })] }], link()))
    const res = await claim()
    expect(res.status).toBe(200)
    expect((await res.json()).depends_evidence).toEqual([{
      external_ref: '2.3 타격 판정', stage: null, branch: null, head_sha: null, order_approved: false, actual_pct: 100,
      reached: true, origin: 'manual', name: '2.3 타격 판정',
    }])
  })

  it('선행에 승인된 주문이 있으면 통과한다 — wbs.md depends 와 같은 기준이다', async () => {
    mockAdmin(base([{ data: { id: 'o-approved' } }], [{ data: [pred({ actual_pct: 40 })] }], link()))
    const res = await claim()
    expect(res.status).toBe(200)
    expect((await res.json()).depends_evidence[0]).toMatchObject({ order_approved: true, reached: true })
  })

  it('SS(같이 시작) 선은 선행이 시작만 했으면 통과하고, 시작 전이면 막는다', async () => {
    mockAdmin(base([{ data: null }], [{ data: [pred({ actual_pct: 5 })] }], link('SS')))
    expect((await claim()).status).toBe(200)
    mockAdmin(base([{ data: null }], [{ data: [pred({ actual_pct: 0 })] }], link('SS')))
    expect((await claim()).status).toBe(403)
  })

  it('선을 읽지 못하면 착수시키지 않는다(500) — 선행 없음으로 위장하지 않는다', async () => {
    const admin = mockAdmin(base([], [], [{ error: { message: 'boom' } }]))
    const res = await claim()
    expect(res.status).toBe(500)
    expect(admin.rpc).not.toHaveBeenCalled()
  })

  it('선이 가리키는 선행 행을 찾지 못하면 미충족이다 — fail-closed', async () => {
    mockAdmin(base([], [{ data: [] }], link()))
    const res = await claim()
    expect(res.status).toBe(403)
    expect((await res.json()).unmet).toEqual([{ external_ref: DEP_ID, stage: null, origin: 'manual' }])
  })

  it('선이 없으면 지금처럼 선행 조회 없이 착수한다', async () => {
    const admin = mockAdmin(base([], [], []))
    const res = await claim()
    expect(res.status).toBe(200)
    expect((await res.json()).depends_evidence).toEqual([])
    expect(admin.from.mock.calls.filter(c => c[0] === 'project_settings')).toHaveLength(0)
  })

  // 화면 선은 묶음(하위가 있는 행)에도 그을 수 있다. 묶음 행의 실적 칸은 화면이 하위에서 계산해 보여 줄 뿐 DB 에는 없다 —
  // 행의 값만 보면 하위가 다 끝나도 영원히 미충족이라 후속이 풀리지 않는다.
  describe('선행이 묶음(하위가 있는 행)일 때', () => {
    const L1 = '55555555-5555-4555-8555-555555555551'
    const L2 = '55555555-5555-4555-8555-555555555552'
    const tree = (a: number, b: number) => ({ data: [
      { id: DEP_ID, parent_id: null, stage: null, actual_pct: 0, dev_workflow: false },
      { id: L1, parent_id: DEP_ID, stage: null, actual_pct: a, dev_workflow: false },
      { id: L2, parent_id: DEP_ID, stage: null, actual_pct: b, dev_workflow: false },
    ] })

    it('하위 작업이 모두 끝났으면 통과한다', async () => {
      mockAdmin(base([], [{ data: [pred()] }, tree(100, 100)], link()))
      const res = await claim()
      expect(res.status).toBe(200)
      expect((await res.json()).depends_evidence[0]).toMatchObject({ origin: 'manual', reached: true })
    })

    it('하위 작업이 하나라도 남았으면 막는다', async () => {
      mockAdmin(base([{ data: [] }], [{ data: [pred()] }, tree(100, 40)], link()))
      expect((await claim()).status).toBe(403)
    })

    it('남은 하위 작업에 승인된 주문이 있으면 끝난 것으로 본다', async () => {
      mockAdmin(base([{ data: [{ wbs_item_id: L2 }] }], [{ data: [pred()] }, tree(100, 40)], link()))
      expect((await claim()).status).toBe(200)
    })

    it('SS 선은 하위 작업이 하나라도 시작했으면 통과한다', async () => {
      mockAdmin(base([{ data: [] }], [{ data: [pred()] }, tree(0, 5)], link('SS')))
      expect((await claim()).status).toBe(200)
      mockAdmin(base([{ data: [] }], [{ data: [pred()] }, tree(0, 0)], link('SS')))
      expect((await claim()).status).toBe(403)
    })
  })

  it('같은 선행이 depends 와 선 양쪽에 있으면 한 번만 싣는다(depends 쪽)', async () => {
    mockAdmin({
      ...base([{ data: null }], [], link()),
      wbs_items: [
        { data: TARGET_ITEM },
        { data: [{ id: DEP_ID, external_ref: DEP_REF, stage: 'im' }] },
      ],
    })
    const res = await claim()
    expect(res.status).toBe(200)
    expect((await res.json()).depends_evidence).toEqual([
      { external_ref: DEP_REF, stage: 'im', branch: null, head_sha: null, order_approved: false, actual_pct: null, reached: true },
    ])
  })
})
