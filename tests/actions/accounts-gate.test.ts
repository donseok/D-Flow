import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest'

// next/cache · authz 가드 · admin 클라이언트를 모킹해 게이트와 쓰기 순서를 검증한다.
// vi.mock 팩토리는 파일 최상단으로 호이스팅되므로, 스파이는 vi.hoisted 로 먼저 만든다.
const { createAdminClient, requireProjectAdmin, requireProjectMember, requireSuperuser, requireWorkspaceAdmin, getActor } = vi.hoisted(() => ({
  createAdminClient: vi.fn(() => {
    throw new Error('createAdminClient 는 게이트 통과 전에 호출되면 안 된다')
  }),
  requireProjectAdmin: vi.fn(),
  requireProjectMember: vi.fn(),
  requireSuperuser: vi.fn(),
  requireWorkspaceAdmin: vi.fn(),
  getActor: vi.fn(),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/authz', () => ({ requireProjectAdmin, requireProjectMember, requireSuperuser, requireWorkspaceAdmin, getActor }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient }))

import {
  createAccount, bulkCreateAccounts, resetPassword, listAccounts, setPlatformAdmin, setWorkspaceRole,
  previewWorkspaceMemberRemoval, removeWorkspaceMember,
  type AccountInput,
} from '@/app/actions/accounts'
import { isProjectMember, roleIn, workspaceAdminVerdict, type Actor } from '@/lib/domain/authz'
import { ERR_DENIED, ERR_MISSING } from '@/lib/authz/errors'
import { makeActor, makeSuperuser, WS } from '../fixtures/actor'

const DENIED = { ok: false as const, error: '권한 없음' }
const P1 = 'p1'
/** 계정 조작의 대상 id — 액션이 uuid 꼴을 먼저 본다 */
const T = '00000000-0000-4000-8000-0000000000a1'
const WS_B = 'ws-b'
const SU = makeSuperuser({ userId: 'u-su', workspaceRoles: new Map([[WS, 'admin']]), projectWorkspace: new Map([[P1, WS]]) })
const WS_ADMIN = makeActor({ userId: 'u-wsa', workspaceRoles: new Map([[WS, 'admin']]), projectWorkspace: new Map([[P1, WS]]) })
const OTHER_WS_ADMIN = makeActor({ userId: 'u-other', workspaceRoles: new Map([[WS_B, 'admin']]) })
// 워크스페이스 멤버이면서 그 프로젝트의 관리자 — 프로젝트 가드는 넘지만 워크스페이스 가드에서 막혀야 한다.
const WS_MEMBER = makeActor({ userId: 'u-mem', projectWorkspace: new Map([[P1, WS]]), projectRoles: new Map([[P1, 'admin']]) })
const ERR_INACTIVE_ADMIN = '이 인원(또는 명단 행)이 비활성 상태입니다. 명단에서 재활성화한 뒤 다시 시도하세요.'
const INPUT: AccountInput & { workspaceId: string } = {
  email: ' Mina.Park@Example.com ', password: 'password1', name: '박민아', workspaceRole: 'member',
  projectId: P1, accessRole: 'member', workspaceId: WS,
}

/** 워크스페이스·프로젝트 가드를 이 액터의 순수 판정에 위임한다 — 실제 가드와 같은 404/403 구분. */
function signedInAs(a: Actor) {
  requireWorkspaceAdmin.mockImplementation(async (wid: string | null) => {
    const v = workspaceAdminVerdict(a, wid)
    return v === 'ok' ? { ok: true, actor: a } : { ok: false, error: v === 'missing' ? ERR_MISSING : ERR_DENIED }
  })
  requireProjectMember.mockImplementation(async (pid: string | null) => {
    if (roleIn(a, pid) === null) return { ok: false, error: ERR_MISSING }
    return isProjectMember(a, pid) ? { ok: true, actor: a } : { ok: false, error: ERR_DENIED }
  })
}

beforeEach(() => {
  createAdminClient.mockReset()
  createAdminClient.mockImplementation(() => {
    throw new Error('createAdminClient 는 게이트 통과 전에 호출되면 안 된다')
  })
  requireProjectAdmin.mockReset()
  requireProjectMember.mockReset()
  requireSuperuser.mockReset()
  requireWorkspaceAdmin.mockReset()
  getActor.mockReset()
})

type Result = { data?: unknown; error: { code?: string; message: string } | null; count?: number | null }
/** PostgREST 빌더 흉내 — 체이닝은 자신을, await·maybeSingle·single 은 결과를 낸다. */
function chain(result: Result) {
  const c: Record<string, unknown> = {}
  for (const m of ['select', 'eq', 'in', 'is', 'not', 'order', 'limit', 'range', 'delete', 'update', 'insert', 'upsert']) {
    c[m] = vi.fn(() => c)
  }
  c.maybeSingle = vi.fn(async () => result)
  c.single = vi.fn(async () => result)
  c.then = (res: (v: Result) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(result).then(res, rej)
  return c as Record<string, Mock<(...args: unknown[]) => unknown>> & PromiseLike<Result>
}

/**
 * createOne 이 훑는 경로 — createUser → profiles → workspace_members → people(찾기 → 연결 또는 신규) → RPC.
 * 각 단계의 결과를 덮어써 실패 경로를 만든다.
 */
function accountClient(o: {
  profileErr?: Result['error']
  wsErr?: Result['error']
  existingPerson?: { id: string; user_id: string | null; active?: boolean } | null
  linkRows?: unknown[]
  personInsert?: Result
  /** 기존 인물의 그 프로젝트 명단 행(active) 선행 조회 — 기본은 행 없음 */
  rosterRow?: Result
  rpc?: Result
} = {}) {
  const q = {
    profiles: chain({ error: o.profileErr ?? null }),
    workspace_members: chain({ error: o.wsErr ?? null }),
    peopleFind: chain({ data: o.existingPerson ?? null, error: null }),
    peopleLink: chain({ data: o.linkRows ?? [{ id: 'pe-old' }], error: null }),
    peopleInsert: chain(o.personInsert ?? { data: { id: 'pe-new' }, error: null }),
    peopleDelete: chain({ error: null }),
    project_members: chain(o.rosterRow ?? { data: null, error: null }),
  }
  const from = vi.fn((t: string) => {
    if (t === 'profiles') return q.profiles
    if (t === 'workspace_members') return q.workspace_members
    if (t === 'project_members') return q.project_members
    if (t === 'people') {
      // people 은 용도별로 다른 빌더를 준다 — 첫 메서드로 가른다.
      return {
        select: (...a: unknown[]) => { q.peopleFind.select(...a); return q.peopleFind },
        update: (...a: unknown[]) => { q.peopleLink.update(...a); return q.peopleLink },
        insert: (...a: unknown[]) => { q.peopleInsert.insert(...a); return q.peopleInsert },
        delete: (...a: unknown[]) => { q.peopleDelete.delete(...a); return q.peopleDelete },
      }
    }
    throw new Error('예상치 못한 테이블 접근: ' + t)
  })
  const rpc = vi.fn(async () => o.rpc ?? { data: { status: 'applied', member_id: 'm-new' }, error: null })
  const createUser = vi.fn(async () => ({ data: { user: { id: 'u-new' } }, error: null }))
  const deleteUser = vi.fn(async () => ({ error: null }))
  createAdminClient.mockReturnValue({ from, rpc, auth: { admin: { createUser, deleteUser } } } as never)
  return { q, from, rpc, createUser, deleteUser }
}

// 계정 관리는 슈퍼유저 전용(2026-08-20 결정). assertCanTouchAccount 의 비슈퍼유저 분기는 현 게이트에선 도달 불가지만
// SP2 에서 게이트가 느슨해지는 순간 살아나는 보안 코드라, 아래에서 가드가 비슈퍼유저 액터를 돌려주는 경우로 직접 고정한다.
describe('계정 서버액션 권한 게이트', () => {
  it('createAccount: 워크스페이스 멤버는 거부, 다른 워크스페이스 관리자는 존재 은닉 — admin client 미생성', async () => {
    signedInAs(WS_MEMBER)
    expect(await createAccount(INPUT)).toEqual({ ok: false, error: ERR_DENIED })
    signedInAs(OTHER_WS_ADMIN)
    expect(await createAccount(INPUT)).toEqual({ ok: false, error: ERR_MISSING })
    expect(requireWorkspaceAdmin).toHaveBeenCalledWith(WS)
    expect(createAdminClient).not.toHaveBeenCalled()
  })

  it('bulkCreateAccounts: 워크스페이스 멤버는 거부, 다른 워크스페이스 관리자는 존재 은닉', async () => {
    signedInAs(WS_MEMBER)
    expect(await bulkCreateAccounts(WS, 'a@b.com,member,password1', P1)).toMatchObject({ ok: false, error: ERR_DENIED })
    signedInAs(OTHER_WS_ADMIN)
    expect(await bulkCreateAccounts(WS, 'a@b.com,member,password1', P1)).toMatchObject({ ok: false, error: ERR_MISSING })
    expect(createAdminClient).not.toHaveBeenCalled()
  })

  // 다른 워크스페이스의 프로젝트를 넣으면 createUser 까지 가서 RPC 가 거부하기 전에 계정이 생겼다 지워지고,
  // RPC 의 PROJECT_NOT_FOUND / 거부 차이로 다른 워크스페이스 프로젝트의 존재가 샌다 — 쓰기 전에 ERR_MISSING 으로 끊는다.
  it('다른 워크스페이스의 프로젝트를 넣으면 계정을 만들기 전에 ERR_MISSING(단건·일괄)', async () => {
    const actor = makeActor({ userId: 'u-wsa', workspaceRoles: new Map([[WS, 'admin']]), projectWorkspace: new Map([[P1, WS], ['p-b', WS_B]]) })
    for (const a of [actor, makeSuperuser({ workspaceRoles: new Map([[WS, 'admin']]), projectWorkspace: new Map([[P1, WS], ['p-b', WS_B]]) })]) {
      signedInAs(a)
      const c = accountClient()
      expect(await createAccount({ ...INPUT, projectId: 'p-b' })).toEqual({ ok: false, error: ERR_MISSING })
      expect(await createAccount({ ...INPUT, projectId: 'p-unknown' })).toEqual({ ok: false, error: ERR_MISSING })
      expect(await bulkCreateAccounts(WS, 'a@example.com, member, password1', 'p-b')).toEqual({ ok: false, error: ERR_MISSING, results: [] })
      expect(c.createUser).not.toHaveBeenCalled()
      expect(c.from).not.toHaveBeenCalled()
    }
  })

  it('워크스페이스가 비면 가드 전에 거부한다 — 슈퍼유저도(null 이면 가드가 통과시키므로)', async () => {
    signedInAs(SU)
    for (const wid of [null, undefined, '']) {
      expect((await createAccount({ ...INPUT, workspaceId: wid as never })).ok).toBe(false)
      expect((await bulkCreateAccounts(wid as never, 'a@b.com,member,password1', P1)).ok).toBe(false)
    }
    expect(requireWorkspaceAdmin).not.toHaveBeenCalled()
    expect(createAdminClient).not.toHaveBeenCalled()
  })

  it('resetPassword: 멤버는 거부, 다른 워크스페이스 관리자는 존재 은닉 — 가드는 그 워크스페이스의 관리자', async () => {
    signedInAs(WS_MEMBER)
    expect(await resetPassword(WS, T, 'password1')).toEqual({ ok: false, error: ERR_DENIED })
    signedInAs(OTHER_WS_ADMIN)
    expect(await resetPassword(WS, T, 'password1')).toEqual({ ok: false, error: ERR_MISSING })
    expect(requireWorkspaceAdmin).toHaveBeenCalledWith(WS)
    expect(requireSuperuser).not.toHaveBeenCalled()
    expect(createAdminClient).not.toHaveBeenCalled()
  })

  it('resetPassword: 워크스페이스 id 가 없으면 가드 전에 거부한다(null 은 플랫폼 관리자에게 통과하는 값이다)', async () => {
    signedInAs(SU)
    expect(await resetPassword('', T, 'password1')).toEqual({ ok: false, error: '워크스페이스를 지정해야 합니다.' })
    expect(requireWorkspaceAdmin).not.toHaveBeenCalled()
  })

  it('listAccounts 는 권한 거부를 빈 배열로 위장하지 않는다 — 멤버는 거부, 다른 워크스페이스 관리자는 존재 은닉', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    signedInAs(WS_MEMBER)
    expect(await listAccounts({ workspaceId: WS, projectId: P1 })).toEqual({ ok: false, error: ERR_DENIED })
    expect(requireWorkspaceAdmin).toHaveBeenCalledWith(WS)
    signedInAs(OTHER_WS_ADMIN)
    expect(await listAccounts({ workspaceId: WS, projectId: P1 })).toEqual({ ok: false, error: ERR_MISSING })
    spy.mockRestore()
    expect(createAdminClient).not.toHaveBeenCalled()
  })

  it('권한 조회 실패는 resetPassword 를 중단한다 — 관대한 폴백 금지', async () => {
    requireWorkspaceAdmin.mockResolvedValue({ ok: false, error: '권한을 확인할 수 없어 중단했습니다.' })
    expect(await resetPassword(WS, T, 'password1'))
      .toEqual({ ok: false, error: '권한을 확인할 수 없어 중단했습니다.' })
    expect(createAdminClient).not.toHaveBeenCalled()
  })

  it('previewWorkspaceMemberRemoval·removeWorkspaceMember: 멤버는 거부, 다른 워크스페이스 관리자는 존재 은닉', async () => {
    for (const run of [() => previewWorkspaceMemberRemoval(WS, T), () => removeWorkspaceMember(WS, T)]) {
      signedInAs(WS_MEMBER)
      expect(await run()).toEqual({ ok: false, error: ERR_DENIED })
      signedInAs(OTHER_WS_ADMIN)
      expect(await run()).toEqual({ ok: false, error: ERR_MISSING })
    }
    expect(createAdminClient).not.toHaveBeenCalled()
  })

  it('setPlatformAdmin 은 슈퍼유저 전용', async () => {
    requireSuperuser.mockResolvedValue(DENIED)
    expect(await setPlatformAdmin('u2', true)).toEqual(DENIED)
    expect(createAdminClient).not.toHaveBeenCalled()
  })

  it('setWorkspaceRole: 멤버는 거부, 다른 워크스페이스 관리자는 존재 은닉', async () => {
    signedInAs(WS_MEMBER)
    expect(await setWorkspaceRole(WS, 'u2', 'admin')).toEqual({ ok: false, error: ERR_DENIED })
    signedInAs(OTHER_WS_ADMIN)
    expect(await setWorkspaceRole(WS, 'u2', 'admin')).toEqual({ ok: false, error: ERR_MISSING })
    expect(requireWorkspaceAdmin).toHaveBeenCalledWith(WS)
    expect(createAdminClient).not.toHaveBeenCalled()
  })
})

describe('createAccount — 계정·프로필·워크스페이스·인물·명단을 차례로, 실패하면 계정을 되돌린다', () => {
  beforeEach(() => { signedInAs(SU) })

  it('그 워크스페이스의 관리자는 입력 워크스페이스에 만든다(p_actor·invited_by = 본인)', async () => {
    signedInAs(WS_ADMIN)
    const c = accountClient()
    expect(await createAccount(INPUT)).toEqual({ ok: true })
    expect(c.q.workspace_members.insert)
      .toHaveBeenCalledWith({ workspace_id: WS, user_id: 'u-new', role: 'member', invited_by: 'u-wsa' })
    expect(c.rpc).toHaveBeenCalledWith('upsert_project_member_cmd', expect.objectContaining({ p_actor: 'u-wsa', p_command_id: expect.any(String) }))
  })

  // 이미 있는 계정(이메일)은 createUser 가 거부한다 — 기존 계정의 비밀번호·표시 이름을 덮는 분기가 없다.
  // 워크스페이스 관리자에게 이 액션이 열려도 다른 워크스페이스 소속 계정을 탈취하는 길이 되지 않음을 고정한다.
  it('이미 있는 이메일이면 기존 계정을 건드리지 않고 거부한다(비밀번호 무변경)', async () => {
    signedInAs(WS_ADMIN)
    const c = accountClient()
    c.createUser.mockResolvedValueOnce({
      data: { user: null }, error: { message: 'A user with this email address has already been registered' },
    } as never)
    const updateUserById = vi.fn()
    const client = { from: c.from, rpc: c.rpc, auth: { admin: { createUser: c.createUser, deleteUser: c.deleteUser, updateUserById } } }
    createAdminClient.mockReturnValue(client as never)
    const res = await createAccount(INPUT)
    expect(res.ok).toBe(false)
    expect(updateUserById).not.toHaveBeenCalled()
    expect(c.from).not.toHaveBeenCalled()
    expect(c.deleteUser).not.toHaveBeenCalled()
  })

  it('정상 — 새 인물을 만들고 명단 권한은 RPC(p_actor = 슈퍼유저)로 준다', async () => {
    const c = accountClient()
    expect(await createAccount(INPUT)).toEqual({ ok: true })
    expect(c.createUser).toHaveBeenCalledWith(expect.objectContaining({
      email: 'mina.park@example.com', password: 'password1', email_confirm: true,
    }))
    expect(c.q.profiles.insert).toHaveBeenCalledWith({ user_id: 'u-new', email: 'mina.park@example.com', display_name: '박민아' })
    expect(c.q.workspace_members.insert)
      .toHaveBeenCalledWith({ workspace_id: WS, user_id: 'u-new', role: 'member', invited_by: 'u-su' })
    expect(c.q.peopleFind.eq).toHaveBeenCalledWith('workspace_id', WS)
    expect(c.q.peopleFind.eq).toHaveBeenCalledWith('email', 'mina.park@example.com')
    expect(c.q.peopleInsert.insert).toHaveBeenCalledWith({
      workspace_id: WS, display_name: '박민아', email: 'mina.park@example.com', user_id: 'u-new',
    })
    expect(c.rpc).toHaveBeenCalledWith('upsert_project_member_cmd', {
      p_command_id: expect.any(String), p_actor: 'u-su', p_project_id: P1, p_person: { id: 'pe-new' }, p_member: { access_role: 'member' }, p_team_ids: null,
    })
    expect(c.deleteUser).not.toHaveBeenCalled()
  })

  // P-1 — 계정·프로필·인물 이메일도 초대와 같은 정규형. 유니코드 호스트는 GoTrue 가 받지 않고, 인물 매치도 빗나간다
  it('유니코드 호스트 이메일은 퓨니코드 정규형으로 계정·프로필·인물을 만든다(P-1)', async () => {
    const c = accountClient()
    expect(await createAccount({ ...INPUT, email: ' Kim@한글.KR. ' })).toEqual({ ok: true })
    expect(c.createUser).toHaveBeenCalledWith(expect.objectContaining({ email: 'kim@xn--bj0bj06e.kr' }))
    expect(c.q.profiles.insert).toHaveBeenCalledWith(expect.objectContaining({ email: 'kim@xn--bj0bj06e.kr' }))
    expect(c.q.peopleFind.eq).toHaveBeenCalledWith('email', 'kim@xn--bj0bj06e.kr')
    expect(c.q.peopleInsert.insert).toHaveBeenCalledWith(expect.objectContaining({ email: 'kim@xn--bj0bj06e.kr' }))
  })

  it('이름이 없으면 표시 이름은 이메일 로컬 파트', async () => {
    const c = accountClient()
    await createAccount({ ...INPUT, name: '  ' })
    expect(c.q.profiles.insert).toHaveBeenCalledWith(expect.objectContaining({ display_name: 'mina.park' }))
  })

  // 프로젝트 읽기 범위(2026-12-23) — 명단에 없는 워크스페이스 멤버는 그 프로젝트를 읽지 못한다. 예전의 "조회 = 명단 없이 만든다"는
  // 새 규칙에서 "아무 프로젝트도 못 보는 계정"이 된다. 고른 프로젝트의 명단에 권한 칸이 빈 행으로 올려야 조회 전용이다.
  it('권한 없이 만들면(조회 전용) 고른 프로젝트 명단에 권한 칸이 빈 행으로 올린다 — access_role 키를 보내지 않는다', async () => {
    const c = accountClient()
    expect(await createAccount({ ...INPUT, accessRole: null })).toEqual({ ok: true })
    expect(c.rpc).toHaveBeenCalledTimes(1)
    expect(c.rpc).toHaveBeenCalledWith('upsert_project_member_cmd', {
      p_command_id: expect.any(String), p_actor: 'u-su', p_project_id: P1, p_person: { id: 'pe-new' }, p_member: {}, p_team_ids: null,
    })
  })
  it('조회 전용으로 이은 기존 인물의 권한을 지우지 않는다 — access_role 키가 없으면 RPC 는 그 칸을 그대로 둔다', async () => {
    const c = accountClient({ existingPerson: { id: 'pe-old', user_id: null, active: true }, rosterRow: { data: { active: true }, error: null } })
    expect(await createAccount({ ...INPUT, accessRole: null })).toEqual({ ok: true })
    const args = (c.rpc.mock.calls[0] as unknown as [string, { p_member: Record<string, unknown> }])[1]
    expect(args.p_member).toEqual({})
    expect('access_role' in args.p_member).toBe(false)
  })
  it('워크스페이스 관리자는 권한을 주지 않으면 명단에 올리지 않는다 — 명단 없이도 모든 프로젝트를 읽는다', async () => {
    const c = accountClient()
    expect(await createAccount({ ...INPUT, workspaceRole: 'admin', accessRole: null })).toEqual({ ok: true })
    expect(c.rpc).not.toHaveBeenCalled()
  })
  it('프로젝트를 고르지 않으면(null) 명단 RPC 를 부르지 않는다 — 워크스페이스 소속만 생긴다', async () => {
    const c = accountClient()
    expect(await createAccount({ ...INPUT, projectId: null, accessRole: null })).toEqual({ ok: true })
    expect(c.rpc).not.toHaveBeenCalled()
  })

  it('같은 이메일의 외부 인력이 있으면 새로 만들지 않고 그 인물에 계정을 잇는다(아직 미연결일 때만)', async () => {
    const c = accountClient({ existingPerson: { id: 'pe-old', user_id: null, active: true } })
    expect(await createAccount(INPUT)).toEqual({ ok: true })
    expect(c.q.peopleFind.select).toHaveBeenCalledWith('id, user_id, active')
    expect(c.q.peopleLink.update).toHaveBeenCalledWith(expect.objectContaining({ user_id: 'u-new' }))
    // 활성 인물이면 active 를 건드리지 않는다.
    expect(c.q.peopleLink.update.mock.calls[0]![0]).not.toHaveProperty('active')
    expect(c.q.peopleLink.eq).toHaveBeenCalledWith('id', 'pe-old')
    expect(c.q.peopleLink.is).toHaveBeenCalledWith('user_id', null)
    expect(c.q.peopleInsert.insert).not.toHaveBeenCalled()
    expect(c.rpc).toHaveBeenCalledWith('upsert_project_member_cmd', expect.objectContaining({ p_person: { id: 'pe-old' } }))
  })

  // 비활성화는 관리자의 결정이라 계정 생성의 부수효과로 되살리지 않는다 — consume_project_invite 의 INVITE_INACTIVE(0008)와
  // 같은 규칙. 조용히 잇기만 하면(active 그대로) 헬퍼·buildActor 가 권한을 인정하지 않아 '권한 부여 성공' 이 무효가 된다.
  it('비활성 외부 인력이면 되살리지도 잇지도 않고 거부한 뒤 계정을 되돌린다', async () => {
    const c = accountClient({ existingPerson: { id: 'pe-old', user_id: null, active: false } })
    expect(await createAccount(INPUT)).toEqual({ ok: false, error: ERR_INACTIVE_ADMIN })
    expect(c.q.peopleLink.update).not.toHaveBeenCalled()
    expect(c.rpc).not.toHaveBeenCalled()
    expect(c.deleteUser).toHaveBeenCalledWith('u-new')
  })

  // 기존 인물의 그 프로젝트 명단 행이 비활성이면 RPC 는 권한 칸만 쓰고 active=false 를 유지한다(active 키를 보내지 않는다) —
  // 헬퍼·buildActor 가 인정하지 않는 권한인데 '생성 성공' 으로 보고된다. RPC 전에 끊고 계정을 되돌린다.
  // (이 호출이 이은 기존 인물의 연결은 계정 삭제의 FK on delete set null 이 푼다 — tests/rls/workspace-settings.test.ts ⑨)
  it('기존 인물의 명단 행이 비활성이면 RPC 전에 거부하고 계정을 되돌린다(단건·일괄)', async () => {
    const c = accountClient({
      existingPerson: { id: 'pe-old', user_id: null, active: true }, rosterRow: { data: { active: false }, error: null },
    })
    expect(await createAccount(INPUT)).toEqual({ ok: false, error: ERR_INACTIVE_ADMIN })
    expect(c.q.project_members.select).toHaveBeenCalledWith('active')
    expect(c.q.project_members.eq).toHaveBeenCalledWith('project_id', P1)
    expect(c.q.project_members.eq).toHaveBeenCalledWith('person_id', 'pe-old')
    expect(c.rpc).not.toHaveBeenCalled()
    expect(c.deleteUser).toHaveBeenCalledWith('u-new')

    const b = accountClient({
      existingPerson: { id: 'pe-old', user_id: null, active: true }, rosterRow: { data: { active: false }, error: null },
    })
    const res = await bulkCreateAccounts(WS, 'mina.park@example.com, member, password1', P1)
    expect(res.results).toEqual([{ lineNo: 1, email: 'mina.park@example.com', ok: false, error: ERR_INACTIVE_ADMIN }])
    expect(b.rpc).not.toHaveBeenCalled()
    expect(b.deleteUser).toHaveBeenCalledWith('u-new')
  })

  it('명단 행 선행 조회가 실패하면 RPC 없이 중단하고 계정을 되돌린다', async () => {
    const c = accountClient({
      existingPerson: { id: 'pe-old', user_id: null, active: true }, rosterRow: { data: null, error: { message: 'boom' } },
    })
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await createAccount(INPUT)).toEqual({ ok: false, error: '명단 정보를 확인할 수 없어 중단했습니다.' })
    spy.mockRestore()
    expect(c.rpc).not.toHaveBeenCalled()
    expect(c.deleteUser).toHaveBeenCalledWith('u-new')
  })

  it('기존 인물의 명단 행이 활성이거나 없으면 그대로 RPC 로 권한을 준다', async () => {
    const c = accountClient({
      existingPerson: { id: 'pe-old', user_id: null, active: true }, rosterRow: { data: { active: true }, error: null },
    })
    expect(await createAccount(INPUT)).toEqual({ ok: true })
    expect(c.rpc).toHaveBeenCalledWith('upsert_project_member_cmd', expect.objectContaining({ p_person: { id: 'pe-old' } }))
  })

  it('그 인물이 이미 다른 계정에 연결돼 있으면 거부하고 계정을 되돌린다', async () => {
    const c = accountClient({ existingPerson: { id: 'pe-old', user_id: 'u-other' } })
    expect(await createAccount(INPUT)).toEqual({ ok: false, error: '이미 다른 계정에 연결된 사람입니다.' })
    expect(c.q.peopleLink.update).not.toHaveBeenCalled()
    expect(c.deleteUser).toHaveBeenCalledWith('u-new')
  })

  it('연결 직전에 다른 계정이 먼저 이었으면(0행) 같은 거부 — 덮어쓰지 않는다', async () => {
    const c = accountClient({ existingPerson: { id: 'pe-old', user_id: null }, linkRows: [] })
    expect(await createAccount(INPUT)).toEqual({ ok: false, error: '이미 다른 계정에 연결된 사람입니다.' })
    expect(c.deleteUser).toHaveBeenCalledWith('u-new')
  })

  it('인물 insert 의 유니크 위반(경합)은 조용히 재시도하지 않고 오류로 돌린다', async () => {
    const c = accountClient({
      personInsert: { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "people_ws_email_uidx"' } },
    })
    const res = await createAccount(INPUT)
    expect(res.ok).toBe(false)
    expect(res.error).toContain('같은 이메일')
    expect(c.q.peopleInsert.insert).toHaveBeenCalledTimes(1)
    expect(c.deleteUser).toHaveBeenCalledWith('u-new')
  })

  it('워크스페이스 소속 저장이 실패하면 계정을 되돌린다 — 소속 없는 유령 계정 방지', async () => {
    const c = accountClient({ wsErr: { message: 'boom' } })
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await createAccount(INPUT)
    spy.mockRestore()
    expect(res.ok).toBe(false)
    expect(c.deleteUser).toHaveBeenCalledWith('u-new')
    expect(c.q.peopleFind.select).not.toHaveBeenCalled()
  })

  it('명단 RPC 가 실패하면 만든 인물과 계정을 함께 되돌린다', async () => {
    const c = accountClient({ rpc: { data: null, error: { code: '23514', message: 'PROJECT_MEMBER_CROSS_WORKSPACE' } } })
    expect(await createAccount(INPUT)).toEqual({ ok: false, error: '다른 워크스페이스의 인물입니다.' })
    expect(c.q.peopleDelete.delete).toHaveBeenCalled()
    expect(c.q.peopleDelete.eq).toHaveBeenCalledWith('id', 'pe-new')
    expect(c.deleteUser).toHaveBeenCalledWith('u-new')
    // 인물을 먼저 지운다 — 계정 삭제의 set null 이 남긴 외부 인력 행이 같은 이메일을 붙잡지 않게.
    expect(c.q.peopleDelete.delete.mock.invocationCallOrder[0]).toBeLessThan(c.deleteUser.mock.invocationCallOrder[0])
  })

  it('입력 검증 — 비밀번호·워크스페이스 권한·권한 값 — 계정을 만들기 전에 막는다', async () => {
    const c = accountClient()
    expect(await createAccount({ ...INPUT, password: 'short' })).toEqual({ ok: false, error: '비밀번호는 8자 이상이어야 합니다.' })
    expect(await createAccount({ ...INPUT, workspaceRole: 'owner' as never })).toEqual({ ok: false, error: '알 수 없는 워크스페이스 권한' })
    expect(await createAccount({ ...INPUT, accessRole: 'viewer' as never })).toEqual({ ok: false, error: '알 수 없는 권한' })
    expect(await createAccount({ ...INPUT, projectId: null })).toEqual({ ok: false, error: '권한을 줄 프로젝트를 지정하세요.' })
    // 검증이 createUser 뒤로 밀리면 같은 문구를 내면서 유령 계정·보상 롤백이 생긴다 — 순서를 고정한다.
    expect(c.createUser).not.toHaveBeenCalled()
    expect(c.deleteUser).not.toHaveBeenCalled()
  })
})

describe('bulkCreateAccounts — 이메일, 권한, 초기비번[, 이름]', () => {
  it('행마다 만들고, viewer 는 그 프로젝트 명단에 권한 없이 올린다(워크스페이스 멤버 · 조회 전용)', async () => {
    signedInAs(SU)
    const c = accountClient()
    const res = await bulkCreateAccounts(WS, 'a@example.com, viewer, password1\nbroken, member, password1', P1)
    expect(res.ok).toBe(true)
    expect(res.results).toEqual([
      { lineNo: 1, email: 'a@example.com', ok: true, error: undefined },
      { lineNo: 2, email: 'broken', ok: false, error: '이메일 형식 오류' },
    ])
    expect(c.q.workspace_members.insert).toHaveBeenCalledWith(expect.objectContaining({ role: 'member' }))
    expect(c.rpc).toHaveBeenCalledTimes(1)
    expect(c.rpc).toHaveBeenCalledWith('upsert_project_member_cmd', expect.objectContaining({ p_project_id: P1, p_member: {} }))
  })

  it('프로젝트 없이(null) 일괄 추가 — 권한이 적힌 줄은 줄 오류, 명단 재검증(/p/…/members)을 부르지 않는다', async () => {
    signedInAs(WS_ADMIN)
    const c = accountClient()
    const { revalidatePath } = await import('next/cache')
    vi.mocked(revalidatePath).mockClear()   // 모킹 호출 기록은 테스트 사이에 비워지지 않는다 — 앞 테스트의 /p/p1/members 가 섞이지 않게
    const res = await bulkCreateAccounts(WS, 'a@example.com,admin,password1,에이', null)
    expect(res.ok).toBe(true)
    expect(res.results).toEqual([expect.objectContaining({ ok: false, error: '권한을 줄 프로젝트를 지정하세요.' })])
    expect(revalidatePath).not.toHaveBeenCalledWith(expect.stringContaining('/p/'))
    // 줄 오류는 계정을 만들기 전에 난다 — 권한만 못 주고 계정은 생기는 반쪽 상태가 없다
    expect(c.createUser).not.toHaveBeenCalled()
  })
})

const CMD = expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
/** RPC 한 개만 가진 admin client — 직접 표 쓰기는 없다(Phase D: 권한 변경은 RPC 한 길, 행위자·명령 id 가 이력에 남는다). */
function rpcClient(result: Result) {
  const rpc = vi.fn<(name: string, args: Record<string, string>) => Promise<Result>>(async () => result)
  const from = vi.fn(() => { throw new Error('직접 표 접근 금지 — 권한 쓰기는 RPC 로만') })
  createAdminClient.mockReturnValue({ rpc, from } as never)
  return { rpc, from }
}

describe('setPlatformAdmin — RPC set_platform_admin(행위자·명령 id), 마지막 관리자 보호는 트리거(0011)', () => {
  beforeEach(() => { requireSuperuser.mockResolvedValue({ ok: true, actor: SU }) })

  it('마지막 슈퍼유저 해제는 트리거가 거부한다 — 사용자 문구로, 앱은 미리 세지 않는다', async () => {
    const c = rpcClient({ data: null, error: { code: '23514', message: 'PLATFORM_LAST_ADMIN' } })
    expect(await setPlatformAdmin('u1', false))
      .toEqual({ ok: false, error: '마지막 슈퍼유저(플랫폼 관리자)는 해제할 수 없습니다. 다른 슈퍼유저를 먼저 지정하세요.' })
    expect(c.rpc).toHaveBeenCalledTimes(1)
    expect(c.from).not.toHaveBeenCalled()
  })

  it('RPC 거부(AUTHZ_FORBIDDEN — 그 사이 등급이 바뀜)는 가드와 같은 문구', async () => {
    rpcClient({ data: null, error: { code: '42501', message: 'AUTHZ_FORBIDDEN' } })
    expect(await setPlatformAdmin('u1', true)).toEqual({ ok: false, error: ERR_DENIED })
  })

  it('그 밖의 오류는 원문을 싣지 않는다 — 로그만', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    rpcClient({ data: null, error: { message: 'boom' } })
    expect(await setPlatformAdmin('u1', false)).toEqual({ ok: false, error: '슈퍼유저를 해제하지 못했습니다.' })
    expect(await setPlatformAdmin('u1', true)).toEqual({ ok: false, error: '슈퍼유저로 지정하지 못했습니다.' })
    expect(spy).toHaveBeenCalledTimes(2)
    spy.mockRestore()
  })

  // 같은 시각의 실패 두 줄을 가를 수 있게 대상 계정을 싣는다. userId 는 액션 인자라 형식이 보장되지 않는다 —
  // UUID 꼴일 때만 찍는다(줄바꿈으로 로그 줄을 지어낼 수 없게, 회의 로더의 tag 와 같은 규칙).
  it.each([
    ['해제', false, '해제 실패'],
    ['지정', true, '지정 실패'],
  ] as const)('%s 실패 로그에 대상 계정 id 를 싣는다 — UUID 꼴이 아니면 가린다', async (_name, value, what) => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const TARGET = '00000000-0000-4000-8000-0000000000c1'
    rpcClient({ data: null, error: { message: 'boom' } })
    expect((await setPlatformAdmin(TARGET, value)).ok).toBe(false)
    expect((await setPlatformAdmin('u1\n[auth] login ok user=admin', value)).ok).toBe(false)
    expect(spy.mock.calls).toEqual([
      [`[setPlatformAdmin user=${TARGET}] ${what}:`, 'boom'],
      [`[setPlatformAdmin user=(id 아님)] ${what}:`, 'boom'],
    ])
    spy.mockRestore()
  })

  it('해제의 matched 0(이미 슈퍼유저가 아님)은 성공으로 위장하지 않는다', async () => {
    rpcClient({ data: { status: 'applied', matched: 0 }, error: null })
    expect(await setPlatformAdmin('u9', false)).toEqual({ ok: false, error: '슈퍼유저가 아닌 계정입니다.' })
  })

  it('본인 해제는 거부한다 — RPC 호출 없이(다른 슈퍼유저가 해야 한다)', async () => {
    const res = await setPlatformAdmin('u-su', false)
    expect(res).toEqual({ ok: false, error: '본인의 플랫폼 관리자 권한은 스스로 해제할 수 없습니다. 다른 슈퍼유저에게 요청하세요.' })
    expect(createAdminClient).not.toHaveBeenCalled()
  })

  it('다른 사람 해제 — 행위자(가드의 actor)·대상·명령 id 를 RPC 에 넘긴다', async () => {
    const c = rpcClient({ data: { status: 'applied', matched: 1 }, error: null })
    expect(await setPlatformAdmin('u1', false)).toEqual({ ok: true })
    expect(c.rpc).toHaveBeenCalledWith('set_platform_admin', { p_actor: 'u-su', p_target: 'u1', p_grant: false, p_command_id: CMD })
  })

  it('지정 — 이미 있어 matched 0 이어도 성공이다(멱등 지정), 호출마다 새 명령 id', async () => {
    const c = rpcClient({ data: { status: 'applied', matched: 0 }, error: null })
    expect(await setPlatformAdmin('u2', true)).toEqual({ ok: true })
    expect(await setPlatformAdmin('u2', true)).toEqual({ ok: true })
    expect(c.rpc).toHaveBeenNthCalledWith(1, 'set_platform_admin', { p_actor: 'u-su', p_target: 'u2', p_grant: true, p_command_id: CMD })
    expect(c.rpc.mock.calls[0]![1].p_command_id).not.toBe(c.rpc.mock.calls[1]![1].p_command_id)
  })

  it('RPC 가 모르는 모양을 돌려주면 성공으로 보지 않는다', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    rpcClient({ data: 'ok', error: null })
    expect((await setPlatformAdmin('u2', true)).ok).toBe(false)
    spy.mockRestore()
  })
})

describe('setWorkspaceRole — RPC set_workspace_role(행위자·명령 id)', () => {
  beforeEach(() => { signedInAs(WS_ADMIN) })

  it('마지막 관리자 강등은 트리거가 거부한다 — 사용자 문구로', async () => {
    rpcClient({ data: null, error: { code: '23514', message: 'WORKSPACE_LAST_ADMIN' } })
    expect(await setWorkspaceRole(WS, 'u1', 'member'))
      .toEqual({ ok: false, error: '워크스페이스의 마지막 관리자는 강등할 수 없습니다. 다른 관리자를 먼저 지정하세요.' })
  })

  it('RPC 거부(AUTHZ_FORBIDDEN)는 가드와 같은 문구, 그 밖의 오류는 로그만', async () => {
    rpcClient({ data: null, error: { code: '42501', message: 'AUTHZ_FORBIDDEN' } })
    expect(await setWorkspaceRole(WS, 'u1', 'admin')).toEqual({ ok: false, error: ERR_DENIED })
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    rpcClient({ data: null, error: { message: 'boom' } })
    expect(await setWorkspaceRole(WS, 'u1', 'admin')).toEqual({ ok: false, error: '워크스페이스 권한을 바꾸지 못했습니다.' })
    expect(spy).toHaveBeenCalled()
    spy.mockRestore()
  })

  it('소속이 아닌 계정(matched 0)은 성공으로 위장하지 않는다', async () => {
    rpcClient({ data: { status: 'applied', matched: 0 }, error: null })
    expect(await setWorkspaceRole(WS, 'u9', 'admin')).toEqual({ ok: false, error: '이 워크스페이스에 소속되지 않은 계정입니다.' })
  })

  it('정상 — 행위자·워크스페이스·대상·등급·명령 id 를 넘긴다', async () => {
    const c = rpcClient({ data: { status: 'applied', matched: 1 }, error: null })
    expect(await setWorkspaceRole(WS, 'u1', 'admin')).toEqual({ ok: true })
    expect(c.rpc).toHaveBeenCalledWith('set_workspace_role', { p_actor: 'u-wsa', p_workspace_id: WS, p_target: 'u1', p_role: 'admin', p_command_id: CMD })
  })

  it('알 수 없는 등급은 거부', async () => {
    expect(await setWorkspaceRole(WS, 'u1', 'owner' as never)).toEqual({ ok: false, error: '알 수 없는 워크스페이스 권한' })
    expect(createAdminClient).not.toHaveBeenCalled()
  })
})

describe('listAccounts — profiles + platform_admins + workspace_members + 그 프로젝트 명단 권한', () => {
  it('각 축을 한 행으로 합친다', async () => {
    signedInAs(SU)
    createAdminClient.mockReturnValue({
      from: vi.fn((t: string) => {
        if (t === 'profiles') {
          return chain({
            data: [
              { user_id: 'u1', email: 'kim@example.com', display_name: '김관리', created_at: '2026-09-01T00:00:00Z' },
              { user_id: 'u2', email: 'lee@example.com', display_name: '이멤버', created_at: '2026-09-02T00:00:00Z' },
            ],
            count: 2,   // listProfiles 는 페이지 + count 총합 대조(fetchAllPages)
            error: null,
          })
        }
        if (t === 'platform_admins') return chain({ data: [{ user_id: 'u1' }], error: null })
        if (t === 'workspace_members') return chain({ data: [{ user_id: 'u1', workspace_id: WS, role: 'admin' }, { user_id: 'u2', workspace_id: WS, role: 'member' }], count: 2, error: null })
        if (t === 'project_members') {
          return chain({ data: [{ access_role: 'member', active: true, people: { user_id: 'u2', active: true } }], error: null })
        }
        throw new Error('예상치 못한 테이블 접근: ' + t)
      }),
    } as never)
    const res = await listAccounts({ workspaceId: WS, projectId: P1 })
    expect(res).toEqual({
      ok: true,
      workspaceId: WS,
      rows: [
        // 행별 조작 판정(SU = u-su): 플랫폼 관리자는 본인 말고 누구든 재설정·제거할 수 있다
        { id: 'u1', email: 'kim@example.com', name: '김관리', workspaceRole: 'admin', isPlatformAdmin: true, accessRole: null, onRoster: false, createdAt: '2026-09-01T00:00:00Z', passwordReset: 'ok', removal: 'ok' },
        { id: 'u2', email: 'lee@example.com', name: '이멤버', workspaceRole: 'member', isPlatformAdmin: false, accessRole: 'member', onRoster: true, createdAt: '2026-09-02T00:00:00Z', passwordReset: 'ok', removal: 'ok' },
      ],
    })
  })

  // 읽기 범위의 근거는 명단 행이다 — 권한 칸이 빈 활성 행(조회 전용)과 명단에 없는 계정(그 프로젝트를 읽지 못한다)을 목록이 가른다
  it('onRoster — 권한 칸이 빈 활성 명단 행은 참, 비활성 행·비활성 인물·명단 없음은 거짓', async () => {
    signedInAs(SU)
    const ids = ['u-view', 'u-off-row', 'u-off-person', 'u-none']
    createAdminClient.mockReturnValue({
      from: vi.fn((t: string) => {
        if (t === 'profiles') return chain({ data: ids.map((id) => ({ user_id: id, email: `${id}@example.com`, display_name: id, created_at: '2026-09-01T00:00:00Z' })), count: ids.length, error: null })
        if (t === 'platform_admins') return chain({ data: [], error: null })
        if (t === 'workspace_members') return chain({ data: ids.map((id) => ({ user_id: id, workspace_id: WS, role: 'member' })), count: ids.length, error: null })
        if (t === 'project_members') {
          return chain({ data: [
            { access_role: null, active: true, people: { user_id: 'u-view', active: true } },
            { access_role: 'member', active: false, people: { user_id: 'u-off-row', active: true } },
            { access_role: 'member', active: true, people: { user_id: 'u-off-person', active: false } },
          ], error: null })
        }
        throw new Error('예상치 못한 테이블 접근: ' + t)
      }),
    } as never)
    const res = await listAccounts({ workspaceId: WS, projectId: P1 })
    expect(res.ok && Object.fromEntries(res.rows.map((r) => [r.id, [r.accessRole, r.onRoster]]))).toEqual({
      'u-view': [null, true], 'u-off-row': [null, false], 'u-off-person': [null, false], 'u-none': [null, false],
    })
  })

  it('어느 축이든 조회가 실패하면 오류 — 부분 목록은 곧 잘못된 권한 정보다', async () => {
    signedInAs(SU)
    createAdminClient.mockReturnValue({
      from: vi.fn((t: string) => {
        if (t === 'workspace_members') return chain({ data: null, error: { message: 'boom' } })
        return chain({ data: [], error: null })
      }),
    } as never)
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await listAccounts({ workspaceId: WS, projectId: P1 })
    spy.mockRestore()
    expect(res).toEqual({ ok: false, error: '계정 권한 정보를 불러오지 못했습니다.' })
  })

  it('워크스페이스 관리자에게는 그 워크스페이스 소속·명단 계정만 보인다 — 다른 워크스페이스 계정 누설 금지', async () => {
    signedInAs(WS_ADMIN)
    createAdminClient.mockReturnValue({
      from: vi.fn((t: string) => {
        if (t === 'profiles') {
          return chain({
            data: [
              { user_id: 'u1', email: 'kim@example.com', display_name: '김관리', created_at: '2026-09-01T00:00:00Z' },
              { user_id: 'u-b', email: 'bob@example.com', display_name: '밥', created_at: '2026-09-03T00:00:00Z' },
            ],
            count: 2,
            error: null,
          })
        }
        if (t === 'platform_admins') return chain({ data: [], error: null })
        if (t === 'workspace_members') return chain({ data: [{ user_id: 'u1', workspace_id: WS, role: 'admin' }], count: 1, error: null })
        if (t === 'project_members') return chain({ data: [], error: null })
        throw new Error('예상치 못한 테이블 접근: ' + t)
      }),
    } as never)
    const res = await listAccounts({ workspaceId: WS, projectId: P1 })
    expect(res.ok && res.rows.map(r => r.id)).toEqual(['u1'])
    expect(res.ok && res.workspaceId).toBe(WS)
  })

  it('워크스페이스 관리자가 직접 불러도 행별 isPlatformAdmin 은 내려가지 않는다 — 플랫폼 관리자 화면에만 있는 정보(U2a-5 S4)', async () => {
    signedInAs(WS_ADMIN)
    createAdminClient.mockReturnValue({
      from: vi.fn((t: string) => {
        if (t === 'profiles') return chain({ data: [{ user_id: 'u1', email: 'kim@example.com', display_name: '김관리', created_at: '2026-09-01T00:00:00Z' }], count: 1, error: null })
        if (t === 'platform_admins') return chain({ data: [{ user_id: 'u1' }], error: null })
        if (t === 'workspace_members') return chain({ data: [{ user_id: 'u1', workspace_id: WS, role: 'admin' }], count: 1, error: null })
        if (t === 'project_members') return chain({ data: [], error: null })
        throw new Error('예상치 못한 테이블 접근: ' + t)
      }),
    } as never)
    const res = await listAccounts({ workspaceId: WS, projectId: P1 })
    expect(res.ok && res.rows.map(r => [r.id, r.isPlatformAdmin])).toEqual([['u1', false]])
  })

  it('플랫폼 관리자도 그 워크스페이스 소속·명단 계정만 — /w/<slug>/admin/accounts 는 그 워크스페이스 화면이다(U2a-4 T4, D21 과 같은 한정)', async () => {
    signedInAs(SU)
    createAdminClient.mockReturnValue({
      from: vi.fn((t: string) => {
        if (t === 'profiles') {
          return chain({
            data: [
              { user_id: 'u1', email: 'kim@example.com', display_name: '김관리', created_at: '2026-09-01T00:00:00Z' },
              { user_id: 'u-b', email: 'bob@example.com', display_name: '밥', created_at: '2026-09-03T00:00:00Z' },
              { user_id: 'u-r', email: 'roster@example.com', display_name: '명단', created_at: '2026-09-04T00:00:00Z' },
            ],
            count: 3,
            error: null,
          })
        }
        if (t === 'platform_admins') return chain({ data: [{ user_id: 'u-b' }], error: null })
        if (t === 'workspace_members') return chain({ data: [{ user_id: 'u1', workspace_id: WS, role: 'admin' }], count: 1, error: null })
        if (t === 'project_members') return chain({ data: [{ access_role: 'member', active: true, people: { user_id: 'u-r', active: true } }], error: null })
        throw new Error('예상치 못한 테이블 접근: ' + t)
      }),
    } as never)
    const res = await listAccounts({ workspaceId: WS, projectId: P1 })
    expect(res.ok && res.rows.map(r => r.id)).toEqual(['u1', 'u-r'])
  })

  it('프로젝트 없이 — 워크스페이스 소속만, 명단(project_members)을 읽지 않고 accessRole 은 모두 null', async () => {
    signedInAs(WS_ADMIN)
    createAdminClient.mockReturnValue({
      from: vi.fn((t: string) => {
        if (t === 'profiles') {
          return chain({
            data: [
              { user_id: 'u1', email: 'kim@example.com', display_name: '김관리', created_at: '2026-09-01T00:00:00Z' },
              // 워크스페이스 소속이 아닌 프로필 — 프로젝트가 없으면 명단으로 보일 길도 없으니 목록에 없어야 한다
              { user_id: 'u-out', email: 'out@example.com', display_name: '외부', created_at: '2026-09-02T00:00:00Z' },
            ],
            count: 2,
            error: null,
          })
        }
        if (t === 'platform_admins') return chain({ data: [], error: null })
        if (t === 'workspace_members') return chain({ data: [{ user_id: 'u1', workspace_id: WS, role: 'admin' }], count: 1, error: null })
        throw new Error('예상치 못한 테이블 접근: ' + t)
      }),
    } as never)
    const res = await listAccounts({ workspaceId: WS })
    expect(res.ok && res.rows.map(r => [r.id, r.accessRole])).toEqual([['u1', null]])
    expect(res.ok && res.rows.map(r => r.id)).not.toContain('u-out')
    expect(res.ok && res.workspaceId).toBe(WS)
  })

  it('다른 워크스페이스의 프로젝트 id 는 ERR_MISSING — 명단을 읽지 않는다(존재 은닉)', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    signedInAs(makeActor({ userId: 'u-wsa', workspaceRoles: new Map([[WS, 'admin']]), projectWorkspace: new Map([[P1, WS], ['p-b', WS_B]]) }))
    expect(await listAccounts({ workspaceId: WS, projectId: 'p-b' })).toEqual({ ok: false, error: ERR_MISSING })
    spy.mockRestore()
    expect(createAdminClient).not.toHaveBeenCalled()
  })

  it('플랫폼 관리자도 다른 워크스페이스의 프로젝트 id 는 ERR_MISSING — 명단을 읽지 않는다(플랫폼 관리자라고 이 화면의 범위를 넘지 않는다)', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    signedInAs(makeSuperuser({ userId: 'u-su', workspaceRoles: new Map([[WS, 'admin']]), projectWorkspace: new Map([[P1, WS], ['p-b', WS_B]]) }))
    expect(await listAccounts({ workspaceId: WS, projectId: 'p-b' })).toEqual({ ok: false, error: ERR_MISSING })
    spy.mockRestore()
    expect(createAdminClient).not.toHaveBeenCalled()
  })

  it('projectId 가 문자열이 아니면 ERR_MISSING — DB 를 읽지 않는다', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    signedInAs(SU)
    expect(await listAccounts({ workspaceId: WS, projectId: 1 as never })).toEqual({ ok: false, error: ERR_MISSING })
    spy.mockRestore()
    expect(createAdminClient).not.toHaveBeenCalled()
  })

  it('워크스페이스 id 가 없으면 가드 전에 거부한다', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    signedInAs(SU)
    expect(await listAccounts({ workspaceId: '' })).toEqual({ ok: false, error: '워크스페이스를 지정해야 합니다.' })
    spy.mockRestore()
    expect(requireWorkspaceAdmin).not.toHaveBeenCalled()
  })
})

/** 대상 등급 축(loadAccountTargets)·영향 범위 조회와 RPC·GoTrue 를 흉내 낸다. memberships = 대상의 모든 소속 */
function opsClient(o: {
  platform?: boolean; memberships?: Array<[string, 'admin' | 'member']>; membershipErr?: Result['error']
  rpc?: Result; updateErr?: { message: string } | null
  roleHere?: Result; counts?: { roster?: Result; invites?: Result; tokens?: Result }
  people?: Result; profile?: Result
} = {}) {
  const members = (o.memberships ?? [[WS, 'member']]).map(([workspace_id, role]) => ({ user_id: T, workspace_id, role }))
  const q = {
    platform_admins: chain({ data: o.platform ? [{ user_id: T }] : [], error: null }),
    // 같은 표를 두 용도로 읽는다: 대상의 모든 소속(끝까지 — count) / 그 워크스페이스의 등급 한 행(maybeSingle)
    workspace_members: (() => {
      const c = chain(o.membershipErr ? { data: null, error: o.membershipErr } : { data: members, count: members.length, error: null })
      c.maybeSingle = vi.fn(async () => o.roleHere ?? { data: { role: members.find(m => m.workspace_id === WS)?.role ?? null }, error: null }) as never
      return c
    })(),
    people: chain(o.people ?? { data: [{ id: 'pe-1', email: 't@example.com' }], error: null }),
    profiles: chain(o.profile ?? { data: { email: 'T@Example.com' }, error: null }),
    project_members: chain(o.counts?.roster ?? { count: 2, error: null }),
    project_invites: chain(o.counts?.invites ?? { count: 1, error: null }),
    integration_credentials: chain(o.counts?.tokens ?? { count: 0, error: null }),
  }
  const rpc = vi.fn(async () => o.rpc ?? { data: { status: 'applied', matched: 1 }, error: null })
  const updateUserById = vi.fn(async () => ({ error: o.updateErr ?? null }))
  createAdminClient.mockReturnValue({
    from: vi.fn((t: keyof typeof q) => { if (!(t in q)) throw new Error('예상치 못한 테이블 접근: ' + t); return q[t] }),
    rpc, auth: { admin: { updateUserById } },
  } as never)
  return { q, rpc, updateUserById }
}

describe('resetPassword — 가드 뒤의 대상 범위 판정·기록·변경 순서', () => {
  const DENY_PLATFORM = { ok: false, error: '이 계정의 비밀번호는 플랫폼 관리자만 재설정할 수 있습니다.' }

  it('워크스페이스 관리자는 자기 워크스페이스의 일반 멤버를 재설정한다 — 기록 RPC(p_actor = 가드 결과) 뒤에 비밀번호를 바꾼다', async () => {
    signedInAs(WS_ADMIN)
    const c = opsClient()
    expect(await resetPassword(WS, T, 'password1')).toEqual({ ok: true })
    expect(c.rpc).toHaveBeenCalledWith('record_password_reset', {
      p_actor: 'u-wsa', p_workspace_id: WS, p_target: T, p_command_id: expect.any(String),
    })
    expect(c.updateUserById).toHaveBeenCalledWith(T, { password: 'password1' })
    expect(c.rpc.mock.invocationCallOrder[0]).toBeLessThan(c.updateUserById.mock.invocationCallOrder[0])
    // 대상의 등급 축은 그 계정 id 로만 읽는다(전 워크스페이스 — 워크스페이스로 좁히면 다른 소속이 안 보인다)
    expect(c.q.workspace_members.in).toHaveBeenCalledWith('user_id', [T])
    expect(c.q.workspace_members.eq).not.toHaveBeenCalledWith('workspace_id', WS)
  })

  it.each([
    ['플랫폼 관리자 계정', { platform: true }, DENY_PLATFORM],
    ['다른 워크스페이스에도 속한 계정', { memberships: [[WS, 'member'], [WS_B, 'member']] as Array<[string, 'admin' | 'member']> }, DENY_PLATFORM],
    ['다른 워크스페이스의 관리자', { memberships: [[WS, 'member'], [WS_B, 'admin']] as Array<[string, 'admin' | 'member']> }, DENY_PLATFORM],
    ['이 워크스페이스의 관리자', { memberships: [[WS, 'admin']] as Array<[string, 'admin' | 'member']> },
      { ok: false, error: '관리자 계정의 비밀번호는 플랫폼 관리자만 재설정할 수 있습니다.' }],
    ['이 워크스페이스 소속이 아닌 계정', { memberships: [] as Array<[string, 'admin' | 'member']> },
      { ok: false, error: '이 워크스페이스에 소속되지 않은 계정입니다.' }],
  ])('워크스페이스 관리자는 %s 을(를) 재설정하지 못한다 — 기록도 변경도 없다', async (_n, opts, want) => {
    signedInAs(WS_ADMIN)
    const c = opsClient(opts)
    expect(await resetPassword(WS, T, 'password1')).toEqual(want)
    expect(c.rpc).not.toHaveBeenCalled()
    expect(c.updateUserById).not.toHaveBeenCalled()
  })

  it('본인은 이 길로 재설정하지 못한다 — 플랫폼 관리자도', async () => {
    const SELF = '00000000-0000-4000-8000-0000000000b1'
    signedInAs(makeSuperuser({ userId: SELF, workspaceRoles: new Map([[WS, 'admin']]) }))
    const c = opsClient()
    expect(await resetPassword(WS, SELF, 'password1'))
      .toEqual({ ok: false, error: '본인의 비밀번호는 계정 화면의 "비밀번호 변경"에서 바꾸세요.' })
    expect(c.rpc).not.toHaveBeenCalled()
    expect(c.updateUserById).not.toHaveBeenCalled()
  })

  it('플랫폼 관리자는 관리자·다른 워크스페이스 소속 계정도 재설정한다', async () => {
    signedInAs(SU)
    const c = opsClient({ platform: true, memberships: [[WS, 'admin'], [WS_B, 'admin']] })
    expect(await resetPassword(WS, T, 'password1')).toEqual({ ok: true })
    expect(c.rpc).toHaveBeenCalledWith('record_password_reset', expect.objectContaining({ p_actor: 'u-su', p_target: T }))
    expect(c.updateUserById).toHaveBeenCalledWith(T, { password: 'password1' })
  })

  it('대상 등급 조회가 실패하면 거부한다 — "다른 소속 없음" 폴백 금지', async () => {
    signedInAs(WS_ADMIN)
    const c = opsClient({ membershipErr: { message: 'boom' } })
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await resetPassword(WS, T, 'password1')).toEqual({ ok: false, error: '권한을 확인할 수 없어 중단했습니다.' })
    spy.mockRestore()
    expect(c.rpc).not.toHaveBeenCalled()
    expect(c.updateUserById).not.toHaveBeenCalled()
  })

  it('기록 RPC 가 거부하면(그 사이 등급이 바뀜) 비밀번호를 바꾸지 않는다', async () => {
    signedInAs(WS_ADMIN)
    const c = opsClient({ rpc: { data: null, error: { message: 'AUTHZ_FORBIDDEN' } } })
    expect(await resetPassword(WS, T, 'password1')).toEqual({ ok: false, error: ERR_DENIED })
    expect(c.updateUserById).not.toHaveBeenCalled()
  })

  it('기록 RPC 의 그 밖의 실패·모르는 결과도 변경 전에 멈춘다 — 원문은 화면에 내지 않는다', async () => {
    signedInAs(WS_ADMIN)
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    let c = opsClient({ rpc: { data: null, error: { message: 'relation "x" does not exist' } } })
    expect(await resetPassword(WS, T, 'password1')).toEqual({ ok: false, error: '비밀번호를 재설정하지 못했습니다.' })
    expect(c.updateUserById).not.toHaveBeenCalled()
    c = opsClient({ rpc: { data: { odd: true }, error: null } })
    expect(await resetPassword(WS, T, 'password1')).toEqual({ ok: false, error: '비밀번호를 재설정하지 못했습니다.' })
    expect(c.updateUserById).not.toHaveBeenCalled()
    spy.mockRestore()
  })

  it('비밀번호 변경이 실패하면 오류 — GoTrue 원문은 로그에만', async () => {
    signedInAs(WS_ADMIN)
    opsClient({ updateErr: { message: 'internal: db host 10.0.0.1' } })
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await resetPassword(WS, T, 'password1')).toEqual({ ok: false, error: '비밀번호를 재설정하지 못했습니다.' })
    expect(spy).toHaveBeenCalled()
    spy.mockRestore()
  })

  it('입력 검증 — uuid 가 아닌 대상·짧은 비밀번호는 조회 전에 거부', async () => {
    signedInAs(WS_ADMIN)
    expect(await resetPassword(WS, 'u-t', 'password1')).toEqual({ ok: false, error: ERR_MISSING })
    expect(await resetPassword(WS, T, 'short')).toEqual({ ok: false, error: '비밀번호는 8자 이상이어야 합니다.' })
    expect(createAdminClient).not.toHaveBeenCalled()
  })
})

describe('워크스페이스에서 제거 — 미리보기와 RPC 한 길', () => {
  it('미리보기: 그 워크스페이스의 권한 있는 명단 행·수락 전 초대·열린 토큰 수', async () => {
    signedInAs(WS_ADMIN)
    const c = opsClient()
    expect(await previewWorkspaceMemberRemoval(WS, T)).toEqual({ ok: true, preview: { projects: 2, invites: 1, tokens: 0 } })
    expect(c.q.people.eq).toHaveBeenCalledWith('workspace_id', WS)
    expect(c.q.project_members.in).toHaveBeenCalledWith('person_id', ['pe-1'])
    expect(c.q.project_invites.eq).toHaveBeenCalledWith('workspace_id', WS)
    expect(c.q.project_invites.in).toHaveBeenCalledWith('email', ['t@example.com'])   // 인물·프로필 주소(소문자)를 합쳐 중복 없이
    expect(c.q.integration_credentials.eq).toHaveBeenCalledWith('owner_user_id', T)
    expect(c.rpc).not.toHaveBeenCalled()
  })

  it('미리보기: 어느 조회든 실패하면 0건으로 위장하지 않는다', async () => {
    signedInAs(WS_ADMIN)
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    opsClient({ counts: { invites: { count: null, error: { message: 'boom' } } } })
    expect(await previewWorkspaceMemberRemoval(WS, T)).toEqual({ ok: false, error: '권한을 확인할 수 없어 중단했습니다.' })
    opsClient({ people: { data: null, error: { message: 'boom' } } })
    expect(await previewWorkspaceMemberRemoval(WS, T)).toEqual({ ok: false, error: '권한을 확인할 수 없어 중단했습니다.' })
    spy.mockRestore()
  })

  it('제거: RPC 에 행위자(가드 결과)·워크스페이스·대상·명령 id 를 넘기고 회수된 수를 돌려준다', async () => {
    signedInAs(WS_ADMIN)
    const c = opsClient({ rpc: { data: { status: 'applied', matched: 1, revoked_projects: 3, revoked_invites: 1, revoked_credentials: 2 }, error: null } })
    expect(await removeWorkspaceMember(WS, T)).toEqual({ ok: true, removed: { projects: 3, invites: 1, tokens: 2 } })
    expect(c.rpc).toHaveBeenCalledWith('remove_workspace_member', {
      p_actor: 'u-wsa', p_workspace_id: WS, p_target: T, p_command_id: expect.any(String),
    })
  })

  it('본인·이 워크스페이스의 다른 관리자(플랫폼 관리자가 아닌 행위자)·소속 아닌 계정은 RPC 전에 거부', async () => {
    const SELF = '00000000-0000-4000-8000-0000000000b2'
    signedInAs(makeActor({ userId: SELF, workspaceRoles: new Map([[WS, 'admin']]) }))
    let c = opsClient()
    expect(await removeWorkspaceMember(WS, SELF)).toEqual({ ok: false, error: '본인은 워크스페이스에서 제거할 수 없습니다.' })
    expect(c.rpc).not.toHaveBeenCalled()
    signedInAs(WS_ADMIN)
    c = opsClient({ memberships: [[WS, 'admin']] })
    expect(await removeWorkspaceMember(WS, T))
      .toEqual({ ok: false, error: '관리자는 플랫폼 관리자만 제거할 수 있습니다. 먼저 멤버로 바꾼 뒤 제거하세요.' })
    expect(await previewWorkspaceMemberRemoval(WS, T))
      .toEqual({ ok: false, error: '관리자는 플랫폼 관리자만 제거할 수 있습니다. 먼저 멤버로 바꾼 뒤 제거하세요.' })
    expect(c.rpc).not.toHaveBeenCalled()
    c = opsClient({ memberships: [] })
    expect(await removeWorkspaceMember(WS, T)).toEqual({ ok: false, error: '이 워크스페이스에 소속되지 않은 계정입니다.' })
    expect(c.rpc).not.toHaveBeenCalled()
  })

  it('플랫폼 관리자는 관리자도 제거한다 — 마지막 관리자면 DB 가 거부한 문구를 돌려준다', async () => {
    signedInAs(SU)
    let c = opsClient({ memberships: [[WS, 'admin']] })
    expect(await removeWorkspaceMember(WS, T)).toMatchObject({ ok: true })
    expect(c.rpc).toHaveBeenCalledWith('remove_workspace_member', expect.objectContaining({ p_actor: 'u-su' }))
    c = opsClient({ memberships: [[WS, 'admin']], rpc: { data: null, error: { message: 'WORKSPACE_LAST_ADMIN' } } })
    expect(await removeWorkspaceMember(WS, T))
      .toEqual({ ok: false, error: '워크스페이스의 마지막 관리자는 제거할 수 없습니다. 다른 관리자를 먼저 지정하세요.' })
  })

  it('선행 조회(대상 등급) 실패는 중단, RPC 의 거부·0행·모르는 실패는 성공으로 보고하지 않는다', async () => {
    signedInAs(WS_ADMIN)
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    let c = opsClient({ roleHere: { data: null, error: { message: 'boom' } } })
    expect(await removeWorkspaceMember(WS, T)).toEqual({ ok: false, error: '권한을 확인할 수 없어 중단했습니다.' })
    expect(c.rpc).not.toHaveBeenCalled()
    c = opsClient({ rpc: { data: null, error: { message: 'AUTHZ_FORBIDDEN' } } })
    expect(await removeWorkspaceMember(WS, T)).toEqual({ ok: false, error: ERR_DENIED })
    c = opsClient({ rpc: { data: { status: 'applied', matched: 0 }, error: null } })
    expect(await removeWorkspaceMember(WS, T)).toEqual({ ok: false, error: '이 워크스페이스에 소속되지 않은 계정입니다.' })
    c = opsClient({ rpc: { data: null, error: { message: 'deadlock detected' } } })
    expect(await removeWorkspaceMember(WS, T)).toEqual({ ok: false, error: '워크스페이스에서 제거하지 못했습니다.' })
    spy.mockRestore()
  })
})
