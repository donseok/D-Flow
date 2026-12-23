// 끝난 작업을 사람이 다시 열 때의 주문 보장(2026-12-23) — 끝난 작업(실적 100%·단계 완료)에는 주문을 만들지 않는다(ensureOrderForWorkflowLeaf 의 'finished').
// 그래서 끝난 채로 위임된 작업은 주문이 없다. 사람이 그 실적을 100 아래로 낮추면 화면은 "대기(미착수)" 로 바뀌는데, 주문을 만드는 계기(위임 체크·
// 담당자 변경·가져오기·모듈 저장)가 다시 오기 전까지는 집어갈 주문이 없어 아무도 시작하지 않는다 — 다시 여는 그 저장이 주문을 보장한다.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  createServerClient: vi.fn(),
  requireProjectMember: vi.fn(),
  requireProjectAdmin: vi.fn(),
  resolveProjectId: vi.fn(),
  ensureOrderForWorkflowLeaf: vi.fn(),
  adminFor: vi.fn(),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/server')>()
  return { ...actual, after: vi.fn() }
})
vi.mock('@/lib/authz', () => ({
  requireProjectMember: mocks.requireProjectMember, requireProjectAdmin: mocks.requireProjectAdmin,
  requireSuperuser: vi.fn(), resolveProjectId: mocks.resolveProjectId, getActor: vi.fn(),
}))
vi.mock('@/lib/auth', () => ({ getSession: vi.fn(), getDisplayName: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createServerClient: mocks.createServerClient }))
vi.mock('@/lib/supabase/adminFor', () => ({ adminFor: mocks.adminFor }))
vi.mock('@/lib/data/snapshots', () => ({ recordProgressSnapshot: vi.fn() }))
vi.mock('@/lib/ai/ingest', () => ({ ingestProject: vi.fn(async () => ({ count: 0 })) }))
vi.mock('@/lib/agent/ensureOrder', () => ({ ensureOrderForWorkflowLeaf: mocks.ensureOrderForWorkflowLeaf }))

import { updateActual } from '@/app/actions/wbs'
import { makeAdminActor } from '../fixtures/actor'

const W1 = '33333333-3333-4333-8333-333333333333'
const P1 = '11111111-1111-4111-8111-111111111111'
type Resp = { data?: unknown; error?: { message: string } | null }
const ACTOR = makeAdminActor(P1)
const ADMIN_CLIENT = { marker: 'service-role' }

/** 세션 클라이언트 흉내 — 테이블별 순차 응답(항목 읽기 → 하위 확인 → 저장 → 이력), 쓰기를 기록한다 */
function server(queues: Record<string, Resp[]>) {
  const writes: Array<{ table: string; payload: unknown }> = []
  const client = {
    from: (table: string) => {
      const resp = (queues[table] ?? []).shift() ?? { data: null, error: null }
      const b: Record<string, unknown> = {}
      for (const k of ['select', 'eq', 'in', 'limit', 'order']) b[k] = () => b
      b.update = (payload: unknown) => { writes.push({ table, payload }); return b }
      b.insert = (payload: unknown) => { writes.push({ table, payload }); return b }
      b.single = async () => ({ data: resp.data ?? null, error: resp.error ?? null })
      b.maybeSingle = b.single
      b.then = (r: (v: unknown) => unknown) => Promise.resolve({ data: resp.data ?? null, error: resp.error ?? null }).then(r)
      return b
    },
  }
  mocks.createServerClient.mockResolvedValue(client)
  return { writes }
}
/** 끝난 채로 위임된 개발 흐름 잎(실적 100·단계 없음) */
const item = (over: Record<string, unknown> = {}) => ({ data: { id: W1, actual_pct: 100, project_id: P1, dev_workflow: true, tags: ['agent'], stage: null, ...over } })
/** 항목 읽기 → 하위 없음 → 저장 1행 */
const saved = (first: Resp) => server({ wbs_items: [first, { data: null }, { data: [{ id: W1 }] }] })

beforeEach(() => {
  vi.clearAllMocks()
  mocks.resolveProjectId.mockResolvedValue({ ok: true, projectId: P1 })
  mocks.requireProjectMember.mockResolvedValue({ ok: true, actor: ACTOR })
  mocks.adminFor.mockReturnValue({ admin: ADMIN_CLIENT })
  mocks.ensureOrderForWorkflowLeaf.mockResolvedValue({ ok: true, created: true })
})

describe('updateActual — 끝난 작업을 다시 열면 위임된 작업의 주문을 보장한다', () => {
  it('위임된 개발 흐름 작업의 실적을 100 에서 낮추면 그 작업의 주문 보장을 부른다', async () => {
    const { writes } = saved(item())
    expect(await updateActual(W1, 80, 100)).toEqual({ ok: true })
    expect(writes[0]).toMatchObject({ table: 'wbs_items', payload: { actual_pct: 80 } })
    expect(mocks.adminFor).toHaveBeenCalledWith({ projectId: P1 })
    expect(mocks.ensureOrderForWorkflowLeaf).toHaveBeenCalledTimes(1)
    expect(mocks.ensureOrderForWorkflowLeaf).toHaveBeenCalledWith(ADMIN_CLIENT, { projectId: P1, wbsItemId: W1, actorUserId: ACTOR.userId })
  })
  it('문자열로 온 실적("100.00")도 끝남으로 읽는다', async () => {
    saved(item({ actual_pct: '100.00' }))
    expect(await updateActual(W1, 50, 100)).toEqual({ ok: true })
    expect(mocks.ensureOrderForWorkflowLeaf).toHaveBeenCalledTimes(1)
  })
  it('끝나지 않은 작업의 실적을 낮추는 것은 다시 여는 것이 아니다 — 부르지 않는다', async () => {
    saved(item({ actual_pct: 90 }))
    expect(await updateActual(W1, 60, 90)).toEqual({ ok: true })
    expect(mocks.ensureOrderForWorkflowLeaf).not.toHaveBeenCalled()
  })
  it('위임되지 않은 작업은 부르지 않는다 — 주문은 위임을 켤 때 나간다', async () => {
    saved(item({ tags: [] }))
    expect(await updateActual(W1, 80, 100)).toEqual({ ok: true })
    expect(mocks.ensureOrderForWorkflowLeaf).not.toHaveBeenCalled()
  })
  it('개발 흐름이 꺼진 작업은 부르지 않는다', async () => {
    saved(item({ dev_workflow: false }))
    expect(await updateActual(W1, 80, 100)).toEqual({ ok: true })
    expect(mocks.ensureOrderForWorkflowLeaf).not.toHaveBeenCalled()
  })
  it('저장이 되지 않았으면(0행) 부르지 않는다', async () => {
    server({ wbs_items: [item(), { data: null }, { data: [] }] })
    expect((await updateActual(W1, 80, 100)).ok).toBe(false)
    expect(mocks.ensureOrderForWorkflowLeaf).not.toHaveBeenCalled()
  })
  it('화면이 본 값과 달라 저장하지 않았으면(충돌) 부르지 않는다', async () => {
    server({ wbs_items: [item(), { data: null }] })
    expect(await updateActual(W1, 80, 70)).toMatchObject({ ok: false, conflict: true })
    expect(mocks.ensureOrderForWorkflowLeaf).not.toHaveBeenCalled()
  })
  it('주문 보장이 실패해도 저장은 성공이다 — 실패는 로그로 남긴다', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.ensureOrderForWorkflowLeaf.mockResolvedValue({ ok: false, error: 'boom' })
    saved(item())
    expect(await updateActual(W1, 80, 100)).toEqual({ ok: true })
    expect(err.mock.calls.some(c => String(c[0]).includes('주문 보장') && c.some(a => String(a).includes('boom')))).toBe(true)
    err.mockRestore()
  })
  it('주문 보장이 던져도 저장은 성공이다', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.ensureOrderForWorkflowLeaf.mockRejectedValue(new Error('네트워크'))
    saved(item())
    expect(await updateActual(W1, 80, 100)).toEqual({ ok: true })
    expect(err).toHaveBeenCalled()
    err.mockRestore()
  })
})
