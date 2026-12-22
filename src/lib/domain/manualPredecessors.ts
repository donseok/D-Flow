// 화면에서 그은 선후행 선(task_dependencies)의 충족 판정 — 순수 함수.
// claim 게이트(src/lib/agent/depends.ts)·후속 알림·에이전트 화면의 착수 대기 사유(src/lib/data/manualUnmet.ts)가 모두 이 함수를 쓴다.
// 세 곳이 따로 판정하면 서버는 착수를 거부하는데 화면은 "곧 집어갑니다" 라고 말하게 된다(계약 v2.8, 2026-12-22).
import { predecessorReachedFor, type PredecessorGate } from './agentWork'
import type { UnmetDepend } from './waitReason'

export interface ManualLink { predecessorId: string; type: 'FS' | 'SS' }
/** 판정에 쓰는 WBS 행 — 표시용 칸(code·name)은 미충족 목록을 만들 때만 쓴다 */
export interface ManualPredRow {
  id: string; parent_id?: string | null; code?: string | null; name?: string | null
  stage: string | null; actual_pct: number | string | null; dev_workflow: boolean | null
}

/** parent_id → 자식 행들 */
export function childrenIndex<R extends ManualPredRow>(rows: readonly R[]): Map<string, R[]> {
  const kids = new Map<string, R[]>()
  for (const r of rows) {
    if (!r.parent_id) continue
    const list = kids.get(r.parent_id)
    if (list) list.push(r); else kids.set(r.parent_id, [r])
  }
  return kids
}

/** 묶음(하위가 있는 행)의 맨 아래 작업들. 묶음이 아니면 null. parent_id 순환(데이터 오류)에도 끝난다 */
export function leafDescendants<R extends ManualPredRow>(id: string, kids: ReadonlyMap<string, R[]>): R[] | null {
  const first = kids.get(id)
  if (!first?.length) return null
  const leaves: R[] = []
  const seen = new Set<string>([id])
  const stack = [...first]
  while (stack.length) {
    const r = stack.pop()!
    if (seen.has(r.id)) continue
    seen.add(r.id)
    const below = kids.get(r.id)
    if (below?.length) stack.push(...below); else leaves.push(r)
  }
  return leaves
}

const pct = (r: ManualPredRow): number | null => (r.actual_pct == null ? null : Number(r.actual_pct))
const finished = (r: ManualPredRow, approved: boolean, gate: PredecessorGate) =>
  predecessorReachedFor({ stage: r.stage, orderApproved: approved, actualPct: pct(r), devWorkflow: r.dev_workflow === true }, gate)
const started = (r: ManualPredRow) => { const v = pct(r); return typeof v === 'number' && Number.isFinite(v) && v > 0 }

/**
 * 화면 선 한 건의 충족 여부.
 * - FS: 선행이 프로젝트의 선행 기준(predecessorReachedFor)으로 끝나야 한다 — depends 축과 같은 함수다.
 * - SS: 선행이 시작했거나(실적 > 0) 이미 끝났으면 된다.
 * - 선행이 묶음이면 맨 아래 작업들로 판정한다(FS 는 모두 끝남, SS 는 하나라도 시작). 묶음의 실적은 화면이 하위에서 계산할 뿐
 *   행에는 없어서, 행의 값만 보면 하위가 다 끝나도 영원히 미충족이다.
 */
export function manualLinkReached<R extends ManualPredRow>(
  type: 'FS' | 'SS', target: R, kids: ReadonlyMap<string, R[]>, isApproved: (itemId: string) => boolean, gate: PredecessorGate,
): boolean {
  const leaves = leafDescendants(target.id, kids)
  if (leaves) {
    const done = leaves.length > 0 && leaves.every(l => finished(l, isApproved(l.id), gate))
    return type === 'SS' ? done || leaves.some(l => started(l) || finished(l, isApproved(l.id), gate)) : done
  }
  const done = finished(target, isApproved(target.id), gate)
  return type === 'SS' ? done || started(target) : done
}

/** 승인 주문이 있는지 물어볼 항목 — 선의 선행과(묶음이면) 그 맨 아래 작업들 */
export function approvalCandidates<R extends ManualPredRow>(links: readonly ManualLink[], tree: readonly R[]): string[] {
  const kids = childrenIndex(tree)
  const ids = new Set<string>()
  for (const l of links) {
    const leaves = leafDescendants(l.predecessorId, kids)
    if (leaves) for (const x of leaves) ids.add(x.id); else ids.add(l.predecessorId)
  }
  return [...ids]
}

/** 한 항목의 화면 선 가운데 충족되지 않은 선행 — 착수 대기 사유의 재료. 같은 선행을 가리키는 선은 첫 선만 본다(게이트와 같다) */
export function unmetManualPredecessors<R extends ManualPredRow>(
  links: readonly ManualLink[], tree: readonly R[], isApproved: (itemId: string) => boolean, gate: PredecessorGate,
): UnmetDepend[] {
  const byId = new Map(tree.map(r => [r.id, r]))
  const kids = childrenIndex(tree)
  const seen = new Set<string>()
  const out: UnmetDepend[] = []
  for (const l of links) {
    if (seen.has(l.predecessorId)) continue
    seen.add(l.predecessorId)
    const p = byId.get(l.predecessorId)
    if (!p) { out.push({ ref: l.predecessorId, found: false }); continue }
    if (manualLinkReached(l.type, p, kids, isApproved, gate)) continue
    out.push({ ref: p.code || p.name || p.id, itemId: p.id, found: true, code: p.code ?? '', name: p.name ?? '', stage: p.stage })
  }
  return out
}
