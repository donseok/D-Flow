import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  createServerClient: vi.fn(),
  requireProjectMember: vi.fn(),
}))
// 범위로 고른 프로젝트는 발급자가 그 프로젝트의 멤버 이상이어야 한다(프로젝트 읽기 범위) — 기본은 통과, 거부 케이스가 값을 바꾼다
vi.mock('@/lib/authz', () => ({ requireProjectMember: mocks.requireProjectMember }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: mocks.createAdminClient }))
vi.mock('@/lib/supabase/server', () => ({ createServerClient: mocks.createServerClient }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

const OLD = { ...process.env }
beforeEach(() => {
  process.env.AGENT_API_ENABLED = 'true'; vi.clearAllMocks()
  mocks.requireProjectMember.mockResolvedValue({ ok: true, actor: { userId: 'u-1' } })
})
afterEach(() => { process.env = { ...OLD } })

function mockSession(user: { id: string } | null) {
  mocks.createServerClient.mockResolvedValue({
    auth: { getUser: vi.fn(async () => ({ data: { user }, error: null })) },
  })
}
function mockAdmin(insertResult: { data?: unknown; error?: { message: string; code?: string } | null }, memberships = [{ workspace_id: '11111111-1111-4111-8111-111111111111' }]) {
  const inserted: unknown[] = []
  const b: Record<string, unknown> = {}
  for (const k of ['select', 'eq', 'update', 'order', 'is', 'limit']) b[k] = () => b
  b.insert = (row: unknown) => { inserted.push(row); return b }
  b.maybeSingle = async () => ({ data: insertResult.data ?? null, error: insertResult.error ?? null })
  b.then = (r: (v: unknown) => unknown) =>
    Promise.resolve({ data: insertResult.data ?? null, error: insertResult.error ?? null }).then(r)
  mocks.createAdminClient.mockReturnValue({ from: (table: string) => {
    if (table === 'workspace_members') {
      const ws: Record<string, unknown> = {}
      for (const k of ['select', 'eq', 'limit']) ws[k] = () => ws
      ws.then = (r: (v: unknown) => unknown) => Promise.resolve({ data: memberships, error: null }).then(r)
      return ws
    }
    return b
  } })
  return inserted
}

describe('createAgentToken', () => {
  it('발급 성공 — 평문은 응답 1회, DB 행에는 hash 만', async () => {
    mockSession({ id: 'u-1' })
    const inserted = mockAdmin({ data: [{ id: 'r-1' }] })
    const { createAgentToken } = await import('@/app/actions/agentTokens')
    const r = await createAgentToken({ name: 'laptop', projectId: null, scopes: ['work:read'], expiresDays: 90 })
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.token).toMatch(/^dflow_pat_/)
    const row = inserted[0] as Record<string, unknown>
    expect(row.token_hash).toMatch(/^[0-9a-f]{64}$/)
    expect(JSON.stringify(row)).not.toContain((r as { token: string }).token)
  })
  it('같은 이름의 키가 있으면(유일 위반 23505) DB 원문 대신 사람 말로 알린다', async () => {
    mockSession({ id: 'u-1' })
    mockAdmin({ error: { code: '23505', message: 'duplicate key value violates unique constraint "integration_credentials_runner_name_uq"' } })
    const { createAgentToken } = await import('@/app/actions/agentTokens')
    const r = await createAgentToken({ name: '내 PC', projectId: null, scopes: ['work:read'], expiresDays: 90 })
    expect(r).toEqual({ ok: false, error: '같은 이름의 키가 이미 있습니다(폐기된 키 포함). 다른 이름을 쓰세요.' })
    expect(JSON.stringify(r)).not.toContain('duplicate key')
  })
  it('유일 위반이 아닌 DB 오류는 지금 문구 그대로 원문을 싣는다', async () => {
    mockSession({ id: 'u-1' })
    mockAdmin({ error: { code: '42501', message: 'permission denied for table x' } })
    const { createAgentToken } = await import('@/app/actions/agentTokens')
    const r = await createAgentToken({ name: 'laptop', projectId: null, scopes: ['work:read'], expiresDays: 90 })
    expect(r).toEqual({ ok: false, error: '발급 실패: permission denied for table x' })
  })
  it('AGENT_API_ENABLED 미설정이면 발급 거부', async () => {
    delete process.env.AGENT_API_ENABLED
    mockSession({ id: 'u-1' })
    mockAdmin({})
    const { createAgentToken } = await import('@/app/actions/agentTokens')
    const r = await createAgentToken({ name: 'x', projectId: null, scopes: ['work:read'], expiresDays: 90 })
    expect(r.ok).toBe(false)
  })
  it('work:claim 발급 — 신규 토큰에 work:report 를 얹지 않는다(2026-08-25 스코프 폐지)', async () => {
    mockSession({ id: 'u-1' })
    const inserted = mockAdmin({ data: [{ id: 'r-1' }] })
    const { createAgentToken } = await import('@/app/actions/agentTokens')
    const r = await createAgentToken({
      name: 'x', projectId: null, scopes: ['work:read', 'work:claim'], expiresDays: 90,
    })
    expect(r.ok).toBe(true)
    const row = inserted[0] as Record<string, unknown>
    expect(row.scopes).toEqual(['work:read', 'work:claim'])
  })
  it('폐지된 work:report 는 발급 거부 — 완료 보고 권한은 work:claim 에 흡수됐다', async () => {
    mockSession({ id: 'u-1' })
    mockAdmin({})
    const { createAgentToken } = await import('@/app/actions/agentTokens')
    const r = await createAgentToken({
      name: 'x', projectId: null, scopes: ['work:read', 'work:claim', 'work:report'], expiresDays: 90,
    })
    expect(r.ok).toBe(false)
  })
  it('알 수 없는 스코프는 거부', async () => {
    mockSession({ id: 'u-1' })
    mockAdmin({})
    const { createAgentToken } = await import('@/app/actions/agentTokens')
    const r = await createAgentToken({ name: 'x', projectId: null, scopes: ['work:read', 'admin:all'], expiresDays: 90 })
    expect(r.ok).toBe(false)
  })
  it('비로그인 거부', async () => {
    mockSession(null)
    mockAdmin({})
    const { createAgentToken } = await import('@/app/actions/agentTokens')
    const r = await createAgentToken({ name: 'x', projectId: null, scopes: ['work:read'], expiresDays: 90 })
    expect(r.ok).toBe(false)
  })
  it('워크스페이스 소속 0개·여러 개이면 임의 발급하지 않는다', async () => {
    mockSession({ id: 'u-1' })
    const { createAgentToken } = await import('@/app/actions/agentTokens')
    for (const memberships of [[], [{ workspace_id: 'ws-a' }, { workspace_id: 'ws-b' }]]) {
      const inserted = mockAdmin({ data: [{ id: 'r-1' }] }, memberships)
      expect((await createAgentToken({ name: 'x', projectIds: null, scopes: ['work:read'], expiresDays: 30 })).ok).toBe(false)
      expect(inserted).toEqual([])
    }
  })
  it('빈 프로젝트 범위와 소수 만료일은 발급 전에 거절한다', async () => {
    mockSession({ id: 'u-1' })
    const inserted = mockAdmin({ data: [{ id: 'r-1' }] })
    const { createAgentToken } = await import('@/app/actions/agentTokens')
    for (const overrides of [{ projectIds: [] }, { expiresDays: 1.5 }]) {
      expect((await createAgentToken({ name: 'x', projectIds: null, scopes: ['work:read'], expiresDays: 30, ...overrides })).ok).toBe(false)
    }
    expect(inserted).toEqual([])
  })
  it('선택한 프로젝트 범위와 스코프의 중복을 제거해 저장한다', async () => {
    mockSession({ id: 'u-1' })
    const inserted = mockAdmin({ data: [{ id: 'r-1' }] })
    const { createAgentToken } = await import('@/app/actions/agentTokens')
    const p = '22222222-2222-4222-8222-222222222222'
    expect((await createAgentToken({ name: 'x', projectIds: [p, p], scopes: ['work:read', 'work:read'], expiresDays: 30 })).ok).toBe(true)
    expect(inserted[0]).toMatchObject({ kind: 'agent_runner', workspace_id: '11111111-1111-4111-8111-111111111111', project_ids: [p], default_project_id: p, scopes: ['work:read'] })
    expect(mocks.requireProjectMember.mock.calls).toEqual([[p]])   // 중복을 걷은 뒤 프로젝트마다 한 번
  })
  it('범위 없는 키(project_ids null)는 프로젝트 가드를 부르지 않는다 — 사용 시점에 읽을 수 있는 프로젝트로 좁혀진다', async () => {
    mockSession({ id: 'u-1' })
    const inserted = mockAdmin({ data: [{ id: 'r-1' }] })
    const { createAgentToken } = await import('@/app/actions/agentTokens')
    expect((await createAgentToken({ name: 'x', projectIds: null, scopes: ['work:read'], expiresDays: 30 })).ok).toBe(true)
    expect(mocks.requireProjectMember).not.toHaveBeenCalled()
    expect(inserted[0]).toMatchObject({ project_ids: null })
  })
  it.each([
    ['명단 밖 프로젝트(읽지 못한다)', '대상을 찾을 수 없습니다.'],
    ['조회 전용(멤버가 아니다)', '권한 없음'],
  ])('고른 프로젝트 가운데 하나라도 %s 면 발급하지 않는다 — 워크스페이스 소속만으로 남의 프로젝트 키를 만들지 못한다', async (_n, error) => {
    mockSession({ id: 'u-1' })
    const inserted = mockAdmin({ data: [{ id: 'r-1' }] })
    const mine = '22222222-2222-4222-8222-222222222222'
    const other = '33333333-3333-4333-8333-333333333333'
    mocks.requireProjectMember.mockImplementation(async (pid: string) => pid === mine ? { ok: true, actor: { userId: 'u-1' } } : { ok: false, error })
    const { createAgentToken } = await import('@/app/actions/agentTokens')
    expect(await createAgentToken({ name: 'x', projectIds: [mine, other], scopes: ['work:read'], expiresDays: 30 })).toEqual({ ok: false, error })
    expect(inserted).toEqual([])
  })

})

it('PC 등록은 지정 프로젝트 한 곳과 고정 권한만 허용하고 평문을 반환하지 않는다', async () => {
  mockSession({ id: 'u-1' })
  const inserted = mockAdmin({ data: [{ id: 'r-1' }] })
  const { pairAgentPc } = await import('@/app/actions/agentTokens')
  const input = { name: '내 PC', projectId: '11111111-1111-4111-8111-111111111111', prefix: '123456789abc', hash: 'f'.repeat(64) }
  expect((await pairAgentPc({ ...input, hash: 'bad' })).ok).toBe(false)
  expect((await pairAgentPc({ ...input, projectId: '' })).ok).toBe(false)
  // 명단 밖 프로젝트 id 로는 등록되지 않는다 — 없는 프로젝트와 같은 답이라 그 id 의 존재가 갈리지 않는다
  mocks.requireProjectMember.mockResolvedValueOnce({ ok: false, error: '대상을 찾을 수 없습니다.' })
  expect(await pairAgentPc(input)).toEqual({ ok: false, error: '대상을 찾을 수 없습니다.' })
  expect(inserted).toEqual([])
  expect(await pairAgentPc(input)).toEqual({ ok: true })
  expect(inserted).toEqual([expect.objectContaining({
    project_ids: [input.projectId], scopes: ['work:read','work:claim'], owner_user_id: 'u-1',
    token_prefix: input.prefix, token_hash: input.hash,
  })])
})
