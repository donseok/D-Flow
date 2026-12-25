import 'server-only'
// 알림을 받을 사람을 고르는 재료 — 프로젝트별 활성 명단. 끊김 알림과 결정 대기 알림이 같이 쓴다.
import type { AdminClient } from '@/lib/minutes/externalApi'
import { fetchAllByKeyset, fetchInChunks, type PageResult } from '@/lib/data/paging'
import { personOf } from '@/lib/data/memberSelect'
import type { RosterEntry } from '@/lib/domain/offlineAlert'

type MemberRow = { id: string; project_id: string; access_role: string | null }

/**
 * 명단은 끝까지 읽는다 — 서버는 한 응답을 1,000행에서 조용히 자르고, 잘린 명단으로는 일부에게만 알림이 간다.
 * people 임베드는 !inner — 아니면 people.active 필터가 임베드만 거르고 비활성 인물의 명단 행도 돌아온다. 조회가 실패하면 던진다.
 */
export async function activeRosters(
  admin: AdminClient, projectIds: readonly string[], label: string,
): Promise<Map<string, RosterEntry[]>> {
  const members = await fetchInChunks([...new Set(projectIds)], (part) =>
    fetchAllByKeyset<MemberRow>(label, (m) => m.id, (after, limit) => {
      const q = admin.from('project_members').select('id, project_id, access_role, people!inner(user_id, active, display_name)', { count: 'exact' })
        .in('project_id', part).eq('active', true).eq('people.active', true)
      return (after ? q.gt('id', after.id) : q).order('id').limit(limit) as unknown as PromiseLike<PageResult<MemberRow>>
    }))
  const byProject = new Map<string, RosterEntry[]>()
  for (const m of members) {
    const person = personOf(m)
    const entry: RosterEntry = { memberId: m.id, userId: person?.user_id ?? null, accessRole: m.access_role, name: person?.display_name ?? null }
    byProject.set(m.project_id, [...(byProject.get(m.project_id) ?? []), entry])
  }
  return byProject
}
