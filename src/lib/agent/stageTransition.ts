// 선행 도달 알림(§2.10) — 단계 전이 자체는 원자 전이 RPC(0096, src/lib/agent/workflowEvent.ts)가 한다.
import type { AdminClient } from '@/lib/minutes/externalApi'
import { emitNotification } from '@/lib/notify/emit'
import { predecessorReachedFor, type PredecessorGate } from '@/lib/domain/agentWork'
import { loadPredecessorGate } from '@/lib/agent/predecessorGate'
import { loadDependsInfo, loadManualLinks } from '@/lib/agent/depends'
import { fetchAllByKeyset, type PageResult } from '@/lib/data/paging'

type StageItem = { id: string; project_id: string; name: string; external_ref: string | null }

/**
 * 후행의 depends 전체가 충족(predecessorReachedFor — 프로젝트의 선행 기준, SP5b D21)됐는지 확인 — §2.10 알림 의미("착수 가능")와 T15 claim
 * 게이트(depends 전부 stage ≥ im 이어야 통과)를 맞춘다. 선행 하나 도달마다 발행하면 depends
 * 가 여러 개인 후행에게 아직 착수 불가한데 "착수 가능합니다" 라는 거짓 알림이 나간다.
 * 조회 실패·일부 선행 미발견은 fail-closed(false 취급) — 호출부가 발행을 생략한다.
 */
async function allPredecessorsReached(
  admin: AdminClient,
  projectId: string,
  dependsRefs: string[],
  gate: PredecessorGate,
): Promise<boolean | null> {
  if (dependsRefs.length === 0) return true
  const { data, error } = await admin
    .from('wbs_items')
    .select('id, external_ref, stage, actual_pct, dev_workflow')
    .eq('project_id', projectId)
    .in('external_ref', dependsRefs)
  if (error) return null
  const rows = (data ?? []) as { id: string; external_ref: string; stage: string | null; actual_pct: number | string | null; dev_workflow: boolean | null }[]
  // dependsRefs 에 중복 external_ref 가 있으면 .in() 은 실제 존재 행만 반환해 항상 짧다 —
  // 배열 길이가 아니라 고유 개수로 비교해야 정상 depends 에서도 영구 미충족이 되지 않는다.
  if (rows.length < new Set(dependsRefs).size) return false // 일부 선행 미발견 — fail-closed
  // SP5b D21 — claim 게이트(loadDependsInfo)와 같은 입력·같은 기준. 승인 주문 축은 단계·실적만으로 미충족인 선행에만 읽는다
  const input = (r: (typeof rows)[number], orderApproved: boolean) => ({
    stage: r.stage, orderApproved, actualPct: r.actual_pct == null ? null : Number(r.actual_pct), devWorkflow: r.dev_workflow === true,
  })
  const pending = rows.filter(r => !predecessorReachedFor(input(r, false), gate))
  if (pending.length === 0) return true
  const { data: approved, error: aErr } = await admin
    .from('agent_work_orders').select('wbs_item_id').in('wbs_item_id', pending.map(r => r.id)).eq('status', 'approved')
  if (aErr) return null
  const approvedIds = new Set(((approved ?? []) as { wbs_item_id: string }[]).map(a => a.wbs_item_id))
  return pending.every(r => predecessorReachedFor(input(r, approvedIds.has(r.id)), gate))
}

/**
 * 부록 §2.10 — "stage 가 im 이상에 도달 시" depends 역참조와 화면에서 그은 선(task_dependencies, 계약 v2.8)으로 후행 담당자에게
 * work.unblocked 발행. 단계는 원자 전이 RPC(apply_workflow_event)가 쓰고, 그 결과의 reachedFirst 를 본
 * 호출부(workflowEvent.notifyOnReached)가 이 함수를 부른다.
 * 발행은 후행의 depends 전부가 충족(predecessorReachedFor)됐을 때만 — 다중 depends 후행은 마지막 선행이
 * 충족되는 순간 1회만 발행된다. 조회·발행 실패는 로깅만 하고 삼킨다 — 호출부 결과에 영향을 주지 않는다.
 */
export async function notifySuccessorsOnReached(
  admin: AdminClient,
  item: StageItem,
  actorUserId: string,
): Promise<void> {
  try {
    type Successor = { id: string; name: string; assignee_member_id: string | null; depends: string[] | null }
    // 선행 기준(SP5b D21) — 처음 쓸 때 한 번 읽는다. 판독 실패는 발행 생략(거짓 "착수 가능" 알림을 내지 않는다)
    let gate: PredecessorGate | null | undefined
    const readGate = async (): Promise<PredecessorGate | null> => {
      if (gate !== undefined) return gate
      try { gate = await loadPredecessorGate(admin, item.project_id) } catch (e) {
        console.error('[stageTransition] 선행 기준 판독 실패 — 발행 생략:', e instanceof Error ? e.message : e)
        gate = null
      }
      return gate
    }
    const notified = new Set<string>()
    /** 후행 한 건 — depends 와 화면 선의 선행이 모두 충족됐을 때만 알린다(claim 게이트와 같은 조건) */
    const consider = async (s: Successor) => {
      if (s.id === item.id) return // 자기 참조 — 방금 갱신된 자신의 stage로 게이트를 통과해 본인에게 알림 가는 것 방지
      if (notified.has(s.id)) return
      notified.add(s.id)
      if (!s.assignee_member_id) return
      const g = await readGate()
      if (!g) return
      const reached = await allPredecessorsReached(admin, item.project_id, s.depends ?? [], g)
      if (reached === null) {
        console.error(`[stageTransition] 후행(${s.id}) 선행 완료 여부 확인 실패 — 발행 생략`)
        return
      }
      if (!reached) return
      // 화면에서 그은 선의 선행(계약 v2.8) — 조회 실패는 throw 라 아래에서 발행을 생략한다
      try {
        const manualLinks = await loadManualLinks(admin, { projectId: item.project_id, itemId: s.id })
        if (manualLinks.length > 0) {
          const info = await loadDependsInfo(admin, { projectId: item.project_id, depends: [], manualLinks, gate: g })
          if (!info.every(d => d.reached)) return
        }
      } catch (e) {
        console.error(`[stageTransition] 후행(${s.id}) 화면 선 확인 실패 — 발행 생략:`, e instanceof Error ? e.message : e)
        return
      }
      await emitNotification({
        type: 'work.unblocked',
        projectId: item.project_id,
        actorUserId,
        entityType: 'wbs_item',
        entityId: s.id,
        payload: {
          title: s.name,
          detail: '선행 작업이 완료되어 착수 가능합니다',
          href: `/p/${item.project_id}/wbs`,
        },
        recipientMemberIds: [s.assignee_member_id],
        dedupeKey: `unblocked:${s.id}:${item.id}`,
      })
    }

    // ① wbs.md depends 로 이어진 후행 — external_ref 가 있는 항목만 가리킬 수 있다
    if (item.external_ref) {
      const { data: successors, error } = await admin
        .from('wbs_items')
        .select('id, name, assignee_member_id, depends')
        .eq('project_id', item.project_id)
        .contains('depends', [item.external_ref])
      if (error) console.error('[stageTransition] 후행 리프 조회 실패:', error.message)
      else for (const s of (successors ?? []) as Successor[]) await consider(s)
    }

    // ② 화면에서 그은 선으로 이어진 후행 — 이 항목이나 그 조상(묶음)이 선행인 선. 묶음에 그은 선은 묶음의 마지막 하위가 끝날 때 풀린다
    // 끝까지 읽는다 — 응답 상한(1,000행)에서 잘리면 조상 사슬이 끊겨, 묶음에 그은 선의 후행이 알림을 받지 못한다
    type ParentRow = { id: string; parent_id: string | null }
    let tree: ParentRow[]
    try {
      tree = await fetchAllByKeyset<ParentRow>('조상', r => r.id, (after, limit) => {
        const q = admin.from('wbs_items').select('id, parent_id', { count: 'exact' }).eq('project_id', item.project_id)
        return (after ? q.gt('id', after.id) : q).order('id').limit(limit) as unknown as PromiseLike<PageResult<ParentRow>>
      })
    } catch (e) { console.error('[stageTransition]', e instanceof Error ? e.message : e); return }
    const parentOf = new Map(tree.map(r => [r.id, r.parent_id]))
    const chain = [item.id]
    for (let cur = parentOf.get(item.id) ?? null; cur && !chain.includes(cur); cur = parentOf.get(cur) ?? null) chain.push(cur)
    const { data: links, error: linkErr } = await admin
      .from('task_dependencies').select('successor_id, predecessor_id')
      .eq('project_id', item.project_id).in('predecessor_id', chain)
    if (linkErr) { console.error('[stageTransition] 화면 선 조회 실패:', linkErr.message); return }
    const successorIds = [...new Set(((links ?? []) as Array<{ successor_id: string }>).map(l => l.successor_id))]
      .filter(id => !notified.has(id) && id !== item.id)
    if (successorIds.length === 0) return
    const { data: rows, error: rowErr } = await admin
      .from('wbs_items').select('id, name, assignee_member_id, depends')
      .eq('project_id', item.project_id).in('id', successorIds)
    if (rowErr) { console.error('[stageTransition] 후행 조회 실패:', rowErr.message); return }
    for (const s of (rows ?? []) as Successor[]) await consider(s)
  } catch (e) {
    console.error('[stageTransition] 후행 리프 unblocked 발행 예외:', e)
  }
}
