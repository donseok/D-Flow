import type { ComputedItem } from './types'
import { isProjectAdmin, isProjectMember, type Actor } from './authz'

/** '내 팀' 후보 코드 — 그 프로젝트 명단의 내 팀 전부(project_member_teams, 대표 팀이 첫 원소).
 *  계정 전역 팀은 SP1 에서 없어졌다 — 팀은 프로젝트 명단에만 산다. */
export function actorTeamCodesFor(actor: Actor, projectId: string): string[] { return [...(actor.rosterTeams.get(projectId)?.teamCodes ?? [])] }

/** '내 팀' 후보 id — 서버 액션의 item_owners 재검증용(위와 같은 명단 팀). */
export function actorTeamIdsFor(actor: Actor, projectId: string): string[] { return [...(actor.rosterTeams.get(projectId)?.teamIds ?? [])] }

/**
 * 이 작업의 개인 담당자가 나인가 — 그 프로젝트 명단의 내 줄과 견준다(SQL 짝: `*_assignee_actual` 의 assignee_member_id = my_member_id).
 * 둘 다 있을 때만 참이다. 명단에 없는 사람(undefined)과 담당자 빈 칸(null·undefined)이 "같다"로 읽히면 안 된다.
 * 등급은 보지 않는다 — 조회 전용도 명단에는 있으므로 부르는 쪽이 멤버인지 먼저 본다.
 */
export function isAssignedToMe(actor: Actor | null, projectId: string | null, assigneeMemberId: string | null | undefined): boolean {
  if (!actor || !projectId || !assigneeMemberId) return false
  return actor.memberIds.get(projectId) === assigneeMemberId
}

/** 멤버가 손댈 수 있는 작업인가 — 내 팀이 담당(주관·지원)이거나 담당자가 나. 담당자만 정하고 담당 팀을 비워 둔 작업은, 팀만 보면 그 담당자가 자기 작업을 못 고친다. */
function isMine(item: ComputedItem, actor: Actor, projectId: string): boolean {
  if (isAssignedToMe(actor, projectId, item.assigneeMemberId)) return true
  const mine = actorTeamCodesFor(actor, projectId)
  return item.owners.some(o => mine.includes(o.team))
}

/**
 * 실적% 편집 권한 (순수). UI 어포던스 게이팅과 서버 재검증이 같은 규칙을 쓰도록 공유한다.
 * 규칙: 말단(자식 없는) 항목만 + 관리자 이상은 전체, 멤버는 자기 팀이 담당(primary/support)이거나 자기가 담당자인 항목만.
 *
 * 말단 판정 기준은 level 이 아니라 자식 유무다 — 롤업(computeNode)이 children.length===0 인
 * 노드의 actualPct 를 그대로 rolledActualPct 로 쓰기 때문. level==='activity' 로 게이팅하면
 * 자식 없는 Task(예: "1-3. 프로젝트 착수 보고회")가 롤업엔 0% 로 반영되는데 입력은 막히는
 * 모순이 생긴다. 상위(롤업) 항목은 항상 false — 서버 updateActual 도 자식이 있으면 거부한다.
 */
export function canEditActual(item: ComputedItem, actor: Actor | null, projectId: string): boolean {
  if (item.children.length > 0) return false
  if (isProjectAdmin(actor, projectId)) return true
  if (!isProjectMember(actor, projectId)) return false
  return isMine(item, actor!, projectId)
}

/** 산출물 첨부 어포던스 — attachments.ts 서버 재검증(can_attach RLS)과 같은 규칙(내 팀 담당이거나 담당자가 나). 말단이 아니어도 된다. */
export function canAttachDeliverable(item: ComputedItem, actor: Actor | null, projectId: string): boolean {
  if (isProjectAdmin(actor, projectId)) return true
  if (!isProjectMember(actor, projectId)) return false
  return isMine(item, actor!, projectId)
}

/** 가중치 편집 권한 — 구조/롤업 영향이라 관리자 이상만. */
export function canEditWeight(actor: Actor | null, projectId: string): boolean {
  return isProjectAdmin(actor, projectId)
}

/** 산출물 텍스트 편집 권한 — 관리자 이상은 전체. 멤버는 실적%와 동일 조건(말단 + 내 팀 담당이거나 담당자가 나)만.
 *  말단 제약은 프로덕션 RLS(member_update_actual: wbs_is_leaf + 담당) 때문 — 비말단은 UPDATE 정책이
 *  없어 조용한 no-op 이 되므로 어포던스를 열지 않는다. 컬럼 가드는 0028 이 deliverable 을 허용한다. */
export function canEditDeliverable(item: ComputedItem, actor: Actor | null, projectId: string): boolean {
  if (isProjectAdmin(actor, projectId)) return true
  if (item.children.length > 0) return false
  if (!isProjectMember(actor, projectId)) return false
  return isMine(item, actor!, projectId)
}
