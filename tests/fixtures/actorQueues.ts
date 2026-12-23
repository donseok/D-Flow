// buildActor(actorFromUser 의 구현) 가 읽는 4축 응답 — 테이블별 응답 큐 목을 쓰는 라우트 테스트용.
// SP2 결정 8 로 외부 API 판정이 buildActor + roleIn 이 되면서, 판정 1회가 platform_admins·workspace_members·
// project_members·projects 를 한 번씩 읽는다(projects 는 range·count — 빌더 목은 range 를 받고 count 를 돌려줘야 한다).
// 판정이 여러 번이면 axes(…, n) 로 n 벌을 싣는다.
import { WS } from './actor'
import { CRED_WS } from './credentials'

type Resp = { data?: unknown; error?: { message: string } | null; count?: number | null }

/** 명단 행 1개 — buildActor 의 project_members 응답. access_role null 은 조회 전용 명단 행이다. */
export function rosterRow(projectId: string, accessRole: 'admin' | 'member' | null, id = `m-${projectId}`) {
  return { id, project_id: projectId, access_role: accessRole, people: { user_id: 'u', active: true }, project_member_teams: [] }
}
/** 판정 1회분 project_members 응답(행 없으면 명단에 없음). */
export function roster(...rows: ReturnType<typeof rosterRow>[]): Resp {
  return { data: rows }
}
/**
 * project_members 를 뺀 나머지 축 n 벌 — 소속 워크스페이스 WS(role) 와 그 워크스페이스의 프로젝트들.
 * 플랫폼 관리자면 superuser: true(projects 는 필터 없이 전부 읽는다 — 같은 응답을 준다).
 * 프로젝트는 기본이 **워크스페이스 공개**(is_private false)다 — 명단에 없는 워크스페이스 멤버가 조회 전용(viewer)으로 읽는 프로젝트.
 * 이 대역을 쓰는 테스트 대부분이 "같은 워크스페이스의 조회 전용은 거부(ERR_DENIED)"를 본다. 비공개(제품 기본값 — 명단 밖이면 없는 프로젝트,
 * ERR_MISSING)는 private: true 로 싣는다(프로젝트 읽기 범위 — tests/authz/build-actor-read-scope.test.ts 가 규칙을 고정한다).
 */
export function axes(projectIds: string[], n = 1, opts: { role?: 'admin' | 'member'; superuser?: boolean; ws?: string; private?: boolean } = {}) {
  const times = <T>(v: T): T[] => Array.from({ length: n }, () => v)
  const ws = opts.ws ?? WS
  return {
    platform_admins: times<Resp>({ data: opts.superuser ? { user_id: 'u-1' } : null }),
    workspace_members: times<Resp>({ data: [{ workspace_id: ws, role: opts.role ?? 'member' }] }),
    // buildActor 는 projects 를 id 정렬 페이지로 읽고 count 총합으로 대조한다(fetchAllPages) — count 를 함께 싣는다.
    projects: times<Resp>({ data: projectIds.map(id => ({ id, workspace_id: ws, is_private: opts.private === true })), count: projectIds.length }),
  }
}
/**
 * 자격증명 경로(에이전트 API)용 — 소속 워크스페이스가 자격증명의 워크스페이스(CRED_WS)다. narrowActor 는 자격증명 워크스페이스의
 * 프로젝트만 남기므로, 기본 WS('ws-1') 로 실으면 어떤 프로젝트도 보이지 않는다(그건 '다른 워크스페이스 소속' 케이스에 쓴다).
 */
export function credAxes(projectIds: string[], n = 1, opts: { role?: 'admin' | 'member'; superuser?: boolean } = {}) {
  return axes(projectIds, n, { ...opts, ws: CRED_WS })
}
