import type { AgentOrderStatus } from './agentWork'

export interface WeekReportRow {
  summary: string
  kind: 'progress' | 'completion'
  percent: number
  review_action: 'approve' | 'reject' | null
  agent_work_orders: {
    status: AgentOrderStatus
    claimed_by_user_id: string | null
    wbs_items: { id: string; code: string; name: string; assignee_member_id: string | null }
  }
}

export type WeekTask = {
  itemId: string; code: string; name: string; summary: string; percent: number
  result: 'approved' | 'submitted' | 'rework' | 'progress'
}

/** 주 안에서 보고 시각·ID 내림차순으로 받은 행들. 재발행된 작업도 한 줄로 정리한다. */
export function weekTasks(rows: WeekReportRow[], mine?: { userId: string; memberIds: Set<string> }) {
  const tasks = new Map<string, WeekTask>()
  for (const row of rows) {
    const order = row.agent_work_orders
    const item = order.wbs_items
    if (order.status === 'cancelled' || tasks.has(item.id)) continue
    if (mine && order.claimed_by_user_id !== mine.userId && !mine.memberIds.has(item.assignee_member_id ?? '')) continue
    const result = row.kind === 'progress' ? 'progress' : row.review_action === 'reject' ? 'rework'
      : order.status === 'approved' && row.review_action === 'approve' ? 'approved' : 'submitted'
    tasks.set(item.id, { itemId: item.id, code: item.code, name: item.name, summary: row.summary, percent: row.percent, result })
  }
  return [...tasks.values()]
}
