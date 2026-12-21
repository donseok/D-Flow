import { beforeEach, expect, it, vi } from 'vitest'
import { DELETE, GET, OPTIONS, PATCH, POST, PUT } from '@/app/api/v1/agent/diagnostics/route'
import { projectPcs, type CheckRow } from '@/lib/domain/agentPc'

const mocks = vi.hoisted(() => ({
  requireModule: vi.fn(), upsert: vi.fn(), member: vi.fn(), allowed: vi.fn(), principal: vi.fn(),
}))
vi.mock('@/lib/modules/gate', () => ({ requireModule: mocks.requireModule }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ from: () => ({ upsert: mocks.upsert }) }) }))
vi.mock('@/lib/agent/externalApi', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/agent/externalApi')>(),
  isAgentProjectMember: mocks.member, patProjectAllowed: mocks.allowed, resolveAgentPrincipal: mocks.principal,
}))
const project = '11111111-1111-4111-8111-111111111111'
const sample = {
  project_id: project, installation_id: '22222222-2222-4222-8222-222222222222', os: 'linux' as const,
  checks: { repo: true, kit: true, git: true, tar: true, jq: true, curl: true, codex: true, claude: false },
}
const post = (body: object) => POST(new Request('https://x.test', { method: 'POST', body: JSON.stringify(body) }))

beforeEach(() => {
  vi.clearAllMocks()
  mocks.principal.mockResolvedValue({ runnerId: 'pc1', userId: 'owner', scopes: ['work:read', 'work:claim'] })
  mocks.allowed.mockReturnValue(true)
  mocks.member.mockResolvedValue(true)
  mocks.requireModule.mockResolvedValue({ ok: true })
  mocks.upsert.mockResolvedValue({ error: null })
})

it('agents 모듈이 꺼지면 저장하지 않는다', async () => {
  mocks.requireModule.mockResolvedValue({ ok: false, error: 'ERR_MODULE_DISABLED' })
  expect((await post(sample)).status).toBe(404)
  expect(mocks.upsert).not.toHaveBeenCalled()
})
it('다른 프로젝트, 비회원, 범위 밖 요청을 차단한다', async () => {
  mocks.allowed.mockReturnValueOnce(false)
  expect((await post(sample)).status).toBe(404)
  mocks.member.mockResolvedValueOnce(false)
  expect((await post(sample)).status).toBe(404)
  mocks.principal.mockResolvedValueOnce({ scopes: [] })
  expect((await post(sample)).status).toBe(403)
  expect(mocks.upsert).not.toHaveBeenCalled()
})
it('키 사칭과 도구 이름에 숨은 원문, 잘못된 결과를 거부한다', async () => {
  for (const change of [{ credential_id: 'other' }, { checks: { ...sample.checks, path: '/home' } }, { checks: { ...sample.checks, git: 'x' } }, { os: 'other' }]) {
    expect((await post({ ...sample, ...change })).status).toBe(400)
  }
  expect(mocks.upsert).not.toHaveBeenCalled()
})
it('서버에서 키를 정하고 한 키를 여러 설치가 공유할 때 경고한다', async () => {
  expect(await (await post(sample)).json()).toEqual({ ok: true, can_claim: true })
  expect(mocks.upsert).toHaveBeenCalledWith({ ...sample, credential_id: 'pc1' }, { onConflict: 'project_id,credential_id' })
  mocks.upsert.mockResolvedValueOnce({ error: { code: '23505' } })
  expect((await post(sample)).status).toBe(409)
})
it('Windows 에 직접 설치한 PC(os: windows)의 점검을 저장한다', async () => {
  const body = { ...sample, os: 'windows' }
  const res = await post(body)
  expect(res.status).toBe(200)
  expect(mocks.upsert).toHaveBeenCalledWith({ ...body, credential_id: 'pc1' }, { onConflict: 'project_id,credential_id' })
})
it('한 계정의 여러 설치와 키 교체, 다른 계정, 만료된 키의 진행 작업을 구분한다', () => {
  function row(owner: string, install: string, key: string, valid = true): CheckRow {
    return { ...sample, installation_id: install, credential_id: key, checked_at: '2026-01-01T00:00:00Z',
      integration_credentials: { owner_user_id: owner, enabled: valid, revoked_at: null, expires_at: '2027-01-01',
        name: key, scopes: ['work:read', 'work:claim'], project_ids: [project] } }
  }
  const rows = [row('a','1','old',false), row('a','1','new'), row('a','2','second'), row('b','1','third',false)]
  const beforeOrder = rows.map(r => r.credential_id)
  const pcs = projectPcs(project, rows, ['new','old','second'], new Date('2026-01-01T01:00:00Z'))
  expect(rows.map(r => r.credential_id)).toEqual(beforeOrder)
  expect(pcs.map(p => [p.name,p.state,p.running,p.stranded])).toEqual([
    ['new','ready',2,1], ['second','ready',1,0], ['third','inactive',0,0],
  ])
  expect(projectPcs(project, rows, [], new Date('2026-01-03'))[0].state).toBe('stale')
})
it('POST 외 메서드는 404 를 돌려준다', async () => {
  for (const fn of [GET, PUT, DELETE, PATCH, OPTIONS]) {
    expect((await fn()).status).toBe(404)
  }
})
