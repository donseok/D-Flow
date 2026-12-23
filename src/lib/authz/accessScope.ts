import { BOT_READ_CAPABILITIES, type BotReadCapability } from '@/lib/ai/tools/types'
import type { SupabaseServerClient } from '@/lib/repositories/supabase/common'
import { buildActor } from './buildActor'

/**
 * 세션 사용자의 접근 범위 확정 — 설계 §19의 공유 authz 경계.
 * 챗봇 외 기능도 재사용할 수 있도록 ai/chat 밖에 둔다(리뷰 L-1).
 * MySQL 전환 시 이 Resolver 어댑터만 교체한다.
 */
export interface AccessScope {
  allowedProjectIds: string[]
  /** allowedProjectIds 각 프로젝트의 워크스페이스 — 프로젝트 하나로 좁힌 검색의 워크스페이스 범위를 여기서 확정한다(요청 값이 아니다). */
  projectWorkspace: Record<string, string>
  /** 소속 워크스페이스 — 프로젝트 축 없는 입력(회의록 담당 팀 등)을 호출자 범위로 좁히는 근거. */
  workspaceIds: string[]
  /** 플랫폼 관리자 — 워크스페이스 축 입력을 전 워크스페이스로 본다(멤버십 없는 관리자가 빈 범위가 되지 않게). */
  isSuperuser: boolean
  capabilities: readonly BotReadCapability[]
}

export type AccessScopeResolution =
  | { ok: true; scope: AccessScope }
  | { ok: false; code: 'ACCESS_SCOPE_UNAVAILABLE'; retryable: boolean; detail?: string }

/** Storage-neutral boundary; a MySQL adapter can implement the same contract. */
export interface AccessScopeResolver {
  resolve(userId: string): Promise<AccessScopeResolution>
}

/**
 * Supabase/RLS adapter. A healthy zero-row result stays distinct from a failed scope lookup.
 *
 * 스코프 = 내가 읽을 수 있는 프로젝트다 — buildActor 의 projectWorkspace 그대로(canReadProjectBy: 플랫폼 관리자·워크스페이스 관리자·명단 행·
 * 워크스페이스 공개). 세션이든 service_role 이든 같은 식으로 좁혀진다(RLS 에 기대지 않는다) — 목록에선 숨겼는데 챗봇이 답하면 숨김이 무색해진다.
 * 예전에는 projects 를 한 번 더 읽어 비공개 플래그로 걸렀다 — 그 조회는 쪽 나눔이 없어 service_role 로 부르면 플랫폼의 전 프로젝트를 읽다가
 * max_rows 에서 잘렸다. 판정 재료(is_private)는 이제 buildActor 가 끝까지 읽는다.
 */
export function createSupabaseAccessScopeResolver(
  client: SupabaseServerClient,
): AccessScopeResolver {
  return {
    async resolve(userId) {
      // 권한 축을 못 읽으면 스코프 전체를 내지 않는다 — '역할 없음'으로 폴백하면 읽기 범위 판정이 조용히 틀어진다. buildActor 는 실패 시 throw 한다.
      let actor: Awaited<ReturnType<typeof buildActor>>
      try {
        actor = await buildActor(client, userId)
      } catch (e: unknown) {
        return { ok: false, code: 'ACCESS_SCOPE_UNAVAILABLE', retryable: true, detail: e instanceof Error ? e.message : String(e) }
      }
      const allowedProjectIds: string[] = []
      const projectWorkspace: Record<string, string> = {}
      for (const [pid, wid] of actor.projectWorkspace) {
        if (typeof wid !== 'string' || wid.length === 0) continue
        allowedProjectIds.push(pid)
        projectWorkspace[pid] = wid
      }
      return {
        ok: true,
        scope: {
          allowedProjectIds,
          projectWorkspace,
          workspaceIds: [...actor.workspaceRoles.keys()],
          isSuperuser: actor.isSuperuser,
          capabilities: [...BOT_READ_CAPABILITIES],
        },
      }
    },
  }
}
