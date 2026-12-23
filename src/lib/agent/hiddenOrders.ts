/**
 * 화면에 보이지 않는 살아 있는 주문을 프로젝트 단위로 치운다(2026-12-23 점검). 두 가지다:
 *  - 끝난 작업에 남은 착수 대기 주문 — 위임 표·좌석표가 그리지 않고 PC 의 목록·착수에서도 빠진다(isFinishedWork).
 *  - 주인 없는 주문 — 작업이 지워져 항목 칸이 빈 주문. 화면은 작업을 축으로 그리므로 나오지 않는다(itemDeletion).
 * 둘 다 사람이 찾을 수도 치울 수도 없는데, "살아 있는 주문이 하나라도 있으면 거부"하는 프로젝트 강제 완료(force_complete_project, 0070)는
 * 이것에도 막힌다 — 화면은 "승인 또는 위임을 정리하세요" 라고 하지만 정리할 것이 보이지 않는다.
 * 끝난 작업이라도 쥔 주문(claimed·reported)은 건드리지 않는다 — 결과가 바뀌는 중이고 화면에도 보인다.
 */
import type { AdminClient } from '@/lib/supabase/adminFor'
import { fetchAllByKeyset, fetchInChunks, type PageResult } from '@/lib/data/paging'
import { FINISHED_WORK_FILTER } from '@/lib/domain/agentWork'
import { cancelOrdersOfDeletedItems } from '@/lib/agent/itemDeletion'

/** count — 취소한 주문 수. error 는 로그용 원문이다(응답에 싣지 않는다). 도중에 실패하면 앞서 취소한 것은 취소된 채로 둔다 — 다시 불러도 된다. */
export async function cancelHiddenOrders(admin: AdminClient, projectId: string): Promise<{ ok: true; count: number } | { ok: false; error: string }> {
  const orphans = await cancelOrdersOfDeletedItems(admin, projectId)
  if (!orphans.ok) return orphans
  let count = orphans.count
  try {
    // 끝까지 읽고 나눠 쓴다 — 하나라도 남으면 강제 완료가 또 거부된다
    const stale = await fetchAllByKeyset<{ id: string }>('끝난 작업의 착수 대기 주문', r => r.id, (after, limit) => {
      const q = admin.from('agent_work_orders').select('id, wbs_items!inner(id)', { count: 'exact' })
        .eq('project_id', projectId).eq('status', 'ready').or(FINISHED_WORK_FILTER, { referencedTable: 'wbs_items' })
      return (after ? q.gt('id', after.id) : q).order('id').limit(limit) as unknown as PromiseLike<PageResult<{ id: string }>>
    })
    await fetchInChunks(stale.map(o => o.id), async ids => {
      // 읽은 뒤 착수된 주문은 치우지 않는다 — 아직 착수 대기인 것만. 읽고 취소하는 사이에 누가 그 작업을 다시 열면(실적을 낮추면) 그 주문도
      // 취소되어 위임된 작업에 주문이 없게 된다 — 요청 한 번 간격이라 막지 않는다(위임을 껐다 켜면 다시 나간다)
      const { error, count: n } = await admin.from('agent_work_orders')
        .update({ status: 'cancelled', updated_at: new Date().toISOString() }, { count: 'exact' })
        .eq('project_id', projectId).eq('status', 'ready').in('id', ids)
      if (error) throw new Error(error.message)
      count += n ?? 0
      return []
    })
    return { ok: true, count }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}
