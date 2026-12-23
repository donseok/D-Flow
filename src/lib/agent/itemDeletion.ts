/**
 * 작업을 지울 때 그 작업(과 하위 전체)에 걸린 에이전트 주문(2026-12-23 점검 4.2-③).
 *
 * 주문의 wbs_item_id 는 ON DELETE SET NULL 이다 — 작업을 지우면 주문은 지워지지 않고 주인 없이 남는다. 위임·승인 화면과 좌석표는
 * 작업을 축으로 그리므로 그 주문은 사람 눈에서 사라지는데, 쥐고 있던 에이전트는 계속 일한다(보고가 갈 곳이 없다).
 *  - 작업 하나(와 하위)를 지울 때(deleteWbsItem): 삭제 앞에서 살아 있는 주문을 읽는다. 쥔 주문(claimed·reported)이 있으면 호출부가
 *    삭제를 막는다 — 에이전트가 쥔 작업은 사람이 바꾸지 못한다는 원칙(stageLockedForHuman)과 같다. 지운 뒤 읽어 둔 주문을 취소한다.
 *    먼저 취소하지 않는다 — 삭제가 실패하면 살아 있는 작업이 상주 주문을 잃는다.
 *  - 전체 교체 가져오기: 프로젝트의 작업을 모두 지우고 새로 만든다. 지운 뒤 그 프로젝트의 주인 없는 주문을 모두 취소한다.
 *
 * 읽기는 끝까지 읽는다(쪽 넘김 + 목록 나눠 싣기) — 잘린 목록으로 "쥔 주문 없음"을 판정하면 그대로 지워진다.
 */
import type { AdminClient } from '@/lib/supabase/adminFor'
import { fetchAllByKeyset, fetchInChunks } from '@/lib/data/paging'
import { AGENT_HELD_ORDER_STATUSES } from '@/lib/domain/agentWork'

/** 내려가는 깊이의 상한 — WBS 는 8단까지다. 넘으면 부모 사슬이 돌고 있다는 뜻이라 멈춘다(끝없이 돌지 않는다). */
const MAX_DEPTH = 32
/** 살아 있는 주문 — 착수 대기 + 쥔 주문. 항목당 하나다(부분 유니크 색인). 승인·취소된 주문은 이력이라 건드리지 않는다 */
const LIVE_ORDER_STATUSES = ['ready', ...AGENT_HELD_ORDER_STATUSES]

export type SubtreeOrders =
  /** parentId — 지울 작업의 부모(최상위면 null). 마지막 하위였으면 지운 뒤 다시 맨 아래 작업이 된다 */
  | { ok: true; orderIds: string[]; heldCount: number; parentId: string | null }
  /** at — 어느 조회가 실패했는가(호출부가 고정 문구를 고른다). error 는 로그용 원문이다 — 응답에 싣지 않는다 */
  | { ok: false; at: 'items' | 'orders'; error: unknown }

/** 그 작업과 하위 전체의 id — 한 층씩 내려간다. throw: 조회 실패·잘림·깊이 초과 */
async function subtreeItemIds(admin: AdminClient, projectId: string, rootId: string): Promise<string[]> {
  const seen = new Set<string>([rootId])
  let frontier = [rootId]
  for (let depth = 0; frontier.length > 0; depth++) {
    if (depth >= MAX_DEPTH) throw new Error(`하위 항목이 ${MAX_DEPTH}단을 넘습니다 — 부모 사슬이 돌고 있을 수 있습니다`)
    // 부모 목록은 나눠 싣고(주소 길이 한도), 묶음마다 자식을 키셋으로 끝까지 읽는다(자식 수는 응답 상한을 넘을 수 있다)
    const children = await fetchInChunks(frontier, parents => fetchAllByKeyset<{ id: string }>('하위 항목', r => r.id, (after, limit) => {
      let q = admin.from('wbs_items').select('id', { count: 'exact' }).eq('project_id', projectId).in('parent_id', parents).order('id').limit(limit)
      if (after) q = q.gt('id', after.id)
      return q
    }))
    frontier = []
    for (const c of children) if (!seen.has(c.id)) { seen.add(c.id); frontier.push(c.id) }
  }
  return [...seen]
}

async function parentIdOf(admin: AdminClient, projectId: string, itemId: string): Promise<string | null> {
  const { data, error } = await admin.from('wbs_items').select('parent_id').eq('project_id', projectId).eq('id', itemId).maybeSingle()
  if (error) throw new Error(`부모 항목 조회 실패: ${error.message}`)
  return (data as { parent_id: string | null } | null)?.parent_id ?? null
}

/** 지울 작업(과 하위 전체)에 걸린 살아 있는 주문의 id 와, 그 가운데 쥔 주문의 수, 그 작업의 부모. 실패는 값으로 돌려준다(호출부가 삭제를 멈춘다). */
export async function loadSubtreeOrders(admin: AdminClient, projectId: string, rootId: string): Promise<SubtreeOrders> {
  let itemIds: string[]
  let parentId: string | null
  try {
    [itemIds, parentId] = await Promise.all([subtreeItemIds(admin, projectId, rootId), parentIdOf(admin, projectId, rootId)])
  } catch (e) {
    return { ok: false, at: 'items', error: e }
  }
  try {
    // 살아 있는 주문은 항목당 하나라 묶음(≤100개)의 응답이 잘리지 않는다
    const live = await fetchInChunks(itemIds, async ids => {
      const { data, error } = await admin.from('agent_work_orders').select('id, status')
        .eq('project_id', projectId).in('wbs_item_id', ids).in('status', LIVE_ORDER_STATUSES)
      if (error) throw new Error(error.message)
      return (data ?? []) as Array<{ id: string; status: string }>
    })
    return { ok: true, orderIds: live.map(o => o.id), heldCount: live.filter(o => o.status !== 'ready').length, parentId }
  } catch (e) {
    return { ok: false, at: 'orders', error: e }
  }
}

/**
 * 작업이 지워진 뒤 — 주인 없이 남은 살아 있는 주문을 취소한다. orderIds 는 삭제 앞에서 읽어 둔 그 범위의 주문이고, 없으면 그 프로젝트
 * 전체다(전체 교체 가져오기). 항목 칸이 빈(= 작업이 실제로 지워진) 주문만 취소한다: 삭제가 오류 없이 0행이었으면(RLS) 작업은 살아 있고
 * 그 주문도 살아 있어야 한다. 착수 대기로 읽은 주문이 그새 착수됐어도 취소한다 — 작업이 이미 없다. 점유 흔적을 지우는 것은 위임 해제·
 * 중단과 같고(delegation.ts), 쥐고 있던 PC 는 다음 신호에서 409 cancelled 를 받아 멈춘다.
 */
export async function cancelOrdersOfDeletedItems(
  admin: AdminClient, projectId: string, orderIds?: readonly string[],
): Promise<{ ok: true; count: number } | { ok: false; error: string }> {
  const payload = {
    status: 'cancelled', claimed_by_credential_id: null, claimed_by: null, claimed_by_user_id: null, claimed_at: null,
    updated_at: new Date().toISOString(),
  }
  const orphans = () => admin.from('agent_work_orders').update(payload, { count: 'exact' })
    .eq('project_id', projectId).in('status', LIVE_ORDER_STATUSES).is('wbs_item_id', null)
  try {
    let count = 0
    const run = async (q: PromiseLike<{ error: { message: string } | null; count: number | null }>) => {
      const res = await q
      if (res.error) throw new Error(res.error.message)
      count += res.count ?? 0
    }
    if (orderIds === undefined) await run(orphans())
    else await fetchInChunks(orderIds, async ids => { await run(orphans().in('id', ids)); return [] })
    return { ok: true, count }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}
