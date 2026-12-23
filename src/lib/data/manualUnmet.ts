// 에이전트 화면(위임 표·좌석표)의 착수 대기 사유 재료 — 화면에서 그은 선후행 선(task_dependencies)의 미충족 선행.
// 판정은 claim 게이트와 같은 순수 함수(domain/manualPredecessors.ts)다. 읽지 못하면 던진다 — 선행 없음으로 위장하면
// 서버는 착수를 거부하는데 화면은 "곧 집어갑니다" 라고 말한다.
import type { AdminClient } from '@/lib/minutes/externalApi'
import type { PredecessorGate } from '@/lib/domain/agentWork'
import type { UnmetDepend } from '@/lib/domain/waitReason'
import { approvalCandidates, unmetManualPredecessors, type ManualLink, type ManualPredRow } from '@/lib/domain/manualPredecessors'
import { fetchAllByKeyset, fetchInChunks, type PageResult } from '@/lib/data/paging'

type LinkRow = { id: string; project_id: string; successor_id: string; predecessor_id: string; dependency_type: string }
type TreeRow = ManualPredRow & { project_id: string }

/**
 * 항목별 미충족 선행(화면 선). 미충족이 없는 항목은 싣지 않는다.
 * gates 는 프로젝트별 선행 기준 — 없는 프로젝트는 reached(호환 규칙 S1).
 */
export async function loadManualUnmet(
  admin: AdminClient,
  args: { itemIds: readonly string[]; gates: Readonly<Record<string, PredecessorGate>> },
): Promise<Record<string, UnmetDepend[]>> {
  if (args.itemIds.length === 0) return {}
  // 항목 id 는 나눠 싣는다 — 위임된 항목이 많은 프로젝트에서 한 주소에 다 실으면 게이트웨이가 거부한다(로컬 414·운영 400 — 위임 화면 전체가 오류가 된다).
  // 묶음마다 끝까지 읽는다 — 응답 상한(1,000행)에서 잘린 선 목록은 "선행 없음" 으로 읽힌다.
  const linkRows = await fetchInChunks(args.itemIds, ids => fetchAllByKeyset<LinkRow>('선후행 선', r => r.id, (after, limit) => {
    const q = admin.from('task_dependencies')
      .select('id, project_id, successor_id, predecessor_id, dependency_type', { count: 'exact' }).in('successor_id', ids)
    return (after ? q.gt('id', after.id) : q).order('id').limit(limit) as unknown as PromiseLike<PageResult<LinkRow>>
  }))
  if (linkRows.length === 0) return {}
  // 묶음에 그은 선은 그 아래 맨 끝 작업으로 판정하므로 프로젝트의 나무 전체가 필요하다
  const projectIds = [...new Set(linkRows.map(l => l.project_id))]
  // 끝까지 읽는다 — 한 번에 읽으면 응답 상한(1,000행)에서 조용히 잘려, 묶음의 하위 일부만 보고 판정한다(claim 게이트와 다른 말을 하게 된다)
  const tree = await fetchAllByKeyset<TreeRow>('선행 항목', r => r.id, (after, limit) => {
    const q = admin.from('wbs_items')
      .select('id, project_id, parent_id, code, name, stage, actual_pct, dev_workflow', { count: 'exact' }).in('project_id', projectIds)
    return (after ? q.gt('id', after.id) : q).order('id').limit(limit) as unknown as PromiseLike<PageResult<TreeRow>>
  })
  const bySuccessor = new Map<string, { projectId: string; links: ManualLink[] }>()
  for (const l of linkRows) {
    const cur = bySuccessor.get(l.successor_id) ?? { projectId: l.project_id, links: [] }
    cur.links.push({ predecessorId: l.predecessor_id, type: l.dependency_type === 'SS' ? 'SS' : 'FS' })
    bySuccessor.set(l.successor_id, cur)
  }
  const candidates = approvalCandidates([...bySuccessor.values()].flatMap(v => v.links), tree)
  // 묶음 선행의 하위가 수백 개일 수 있다 — 나눠 싣는다(위와 같은 주소 길이 한도)
  const approved = new Set((await fetchInChunks(candidates, async (ids) => {
    const res = await admin.from('agent_work_orders').select('wbs_item_id').in('wbs_item_id', ids).eq('status', 'approved')
    if (res.error) throw new Error(`선행 승인 주문 조회 실패: ${res.error.message}`)
    return (res.data ?? []) as unknown as Array<{ wbs_item_id: string }>
  })).map(r => r.wbs_item_id))
  const treeByProject = new Map<string, TreeRow[]>()
  for (const r of tree) treeByProject.set(r.project_id, [...(treeByProject.get(r.project_id) ?? []), r])
  const out: Record<string, UnmetDepend[]> = {}
  for (const [itemId, { projectId, links }] of bySuccessor) {
    const unmet = unmetManualPredecessors(links, treeByProject.get(projectId) ?? [], id => approved.has(id), args.gates[projectId] ?? 'reached')
    if (unmet.length > 0) out[itemId] = unmet
  }
  return out
}
