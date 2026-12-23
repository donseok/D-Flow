// 권한 판정의 순수 계층 — IO·부수효과 없음. 정본: generic-platform-design §2.4.2~2.4.3.
// 서버 액션과 UI 어포던스가 같은 규칙을 쓰도록 공유한다.
export type ProjectRole = 'admin' | 'member'
export type WorkspaceRole = 'admin' | 'member'
export type EffectiveRole = 'superuser' | 'admin' | 'member' | 'viewer'
/** project_members.access_role 값 — 호출부는 역할 문자열을 직접 적지 않고 이 상수로 비교한다. */
export const ACCESS_ROLE = { admin: 'admin', member: 'member' } as const
/** workspace_members.role 값. */
export const WORKSPACE_ROLE = { admin: 'admin', member: 'member' } as const

/** workspace_members.role 원시값(행 단위, Actor 없이 읽은 값)이 관리자인가 — 역할 문자열 비교는 이 파일에만 둔다. */
export function isWorkspaceAdminRole(role: string | null | undefined): boolean {
  return role === 'admin'
}
/**
 * 요청한 권한이 관리자 슬롯인가 — 부여·초대 액션이 가드(슈퍼유저 vs 프로젝트 관리자)를 고를 때 쓴다(SP2 에서 워크스페이스 관리자).
 * 서버 액션 입력이라 타입을 믿지 않는다 — 'admin' 문자열 그대로일 때만 참.
 */
export function isAdminAccessRole(v: unknown): v is 'admin' {
  return v === 'admin'
}
/** 워크스페이스 역할 표시 라벨. */
export const WORKSPACE_ROLE_LABEL: Record<WorkspaceRole, string> = { admin: '관리자', member: '멤버' }
/** 화면용 사전 키 — 화면은 `t(WORKSPACE_ROLE_LABEL_KEY[role])` 로 그린다. ko 문구는 위 표와 같다 */
export const WORKSPACE_ROLE_LABEL_KEY = { admin: 'wsAccounts.role.admin', member: 'wsAccounts.role.member' } as const satisfies Record<WorkspaceRole, string>

/** 로그인 사용자의 권한 스냅샷. buildActor() 가 4축(플랫폼 관리자·워크스페이스·프로젝트·명단)으로 조립한다. */
export interface Actor {
  userId: string
  /** platform_admins 행 존재. 이름은 플랫폼 관리자 가드와 SQL is_superuser() 의 짝이라 유지. */
  isSuperuser: boolean
  /** workspaceId → role. 없는 키 = 소속 아님. */
  workspaceRoles: ReadonlyMap<string, WorkspaceRole>
  /**
   * projectId → workspaceId. **내가 읽을 수 있는 프로젝트만** 싣는다(canReadProjectBy — 플랫폼 관리자·워크스페이스 관리자·명단 행·워크스페이스 공개).
   * 없는 키 = 타 워크스페이스·미존재·**명단 밖 프로젝트** — 셋 다 이 사람에게는 "없는 것"이고 roleIn 이 null(가드 404)로 닫는다.
   * 예전에는 내 워크스페이스의 프로젝트 전부였다(2026-12-23 까지 — 워크스페이스 소속만으로 모든 프로젝트를 읽었다).
   */
  projectWorkspace: ReadonlyMap<string, string>
  /** projectId → access_role. active 명단 행 중 non-null 만. */
  projectRoles: ReadonlyMap<string, ProjectRole>
  /** projectId → 내 project_members.id. active 명단 행 전부(권한 칸이 빈 조회 전용 행 포함) — 읽기 범위의 근거다. */
  memberIds: ReadonlyMap<string, string>
  /** projectId → 내 팀 전부(project_member_teams). 대표 팀이 첫 원소.
   *  teamNames 는 teamCodes 와 같은 순서의 팀 이름 — 표시 전용이다(계정 메뉴의 소속). 판정·대조에는 쓰지 않는다. 없으면 code 로 보인다. */
  rosterTeams: ReadonlyMap<string, { teamIds: readonly string[]; teamCodes: readonly string[]; teamNames?: readonly string[] }>
  /**
   * 플랫폼 관리자의 "있는(보관 아닌) 워크스페이스" 전부 — buildActor 가 플랫폼 관리자에게만 싣는다(워크스페이스 보관, 0056).
   * 플랫폼 관리자는 소속 맵과 무관하게 통과하므로, 이 집합이 있으면 그 밖의 워크스페이스와 projectWorkspace 에 없는 프로젝트를 "없음"으로 판정한다
   * (보관된 워크스페이스는 플랫폼 관리자에게도 404 — 들어가 읽는 길은 복원이다). 없으면(화면용 복원 actorFromView·테스트 대역) 예전처럼 전부 통과다.
   */
  liveWorkspaceIds?: ReadonlySet<string>
}
/** 플랫폼 관리자에게 그 워크스페이스가 "없는 것"인가 — liveWorkspaceIds 를 실은 스냅샷에서만 판정한다 */
function goneForSuperuser(actor: Actor, workspaceId: string): boolean {
  return actor.liveWorkspaceIds !== undefined && !actor.liveWorkspaceIds.has(workspaceId)
}

/**
 * 프로젝트 읽기 범위의 한 판정식 — buildActor(Actor.projectWorkspace 를 채울 때)와 canSeeProject 가 같이 쓴다.
 * SQL 쪽 짝은 can_read_project·accessible_project_ids(*_project_read_scope)다 — 규칙을 바꾸면 둘 다 바꾼다(tests/rls 의 패리티 표가 대조한다).
 * 읽는 사람: 플랫폼 관리자 · 그 워크스페이스의 관리자 · 그 프로젝트 명단에 활성 행이 있는 계정(권한 칸이 비어도 — "조회 전용"은 읽는 등급이다) ·
 * 프로젝트가 워크스페이스 공개(is_private === false)일 때의 그 워크스페이스 멤버.
 * isPrivate 는 정확히 false 일 때만 공개다 — 열을 못 읽었거나(null·undefined) 값이 이상하면 비공개로 본다(fail-closed).
 * 워크스페이스 소속(wsRole)이 없으면 명단 행이 남아 있어도 읽지 못한다(소속을 잃은 뒤 남은 명단 행 — SQL 의 is_ws_member 와 같은 선).
 */
export function canReadProjectBy(r: { isSuperuser: boolean; wsRole: WorkspaceRole | null | undefined; onRoster: boolean; isPrivate: boolean | null | undefined }): boolean {
  if (r.isSuperuser) return true
  if (!r.wsRole) return false
  return r.wsRole === 'admin' || r.onRoster || r.isPrivate === false
}

/** 워크스페이스 관리자 승계와 명단 역할을 한 판정자로 계산한다(D37). */
export function inheritedProjectRole(wsRole: WorkspaceRole | null, accessRole: ProjectRole | null): 'admin' | 'member' | 'viewer' {
  return wsRole === 'admin' ? 'admin' : accessRole ?? 'viewer'
}
export type EffectiveRoleView = { kind: 'role'; role: 'admin' | 'member' | 'viewer'; inherited: boolean } | { kind: 'external' } | { kind: 'unknown' }
/** 표시용 판정. 조회 실패는 명단 역할로 대체하지 않고 확인 불가로 표시한다. */
export function effectiveRoleOfRow(row: { kind: 'account' | 'external'; userId: string | null; accessRole: ProjectRole | null }, wsRoles: ReadonlyMap<string, WorkspaceRole> | null): EffectiveRoleView {
  if (row.kind === 'external' || !row.userId) return { kind: 'external' }
  if (!wsRoles) return { kind: 'unknown' }
  const role = inheritedProjectRole(wsRoles.get(row.userId) ?? null, row.accessRole)
  return { kind: 'role', role, inherited: role === 'admin' && row.accessRole !== 'admin' }
}

/**
 * 이 사용자가 이 프로젝트에서 갖는 유효 역할.
 *
 * null 은 '판정 대상이 없음'이다 — 비로그인, 또는 내가 읽을 수 없는 프로젝트(타 워크스페이스·미존재·명단 밖 — Actor.projectWorkspace 에 없다).
 * 가드는 후자를 ERR_MISSING(404)으로 돌려 존재를 숨긴다.
 * 'viewer' 는 읽을 수는 있지만 쓰는 권한이 없는 사람이다 — 권한 칸이 빈 명단 행, 또는 워크스페이스 공개 프로젝트를 보는 워크스페이스 멤버.
 * projectId 가 null 인 경우(프로젝트 미지정 회의록 등)는 슈퍼유저 외 전원을 viewer 로 본다 — fail-closed.
 * 호출부는 이 경우 '작성자 본인' 같은 별도 조건과 OR 로 결합해야 한다.
 */
export function roleIn(actor: Actor | null, projectId: string | null): EffectiveRole | null {
  if (!actor) return null                                        // ① 비로그인
  if (actor.isSuperuser) {                                       // ② 플랫폼 관리자(pid null 포함)
    // 보관된 워크스페이스의 프로젝트(와 없는 프로젝트)는 플랫폼 관리자에게도 없음이다 — buildActor 는 있는 프로젝트 전부를 싣는다(isHiddenProject 와 같은 근거)
    if (projectId && actor.liveWorkspaceIds !== undefined && !actor.projectWorkspace.has(projectId)) return null
    return 'superuser'
  }
  if (!projectId) return 'viewer'                                // ③ 미지정 — fail-closed
  const wid = actor.projectWorkspace.get(projectId)
  if (!wid) return null                                          // ④ 타 워크스페이스·미존재·명단 밖 — 존재 은닉
  return inheritedProjectRole(actor.workspaceRoles.get(wid) ?? null, actor.projectRoles.get(projectId) ?? null) // ⑤⑥ 승계 → 명단
}
declare const HIDDEN_PROJECT_IDS: unique symbol
/**
 * 명단 밖 비공개 프로젝트 id 집합 — 만드는 곳은 getHiddenProjectIds(src/lib/authz/visibility.ts) 하나다(HH2). 브랜드라 `new Set()`·임의 집합을
 * isHiddenProject 의 셋째 인자로 넘기면 typecheck 가 실패한다 — 병합 때 두 인자 호출을 빈 집합으로 메우면 명단 밖 비공개가 조용히 열리기 때문이다.
 * 테스트는 tests/fixtures/actor.ts 의 hiddenIds() 로 만든다. tests/invariants/hidden-project-ids-brand.test.ts 가 고정한다.
 */
export type HiddenProjectIds = ReadonlySet<string> & { readonly [HIDDEN_PROJECT_IDS]: true }
/**
 * 프로젝트 화면 숨김의 한 판정자(UI-2b 최종 리뷰 GG1) — 레이아웃·페이지 재판정·`/api/shell` 프로젝트 배지·전환 대상·최근 방문·루트 시작
 * 화면이 모두 이것으로 가른다. 숨김 = ① 타 워크스페이스·미존재(roleIn null), 플랫폼 관리자는 없는 pid ② 명단 밖 비공개 — 셋째 인자
 * `hiddenPrivate` 는 getHiddenProjectIds()(비공개 ∧ canSeeProject 거짓, 회의록·위키·AI·포털 목록과 같은 정본)의 결과다. 필수 인자이고
 * 브랜드 타입(HiddenProjectIds)이라 비공개 축을 빠뜨린 호출도, 다른 출처의 집합(빈 집합 포함)을 넘긴 호출도 컴파일되지 않는다(HH2).
 * '명단 밖'의 경계는 명단 행이다(memberIds) — 권한 칸(access_role)이 비어도 명단에 활성 행이 있으면 보인다(canSeeProject 와 같은 축).
 * 2026-12-23 까지는 경계가 access_role 이었다(HH5) — 운영에 권한 칸이 빈 명단 행만으로 꾸린 프로젝트가 있어 그 규칙으로는 기본 비공개를 쓸 수 없었다.
 * Actor.projectWorkspace 가 읽을 수 있는 프로젝트만 싣게 된 뒤로는 roleIn 이 null 인 것만으로도 숨김이 판정된다 — hiddenPrivate 는 그 위의 겹이다.
 * 그 집합을 못 읽었으면(던짐) 호출부가 404 로 위장하지 않고 자기 실패 관례로 돌린다.
 * roleIn 은 플랫폼 관리자에게 pid 가 무엇이든 'superuser' 라 그것만으로는 미존재를 가리지 못한다.
 * buildActor 는 플랫폼 관리자에게 전 프로젝트를 싣으므로 projectWorkspace 에 없으면 미존재다.
 */
export function isHiddenProject(actor: Actor | null, projectId: string, hiddenPrivate: HiddenProjectIds): boolean {
  if (!actor) return true
  if (hiddenPrivate.has(projectId)) return true
  if (actor.isSuperuser) return !actor.projectWorkspace.has(projectId)
  return roleIn(actor, projectId) === null
}
export function workspaceRoleIn(actor: Actor | null, workspaceId: string): 'superuser' | WorkspaceRole | null {
  if (!actor) return null
  if (actor.isSuperuser) return goneForSuperuser(actor, workspaceId) ? null : 'superuser'   // 보관·미존재는 플랫폼 관리자에게도 없음
  return actor.workspaceRoles.get(workspaceId) ?? null
}
export function isWorkspaceAdmin(actor: Actor | null, workspaceId: string | null | undefined): boolean {
  if (!workspaceId) return Boolean(actor?.isSuperuser)
  const r = workspaceRoleIn(actor, workspaceId)
  return r === 'superuser' || r === 'admin'
}
export type WorkspaceGuardVerdict = 'ok' | 'missing' | 'denied'
/** 워크스페이스 관리 가드의 순수 판정. 소속이 없거나 id 가 없으면 'missing'(존재 은닉 — 404), 멤버면 'denied'(403). */
export function workspaceAdminVerdict(actor: Actor, workspaceId: string | null): WorkspaceGuardVerdict {
  if (actor.isSuperuser) return workspaceId && goneForSuperuser(actor, workspaceId) ? 'missing' : 'ok'   // 보관된 워크스페이스는 404(존재 은닉)
  if (!workspaceId) return 'missing'
  const r = actor.workspaceRoles.get(workspaceId)
  if (r === undefined) return 'missing'
  return r === 'admin' ? 'ok' : 'denied'
}
/**
 * 계정 조작(비밀번호 재설정·워크스페이스에서 제거)의 대상 — 판정에 필요한 축만. 호출부(src/lib/authz/accountsAccess.ts)가 service_role 로 읽어 채운다.
 * workspaceRoles 는 대상의 **모든** 워크스페이스 소속이다(행위자가 보지 못하는 워크스페이스 포함) — 그래서 판정 결과만 화면에 내리고 이 값은 내리지 않는다.
 */
export interface AccountTarget {
  userId: string
  isPlatformAdmin: boolean
  workspaceRoles: ReadonlyMap<string, WorkspaceRole>
}
/**
 * 비밀번호 재설정 판정. 'ok' 밖은 전부 거부다.
 *  - self: 자기 자신 — "내 비밀번호 변경"(기존 비밀번호 재확인)으로 한다. 플랫폼 관리자도.
 *  - denied: 행위자가 그 워크스페이스의 관리자가 아니다(가드가 먼저 막는다 — 여기는 두 번째 확인).
 *  - not_member: 대상이 그 워크스페이스 소속이 아니다(명단에만 남은 계정 등).
 *  - target_admin: 대상이 그 워크스페이스의 관리자다(화면에 이미 보이는 사실).
 *  - platform_only: 대상이 플랫폼 관리자이거나, 다른 워크스페이스의 관리자이거나, 행위자가 관리자가 아닌 워크스페이스에도 속해 있다.
 *    셋을 한 사유로 묶는다 — 갈라 보이면 워크스페이스 관리자가 남의 플랫폼 등급·다른 워크스페이스 소속을 알게 된다.
 * 비밀번호 재설정은 그 계정으로 로그인할 수 있게 만드는 조작이다 — 대상이 닿는 범위가 행위자가 이미 관리하는 범위 안일 때만 연다.
 * 프로젝트 관리자(명단 admin)인 대상은 막지 않는다: 워크스페이스 관리자는 그 워크스페이스 모든 프로젝트의 관리자를 승계하므로 더 얻는 것이 없다.
 * SQL 쪽 짝은 record_password_reset(0053)이다 — 규칙을 바꾸면 둘 다.
 */
export type PasswordResetVerdict = 'ok' | 'self' | 'denied' | 'not_member' | 'target_admin' | 'platform_only'
export function passwordResetVerdict(actor: Actor, workspaceId: string, target: AccountTarget): PasswordResetVerdict {
  if (target.userId === actor.userId) return 'self'
  if (actor.isSuperuser) return 'ok'
  if (actor.workspaceRoles.get(workspaceId) !== 'admin') return 'denied'
  const here = target.workspaceRoles.get(workspaceId)
  if (here === undefined) return 'not_member'
  if (here === 'admin') return 'target_admin'
  if (target.isPlatformAdmin) return 'platform_only'
  for (const [wid, role] of target.workspaceRoles) {
    if (role === 'admin' || actor.workspaceRoles.get(wid) !== 'admin') return 'platform_only'
  }
  return 'ok'
}
/**
 * 워크스페이스에서 멤버를 빼는 판정. 'ok' 밖은 전부 거부다. 마지막 관리자 보호는 DB 트리거(workspace_members_keep_last_admin)가 한다 —
 * 앱이 먼저 세면 두 관리자가 서로를 동시에 뺄 때 둘 다 통과한다(setWorkspaceRole 관례).
 *  - self: 자기 자신(나가기는 이 길이 아니다) · denied: 행위자가 그 워크스페이스의 관리자가 아니다 · not_member: 뺄 소속이 없다
 *  - target_admin: 대상이 그 워크스페이스의 관리자이고 행위자가 플랫폼 관리자가 아니다 — 먼저 멤버로 강등한 뒤 뺀다(강등도 이력에 남는다).
 * SQL 쪽 짝은 remove_workspace_member(0053)이다.
 */
export type MemberRemovalVerdict = 'ok' | 'self' | 'denied' | 'not_member' | 'target_admin'
export function memberRemovalVerdict(
  actor: Actor, workspaceId: string, target: { userId: string; workspaceRole: WorkspaceRole | null },
): MemberRemovalVerdict {
  if (target.userId === actor.userId) return 'self'
  if (!isWorkspaceAdmin(actor, workspaceId)) return 'denied'
  if (target.workspaceRole === null) return 'not_member'
  if (target.workspaceRole === 'admin' && !actor.isSuperuser) return 'target_admin'
  return 'ok'
}
/**
 * 실제 소속(workspace_members 행이 있다) — 플랫폼 관리자 승계 없음. 본인 기록(개인 설정·방문·현재 워크스페이스 쿠키)을 쓸지 정할 때(U2b-3 보안 리뷰 AA6).
 * 범위(UI-2b 최종 보안 리뷰 P3 → GG7): 이 규칙이 닫는 것은 **워크스페이스 단위 본인 기록**뿐이다 — 현재 워크스페이스 쿠키·최근 방문·워크스페이스
 * 개인 설정(user_preferences)·알림 읽음. 프로젝트 단위 화면 상태(WBS 접힘 user_wbs_state·공지 읽음 워터마크 announcement_seen)와 사용 기록
 * (usage_events)은 보기 축을 따른다 — 플랫폼 관리자가 비소속 워크스페이스의 프로젝트를 열어 접거나 공지를 보면 그 프로젝트 키의 본인 행이 생긴다
 * (본인 행이라 누설은 없다). '비소속 보기는 아무것도 쓰지 않는다'가 아니다. 맞추려면 두 쓰기에 hasWorkspaceMembership(actor, 프로젝트의 워크스페이스).
 */
export function hasWorkspaceMembership(actor: Actor | null, workspaceId: string): boolean {
  return !!actor && actor.workspaceRoles.has(workspaceId)
}
export function isWorkspaceMember(actor: Actor | null, workspaceId: string | null | undefined): boolean {
  if (!workspaceId) return Boolean(actor?.isSuperuser)
  return workspaceRoleIn(actor, workspaceId) !== null
}
/** 관리자 이상(슈퍼유저·워크스페이스 관리자 포함). 등록·수정·삭제 전권. */
export function isProjectAdmin(actor: Actor | null, projectId: string | null): boolean {
  const r = roleIn(actor, projectId); return r === 'superuser' || r === 'admin'
}
/** 멤버 이상. 회의·회의록·주간보고·이슈·근태·첨부 쓰기의 최소 자격. */
export function isProjectMember(actor: Actor | null, projectId: string | null): boolean {
  const r = roleIn(actor, projectId); return r === 'superuser' || r === 'admin' || r === 'member'
}
/**
 * 회의록 범위의 멤버 이상 — 프로젝트가 있으면 그 프로젝트의 멤버 이상, 없으면 그 워크스페이스에 역할(hasProjectRoleInWorkspace).
 * 범위는 회의록 행의 것이다(클라이언트 입력 아님). 다른 워크스페이스에만 역할이 있으면 거짓 — 하이라이트·요약처럼 남에게도
 * 보이는 쓰기의 최소 자격이고, canEditMinute 의 전제다.
 */
export function isMinuteMember(actor: Actor | null, minute: { project_id: string | null; workspace_id: string }): boolean {
  return minute.project_id ? isProjectMember(actor, minute.project_id) : hasProjectRoleInWorkspace(actor, minute.workspace_id)
}
/**
 * 회의록 변경(본문·메타·연결·공유) 자격 — 그 회의록 범위의 멤버 이상(isMinuteMember)이면서 작성자 본인 또는 그 프로젝트의
 * 관리자 이상(워크스페이스 관리자 승계 포함). 작성자라도 조회 전용이 됐거나 그 워크스페이스를 떠났으면 고칠 수 없다.
 * 프로젝트 미지정(project_id null) 회의록은 isProjectAdmin(actor, null)=슈퍼유저만 — 의도된 fail-closed(SP1 스펙 §3.5).
 * 세션 액션(checkOwner)과 외부 API(link·POST replace)가 같은 판정을 쓴다.
 */
export function canEditMinute(
  actor: Actor | null, minute: { created_by: string | null; project_id: string | null; workspace_id: string },
): boolean {
  if (!actor || !isMinuteMember(actor, minute)) return false
  return minute.created_by === actor.userId || isProjectAdmin(actor, minute.project_id)
}
/**
 * 설정 키의 editor 등급(스펙 §3.3) — 스코프 등급(프로젝트·워크스페이스 관리자)은 설정 액션의 가드가 이미 판정했다.
 * 여기는 키 정의의 editor 가 그 스코프에 맞는지와 플랫폼 관리자 전용 키만 본다. 모르는 값·스코프에 안 맞는 값은 거부(fail-closed).
 */
export function canEditSetting(scope: 'workspace' | 'project', editor: 'platform_admin' | 'workspace_admin' | 'project_admin', actor: Actor): boolean {
  if (scope === 'project') return editor === 'project_admin'
  if (editor === 'workspace_admin') return true
  if (editor === 'platform_admin') return actor.isSuperuser
  return false
}
/**
 * 이 사람이 이 프로젝트를 보는가 — 프로젝트 행(is_private)을 손에 든 호출부(service_role 로 읽은 목록·토큰 경로)의 항목 단위 판정.
 * 규칙은 canReadProjectBy 하나다: 워크스페이스 공개면 그 워크스페이스 멤버, 아니면 플랫폼 관리자·워크스페이스 관리자·명단 행(권한 칸이 비어도).
 * DB 도 같은 규칙으로 막는다(*_project_read_scope — 예전에는 화면 숨김일 뿐 RLS 경계가 아니었다).
 * **Actor.projectWorkspace 에 없는 프로젝트는 무엇이든 보지 못한다** — buildActor 가 읽을 수 있는 프로젝트만 싣는다(타 워크스페이스·보관·명단 밖은
 * 없다). 그래서 service_role 로 워크스페이스를 좁히지 않고 읽은 행에 이 함수만 적용해도 남의 워크스페이스의 공개 프로젝트가 통과하지 않는다
 * (예전에는 is_private 가 거짓이면 Actor 와 무관하게 통과했다).
 * 행위자가 없으면(비로그인·권한 조회 열화) 워크스페이스 공개 프로젝트만 본다 — 명단을 확인할 수 없으니 비공개는 닫는다(fail-closed).
 * 그 갈래는 화면 계층(getActorForView)에만 있고 그 행은 세션(RLS)으로 읽은 것이다 — service_role 경로의 Actor 는 조립에 실패하면 던진다(null 이 없다).
 * is_private 는 정확히 false 일 때만 공개다 — 값을 싣지 않았거나 null 이면 비공개로 본다(fail-closed. 예전에는 공개로 봤다). 그래서 인자의
 * is_private 는 필수 키다: 프로젝트 행을 읽을 때 is_private 를 빠뜨린 호출은 컴파일되지 않는다.
 * 플랫폼 관리자는 buildActor 가 있는 프로젝트를 전부 싣는다 — 거기 없으면 보관·미존재다(roleIn 과 같은 근거. liveWorkspaceIds 가 없는 손으로 만든
 * Actor 는 그 판정을 하지 않는다).
 */
export function canSeeProject(actor: Actor | null, project: { id: string; is_private: boolean | null | undefined }): boolean {
  if (!actor) return project.is_private === false
  if (actor.isSuperuser) return actor.liveWorkspaceIds === undefined || actor.projectWorkspace.has(project.id)
  const wid = actor.projectWorkspace.get(project.id)
  if (!wid) return false
  // 명단 행 = memberIds(권한 칸이 비어도 실린다). projectRoles 는 그 부분집합(권한 칸이 찬 명단 행)이라 함께 본다 — 한쪽만 채운 Actor 도 같은 답이다
  const onRoster = actor.memberIds.has(project.id) || actor.projectRoles.has(project.id)
  return canReadProjectBy({ isSuperuser: false, wsRole: actor.workspaceRoles.get(wid), onRoster, isPrivate: project.is_private })
}
/**
 * 조회자에게 보이는 팀의 범위 — 회의록 담당 필터·검증(domain/teams 의 teamCodesVisibleTo)이 쓴다. 플랫폼 관리자(all)는
 * 전 워크스페이스, 아니면 소속 워크스페이스들의 공용 팀과 볼 수 있는 프로젝트들의 전용 팀.
 * 만드는 곳은 아래 두 함수뿐이다 — 전부를 여는 뷰({ all: true })는 플랫폼 관리자 판정과 함께 이 파일에만 둔다
 * (tests/invariants/teams-source.test.ts 가 검사한다).
 * 호출 전제: projectIds 의 워크스페이스 ⊆ workspaceIds(workspaceIds 가 비어 있지 않을 때) — visibleTeams 는 질의를 workspace_id 로만
 * 좁히므로 그 밖 프로젝트의 전용 팀은 빠진다(닫힘). 생산자 셋(teamViewOf·accessScope·gateChatTools 로 좁힌 봇 범위)이 이 전제를
 * 지킨다 — gateChatTools 는 워크스페이스 모듈 설정을 못 읽으면 좁히지 않고 던진다(A2-3 리뷰 보안 P3 — X2).
 */
export type TeamView =
  | { all: true }
  | { all: false; workspaceIds: Iterable<string>; projectIds: Iterable<string> }

/**
 * 접근 범위(accessScope — 봇 도구 컨텍스트와 같은 모양)의 팀 가시 범위. 플랫폼 관리자는 멤버십과 무관하게 전부(멤버십 없는
 * 관리자를 빈 범위로 두면 담당 필터가 조용히 무시되거나 항상 거부된다). 아니면 소속 워크스페이스들 + 볼 수 있는 프로젝트
 * (allowedProjectIds — 비공개 판정이 끝난 목록). 플래그·워크스페이스가 없으면 거짓·빈 범위로 본다(fail-closed).
 */
export function teamViewOfScope(scope: {
  isSuperuser?: boolean
  workspaceIds?: readonly string[]
  allowedProjectIds: readonly string[]
}): TeamView {
  if (scope.isSuperuser === true) return { all: true }
  return { all: false, workspaceIds: scope.workspaceIds ?? [], projectIds: scope.allowedProjectIds }
}
/**
 * Actor 의 팀 가시 범위 — teamViewOfScope 와 같은 규칙. 볼 수 있는 프로젝트 = 소속 워크스페이스의 프로젝트 중
 * hiddenProjectIds(canSeeProject 거짓인 비공개 — 호출부가 읽어 준다)를 뺀 것.
 */
export function teamViewOf(actor: Actor, hiddenProjectIds: Iterable<string>): TeamView {
  const hidden = new Set(hiddenProjectIds)
  return teamViewOfScope({
    isSuperuser: actor.isSuperuser,
    workspaceIds: [...actor.workspaceRoles.keys()],
    allowedProjectIds: [...actor.projectWorkspace.keys()].filter(pid => !hidden.has(pid)),
  })
}
function adminWorkspaceIds(actor: Actor): Set<string> {
  const s = new Set<string>()
  for (const [wid, r] of actor.workspaceRoles) if (r === 'admin') s.add(wid)
  return s
}
/** 어느 워크스페이스든 관리자인가 — 프로젝트 생성 어포던스(사이드바 '+'·포털 버튼). 서버 가드는 대상 워크스페이스의
 *  requireWorkspaceAdmin(actions/project.ts)이다. 명단 admin 은 생성 권한이 아니다. */
export function isAnyWorkspaceAdmin(actor: Actor | null): boolean {
  if (!actor) return false
  return actor.isSuperuser || adminWorkspaceIds(actor).size > 0
}
/** 어느 프로젝트든 관리자면 true — 헤더 등급 표시용. 회의록 폴더 가드는 0006 부터 워크스페이스 판정이라
 *  이걸 쓰지 않는다(adminWorkspaceIdList). */
export function isAnyProjectAdmin(actor: Actor | null): boolean {
  if (!actor) return false
  if (actor.isSuperuser) return true
  if (adminWorkspaceIds(actor).size > 0) return true
  for (const r of actor.projectRoles.values()) if (r === 'admin') return true
  return false
}
/**
 * 관리자 이상인 프로젝트 id 목록 — 전역 목록 화면이 항목별로 판정할 수 있게 RSC 경계로 내리는 직렬화 가능 형태.
 * 명단 admin 행 ∪ 내가 관리자인 워크스페이스의 프로젝트 전부.
 *
 * 슈퍼유저는 '모든 프로젝트의 관리자'라 이 목록으로는 표현되지 않는다 — 호출부는
 * isSuperuser 를 함께 받아 OR 로 결합해야 isProjectAdmin 과 같은 판정이 된다.
 */
export function adminProjectIds(actor: Actor | null): string[] {
  if (!actor) return []
  const out = new Set<string>()
  for (const [id, role] of actor.projectRoles) if (role === 'admin') out.add(id)
  const ws = adminWorkspaceIds(actor)
  for (const [pid, wid] of actor.projectWorkspace) if (ws.has(wid)) out.add(pid)
  return [...out]
}
/**
 * 관리자인 워크스페이스 id 목록 — RSC 경계로 내리는 직렬화 가능 형태. 회의록 폴더 관리(개명·이동·삭제)의
 * 서버 판정(작성자 ∨ isWorkspaceAdmin(actor, 폴더의 워크스페이스), 0006)을 클라이언트가 폴더별로 미러한다.
 * 슈퍼유저는 목록으로 표현되지 않는다 — 호출부가 isSuperuser 와 OR 로 결합한다(adminProjectIds 와 같은 관례).
 */
export function adminWorkspaceIdList(actor: Actor | null): string[] {
  return actor ? [...adminWorkspaceIds(actor)] : []
}
/** 어느 프로젝트든 역할이 있으면 true — 조회 전용 계정 차단용. */
export function hasAnyProjectRole(actor: Actor | null): boolean {
  if (!actor) return false
  return actor.isSuperuser || actor.projectRoles.size > 0 || adminWorkspaceIds(actor).size > 0
}
/** 그 워크스페이스에 역할이 있는가 — 워크스페이스 관리자이거나, 그 워크스페이스 프로젝트 중 하나에 명단 권한. (0006 에서 폐기된 옛 전역 역할 판정의 워크스페이스판) */
export function hasProjectRoleInWorkspace(actor: Actor | null, workspaceId: string | null | undefined): boolean {
  if (!actor) return false
  if (actor.isSuperuser) return !(workspaceId && goneForSuperuser(actor, workspaceId))
  if (!workspaceId) return false
  if (actor.workspaceRoles.get(workspaceId) === 'admin') return true
  for (const pid of actor.projectRoles.keys()) if (actor.projectWorkspace.get(pid) === workspaceId) return true
  return false
}
/**
 * RSC 경계로 내릴 수 있는 직렬화 가능한 스냅샷 — Actor 의 Map 은 클라이언트 props 로
 * 직렬화되지 않는다. 프로젝트 화면은 자기 프로젝트 하나만 알면 되므로 평탄화해 내리고,
 * 클라이언트에서 actorFromView 로 복원한다.
 */
export interface ProjectActorView {
  userId: string; isSuperuser: boolean
  workspaceId: string | null; workspaceRole: WorkspaceRole | null
  projectRole: ProjectRole | null; memberId: string | null
  rosterTeamIds: string[]; rosterTeamCodes: string[]
  /** 대표 팀(is_primary), 없으면 첫 팀, 없으면 null. */
  primaryTeamCode: string | null
}
export function toProjectActorView(actor: Actor | null, projectId: string): ProjectActorView | null {
  if (!actor) return null
  const wid = actor.projectWorkspace.get(projectId) ?? null
  const teams = actor.rosterTeams.get(projectId)
  return {
    userId: actor.userId, isSuperuser: actor.isSuperuser,
    workspaceId: wid, workspaceRole: wid ? actor.workspaceRoles.get(wid) ?? null : null,
    projectRole: actor.projectRoles.get(projectId) ?? null,
    memberId: actor.memberIds.get(projectId) ?? null,
    rosterTeamIds: [...(teams?.teamIds ?? [])], rosterTeamCodes: [...(teams?.teamCodes ?? [])],
    primaryTeamCode: teams?.teamCodes[0] ?? null,
  }
}
export function actorFromView(view: ProjectActorView | null, projectId: string): Actor | null {
  if (!view) return null
  return {
    userId: view.userId, isSuperuser: view.isSuperuser,
    workspaceRoles: new Map(view.workspaceId && view.workspaceRole ? [[view.workspaceId, view.workspaceRole]] : []),
    projectWorkspace: new Map(view.workspaceId ? [[projectId, view.workspaceId]] : []),
    projectRoles: new Map(view.projectRole ? [[projectId, view.projectRole]] : []),
    memberIds: new Map(view.memberId ? [[projectId, view.memberId]] : []),
    rosterTeams: new Map(view.rosterTeamCodes.length ? [[projectId, { teamIds: view.rosterTeamIds, teamCodes: view.rosterTeamCodes }]] : []),
  }
}

/**
 * 업무 흐름 단계 조정 자격(화면 어포던스 — 칸반 흐름 보기의 단계 이동) — 서버 setWbsStage(완료 xx 밖)의 requireSubtreeManagerOrAdmin 과
 * 같은 축: 관리자, 또는 멤버 이상이면서 그 항목의 서브트리 관리자(strict 조상의 담당자 — domain/seatmap isSubtreeManagerOf).
 * 조회 전용 명단(access_role null)은 서브트리 관리자여도 아니다(서버는 requireProjectMember 가 먼저 막는다). 담당 팀 소속은 근거가 아니다.
 * 완료(xx) 지정·단계 승인은 canApproveCompletion 의 축이다(guardStepApproval).
 */
export function canAdjustWorkflowStage(r: { isAdmin: boolean; isMember: boolean; subtreeManager: boolean }): boolean {
  return r.isAdmin || (r.isMember && r.subtreeManager)
}

/**
 * 완료 승인 자격(화면 어포던스·결재 배지·포털 '검토') — 서버 가드와 같은 축(SP5b D18·S20 — seatmap 에서 옮겨 왔다, seatmap 은 재수출).
 * 기본: 관리자, 또는 서브트리 관리자이면서 그 리프의 담당자 본인도 그 주문을 claim 한 계정도 아닌 사람(제7부 AUTH-07a — requireCompletionApprover).
 * 다단계 승인(SP5b) 재료: pendingStepApprover 가 'admin' 이면 관리자만(requireProjectAdmin), approvedThisRound(서로 다른 승인자 설정에서
 * 이번 라운드의 다른 단계를 이미 승인함)이면 관리자도 못 한다(RPC approval_same_actor). 재료를 주지 않으면 현행(기본 1단계)과 같다.
 */
export function canApproveCompletion(r: {
  isAdmin: boolean; subtreeManager: boolean; assigneeMine: boolean; claimedByMe: boolean
  pendingStepApprover?: 'subtree_or_admin' | 'admin'; approvedThisRound?: boolean
}): boolean {
  if (r.approvedThisRound === true) return false
  if (r.pendingStepApprover === 'admin') return r.isAdmin
  return r.isAdmin || (r.subtreeManager && !r.assigneeMine && !r.claimedByMe)
}
