'use server'
// 계정 관리 — 생성·워크스페이스 등급·목록·워크스페이스에서 제거는 그 워크스페이스의 관리자, 플랫폼 관리자 지정은 슈퍼유저 전용.
// 비밀번호 재설정은 그 워크스페이스의 관리자에게 열되 대상의 범위로 좁힌다(계정 비밀번호는 여러 워크스페이스에 걸친 전역 자원 — SP2 §4.1·D1:
// 다른 워크스페이스에도 속한 계정·관리자 계정은 플랫폼 관리자만. 판정은 domain/authz 의 passwordResetVerdict). 0003 이후 계정 = auth.users + profiles + workspace_members + people(연결),
// 프로젝트 권한 = 명단 행 access_role(RPC upsert_project_member_cmd 로만 쓴다). 옛 전역 소속·프로젝트 역할 표는 0003 에서 폐지됐다.
import { revalidatePath } from 'next/cache'
import { requireSuperuser, requireWorkspaceAdmin } from '@/lib/authz'
import { ERR_DENIED, ERR_MISSING } from '@/lib/authz/errors'
import { loadAccountTargets } from '@/lib/authz/accountsAccess'
import { authzCommandError, newAuthzCommandId, parseAuthzResult } from '@/lib/authz/commands'
import { ERR_WORKSPACE_REQUIRED } from '@/lib/authz/workspace'
import { createAdminClient } from '@/lib/supabase/admin'
import { listProfiles } from '@/lib/data/accounts'
import { UUID_RE } from '@/lib/domain/validate'
import { canonicalEmail } from '@/lib/domain/email'
import { compareKoreanName } from '@/lib/domain/nameSort'
import { isValidPassword, parseBulkAccounts } from '@/lib/domain/accounts'
import { rosterWriteError } from '@/lib/domain/rosterErrors'
import {
  ACCESS_ROLE, WORKSPACE_ROLE, memberRemovalVerdict, passwordResetVerdict,
  type MemberRemovalVerdict, type PasswordResetVerdict,
} from '@/lib/domain/authz'
import { serverTranslator } from '@/lib/i18n/server'
import type { ServerDictKey, ServerTranslate } from '@/lib/i18n/serverDict'

type AdminClient = ReturnType<typeof createAdminClient>
type WorkspaceRole = 'admin' | 'member'
type AccessRole = 'admin' | 'member'

export interface AccountRow {
  id: string
  email: string
  /** profiles.display_name — 비어 있을 수 없다(가입 시 이메일 로컬 파트로 채운다). */
  name: string
  /** 조회 대상 프로젝트가 속한 워크스페이스에서의 등급. null = 그 워크스페이스 소속 아님. */
  workspaceRole: WorkspaceRole | null
  isPlatformAdmin: boolean
  /** 조회 대상 프로젝트의 권한(활성 명단 행의 access_role). null = 권한 없음 — 명단에 있으면(onRoster) 조회 전용이고, 없으면 그 프로젝트를
   *  읽지 못한다(워크스페이스 관리자·워크스페이스 공개 프로젝트는 예외 — 프로젝트 읽기 범위, *_project_read_scope). */
  accessRole: AccessRole | null
  /** 조회 대상 프로젝트의 명단에 활성 행이 있는가(인물도 활성) — 권한 칸이 비어도 참이다. 프로젝트를 고르지 않은 목록에서는 거짓. */
  onRoster: boolean
  createdAt: string
  /** 이 행의 비밀번호를 보는 사람이 재설정할 수 있는가 — 'ok' 밖은 사유(화면이 버튼을 잠그고 툴팁으로 보인다). 서버 액션이 다시 판정한다. */
  passwordReset: PasswordResetVerdict
  /** 이 행을 보는 사람이 워크스페이스에서 뺄 수 있는가 — 같은 꼴. 마지막 관리자 여부는 여기 없다(DB 가 판정). */
  removal: MemberRemovalVerdict
}

export interface AccountInput {
  email: string
  password: string
  name: string | null
  /** 새 계정의 워크스페이스 등급. 워크스페이스는 createAccount 의 workspaceId 입력(그 워크스페이스의 관리자 가드). */
  workspaceRole: WorkspaceRole
  /** 권한을 줄 프로젝트. accessRole 과 짝 — 둘 다 있어야 명단 행을 만든다. */
  projectId?: string | null
  /** 그 프로젝트의 권한. null·생략 = 조회 전용으로 시작(명단 행 없음, 설계 D7). */
  accessRole?: AccessRole | null
}

export interface AccountActionResult {
  ok: boolean
  error?: string
}

export interface BulkResultRow {
  lineNo: number
  email: string
  ok: boolean
  error?: string
}

const ERR_LOOKUP = '권한을 확인할 수 없어 중단했습니다.'
const ERR_WS_ROLE = 'srv.accounts.unknownWorkspaceRole'
const ERR_ACCESS = 'srv.accounts.unknownRole'
const ERR_PERSON_LINKED = 'srv.accounts.personAlreadyLinkedAnotherAccount'
/** 비활성 인물·명단 행은 계정 생성으로 되살리지 않는다(0008 INVITE_INACTIVE 와 같은 규칙) — 호출자는 워크스페이스 관리자라 조치를 안내한다. */
const ERR_INACTIVE = 'srv.accounts.person'
const ERR_LIST = 'srv.accounts.couldNotLoadAccountPermissions'
const ERR_SELF_PLATFORM = 'srv.accounts.cannotRemoveOwnPlatformAdmin'

function isWorkspaceRole(v: unknown): v is WorkspaceRole {
  return v === WORKSPACE_ROLE.admin || v === WORKSPACE_ROLE.member
}

/**
 * 계정 ↔ 인물 연결. (워크스페이스, 이메일)로 인물을 찾아 미연결이면 잇고, 없으면 만든다.
 * 부분 유니크 people_ws_email_uidx 는 PostgREST upsert(onConflict)의 대상이 될 수 없어(42P10) select-then-write 다.
 * 연결은 user_id 가 아직 null 일 때만 — 조건부 update 가 0행이면 그 사이 다른 계정이 이었다는 뜻이라 덮어쓰지 않는다.
 * 비활성 인물이면 거부한다(되살리지도, 비활성인 채 잇지도 않는다) — 헬퍼·buildActor 는 인물이 활성일 때만 권한을 인정하므로
 * 그대로 이으면 준 권한이 무효인데 '생성 성공' 으로 보고되고, 되살리면 관리자의 비활성화를 부수효과로 뒤집는다.
 * consume_project_invite 의 INVITE_INACTIVE(0008)와 같은 규칙 — 명단에서 재활성화한 뒤 다시 만든다.
 * insert 의 유니크 위반(경합)은 조용히 재시도하지 않고 오류로 돌린다.
 */
async function linkOrCreatePerson(
  admin: AdminClient, workspaceId: string, userId: string, email: string, displayName: string,
): Promise<{ ok: true; personId: string; created: boolean } | { ok: false; error: string }> {
  const t = await serverTranslator()
  const { data: found, error: findErr } = await admin
    .from('people').select('id, user_id, active').eq('workspace_id', workspaceId).eq('email', email).maybeSingle()
  if (findErr) {
    console.error('[createAccount] 인물 조회 실패:', findErr.message)
    return { ok: false, error: t('srv.accounts.couldNotVerifyPersonRequest') }
  }
  if (found) {
    if (found.user_id !== null) return { ok: false, error: t(ERR_PERSON_LINKED) }
    // 비활성 인물은 계정을 이으면서 되살리지 않는다 — consume_project_invite 의 INVITE_INACTIVE(0008)와 같은 규칙.
    // 비활성화는 관리자의 결정이라 계정 생성의 부수효과로 뒤집히면 안 된다. 명단에서 재활성화한 뒤 다시 만든다.
    if (found.active === false) return { ok: false, error: t(ERR_INACTIVE) }
    const { data: linked, error: linkErr } = await admin
      .from('people').update({ user_id: userId, updated_at: new Date().toISOString() })
      .eq('id', found.id as string).is('user_id', null)
      .select('id')
    if (linkErr) {
      console.error('[createAccount] 인물 연결 실패:', linkErr.message)
      return { ok: false, error: t('srv.accounts.couldNotLinkAccountPerson') }
    }
    if (!linked || linked.length === 0) return { ok: false, error: t(ERR_PERSON_LINKED) }
    return { ok: true, personId: found.id as string, created: false }
  }
  const { data: inserted, error: insErr } = await admin
    .from('people').insert({ workspace_id: workspaceId, display_name: displayName, email, user_id: userId })
    .select('id').single()
  if (insErr || !inserted) {
    if (insErr?.code === '23505') return { ok: false, error: t('srv.accounts.personSameEmailJustAdded') }
    console.error('[createAccount] 인물 저장 실패:', insErr?.message ?? 'unknown')
    return { ok: false, error: t('srv.accounts.couldNotSavePerson') }
  }
  return { ok: true, personId: inserted.id as string, created: true }
}

/**
 * 보상 롤백. 이 호출이 만든 인물 행을 먼저 지운다 — 계정 삭제의 FK(set null)는 인물 행을 외부 인력으로 남겨
 * 같은 이메일을 붙잡는다. 계정을 지우면 profiles·workspace_members 는 cascade 로 사라진다.
 * 롤백까지 실패하면 유령 계정이 남고, 관리자가 같은 이메일로 재시도할 때 '이미 존재'로만 튕긴다 — 흔적을 남긴다.
 */
async function rollbackAccount(admin: AdminClient, userId: string, createdPersonId: string | null): Promise<void> {
  if (createdPersonId) {
    const { error } = await admin.from('people').delete().eq('id', createdPersonId)
    if (error) console.error(`[createAccount] 인물 롤백 실패(person_id=${createdPersonId}):`, error.message)
  }
  const { error } = await admin.auth.admin.deleteUser(userId)
  if (error) console.error(`[createAccount] 보상 롤백 실패(유령 계정 잔존 user_id=${userId}):`, error.message)
}

/**
 * 게이트/클라이언트 생성 이후 단건 생성 — bulk 에서 재사용(게이트 재검사 없음).
 * 이미 있는 이메일은 createUser 가 거부한다 — 기존 계정의 비밀번호·표시 이름을 덮는 분기가 없다. 그래서 워크스페이스
 * 관리자에게 열려도 다른 워크스페이스 소속 계정을 가로채는 길이 되지 않는다(기존 계정의 합류는 초대 경로).
 */
async function createOne(
  admin: AdminClient, workspaceId: string, input: AccountInput, grantedBy: string,
): Promise<AccountActionResult> {
  const t = await serverTranslator()
  // 계정·프로필·인물 이메일은 초대와 같은 정규형(local@ASCII 호스트) — GoTrue 는 유니코드 호스트를 받지 않고, 인물 매치도 이 값이다(P-1)
  const email = typeof input.email === 'string' ? canonicalEmail(input.email) : null
  if (!email) return { ok: false, error: t('err.emailFormatNotValid') }
  if (!isValidPassword(input.password)) return { ok: false, error: t('err.passwordMustLeast8Characters') }
  if (!isWorkspaceRole(input.workspaceRole)) return { ok: false, error: t(ERR_WS_ROLE) }
  const accessRole = input.accessRole ?? null
  if (accessRole !== null && accessRole !== ACCESS_ROLE.admin && accessRole !== ACCESS_ROLE.member) return { ok: false, error: t(ERR_ACCESS) }
  if (accessRole && !input.projectId) return { ok: false, error: t('srv.accounts.chooseProjectGrantAccess') }

  const givenName = typeof input.name === 'string' ? input.name.trim() : ''
  const displayName = givenName || email.split('@')[0]

  const { data: created, error: createErr } = await admin.auth.admin.createUser({
    email,
    password: input.password,
    email_confirm: true, // SMTP 없이 즉시 로그인 가능하도록 확인 처리
    user_metadata: givenName ? { full_name: givenName } : {},
  })
  if (createErr || !created?.user) {
    // 인증 서버의 영문 원문을 그대로 내지 않는다(2026-10-12 UAT ACC-03) — 아는 사유는 한국어로, 모르는 사유는 로그에 남기고 일반 문구로
    const code = (createErr as { code?: string } | null)?.code
    if (code === 'email_exists' || /already been registered/i.test(createErr?.message ?? '')) {
      return { ok: false, error: t('srv.accounts.emailAlreadyRegistered') }
    }
    console.error('[createAccount] 계정 생성 실패:', createErr?.message ?? '(응답에 사용자 없음)')
    return { ok: false, error: t('srv.accounts.couldNotCreateAccount') }
  }
  const userId = created.user.id

  let createdPersonId: string | null = null
  const fail = async (error: string): Promise<AccountActionResult> => {
    await rollbackAccount(admin, userId, createdPersonId)
    return { ok: false, error }
  }

  const { error: profileErr } = await admin.from('profiles').insert({ user_id: userId, email, display_name: displayName })
  if (profileErr) {
    console.error('[createAccount] 프로필 저장 실패:', profileErr.message)
    return fail(t('srv.accounts.couldNotSaveAccountProfile'))
  }

  // 워크스페이스 소속 없는 계정은 어떤 프로젝트도 볼 수 없는 유령이다 — 실패하면 전체를 되돌린다.
  const { error: wsErr } = await admin.from('workspace_members').insert({
    workspace_id: workspaceId, user_id: userId, role: input.workspaceRole, invited_by: grantedBy,
  })
  if (wsErr) {
    console.error('[createAccount] 워크스페이스 소속 저장 실패:', wsErr.message)
    return fail(t('srv.accounts.couldNotSaveWorkspaceMembership'))
  }

  const person = await linkOrCreatePerson(admin, workspaceId, userId, email, displayName)
  if (!person.ok) return fail(person.error)
  if (person.created) createdPersonId = person.personId

  // 프로젝트를 골랐으면 그 명단에 올린다 — 권한을 주지 않은 계정(조회)도 권한 칸이 빈 행으로 올린다. 명단에 없는 워크스페이스 멤버는
  // 그 프로젝트를 읽지 못한다(*_project_read_scope — 예전에는 워크스페이스 소속만으로 모든 프로젝트를 읽어 "조회 = 명단 없음"이었다).
  // 워크스페이스 관리자는 명단 없이 모든 프로젝트를 읽으므로 권한을 주지 않았으면 행을 만들지 않는다(명단에 이름만 늘어난다).
  if (input.projectId && (accessRole || input.workspaceRole !== WORKSPACE_ROLE.admin)) {
    // 이은 기존 인물에 그 프로젝트의 비활성 명단 행이 있으면 RPC 는 권한 칸만 쓰고 active=false 를 유지한다(active 키를 보내지
    // 않는다) — 무효인 권한을 '생성 성공' 으로 보고하게 된다. 되살리지도 않는다(0008 INVITE_INACTIVE 와 같은 규칙).
    // 새로 만든 인물은 명단 행이 있을 수 없어 조회하지 않는다. 선행 조회 실패는 중단(3원칙 ②).
    // fail() 의 계정 삭제가 FK(on delete set null)로 이 호출의 인물 연결도 푼다.
    if (!person.created) {
      const { data: row, error: rowErr } = await admin
        .from('project_members').select('active')
        .eq('project_id', input.projectId).eq('person_id', person.personId).maybeSingle()
      if (rowErr) {
        console.error('[createAccount] 명단 행 조회 실패:', rowErr.message)
        return fail(t('err.couldNotVerifyRosterRequest'))
      }
      if (row && (row as { active: boolean }).active === false) return fail(t(ERR_INACTIVE))
    }
    // 권한 없는 계정을 '만들어졌다'고 보고하면 관리자는 권한이 있다고 믿는다 — 실패하면 전체를 되돌린다.
    const { error: rpcErr } = await admin.rpc('upsert_project_member_cmd', {
      p_command_id: newAuthzCommandId(), p_actor: grantedBy, p_project_id: input.projectId, p_person: { id: person.personId },
      // 조회(권한 없음)는 access_role 키를 보내지 않는다 — 이은 기존 인물에 이미 권한이 있는 행이면 그 권한을 지우지 않는다(키가 있으면 null 로 덮는다)
      p_member: accessRole ? { access_role: accessRole } : {}, p_team_ids: null,
    })
    if (rpcErr) return fail(rosterWriteError(rpcErr))
  }
  return { ok: true }
}

/** 워크스페이스 입력 확인 — 가드는 null 을 슈퍼유저에게 통과시키므로 가드 전에 거부한다. */
function isWorkspaceIdInput(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0
}

/**
 * 권한을 줄 프로젝트가 그 워크스페이스의 것인가(액터 스냅샷 — 슈퍼유저는 전 프로젝트, 그 외는 내 워크스페이스 프로젝트).
 * 쓰기 전에 끊는다: 안 그러면 다른 워크스페이스 프로젝트가 createUser·소속·인물까지 간 뒤 RPC 에서야 거부돼 계정이
 * 생겼다 지워지고, RPC 의 '없음'/'거부' 차이로 다른 워크스페이스 프로젝트의 존재가 샌다. 모르는 id 도 같은 ERR_MISSING.
 */
function projectInWorkspace(actor: { projectWorkspace: ReadonlyMap<string, string> }, projectId: string, workspaceId: string): boolean {
  return actor.projectWorkspace.get(projectId) === workspaceId
}

export async function createAccount(input: AccountInput & { workspaceId: string }): Promise<AccountActionResult> {
  const workspaceId = input?.workspaceId
  if (!isWorkspaceIdInput(workspaceId)) return { ok: false, error: ERR_WORKSPACE_REQUIRED }
  // 계정 생성은 그 워크스페이스의 관리자(SP2 §4.1 — SP1 까지는 슈퍼유저 전용).
  const g = await requireWorkspaceAdmin(workspaceId)
  if (!g.ok) return { ok: false, error: g.error }
  if (input.projectId && !projectInWorkspace(g.actor, input.projectId, workspaceId)) return { ok: false, error: ERR_MISSING }
  const res = await createOne(createAdminClient(), workspaceId, input, g.actor.userId)
  if (res.ok) {
    revalidatePath('/(app)/w/[slug]/admin/accounts', 'page')
    if (input.projectId) revalidatePath(`/p/${input.projectId}/members`)
  }
  return res
}

/**
 * 한 줄 = 계정 하나. 워크스페이스 등급은 member, 행의 권한은 projectId 프로젝트의 권한('viewer' = 그 프로젝트 명단에 권한 없이 올린다 — 조회 전용).
 * projectId 는 선택 — null 이면(프로젝트 없는 워크스페이스) 권한이 적힌 줄은 줄 오류('viewer' 만 계정이 만들어진다).
 */
export async function bulkCreateAccounts(
  workspaceId: string, text: string, projectId: string | null,
): Promise<{ ok: boolean; error?: string; results: BulkResultRow[] }> {
  const t = await serverTranslator()
  if (!isWorkspaceIdInput(workspaceId)) return { ok: false, error: ERR_WORKSPACE_REQUIRED, results: [] }
  const g = await requireWorkspaceAdmin(workspaceId)
  if (!g.ok) return { ok: false, error: g.error, results: [] }
  if (projectId && !projectInWorkspace(g.actor, projectId, workspaceId)) return { ok: false, error: ERR_MISSING, results: [] }
  const lines = parseBulkAccounts(typeof text === 'string' ? text : '')
  if (lines.length === 0) return { ok: false, error: t('srv.accounts.noRowsProcess'), results: [] }

  const admin = createAdminClient()
  const results: BulkResultRow[] = []
  for (const line of lines) {
    if (!line.ok) {
      results.push({ lineNo: line.lineNo, email: line.email ?? line.raw, ok: false, error: line.error })
      continue
    }
    const res = await createOne(admin, workspaceId, {
      email: line.email!, password: line.password!, name: line.name ?? null, workspaceRole: WORKSPACE_ROLE.member,
      projectId, accessRole: line.role === 'viewer' ? null : line.role!,
    }, g.actor.userId)
    results.push({ lineNo: line.lineNo, email: line.email!, ok: res.ok, error: res.error })
  }
  revalidatePath('/(app)/w/[slug]/admin/accounts', 'page')
  if (projectId) revalidatePath(`/p/${projectId}/members`)
  return { ok: true, results }
}

/** 판정 사유 → 액션 오류 문구. platform_only 는 세 원인을 한 문구로 묶는다(순수 판정의 주석 — 남의 등급·다른 소속을 알리지 않는다). */
const RESET_DENIED: Record<Exclude<PasswordResetVerdict, 'ok'>, ServerDictKey | typeof ERR_DENIED> = {
  self: 'srv.accounts.changeOwnPasswordChangePassword',
  denied: ERR_DENIED,
  not_member: 'srv.accounts.accountDoesNotBelongWorkspace',
  target_admin: 'srv.accounts.onlyPlatformAdminCanReset',
  platform_only: 'srv.accounts.onlyPlatformAdminCanReset2',
}
/** 표의 값을 문구로 — 사전 키는 사전에서, ERR_DENIED(가드 결과와 같은 문구)는 그대로 */
const deniedText = (t: ServerTranslate, v: ServerDictKey | typeof ERR_DENIED): string => v === ERR_DENIED ? v : t(v)
const REMOVE_DENIED: Record<Exclude<MemberRemovalVerdict, 'ok'>, ServerDictKey | typeof ERR_DENIED> = {
  self: 'srv.accounts.cannotRemoveYourselfWorkspace',
  denied: ERR_DENIED,
  not_member: 'srv.accounts.accountDoesNotBelongWorkspace',
  target_admin: 'srv.accounts.onlyPlatformAdminCanRemove',
}
const ERR_RESET = 'srv.accounts.couldNotResetPassword'
const ERR_REMOVE = 'srv.accounts.couldNotRemoveAccountWorkspace'

/**
 * 비밀번호 재설정 — 그 워크스페이스의 관리자(플랫폼 관리자 포함). 그 계정으로 로그인할 수 있게 만드는 조작이라 관문이 셋이다:
 * ① 가드 ② 순수 판정 passwordResetVerdict(대상의 **모든** 소속을 service_role 로 읽어 — 다른 워크스페이스에도 속한 계정·관리자·플랫폼 관리자는
 * 플랫폼 관리자만) ③ RPC record_password_reset 의 같은 재판정. ③ 은 누가 누구를 재설정했는지 권한 변경 이력(authz_events)에 남긴다.
 * 순서는 기록 → 변경이다: 두 저장소(Postgres·GoTrue)라 한 트랜잭션이 될 수 없고, 기록 없는 재설정보다 재설정 없는 기록이 낫다
 * (변경이 실패하면 그 사실을 로그에 남긴다 — 이력 행은 지울 수 없다).
 * 조회 실패는 거부다 — '관리자가 아니다'·'다른 소속 없음'으로 폴백하면 경계가 그 순간 사라진다.
 *
 * 대상의 기존 세션: 이 액션은 따로 끊는 호출을 하지 않는다. 설치된 auth-js(2.108)의 admin.signOut(jwt, scope) 은 **대상 본인의 access token** 을 받는
 * 시그니처뿐이고(관리자가 가질 수 없다), 사용자 id 로 세션을 지우는 admin API 는 없다. 새 비밀번호로 대신 로그인해 토큰을 얻는 길은 대상의
 * 마지막 로그인 시각(사용 현황이 읽는다)을 관리자의 조작으로 덮어써 택하지 않았다. 대신 인증 서버가 한다 — GoTrue 의 관리자 비밀번호 변경
 * (PUT /admin/users/:id)은 같은 트랜잭션에서 그 사용자의 세션·갱신 토큰을 모두 지운다(supabase/auth internal/models/user.go 의 UpdatePassword(tx, nil) →
 * Logout). 즉 updateUserById 의 성공이 곧 전체 세션 무효화이고, 실패하면 비밀번호도 그대로다(따로 알릴 "절반 성공"이 없다).
 * 한계 둘: ① 이 보장은 인증 서버 버전에 기댄다(앱이 확인할 수단이 없다 — 세션 표는 PostgREST 에 노출되지 않는다). 배포 점검에서 한 번 눈으로 확인한다
 * ② 지워지는 것은 갱신 토큰이다. 이미 발급된 access token 은 미들웨어·가드가 서명만 로컬 검증(getClaims·JWKS)하므로 만료(jwt_expiry — 기본 1시간)
 * 전까지 통과한다(docs/runbook-selfhost.md '비밀번호 재설정 뒤의 세션').
 */
export async function resetPassword(workspaceId: string, userId: string, password: string): Promise<AccountActionResult> {
  const t = await serverTranslator()
  if (!isWorkspaceIdInput(workspaceId)) return { ok: false, error: ERR_WORKSPACE_REQUIRED }
  const g = await requireWorkspaceAdmin(workspaceId)
  if (!g.ok) return { ok: false, error: g.error }
  if (typeof userId !== 'string' || !UUID_RE.test(userId)) return { ok: false, error: ERR_MISSING }
  if (!isValidPassword(password)) return { ok: false, error: t('err.passwordMustLeast8Characters') }
  const admin = createAdminClient()
  let target
  try {
    target = (await loadAccountTargets(admin, [userId])).get(userId)
  } catch (e) {
    console.error('[resetPassword] 대상 등급 조회 실패:', e instanceof Error ? e.message : String(e))
    return { ok: false, error: ERR_LOOKUP }
  }
  if (!target) return { ok: false, error: ERR_LOOKUP }
  const verdict = passwordResetVerdict(g.actor, workspaceId, target)
  if (verdict !== 'ok') return { ok: false, error: deniedText(t, RESET_DENIED[verdict]) }

  const { data, error: recErr } = await admin.rpc('record_password_reset', {
    p_actor: g.actor.userId, p_workspace_id: workspaceId, p_target: userId, p_command_id: newAuthzCommandId(),
  })
  if (recErr) {
    const denied = authzCommandError(recErr.message)
    if (denied) return { ok: false, error: denied }
    if (recErr.message.includes('PASSWORD_RESET_TARGET_NOT_FOUND')) return { ok: false, error: ERR_MISSING }
    console.error(`[resetPassword user=${userId}] 기록 실패:`, recErr.message)
    return { ok: false, error: t(ERR_RESET) }
  }
  if (!parseAuthzResult(data)) {
    console.error(`[resetPassword user=${userId}] RPC 결과를 읽지 못했다:`, data)
    return { ok: false, error: t(ERR_RESET) }
  }
  const { error } = await admin.auth.admin.updateUserById(userId, { password })
  if (error) {
    // 이력에는 재설정이 남았는데 비밀번호는 그대로다 — 다시 시도하면 기록이 한 줄 더 생긴다. GoTrue 원문은 화면에 내지 않는다
    console.error(`[resetPassword user=${userId}] 기록은 남겼으나 비밀번호 변경 실패:`, error.message)
    return { ok: false, error: t(ERR_RESET) }
  }
  return { ok: true }
}

export interface MemberRemovalPreview {
  /** 권한(관리자·멤버)이 회수될 프로젝트 수 — 명단 행은 남고 조회 전용이 된다 */
  projects: number
  /** 회수될 수락 전 초대 수 */
  invites: number
  /** 닫힐 에이전트 토큰 수 */
  tokens: number
}

/** 그 워크스페이스에서 이 계정에 걸린 것 — 인물 id 들과 초대가 나갔을 주소들. 미리보기 전용(제거 RPC 는 같은 범위를 SQL 로 다시 잰다). */
async function removalScope(admin: AdminClient, workspaceId: string, userId: string): Promise<{ personIds: string[]; emails: string[] }> {
  const [people, profile] = await Promise.all([
    admin.from('people').select('id, email').eq('workspace_id', workspaceId).eq('user_id', userId),
    admin.from('profiles').select('email').eq('user_id', userId).maybeSingle(),
  ])
  if (people.error || !people.data) throw new Error(`인물 조회 실패: ${people.error?.message ?? 'unknown'}`)
  if (profile.error) throw new Error(`프로필 조회 실패: ${profile.error.message}`)
  const rows = people.data as Array<{ id: string; email: string | null }>
  const emails = new Set<string>()
  for (const r of rows) if (r.email) emails.add(r.email)
  const own = (profile.data as { email: string | null } | null)?.email
  if (own) emails.add(own.trim().toLowerCase())
  return { personIds: rows.map(r => r.id), emails: [...emails] }
}

/** 판정에 쓸 대상의 그 워크스페이스 등급. 조회 실패는 throw(호출부가 중단한다). */
async function targetWorkspaceRole(admin: AdminClient, workspaceId: string, userId: string): Promise<WorkspaceRole | null> {
  const { data, error } = await admin.from('workspace_members').select('role')
    .eq('workspace_id', workspaceId).eq('user_id', userId).maybeSingle()
  if (error) throw new Error(`소속 조회 실패: ${error.message}`)
  return (data as { role: WorkspaceRole } | null)?.role ?? null
}

/**
 * "워크스페이스에서 제거"의 영향 미리보기 — 확인 창이 보여 준다. 제거와 같은 가드·같은 판정을 거친다(뺄 수 없는 대상의 수치를 내지 않는다).
 * 세는 범위는 그 워크스페이스뿐이다. 조회 실패를 0건으로 돌려주지 않는다 — "영향 없음"으로 읽혀 확인을 누르게 된다.
 */
export async function previewWorkspaceMemberRemoval(
  workspaceId: string, userId: string,
): Promise<{ ok: true; preview: MemberRemovalPreview } | { ok: false; error: string }> {
  const t = await serverTranslator()
  if (!isWorkspaceIdInput(workspaceId)) return { ok: false, error: ERR_WORKSPACE_REQUIRED }
  const g = await requireWorkspaceAdmin(workspaceId)
  if (!g.ok) return { ok: false, error: g.error }
  if (typeof userId !== 'string' || !UUID_RE.test(userId)) return { ok: false, error: ERR_MISSING }
  const admin = createAdminClient()
  try {
    const verdict = memberRemovalVerdict(g.actor, workspaceId, { userId, workspaceRole: await targetWorkspaceRole(admin, workspaceId, userId) })
    if (verdict !== 'ok') return { ok: false, error: deniedText(t, REMOVE_DENIED[verdict]) }
    const scope = await removalScope(admin, workspaceId, userId)
    const [roster, invites, tokens] = await Promise.all([
      scope.personIds.length === 0 ? { count: 0, error: null }
        : admin.from('project_members').select('id', { count: 'exact', head: true })
          .in('person_id', scope.personIds).not('access_role', 'is', null),
      scope.emails.length === 0 ? { count: 0, error: null }
        : admin.from('project_invites').select('id', { count: 'exact', head: true })
          .eq('workspace_id', workspaceId).in('email', scope.emails).is('redeemed_at', null).is('revoked_at', null),
      admin.from('integration_credentials').select('id', { count: 'exact', head: true })
        .eq('workspace_id', workspaceId).eq('owner_user_id', userId).is('revoked_at', null),
    ])
    const bad = [roster, invites, tokens].find(r => r.error || typeof r.count !== 'number')
    if (bad) throw new Error(`영향 범위 조회 실패: ${bad.error?.message ?? '행 수 없음'}`)
    return { ok: true, preview: { projects: roster.count!, invites: invites.count!, tokens: tokens.count! } }
  } catch (e) {
    console.error(`[previewWorkspaceMemberRemoval user=${userId}]`, e instanceof Error ? e.message : String(e))
    return { ok: false, error: ERR_LOOKUP }
  }
}

/**
 * 워크스페이스에서 멤버 제거 — 그 워크스페이스의 관리자(플랫폼 관리자 포함). 소속 행 삭제 + 그 워크스페이스 명단 권한 회수(명단 행·담당·이력은 남는다)
 * + 수락 전 초대 회수 + 그 사람 소유 에이전트 토큰 닫기를 RPC remove_workspace_member(0053)가 한 트랜잭션으로 한다. RPC 가 등급을 다시 판정한다.
 * 계정 자체(로그인·프로필)와 다른 워크스페이스의 소속은 건드리지 않는다. 마지막 관리자는 DB 트리거가 거부한다(앱이 먼저 세지 않는다).
 * 선행 조회(대상 등급)가 실패하면 중단한다.
 */
export async function removeWorkspaceMember(
  workspaceId: string, userId: string,
): Promise<AccountActionResult & { removed?: MemberRemovalPreview }> {
  const t = await serverTranslator()
  if (!isWorkspaceIdInput(workspaceId)) return { ok: false, error: ERR_WORKSPACE_REQUIRED }
  const g = await requireWorkspaceAdmin(workspaceId)
  if (!g.ok) return { ok: false, error: g.error }
  if (typeof userId !== 'string' || !UUID_RE.test(userId)) return { ok: false, error: ERR_MISSING }
  const admin = createAdminClient()
  let verdict: MemberRemovalVerdict
  try {
    verdict = memberRemovalVerdict(g.actor, workspaceId, { userId, workspaceRole: await targetWorkspaceRole(admin, workspaceId, userId) })
  } catch (e) {
    console.error(`[removeWorkspaceMember user=${userId}]`, e instanceof Error ? e.message : String(e))
    return { ok: false, error: ERR_LOOKUP }
  }
  if (verdict !== 'ok') return { ok: false, error: deniedText(t, REMOVE_DENIED[verdict]) }

  const { data, error } = await admin.rpc('remove_workspace_member', {
    p_actor: g.actor.userId, p_workspace_id: workspaceId, p_target: userId, p_command_id: newAuthzCommandId(),
  })
  if (error) {
    if (error.message.includes('WORKSPACE_LAST_ADMIN')) {
      return { ok: false, error: t('srv.accounts.lastAdminWorkspaceCannotRemoved') }
    }
    if (error.message.includes('WORKSPACE_MEMBER_SELF_REMOVE')) return { ok: false, error: deniedText(t, REMOVE_DENIED.self) }
    if (error.message.includes('WORKSPACE_MEMBER_ADMIN_FORBIDDEN')) return { ok: false, error: deniedText(t, REMOVE_DENIED.target_admin) }
    const denied = authzCommandError(error.message)
    if (denied) return { ok: false, error: denied }
    console.error(`[removeWorkspaceMember user=${userId}] 제거 실패:`, error.message)
    return { ok: false, error: t(ERR_REMOVE) }
  }
  const result = parseAuthzResult(data)
  if (!result) {
    console.error(`[removeWorkspaceMember user=${userId}] RPC 결과를 읽지 못했다:`, data)
    return { ok: false, error: t(ERR_REMOVE) }
  }
  // 0행 = 그 사이 이미 빠졌다. 조용한 no-op 을 성공으로 보고하지 않는다
  if (result.matched === 0) return { ok: false, error: deniedText(t, REMOVE_DENIED.not_member) }
  revalidatePath('/(app)/w/[slug]/admin/accounts', 'page')
  const n = (k: string) => { const v = (data as Record<string, unknown>)[k]; return typeof v === 'number' ? v : 0 }
  return { ok: true, removed: { projects: n('revoked_projects'), invites: n('revoked_invites'), tokens: n('revoked_credentials') } }
}

/**
 * 플랫폼 관리자(슈퍼유저) 지정·해제. 마지막 한 명은 해제하지 못한다 — 판정은 DB 트리거(platform_admins_keep_last, 0011)가
 * advisory 잠금 아래에서 한다. 앱이 먼저 세면 두 슈퍼유저가 서로를 동시에 해제할 때 둘 다 통과한다(setWorkspaceRole 관례).
 */
export async function setPlatformAdmin(userId: string, value: boolean): Promise<AccountActionResult> {
  const t = await serverTranslator()
  const g = await requireSuperuser()
  if (!g.ok) return { ok: false, error: g.error }
  // 본인 해제는 다른 슈퍼유저가 한다 — 한 번의 클릭으로 자기 관리 화면에서 잠기는 사고를 막는다(마지막 한 명 검사와 별개).
  if (!value && userId === g.actor.userId) return { ok: false, error: t(ERR_SELF_PLATFORM) }
  if (typeof value !== 'boolean') return { ok: false, error: t('srv.accounts.assignmentValueNotValid') }
  const admin = createAdminClient()
  // 실패 로그의 머리 — 어느 계정의 실패인지. userId 는 액션 인자라 형식이 보장되지 않는다: UUID 꼴일 때만 찍는다.
  const head = `[setPlatformAdmin user=${UUID_RE.test(userId) ? userId : '(id 아님)'}]`

  // 지정·해제 모두 RPC 한 번 — 행위자·명령 id 가 권한 변경 이력(authz_events)에 남는다. 마지막 한 명 보호는 그 안의 트리거가 한다.
  const { data, error } = await admin.rpc('set_platform_admin', {
    p_actor: g.actor.userId, p_target: userId, p_grant: value, p_command_id: newAuthzCommandId(),
  })
  if (error) {
    if (error.message.includes('PLATFORM_LAST_ADMIN')) {
      return { ok: false, error: t('srv.accounts.lastSuperuser') }
    }
    const denied = authzCommandError(error.message)
    if (denied) return { ok: false, error: denied }
    console.error(`${head} ${value ? '지정' : '해제'} 실패:`, error.message)
    return { ok: false, error: value ? t('srv.accounts.couldNotAssignSuperuserRole') : t('srv.accounts.couldNotRemoveSuperuserRole') }
  }
  const result = parseAuthzResult(data)
  if (!result) {
    console.error(`${head} RPC 결과를 읽지 못했다:`, data)
    return { ok: false, error: value ? t('srv.accounts.couldNotAssignSuperuserRole') : t('srv.accounts.couldNotRemoveSuperuserRole') }
  }
  // 해제의 0행 = 이미 슈퍼유저가 아니다. 조용한 no-op 을 성공으로 보고하지 않는다. (지정의 0행은 이미 지정된 것 — 멱등)
  if (!value && result.matched === 0) return { ok: false, error: t('srv.accounts.accountNotSuperuser') }
  revalidatePath('/(app)/w/[slug]/admin/accounts', 'page')
  revalidatePath('/admin/platform-admins')
  return { ok: true }
}

/**
 * 워크스페이스 등급 변경. 그 워크스페이스의 관리자(SP2 §4.1). 마지막 관리자의 강등은
 * 트리거(workspace_members_keep_last_admin)가 거부한다 — 앱이 먼저 세지 않는다(경합에 안전한 쪽이 DB).
 */
export async function setWorkspaceRole(
  workspaceId: string, userId: string, role: WorkspaceRole,
): Promise<AccountActionResult> {
  const t = await serverTranslator()
  if (!isWorkspaceIdInput(workspaceId)) return { ok: false, error: ERR_WORKSPACE_REQUIRED }
  const g = await requireWorkspaceAdmin(workspaceId)
  if (!g.ok) return { ok: false, error: g.error }
  if (!isWorkspaceRole(role)) return { ok: false, error: t(ERR_WS_ROLE) }
  const { data, error } = await createAdminClient().rpc('set_workspace_role', {
    p_actor: g.actor.userId, p_workspace_id: workspaceId, p_target: userId, p_role: role, p_command_id: newAuthzCommandId(),
  })
  if (error) {
    if (error.message.includes('WORKSPACE_LAST_ADMIN')) {
      return { ok: false, error: t('srv.accounts.lastAdminWorkspaceCannotDemoted') }
    }
    const denied = authzCommandError(error.message)
    if (denied) return { ok: false, error: denied }
    console.error('[setWorkspaceRole] 변경 실패:', error.message)
    return { ok: false, error: t('srv.accounts.couldNotChangeWorkspaceRole') }
  }
  const result = parseAuthzResult(data)
  if (!result) {
    console.error('[setWorkspaceRole] RPC 결과를 읽지 못했다:', data)
    return { ok: false, error: t('srv.accounts.couldNotChangeWorkspaceRole') }
  }
  // 0행 = 소속 아님. 조용한 no-op 을 성공으로 보고하지 않는다.
  if (result.matched === 0) return { ok: false, error: t('srv.accounts.accountDoesNotBelongWorkspace') }
  revalidatePath('/(app)/w/[slug]/admin/accounts', 'page')
  return { ok: true }
}

/**
 * 계정 목록. **권한 거부·조회 실패를 빈 배열로 돌려주지 않는다** — 이 화면은 그 자체가 권한 정보라
 * '계정 0개'·'관리자 0명'이 곧 오정보가 되고, 관리자가 그걸 근거로 권한을 다시 부여하는 쓰기까지 유발한다.
 * 기준은 워크스페이스다(그 워크스페이스의 관리자). projectId 는 선택 — 있으면 그 프로젝트의 명단 권한 열을 채우고 명단 계정도 보이며,
 * 그 프로젝트가 이 워크스페이스의 것이 아니면 404 로 숨긴다(W11). 없으면 명단을 읽지 않고 accessRole 은 모두 null(프로젝트 없는 워크스페이스).
 */
export async function listAccounts(
  input: { workspaceId: string; projectId?: string | null },
): Promise<{ ok: true; rows: AccountRow[]; workspaceId: string } | { ok: false; error: string }> {
  const t = await serverTranslator()
  const workspaceId = input?.workspaceId
  const projectId = input?.projectId ?? null
  const deny = (error: string) => {
    console.error('[listAccounts] 게이트 거부:', error, 'workspaceId=', workspaceId, 'projectId=', projectId)
    return { ok: false as const, error }
  }
  if (!isWorkspaceIdInput(workspaceId)) return deny(ERR_WORKSPACE_REQUIRED)
  if (projectId !== null && typeof projectId !== 'string') return deny(ERR_MISSING)
  const g = await requireWorkspaceAdmin(workspaceId)
  if (!g.ok) return deny(g.error)
  if (projectId !== null && !projectInWorkspace(g.actor, projectId, workspaceId)) return deny(ERR_MISSING)
  const admin = createAdminClient()
  const fail = (what: string, message: string | undefined) => {
    console.error(`[listAccounts] ${what} 조회 실패:`, message ?? 'unknown')
    return { ok: false as const, error: t(ERR_LIST) }
  }

  let profiles
  try {
    profiles = await listProfiles(admin)
  } catch (e) {
    return fail('프로필', e instanceof Error ? e.message : String(e))
  }
  const [platform, wsMembers, roster] = await Promise.all([
    admin.from('platform_admins').select('user_id'),
    admin.from('workspace_members').select('user_id, role').eq('workspace_id', workspaceId),
    // 프로젝트가 없으면 명단을 읽지 않는다 — 권한 열이 없는 화면이다
    projectId
      ? admin.from('project_members').select('access_role, active, people!inner(user_id, active)').eq('project_id', projectId)
      : Promise.resolve({ data: [] as unknown[], error: null }),
  ])
  if (platform.error || !platform.data) return fail('플랫폼 관리자', platform.error?.message)
  if (wsMembers.error || !wsMembers.data) return fail('워크스페이스 소속', wsMembers.error?.message)
  if (roster.error || !roster.data) return fail('명단 권한', roster.error?.message)

  const platformIds = new Set((platform.data as Array<{ user_id: string }>).map(r => r.user_id))
  const wsRoleBy = new Map((wsMembers.data as Array<{ user_id: string; role: WorkspaceRole }>).map(r => [r.user_id, r.role]))
  // 권한은 buildActor 와 같은 기준 — 명단 행·인물 둘 다 활성일 때만 유효하다.
  const accessBy = new Map<string, AccessRole>()
  const rosterIds = new Set<string>()   // 권한 칸이 빈 활성 명단 행도 센다 — 읽기 범위의 근거(명단 행)
  for (const r of roster.data as unknown as Array<{
    access_role: AccessRole | null; active: boolean
    people: { user_id: string | null; active: boolean } | Array<{ user_id: string | null; active: boolean }>
  }>) {
    const pe = Array.isArray(r.people) ? r.people[0] : r.people
    if (!pe?.user_id || !r.active || !pe.active) continue
    rosterIds.add(pe.user_id)
    if (r.access_role) accessBy.set(pe.user_id, r.access_role)
  }

  // profiles 는 플랫폼 전체다. 그 워크스페이스 소속·이 프로젝트 명단 계정만 보인다 — 다른 워크스페이스 사람의 이메일이 새지 않게(SP2 격리).
  // 플랫폼 관리자도 같다: 이 목록은 /w/<slug>/admin/accounts(그 워크스페이스 화면)의 것이다(SP3b D21·D22, U2a-4 리뷰 T4).
  const visible = profiles.filter(p => wsRoleBy.has(p.userId) || accessBy.has(p.userId))
  // 행별 조작 판정의 입력 — 보이는 계정들의 모든 소속(다른 워크스페이스 포함). 판정 결과만 행에 싣는다(소속 자체는 내리지 않는다).
  let targets
  try {
    targets = await loadAccountTargets(admin, visible.map(p => p.userId))
  } catch (e) {
    return fail('계정 등급', e instanceof Error ? e.message : String(e))
  }
  const rows = visible
    .map<AccountRow>(p => ({
      id: p.userId,
      email: p.email,
      name: p.displayName,
      workspaceRole: wsRoleBy.get(p.userId) ?? null,
      // 플랫폼 관리자 여부는 플랫폼 관리자에게만 낸다 — 워크스페이스 관리자가 이 액션을 직접 불러도 행별 플래그를 받지 않는다(U2a-5 S4)
      isPlatformAdmin: g.actor.isSuperuser && platformIds.has(p.userId),
      accessRole: accessBy.get(p.userId) ?? null,
      onRoster: rosterIds.has(p.userId),
      createdAt: p.createdAt,
      passwordReset: passwordResetVerdict(g.actor, workspaceId, targets.get(p.userId)!),
      removal: memberRemovalVerdict(g.actor, workspaceId, { userId: p.userId, workspaceRole: wsRoleBy.get(p.userId) ?? null }),
    }))
    // 계정 표에 '이름' 열이 있으므로 이름 가나다순으로 보여준다. 같은 이름 안에서는 이메일순.
    .sort((a, b) => compareKoreanName(a.name, b.name) || a.email.localeCompare(b.email))
  return { ok: true, rows, workspaceId }
}
