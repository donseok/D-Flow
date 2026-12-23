import type { AdminClient } from '@/lib/minutes/externalApi'
import { HANDOFF_ORDER_COLUMNS, orderIgnoredByHandoff, predecessorReachedFor, type PredecessorGate } from '@/lib/domain/agentWork'
import { officeEvidence, type OfficeEvidence } from '@/lib/domain/officeEvidence'
import { loadPredecessorGate } from '@/lib/agent/predecessorGate'
import { childrenIndex, leafDescendants, manualLinkReached, type ManualLink } from '@/lib/domain/manualPredecessors'
import { fetchAllByKeyset, fetchInChunks, type PageResult } from '@/lib/data/paging'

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
  /** work:read 범위. 최신 주문이 승인된 경우만 제공하는 참고 자료다(끝난 작업에 남은, 아무도 손대지 않은 착수 대기·취소 주문은 지나친다 — orderIgnoredByHandoff). */
  handoff?: { order_id: string; report_id: string; reported_at: string; summary: string; artifacts: OfficeEvidence }
  /**
   * 계약 v2.8 — 화면에서 그은 선(task_dependencies)에서 온 선행에만 실린다(`'manual'`). wbs.md depends 에서 온 선행은 이 키가 없다.
   * 이 선행의 `external_ref` 는 식별자가 아니라 표시 이름이다(external_ref 가 없으면 항목 이름, 행을 못 찾으면 항목 id).
   */
  origin?: 'manual'
  /** 계약 v2.8 — `origin: 'manual'` 인 선행의 항목 이름. 행을 못 찾았으면 없다. */
  name?: string
  /**
   * 계약 v2.9 — 선행이 완료 보고를 올리고 **승인을 기다리는 중**일 때 그 보고의 증적. 승인된 주문이 없고 승인 대기(reported) 주문의
   * 최신 완료 보고에 head_sha 가 있을 때만 실린다. 기본 선행 기준(reached)은 검수 대기도 끝남으로 쳐서 후속의 착수를 허용하는데,
   * 그때 선행의 코드는 아직 기본 브랜치에 없다. 킷은 이 커밋이 현재 브랜치에 들어 있지 않으면 착수를 거부한다(dflow.sh check_depends_local).
   */
  pending?: { order_id: string; branch: string | null; head_sha: string }
}

/** 화면에서 그은 선 한 줄 — 이 항목이 후행인 것만 */
export type { ManualLink }

/**
 * 이 항목의 선행을 가리키는 화면 선(task_dependencies). 계약 v2.8 부터 claim 게이트가 이 선도 막는다 —
 * 웹에서 만든 항목은 external_ref 가 없어 depends 를 쓸 수 없고, 순서를 표현할 길이 이 선뿐이다.
 * 조회 실패는 위장하지 않고 throw — "선 없음" 으로 삼키면 막아야 할 착수가 통과한다(호출부 500).
 */
export async function loadManualLinks(admin: AdminClient, args: { projectId: string; itemId: string }): Promise<ManualLink[]> {
  const { data, error } = await admin
    .from('task_dependencies').select('predecessor_id, dependency_type')
    .eq('project_id', args.projectId).eq('successor_id', args.itemId)
  if (error) throw new Error(`선행 연결 조회 실패: ${error.message}`)
  return ((data ?? []) as Array<{ predecessor_id: string; dependency_type: string }>)
    .map(r => ({ predecessorId: r.predecessor_id, type: r.dependency_type === 'SS' ? 'SS' as const : 'FS' as const }))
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
  args: { projectId: string; depends: string[]; gate?: PredecessorGate; includeHandoff?: boolean; includePending?: boolean; manualLinks?: ManualLink[] },
): Promise<DependInfo[]> {
  const manualLinks = args.manualLinks ?? []
  if (args.depends.length === 0 && manualLinks.length === 0) return []
  // 선행 기준 — 호출부가 이미 읽었으면 그 값(claim 라우트는 거부 문구도 기준에 맞춘다). 판독 실패는 throw(게이트 재료 — 호출부 500)
  const gate = args.gate ?? await loadPredecessorGate(admin, args.projectId)
  type PredRow = { id: string; name?: string | null; external_ref?: string | null; stage: string | null; actual_pct: number | string | null; dev_workflow: boolean | null }
  /** 판정할 선행 한 건 — item 이 null 이면 행을 찾지 못한 것(미충족, fail-closed) */
  type Target = { label: string; item: PredRow | null; link: ManualLink | null }
  const targets: Target[] = []
  const specItemIds = new Set<string>()
  const pct = (r: PredRow) => (r.actual_pct == null ? null : Number(r.actual_pct))
  const finishedRow = (r: PredRow, orderApproved: boolean) =>
    predecessorReachedFor({ stage: r.stage, orderApproved, actualPct: pct(r), devWorkflow: r.dev_workflow === true }, gate)
  /** 묶음인 화면 선 선행 → 그 아래 맨 끝 작업들 */
  const leavesByTarget = new Map<string, PredRow[]>()
  let kids: Map<string, Array<PredRow & { parent_id: string | null }>> = new Map()
  const approvedLeafIds = new Set<string>()
  if (args.depends.length > 0) {
    const { data: items, error } = await admin
      .from('wbs_items').select('id, external_ref, stage, actual_pct, dev_workflow')
      .eq('project_id', args.projectId).in('external_ref', args.depends)
    if (error) throw new Error(`선행 항목 조회 실패: ${error.message}`) // 게이트 재료 — 위장 금지(호출부 500)
    const byRef = new Map(((items ?? []) as unknown as PredRow[]).map((i) => [i.external_ref as string, i]))
    for (const ref of args.depends) {
      const item = byRef.get(ref) ?? null
      if (item) specItemIds.add(item.id)
      targets.push({ label: ref, item, link: null })
    }
  }
  // 화면 선의 선행 — 같은 선행이 depends 에도 있으면 depends 쪽 한 건만 둔다(FS 로 더 엄격하고, 응답에 두 번 싣지 않는다)
  const links = manualLinks.filter((l, i) => !specItemIds.has(l.predecessorId) && manualLinks.findIndex(o => o.predecessorId === l.predecessorId) === i)
  if (links.length > 0) {
    const { data: items, error } = await admin
      .from('wbs_items').select('id, name, external_ref, stage, actual_pct, dev_workflow')
      .eq('project_id', args.projectId).in('id', links.map(l => l.predecessorId))
    if (error) throw new Error(`선행 항목 조회 실패: ${error.message}`)
    const byId = new Map(((items ?? []) as unknown as PredRow[]).map((i) => [i.id, i]))
    for (const link of links) {
      const item = byId.get(link.predecessorId) ?? null
      targets.push({ label: item?.external_ref || item?.name || link.predecessorId, item, link })
    }
    // 화면 선은 묶음(하위가 있는 행)에도 그을 수 있다. 묶음의 실적은 화면이 하위에서 계산할 뿐(rollup.ts) 행에는 없어서,
    // 행의 값만 보면 하위가 다 끝나도 영원히 미충족이다. 묶음은 맨 아래 작업들로 판정한다 — 화면의 롤업 100 과 같은 뜻이다.
    // 나무는 끝까지 읽는다 — 한 번에 읽으면 응답 상한(1,000행)에서 조용히 잘려, 묶음의 하위 일부만 보고 "끝남" 으로 판정한다(착수 게이트 재료).
    type TreeRow = PredRow & { parent_id: string | null }
    const tree = await fetchAllByKeyset<TreeRow>('선행 하위 항목', r => r.id, (after, limit) => {
      const q = admin.from('wbs_items').select('id, parent_id, stage, actual_pct, dev_workflow', { count: 'exact' }).eq('project_id', args.projectId)
      return (after ? q.gt('id', after.id) : q).order('id').limit(limit) as unknown as PromiseLike<PageResult<TreeRow>>
    })
    kids = childrenIndex(tree)
    for (const t of targets) {
      if (!t.link || !t.item) continue
      const leaves = leafDescendants(t.item.id, kids)
      if (leaves) leavesByTarget.set(t.item.id, leaves)
    }
    const pendingLeafIds = [...leavesByTarget.values()].flat().filter(l => !finishedRow(l, false)).map(l => l.id)
    // 나눠 조회한다 — 큰 묶음(단계 전체 등)의 하위 id 를 한 주소에 다 실으면 게이트웨이가 거부해(로컬 414·운영 400) 착수 판정이 500 으로 죽는다
    const approved = await fetchInChunks(pendingLeafIds, async (ids) => {
      const { data, error: aErr } = await admin
        .from('agent_work_orders').select('wbs_item_id').eq('project_id', args.projectId).in('wbs_item_id', ids).eq('status', 'approved')
      if (aErr) throw new Error(`선행 하위 주문 조회 실패: ${aErr.message}`)
      return (data ?? []) as Array<{ wbs_item_id: string }>
    })
    for (const a of approved) approvedLeafIds.add(a.wbs_item_id)
  }
  const out: DependInfo[] = []
  // 기존 선행 충족 규칙은 유지하되 재발행 후 예전 보고를 새 인수인계로 쓰지 않는다.
  const candidates = new Map<string, { result: DependInfo; handoff: NonNullable<DependInfo['handoff']> }>()
  for (const { label: ref, item, link } of targets) {
    const manual = link ? { origin: 'manual' as const, ...(item?.name ? { name: item.name } : {}) } : {}
    if (!item) { out.push({ external_ref: ref, stage: null, branch: null, head_sha: null, order_approved: false, actual_pct: null, reached: false, ...manual }); continue }
    const leaves = leavesByTarget.get(item.id)
    if (link && leaves) {
      // 묶음 선행 — 승인 주문·증적은 맨 아래 작업마다 따로 있어 한 건으로 실을 것이 없다. 충족 여부만 낸다.
      out.push({
        external_ref: ref, stage: item.stage, branch: null, head_sha: null, order_approved: false, actual_pct: pct(item),
        reached: manualLinkReached(link.type, item, kids, id => approvedLeafIds.has(id), gate), ...manual,
      })
      continue
    }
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
    // 승인 대기 중인 선행의 증적(계약 v2.9) — 승인된 주문이 없을 때만. 살아 있는 주문은 항목마다 하나라 reported 는 많아야 한 건이다.
    let pending: DependInfo['pending']
    if (args.includePending && !order) {
      const { data: waiting, error: waitErr } = await admin
        .from('agent_work_orders').select('id').eq('project_id', args.projectId).eq('wbs_item_id', item.id).eq('status', 'reported')
        .order('updated_at', { ascending: false }).limit(1).maybeSingle()
      // 킷의 착수 전 검사 재료 — "승인 대기 없음" 으로 삼키면 선행 코드 없이 시작하는 것을 막지 못한다(호출부 500)
      if (waitErr) throw new Error(`선행 승인 대기 주문 조회 실패: ${waitErr.message}`)
      if (waiting) {
        const { data: rep, error: repErr } = await admin
          .from('agent_work_reports').select('evidence').eq('work_order_id', (waiting as { id: string }).id)
          .eq('kind', 'completion').order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1).maybeSingle()
        if (repErr) throw new Error(`선행 승인 대기 보고 조회 실패: ${repErr.message}`)
        const ev = (rep as { evidence?: Record<string, unknown> } | null)?.evidence ?? {}
        if (typeof ev.head_sha === 'string' && ev.head_sha) {
          pending = { order_id: (waiting as { id: string }).id, branch: typeof ev.branch === 'string' ? ev.branch : null, head_sha: ev.head_sha }
        }
      }
    }
    const actualPct = item.actual_pct == null ? null : Number(item.actual_pct)
    // 끝남 판정은 출신과 무관하게 한 함수다(프로젝트의 선행 기준). SS 선만 "선행이 시작했으면" 으로 넓힌다 —
    // 화면의 착수 판정(evaluateStartReadiness)·착수 대기 사유와 같은 규칙이다(manualPredecessors.ts).
    const result: DependInfo = {
      external_ref: ref, stage: item.stage, branch, head_sha: headSha, order_approved: order !== null, actual_pct: actualPct,
      reached: link ? manualLinkReached(link.type, item, kids, () => order !== null, gate) : finishedRow(item, order !== null),
      ...manual, ...(pending ? { pending } : {}),
    }
    out.push(result)
    if (handoff && result.reached) candidates.set(item.id, { result, handoff })
  }
  if (candidates.size) {
    // 전체 선행에 한 번만 조회한다. 내림차순이라 응답 한도 밖의 항목은 인계 자료를 생략한다.
    const current = await admin.from('agent_work_orders').select(HANDOFF_ORDER_COLUMNS)
      .eq('project_id', args.projectId).in('wbs_item_id', [...candidates.keys()])
      .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1, { referencedTable: 'agent_work_reports' })
    if (current.error) {
      console.error('[agent-api] 선행 인계 자료 확인 실패:', current.error.message)
    } else {
      for (const row of current.data) {
        const candidate = candidates.get(row.wbs_item_id)
        if (!candidate || orderIgnoredByHandoff(row, candidate.result)) continue
        candidates.delete(row.wbs_item_id)
        if (row.status === 'approved' && row.id === candidate.handoff.order_id) candidate.result.handoff = candidate.handoff
      }
    }
  }
  return out
}
