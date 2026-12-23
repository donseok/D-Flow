import { requestCache as cache } from '@/lib/server/requestCache'
import { unstable_rethrow } from 'next/navigation'
import { createServerClient } from '../supabase/server'
import { createAdminClient } from '../supabase/admin'
import { getActorForView } from './index'
import type { HiddenProjectIds } from '../domain/authz'
import { fetchAllPages } from '../data/paging'

/**
 * 현재 사용자에게 숨겨야 하는 프로젝트 id 집합 — 회의록 달력·검색·탐색기처럼 프로젝트 경계를 넘는 목록 표면이 항목 단위로 거르고,
 * 검색 RPC 에 "빼야 할 프로젝트" 목록으로 넘길 때 쓴다.
 *
 * 숨김 = 소속 워크스페이스의 프로젝트 가운데 **내가 읽을 수 없는 것**이다(Actor.projectWorkspace 에 없는 것 — 정본은 canReadProjectBy:
 * 명단 밖이면서 워크스페이스 공개도 아닌 프로젝트). 예전에는 "비공개 ∧ 명단 밖"을 세션 클라이언트로 읽어 만들었는데, 이제 RLS
 * (*_project_read_scope)가 읽을 수 없는 프로젝트의 행을 id 조차 돌려주지 않는다 — 세션으로는 "무엇을 숨겨야 하는지"를 알 수 없다. 그래서
 * 소속 워크스페이스의 프로젝트 id 는 service_role 로 읽는다. 읽는 것은 id 뿐이고 범위는 가드가 조립한 소속 워크스페이스(보관 제외)다.
 * 이 집합은 **서버 안에서만 쓴다** — 화면·응답에 싣지 않는다(읽을 수 없는 프로젝트의 수·id 가 새지 않게).
 *
 * 규칙은 그대로다: 판정을 못 하면 막는다(fail-closed). 조회가 실패하면 빈 집합(= 전부 보임)으로 진행하지 않고 던진다 — 호출부는
 * 던짐을 자기 실패 관례(null·빈 결과·500)로 돌려준다(UI-2a 최종 수정 FA1).
 * 권한 조회가 열화(actor null)면 명단을 확인할 수 없다 — 세션에 보이는 프로젝트 가운데 워크스페이스 공개가 아닌 것을 전부 숨긴다
 * (canSeeProject(null, …) 과 같은 선: 열화에서는 공개 프로젝트만 남는다).
 * 끝까지 읽는다(HH1) — 한 응답은 max_rows 에서 오류 없이 잘리고, 잘린 첫 묶음만 집합에 넣으면 나머지가 열린다(fail-open).
 * id 정렬 페이지 + count 총합 대조(fetchAllPages)이고, 어긋나면 판정 실패로 던진다.
 * 돌려주는 값은 브랜드 타입 HiddenProjectIds 다 — 그 값을 만드는 곳은 여기 하나다(HH2, isHiddenProject 의 셋째 인자).
 */
export class HiddenProjectsUnavailableError extends Error {
  constructor() { super('숨길 프로젝트 판정을 하지 못했습니다') }
}

const brand = (ids: Iterable<string>) => new Set(ids) as ReadonlySet<string> as HiddenProjectIds
const unavailable = (e: unknown): never => {
  unstable_rethrow(e)   // Next 제어 신호는 판정 실패로 바꾸지 않는다(HH3 과 같은 이유)
  console.error('[getHiddenProjectIds] 프로젝트 조회 실패 — 막는다(fail-closed):', e instanceof Error ? e.message : e)
  throw new HiddenProjectsUnavailableError()
}

export const getHiddenProjectIds = cache(async (): Promise<HiddenProjectIds> => {
  const actor = await getActorForView()
  if (!actor) {
    // 열화·비로그인 — 명단을 확인하지 못했다. 세션(RLS)에 보이는 프로젝트 가운데 워크스페이스 공개(is_private === false)가 아닌 것을 숨긴다.
    const sb = await createServerClient()
    const rows = await fetchAllPages<{ id: string; is_private: boolean | null }>('프로젝트', (from, to) => sb.from('projects')
      .select('id, is_private', { count: 'exact' }).order('id').range(from, to)).catch(unavailable)
    return brand(rows.filter((p) => p.is_private !== false).map((p) => p.id))
  }
  // 플랫폼 관리자는 있는 프로젝트를 전부 읽는다(buildActor 가 전부 싣는다) — 숨길 것이 없다
  if (actor.isSuperuser) return brand([])
  const wids = [...actor.workspaceRoles.keys()]
  if (wids.length === 0) return brand([])
  // 소속 워크스페이스의 프로젝트 id 전부 − 내가 읽을 수 있는 것. service_role: RLS 는 읽을 수 없는 프로젝트의 id 를 돌려주지 않는다.
  // 클라이언트를 만들지 못해도(환경변수 없음) 같은 판정 실패다 — 호출부의 실패 관례가 한 가지 오류만 보면 되게 한다
  const rows = await Promise.resolve().then(() => {
    const admin = createAdminClient()
    return fetchAllPages<{ id: string }>('프로젝트', (from, to) => admin.from('projects')
      .select('id', { count: 'exact' }).in('workspace_id', wids).order('id').range(from, to))
  }).catch(unavailable)
  return brand(rows.filter((p) => !actor.projectWorkspace.has(p.id)).map((p) => p.id))
})
