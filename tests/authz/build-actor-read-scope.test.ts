// buildActor 의 읽기 범위 — "읽을 수 없는 프로젝트는 싣지 않는다"(2026-12-23 운영 보고: 한 프로젝트의 멤버가 같은 워크스페이스의 다른 프로젝트를 전부 봤다).
// Actor.projectWorkspace 는 가드(roleIn → 404)·목록·검색 범위의 근거다. admin 클라이언트 경로(actorFromUser — 토큰·외부 API)는 RLS 가 없어
// 이 조립이 유일한 선이므로, 스텁은 RLS 없이 "워크스페이스의 프로젝트 전부"를 돌려준다(가장 넓은 응답에서도 좁혀야 한다).
import { describe, expect, it } from 'vitest'
import { buildActor } from '@/lib/authz/buildActor'
import { canReadProjectBy, canSeeProject, isProjectAdmin, isProjectMember, roleIn } from '@/lib/domain/authz'

const U = 'u-1', WS = 'ws-1', WS2 = 'ws-2'
type Row = Record<string, unknown>
type Tables = { platform_admins?: Row | null; workspace_members: Row[]; project_members: Row[]; projects: Row[]; workspaces?: Row[] }

/** PostgREST 흉내 — 필터는 무시하고 표의 행을 그대로 준다(RLS 없는 admin 클라이언트가 받을 수 있는 가장 넓은 응답) */
function db(t: Tables) {
  return {
    from: (table: string) => {
      const rows = (table === 'platform_admins' ? [] : (t as unknown as Record<string, Row[] | undefined>)[table]) ?? []
      const q = {
        select: () => q, eq: () => q, in: () => q, order: () => q, range: () => q,
        maybeSingle: () => Promise.resolve({ data: t.platform_admins ?? null, error: null }),
        then: (ok: (r: unknown) => unknown, ko?: (e: unknown) => unknown) =>
          Promise.resolve({ data: rows, error: null, count: rows.length }).then(ok, ko),
      }
      return q
    },
  } as never
}
const live = { archived_at: null }
const project = (id: string, isPrivate: boolean | null | undefined, ws = WS): Row =>
  ({ id, workspace_id: ws, ...(isPrivate === undefined ? {} : { is_private: isPrivate }), workspaces: live })
const rosterRow = (projectId: string, accessRole: 'admin' | 'member' | null): Row =>
  ({ id: `m-${projectId}`, project_id: projectId, access_role: accessRole, people: { user_id: U, active: true }, project_member_teams: [] })
const member = (ws = WS, role: 'admin' | 'member' = 'member'): Row => ({ workspace_id: ws, role, workspaces: live })

const PROJECTS = [project('p-open', false), project('p-mine', true), project('p-viewonly', true), project('p-other', true)]
const ROSTER = [rosterRow('p-mine', 'member'), rosterRow('p-viewonly', null)]

describe('canReadProjectBy — 읽기 범위의 한 판정식', () => {
  const base = { isSuperuser: false, wsRole: 'member' as const, onRoster: false, isPrivate: true }
  it('비공개 프로젝트는 명단 행·워크스페이스 관리자·플랫폼 관리자만 읽는다', () => {
    expect(canReadProjectBy(base)).toBe(false)
    expect(canReadProjectBy({ ...base, onRoster: true })).toBe(true)
    expect(canReadProjectBy({ ...base, wsRole: 'admin' })).toBe(true)
    expect(canReadProjectBy({ ...base, isSuperuser: true, wsRole: null })).toBe(true)
  })
  it('워크스페이스 공개(is_private === false)면 그 워크스페이스 멤버가 읽는다 — 소속이 없으면 공개여도 못 읽는다', () => {
    expect(canReadProjectBy({ ...base, isPrivate: false })).toBe(true)
    expect(canReadProjectBy({ ...base, isPrivate: false, wsRole: null })).toBe(false)
    expect(canReadProjectBy({ ...base, isPrivate: false, wsRole: undefined })).toBe(false)
  })
  it('is_private 를 못 읽었으면(null·undefined) 비공개로 본다 — fail-closed', () => {
    expect(canReadProjectBy({ ...base, isPrivate: null })).toBe(false)
    expect(canReadProjectBy({ ...base, isPrivate: undefined })).toBe(false)
  })
  it('워크스페이스 소속을 잃으면 명단 행이 남아 있어도 읽지 못한다', () => {
    expect(canReadProjectBy({ ...base, onRoster: true, wsRole: null })).toBe(false)
  })
})

describe('buildActor — 명단 밖 프로젝트는 싣지 않는다', () => {
  it('워크스페이스 멤버: 공개 프로젝트와 명단에 오른 프로젝트만 안다(권한 칸이 빈 명단 행 포함)', async () => {
    const actor = await buildActor(db({ workspace_members: [member()], project_members: ROSTER, projects: PROJECTS }), U)
    expect([...actor.projectWorkspace.keys()].sort()).toEqual(['p-mine', 'p-open', 'p-viewonly'])
    // 명단 밖 비공개 — 없는 것(가드는 404)
    expect(roleIn(actor, 'p-other')).toBeNull()
    expect(isProjectMember(actor, 'p-other')).toBe(false)
    // 권한 칸이 빈 명단 행 — 읽기만(조회 전용)
    expect(roleIn(actor, 'p-viewonly')).toBe('viewer')
    expect(actor.memberIds.get('p-viewonly')).toBe('m-p-viewonly')
    expect(actor.projectRoles.has('p-viewonly')).toBe(false)
    // 공개 프로젝트 — 명단 없이 조회 전용
    expect(roleIn(actor, 'p-open')).toBe('viewer')
    expect(roleIn(actor, 'p-mine')).toBe('member')
  })

  it('명단이 하나도 없는 워크스페이스 멤버는 공개 프로젝트만 안다', async () => {
    const actor = await buildActor(db({ workspace_members: [member()], project_members: [], projects: PROJECTS }), U)
    expect([...actor.projectWorkspace.keys()]).toEqual(['p-open'])
  })

  it('워크스페이스 관리자는 그 워크스페이스의 프로젝트를 전부 안다(관리자 승계) — 다른 워크스페이스의 비공개는 명단이 있어야 한다', async () => {
    const actor = await buildActor(db({
      workspace_members: [member(WS, 'admin'), member(WS2)], project_members: [],
      projects: [...PROJECTS, project('p2-priv', true, WS2), project('p2-open', false, WS2)],
    }), U)
    expect([...actor.projectWorkspace.keys()].sort()).toEqual(['p-mine', 'p-open', 'p-other', 'p-viewonly', 'p2-open'])
    expect(isProjectAdmin(actor, 'p-other')).toBe(true)
    expect(roleIn(actor, 'p2-priv')).toBeNull()
  })

  it('플랫폼 관리자는 있는 프로젝트를 전부 안다', async () => {
    const actor = await buildActor(db({
      platform_admins: { user_id: U }, workspace_members: [], project_members: [], projects: PROJECTS, workspaces: [{ id: WS, archived_at: null }],
    }), U)
    expect([...actor.projectWorkspace.keys()].sort()).toEqual(['p-mine', 'p-open', 'p-other', 'p-viewonly'])
    expect(roleIn(actor, 'p-other')).toBe('superuser')
  })

  it('is_private 를 싣지 않은 프로젝트 행은 비공개로 본다 — 명단 밖이면 싣지 않는다(fail-closed)', async () => {
    const actor = await buildActor(db({
      workspace_members: [member()], project_members: [rosterRow('p-b', 'member')],
      projects: [project('p-a', undefined), project('p-b', undefined), project('p-c', null)],
    }), U)
    expect([...actor.projectWorkspace.keys()]).toEqual(['p-b'])
  })
})

describe('canSeeProject — 경계는 명단 행이다(권한 칸이 아니다)', () => {
  it('권한 칸이 빈 명단 행도 비공개 프로젝트를 본다', async () => {
    const actor = await buildActor(db({ workspace_members: [member()], project_members: ROSTER, projects: PROJECTS }), U)
    expect(canSeeProject(actor, { id: 'p-viewonly', is_private: true })).toBe(true)
    expect(canSeeProject(actor, { id: 'p-mine', is_private: true })).toBe(true)
    expect(canSeeProject(actor, { id: 'p-other', is_private: true })).toBe(false)
  })
  it('is_private 가 정확히 false 일 때만 공개다 — null·undefined 는 비공개로 본다', async () => {
    const actor = await buildActor(db({ workspace_members: [member()], project_members: [], projects: PROJECTS }), U)
    expect(canSeeProject(actor, { id: 'p-open', is_private: false })).toBe(true)
    expect(canSeeProject(actor, { id: 'p-open', is_private: null })).toBe(false)
    expect(canSeeProject(actor, { id: 'p-open', is_private: undefined })).toBe(false)
  })
  it('Actor 가 읽을 수 없는 프로젝트는 공개 플래그가 있어도 보지 못한다 — 남의 워크스페이스의 공개 프로젝트가 통과하지 않는다', async () => {
    // service_role 로 워크스페이스를 좁히지 않고 읽은 행에 이 함수만 적용하는 호출부가 생겨도 열리지 않는다(예전에는 is_private 가 거짓이면 통과했다)
    const actor = await buildActor(db({ workspace_members: [member()], project_members: [], projects: [...PROJECTS, project('p-foreign', false, WS2)] }), U)
    expect(actor.projectWorkspace.has('p-foreign')).toBe(false)
    expect(canSeeProject(actor, { id: 'p-foreign', is_private: false })).toBe(false)
    expect(canSeeProject(actor, { id: 'p-nowhere', is_private: false })).toBe(false)
  })
  it('행위자가 없으면(비로그인·권한 조회 열화) 워크스페이스 공개 프로젝트만 본다 — 명단을 확인할 수 없으니 비공개는 닫는다', () => {
    expect(canSeeProject(null, { id: 'p-open', is_private: false })).toBe(true)
    expect(canSeeProject(null, { id: 'p-mine', is_private: true })).toBe(false)
    expect(canSeeProject(null, { id: 'p-mine', is_private: null })).toBe(false)
  })
})
