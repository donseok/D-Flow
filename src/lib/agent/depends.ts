import type { AdminClient } from '@/lib/minutes/externalApi'
import { predecessorReachedFor, type PredecessorGate } from '@/lib/domain/agentWork'
import { officeEvidence, type OfficeEvidence } from '@/lib/domain/officeEvidence'
import { loadPredecessorGate } from '@/lib/agent/predecessorGate'

export type DependInfo = {
  external_ref: string; stage: string | null; branch: string | null; head_sha: string | null
  /**
   * 선행 항목에 approved 주문이 있는가 — claim 게이트의 두 번째 충족 축(2026-08-25).
   * stage 만 보면 승인이 반쪽으로 끝난 선행(status=approved 인데 stage 는 그대로)이 후속을
   * 영구히 막고, 그 교착은 자동 루프가 스스로 못 푼다(리허설에서 3회 재발).
   * 사람이 "이 일은 끝났다"고 판정한 사실 자체는 approved 주문에 이미 기록돼 있다.
   */
  order_approved: boolean
  /** 선행 실적%(스펙 2026-09-15 §3.7 세 번째 축) — 프로젝트에 없는 ref 는 null. */
  actual_pct: number | null
  /**
   * 선행 충족 판정 결과(계약 v2.3) — 프로젝트의 선행 기준(SP5b D21 `workflow.predecessor_gate`)으로 판정한다:
   * reached(기본·현행) = stage ∈ {im,xx} ∨ order_approved ∨ actual_pct ≥ 100, final = stage = xx ∨ order_approved ∨ (흐름 밖 ∧ 실적 100).
   * claim 게이트와 같은 함수(predecessorReachedFor)라, 스킬은 축을 다시 조합하지 않고 이 값을 본다(키·타입 불변 — 값만 기준을 따른다).
   */
  reached: boolean
  /** work:read 범위. 최신 주문이 승인된 경우만 제공하는 참고 자료다. */
  handoff?: { order_id: string; report_id: string; reported_at: string; summary: string; artifacts: OfficeEvidence }
}

/**
 * claim·GET /work/{id}(PAT) 응답이 공유하는 항목 상세 컬럼 — 배정·선행 게이트·클라이언트
 * spec.md 캐시(결정 A) 재료를 한 번의 select 로 담는다.
 */
export const ITEM_DETAIL_COLUMNS =
  'id, code, name, external_ref, stage, category, domain, priority, model, tags, depends, ' +
  'prd_ref, entry_point, acceptance, spec, agent_prompt, assignee_member_id, planned_start, planned_end'

/**
 * 선행 정보 — stage 는 게이트 재료(결정 C-①), evidence 는 클라이언트 로컬 도달 검사 재료(C-②).
 * 프로젝트에 없는 ref 는 { stage: null, branch: null, head_sha: null } 로 반환(미충족 판정 재료 — fail-closed).
 */
export async function loadDependsInfo(
  admin: AdminClient,
  args: { projectId: string; depends: string[]; gate?: PredecessorGate; includeHandoff?: boolean },
): Promise<DependInfo[]> {
  // 선행 기준 — 호출부가 이미 읽었으면 그 값(claim 라우트는 거부 문구도 기준에 맞춘다). 판독 실패는 throw(게이트 재료 — 호출부 500)
  const gate = args.gate ?? await loadPredecessorGate(admin, args.projectId)
  const { data: items, error } = await admin
    .from('wbs_items').select('id, external_ref, stage, actual_pct, dev_workflow')
    .eq('project_id', args.projectId).in('external_ref', args.depends)
  if (error) throw new Error(`선행 항목 조회 실패: ${error.message}`) // 게이트 재료 — 위장 금지(호출부 500)
  const byRef = new Map(
    (items ?? []).map((i) => [(i as { external_ref: string }).external_ref, i]) as Array<
      [string, { id: string; stage: string | null; actual_pct: number | string | null; dev_workflow: boolean | null }]
    >,
  )
  const out: DependInfo[] = []
  // 기존 선행 충족 규칙은 유지하되 재발행 후 예전 보고를 새 인수인계로 쓰지 않는다.
  const candidates = new Map<string, { result: DependInfo; handoff: NonNullable<DependInfo['handoff']> }>()
  for (const ref of args.depends) {
    const item = byRef.get(ref)
    if (!item) { out.push({ external_ref: ref, stage: null, branch: null, head_sha: null, order_approved: false, actual_pct: null, reached: false }); continue }
    // 최근 approved 주문 → 최신 completion 보고의 evidence
    let branch: string | null = null
    let headSha: string | null = null
    let handoff: DependInfo['handoff']
    const { data: order, error: orderErr } = await admin
      .from('agent_work_orders').select('id').eq('project_id', args.projectId).eq('wbs_item_id', item.id).eq('status', 'approved')
      .order('updated_at', { ascending: false }).limit(1).maybeSingle()
    // 게이트 재료 — 위장 금지(호출부 500). 조회가 깨진 것과 선행이 미승인인 것이 똑같이
    // order_approved:false 로 나오면 둘을 구별할 방법이 없다(2026-08-27 추적이 여기서 헤맸다).
    if (orderErr) throw new Error(`선행 주문 조회 실패: ${orderErr.message}`)
    if (order) {
      const { data: rep, error: repErr } = await admin
        .from('agent_work_reports').select(args.includeHandoff ? 'id, evidence, summary, links, created_at, review_action' : 'evidence')
        .eq('work_order_id', (order as { id: string }).id)
        .eq('kind', 'completion').order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1).maybeSingle()
      if (repErr) throw new Error(`선행 완료 보고 조회 실패: ${repErr.message}`)
      const ev = (rep as { evidence?: Record<string, unknown> } | null)?.evidence ?? {}
      branch = typeof ev.branch === 'string' ? ev.branch : null
      headSha = typeof ev.head_sha === 'string' ? ev.head_sha : null
      const report = rep as { id: string; summary: string; links: unknown; created_at: string; review_action: string | null } | null
      if (args.includeHandoff && report?.review_action === 'approve' && report.summary?.trim()) {
        handoff = {
          order_id: order.id, report_id: report.id, reported_at: report.created_at,
          summary: report.summary, artifacts: officeEvidence(ev, report.links),
        }
      }
    }
    const actualPct = item.actual_pct == null ? null : Number(item.actual_pct)
    const result: DependInfo = {
      external_ref: ref, stage: item.stage, branch, head_sha: headSha, order_approved: order !== null, actual_pct: actualPct,
      reached: predecessorReachedFor({ stage: item.stage, orderApproved: order !== null, actualPct, devWorkflow: item.dev_workflow === true }, gate),
    }
    out.push(result)
    if (handoff && result.reached) candidates.set(item.id, { result, handoff })
  }
  if (candidates.size) {
    // 전체 선행에 한 번만 조회한다. 내림차순이라 응답 한도 밖의 항목은 인계 자료를 생략한다.
    const current = await admin.from('agent_work_orders').select('id, wbs_item_id, status')
      .eq('project_id', args.projectId).in('wbs_item_id', [...candidates.keys()])
      .order('created_at', { ascending: false }).order('id', { ascending: false })
    if (current.error) {
      console.error('[agent-api] 선행 인계 자료 확인 실패:', current.error.message)
    } else {
      for (const row of current.data) {
        const candidate = candidates.get(row.wbs_item_id)
        if (!candidate) continue
        candidates.delete(row.wbs_item_id)
        if (row.status === 'approved' && row.id === candidate.handoff.order_id) candidate.result.handoff = candidate.handoff
      }
    }
  }
  return out
}
