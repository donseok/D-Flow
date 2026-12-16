/**
 * 위임 표의 행에서 그때그때 계산하는 표시값 — 줄 순서·개요 번호·완료 숨김. 규칙은 작업 계획의 것(wbsDerived·hideDone)을 그대로 쓴다.
 * 같은 작업이 두 화면에서 다른 번호로 보이거나, 한쪽에서만 숨는 일이 없게 여기 한 곳에서 잇는다.
 */
import type { HubRow } from './agentHub'
import { computeHideDone, type HideDoneNode, type HideDoneResult } from './hideDone'
import { outlineNumbers } from './wbsDerived'

/** 순서를 맞출 작업 계획 트리의 최소 모양 — ComputedItem 이 구조적으로 만족한다 */
interface PlanNode { id: string; parentId: string | null; sortOrder: number; children: readonly PlanNode[] }

/**
 * 줄 순서를 작업 계획과 맞춘다. 허브는 정렬값이 같은 형제를 코드 순으로, 작업 계획은 id 순(담당 분리 행은 팀 순)으로 세워
 * 같은 작업의 번호가 달라질 수 있다. 다만 트리는 페이지를 열 때 실려 온 것이라, 그 뒤에 누가 작업을 더하거나 옮겼으면
 * (항목·부모·정렬값 중 하나라도 다르면) 방금 받은 허브의 순서가 정본이다 — 받은 배열을 그대로 돌려준다.
 */
export function rowsInPlanOrder(rows: readonly HubRow[], plan: readonly PlanNode[]): readonly HubRow[] {
  const at = new Map<string, { index: number; node: PlanNode }>()
  const walk = (ns: readonly PlanNode[]) => ns.forEach(node => { at.set(node.id, { index: at.size, node }); walk(node.children) })
  walk(plan)
  const same = at.size === rows.length && rows.every(r => {
    const node = at.get(r.itemId)?.node
    return node !== undefined && node.parentId === r.parentId && node.sortOrder === r.sortOrder
  })
  return same ? [...rows].sort((a, b) => at.get(a.itemId)!.index - at.get(b.itemId)!.index) : rows
}

type RowNode = HideDoneNode & { children: RowNode[] }

/** 행(전위 순서)을 트리로 — 부모가 목록에 없는 행은 뿌리로 둔다(허브가 그리는 모양과 같다) */
function rowTree(rows: readonly HubRow[], actualPct: (r: HubRow) => number): RowNode[] {
  const byId = new Map<string, RowNode>(rows.map(r => [r.itemId, { id: r.itemId, actualPct: actualPct(r), children: [] }]))
  const roots: RowNode[] = []
  for (const r of rows) {
    const parent = r.parentId === null ? undefined : byId.get(r.parentId)
    ;(parent ? parent.children : roots).push(byId.get(r.itemId)!)
  }
  return roots
}

/** 항목 id → 개요 번호(1.2.1). 걸러 보기·접기와 무관하게 전체 줄로 매긴다 — 보기를 바꿔도 번호가 바뀌지 않는다 */
export function hubOutlineNumbers(rows: readonly HubRow[]): Map<string, string> {
  return outlineNumbers(rowTree(rows, () => 0))
}

const NONE: ReadonlySet<string> = new Set()

/**
 * 완료 숨김 — 규칙은 작업 계획과 같다(전부 끝난 구간은 숨기고, 덜 끝난 구간의 끝난 작업은 흐리게).
 * 할 일이 남은 줄은 실적이 100% 여도 끝난 것으로 치지 않아 그 구간째 남는다: 살아 있는 주문(대기·작업 중·승인 대기)이 있는 작업과
 * 화면이 지금 손대고 있는 줄(keep — 글을 쓰는 중이거나 실패·경고가 떠 있는 줄). 승인할 일이 숨김 때문에 안 보이면 안 된다.
 */
export function hideDoneRows(rows: readonly HubRow[], keep: ReadonlySet<string> = NONE): HideDoneResult {
  const finished = (r: HubRow) => r.done && (r.order === null || r.order.status === 'approved') && !keep.has(r.itemId)
  return computeHideDone(rowTree(rows, r => (finished(r) ? 100 : 0)))
}
