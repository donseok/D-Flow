import { describe, it, expect, vi } from 'vitest'
import { createSupabaseAccessScopeResolver } from '@/lib/authz/accessScope'
import type { SupabaseServerClient } from '@/lib/repositories/supabase/common'

// 챗봇 접근 스코프 = 내가 읽을 수 있는 프로젝트(buildActor 의 projectWorkspace — canReadProjectBy: 명단 행·워크스페이스 관리자·플랫폼 관리자·
// 워크스페이스 공개). 목록에선 숨겼는데 챗봇이 답하면 숨김이 무색해진다 — 스코프가 같은 규칙을 따르는지 검증.
// 스코프는 projects 를 따로 읽지 않는다(buildActor 가 is_private 까지 끝까지 읽는다) — service_role 로 불러도 플랫폼의 전 프로젝트를 읽지 않는다.

type R = { data: unknown; error: { message: string } | null }
type Tables = Partial<Record<'platform_admins' | 'workspace_members' | 'project_members' | 'projects' | 'workspaces', R>>

const PROJECTS = [
  { id: 'p-pub', workspace_id: 'ws-1', is_private: false },
  { id: 'p-priv', workspace_id: 'ws-1', is_private: true },
  { id: 'p-other', workspace_id: 'ws-2', is_private: false },
]
const rosterRow = (projectId: string, access_role: 'admin' | 'member' | null) => ({
  id: `m-${projectId}`, project_id: projectId, access_role,
  people: { user_id: 'u1', active: true }, project_member_teams: [],
})

/** buildActor 4축 + 스코프의 비공개 플래그 조회. projects 는 .in('workspace_id', …) 필터를 흉내 낸다(워크스페이스 경계). */
function client(tables: Tables = {}) {
  const t: Required<Tables> = {
    platform_admins: { data: null, error: null },
    workspace_members: { data: [{ workspace_id: 'ws-1', role: 'member' }], error: null },
    project_members: { data: [], error: null },
    projects: { data: PROJECTS, error: null },
    // 플랫폼 관리자만 읽는 "있는 워크스페이스" 축(0056 — 보관된 것은 archived_at 이 찬다)
    workspaces: { data: [{ id: 'ws-1', archived_at: null }, { id: 'ws-2', archived_at: null }], error: null },
    ...tables,
  }
  const from = vi.fn((table: string) => {
    const r = (t as Record<string, R>)[table] ?? { data: null, error: { message: `unexpected table ${table}` } }
    let inFilter: [string, unknown[]] | null = null
    const answer = (): R => {
      if (!inFilter || !Array.isArray(r.data)) return r
      const [col, vals] = inFilter
      return { ...r, data: (r.data as Array<Record<string, unknown>>).filter(row => vals.includes(row[col])) }
    }
    const b: Record<string, unknown> = {}
    for (const k of ['select', 'eq', 'limit', 'order', 'range']) b[k] = () => b
    b.in = (col: string, vals: unknown[]) => { inFilter = [col, vals]; return b }
    b.maybeSingle = async () => answer()
    // buildActor 의 projects 는 페이지 + count 총합 대조(fetchAllPages) — 배열 응답에는 걸러진 행 수를 count 로 싣는다
    b.then = (res: (v: R) => unknown, rej: (e: unknown) => unknown) => {
      const a = answer()
      return Promise.resolve(Array.isArray(a.data) ? { ...a, count: a.data.length } : a).then(res, rej)
    }
    return b
  })
  return { client: { from } as unknown as SupabaseServerClient, from }
}

const resolve = (tables: Tables = {}) => createSupabaseAccessScopeResolver(client(tables).client).resolve('u1')

describe('accessScope — 워크스페이스 경계와 비공개 프로젝트 스코프 제외', () => {
  it('역할 없는 워크스페이스 멤버: 내 워크스페이스의 공개 프로젝트만 — 비공개·타 워크스페이스는 빠진다', async () => {
    const res = await resolve()
    expect(res.ok && res.scope.allowedProjectIds).toEqual(['p-pub'])
  })
  it('명단 역할 보유자는 비공개도 스코프에 들어간다', async () => {
    const res = await resolve({ project_members: { data: [rosterRow('p-priv', 'member')], error: null } })
    expect(res.ok && [...res.scope.allowedProjectIds].sort()).toEqual(['p-priv', 'p-pub'])
  })
  it('권한 칸이 빈 명단 행(조회 전용)도 비공개를 읽는다 — 경계는 명단 행이다(2026-12-23 까지는 권한 칸이었다)', async () => {
    const res = await resolve({ project_members: { data: [rosterRow('p-priv', null)], error: null } })
    expect(res.ok && [...res.scope.allowedProjectIds].sort()).toEqual(['p-priv', 'p-pub'])
  })
  it('비활성 인물의 명단 행은 비공개를 열지 않는다 — buildActor 의 명단 조회가 활성 인물·활성 행만 준다', async () => {
    // 대역은 필터를 흉내 내지 않으므로 "조회가 돌려주지 않았다"를 빈 응답으로 싣는다
    const res = await resolve({ project_members: { data: [], error: null } })
    expect(res.ok && res.scope.allowedProjectIds).toEqual(['p-pub'])
  })
  it('워크스페이스 관리자는 명단 행 없이도 그 워크스페이스의 비공개까지(승계)', async () => {
    const res = await resolve({ workspace_members: { data: [{ workspace_id: 'ws-1', role: 'admin' }], error: null } })
    expect(res.ok && [...res.scope.allowedProjectIds].sort()).toEqual(['p-priv', 'p-pub'])
  })
  it('플랫폼 관리자는 워크스페이스와 무관하게 전부 들어간다', async () => {
    const res = await resolve({ platform_admins: { data: { user_id: 'u1' }, error: null }, workspace_members: { data: [], error: null } })
    expect(res.ok && [...res.scope.allowedProjectIds].sort()).toEqual(['p-other', 'p-priv', 'p-pub'])
    // 워크스페이스 축 입력(회의록 담당 팀)을 전 워크스페이스로 보게 플래그를 싣는다 — 멤버십이 없어 workspaceIds 는 비어 있다(16b).
    expect(res.ok && res.scope.isSuperuser).toBe(true)
    expect(res.ok && res.scope.workspaceIds).toEqual([])
  })
  it('보관된 워크스페이스(0056)의 프로젝트는 플랫폼 관리자의 범위에서도 빠진다 — 검색·봇이 그 자료에 닿지 않는다', async () => {
    const res = await resolve({
      platform_admins: { data: { user_id: 'u1' }, error: null }, workspace_members: { data: [], error: null },
      workspaces: { data: [{ id: 'ws-1', archived_at: null }, { id: 'ws-2', archived_at: '2026-10-10T00:00:00Z' }], error: null },
    })
    expect(res.ok && [...res.scope.allowedProjectIds].sort()).toEqual(['p-priv', 'p-pub'])
    expect(res.ok && res.scope.projectWorkspace).toEqual({ 'p-pub': 'ws-1', 'p-priv': 'ws-1' })
  })
  it('보관된 워크스페이스의 멤버 — 소속도 프로젝트도 범위에 없다(admin 클라이언트 경로의 임베드 판정)', async () => {
    const res = await resolve({
      workspace_members: { data: [{ workspace_id: 'ws-1', role: 'admin', workspaces: { archived_at: '2026-10-10T00:00:00Z' } }], error: null },
    })
    expect(res.ok && res.scope.allowedProjectIds).toEqual([])
    expect(res.ok && res.scope.workspaceIds).toEqual([])
  })
  it('허용 프로젝트마다 워크스페이스를 싣는다 — 허용 밖 프로젝트의 것은 싣지 않는다(검색 범위의 원천)', async () => {
    const member = await resolve()
    expect(member.ok && member.scope.projectWorkspace).toEqual({ 'p-pub': 'ws-1' })
    const platform = await resolve({ platform_admins: { data: { user_id: 'u1' }, error: null }, workspace_members: { data: [], error: null } })
    expect(platform.ok && platform.scope.projectWorkspace).toEqual({ 'p-pub': 'ws-1', 'p-priv': 'ws-1', 'p-other': 'ws-2' })
  })
  it('플랫폼 관리자가 아니면 isSuperuser 는 거짓', async () => {
    const res = await resolve()
    expect(res.ok && res.scope.isSuperuser).toBe(false)
  })
  it('소속 워크스페이스를 함께 싣는다 — 프로젝트 축 없는 입력(회의록 담당 팀)을 호출자 범위로 좁히는 근거', async () => {
    const res = await resolve({ workspace_members: { data: [{ workspace_id: 'ws-1', role: 'member' }, { workspace_id: 'ws-2', role: 'admin' }], error: null } })
    expect(res.ok && [...res.scope.workspaceIds].sort()).toEqual(['ws-1', 'ws-2'])
  })
  it('소속 워크스페이스가 없으면 스코프는 비어 있다(정상 0건 — 실패와 구별)', async () => {
    const res = await resolve({ workspace_members: { data: [], error: null } })
    expect(res.ok && res.scope.allowedProjectIds).toEqual([])
  })
  it('권한 축 조회 실패는 ACCESS_SCOPE_UNAVAILABLE — 역할 없음으로 폴백하지 않는다', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    for (const broken of ['platform_admins', 'workspace_members', 'project_members'] as const) {
      const res = await resolve({ [broken]: { data: null, error: { message: 'boom' } } })
      expect(res.ok).toBe(false)
      expect(!res.ok && res.code).toBe('ACCESS_SCOPE_UNAVAILABLE')
    }
    err.mockRestore()
  })
  it('projects 조회 실패는 기존대로 ACCESS_SCOPE_UNAVAILABLE', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await resolve({ projects: { data: null, error: { message: 'down' } } })
    expect(res.ok).toBe(false)
    expect(!res.ok && res.code).toBe('ACCESS_SCOPE_UNAVAILABLE')
    err.mockRestore()
  })
  it('is_private 를 모르는 행(열이 실리지 않았거나 null)은 비공개로 본다 — 명단 밖이면 스코프에 없다(fail-closed)', async () => {
    const res = await resolve({ projects: { data: [{ id: 'p-old', workspace_id: 'ws-1' }, { id: 'p-null', workspace_id: 'ws-1', is_private: null }], error: null } })
    expect(res.ok && res.scope.allowedProjectIds).toEqual([])
    const onRoster = await resolve({
      projects: { data: [{ id: 'p-old', workspace_id: 'ws-1' }], error: null },
      project_members: { data: [rosterRow('p-old', null)], error: null },
    })
    expect(onRoster.ok && onRoster.scope.allowedProjectIds).toEqual(['p-old'])
  })
  it('projects 는 buildActor 가 한 번만 읽는다 — 스코프가 플래그를 따로 읽지 않는다(쪽 나눔 없는 전량 조회가 없다)', async () => {
    const { client: c, from } = client()
    await createSupabaseAccessScopeResolver(c).resolve('u1')
    expect(from.mock.calls.filter(call => call[0] === 'projects')).toHaveLength(1)
  })
  it('폐기 표(memberships·project_roles)를 읽지 않는다', async () => {
    const { client: c, from } = client()
    await createSupabaseAccessScopeResolver(c).resolve('u1')
    const tables = from.mock.calls.map(call => call[0])
    expect(tables).not.toContain('memberships')
    expect(tables).not.toContain('project_roles')
  })
})
