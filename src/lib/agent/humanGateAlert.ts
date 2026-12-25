import 'server-only'
// 결정 대기 알림 — 에이전트가 사람의 답을 기다리며 멈추면(심박 phase=blocked) 담당자·점유자·프로젝트 관리자의 알림함에 한 번 알린다.
// 그 전에는 오피스 화면을 보고 있어야만 알 수 있었다(알림 유형은 설정에만 있고 만드는 코드가 없었다).
// 받는 사람은 끊김 알림과 같다. 점유한 계정도 받는다 — 신호를 보낸 것은 그 계정의 PC 이고 사람은 모른다.
import { createAdminClient } from '@/lib/supabase/admin'
import { emitNotification } from '@/lib/notify/emit'
import { activeRosters } from '@/lib/agent/activeRoster'
import { offlineOwnerName, offlineRecipients } from '@/lib/domain/offlineAlert'
import { humanGateDetail, humanGateKey, type PriorSignal } from '@/lib/domain/humanGate'

export type GatedOrder = PriorSignal & { id: string; project_id: string; wbs_item_id: string | null; claimed_by_user_id: string | null }

/** 호출자(심박 라우트)가 소유·모듈 판정과 갱신을 마친 주문만 넘긴다. 조회가 실패하면 던진다 — 심박의 응답은 이미 나간 뒤다. */
export async function alertHumanGate(order: GatedOrder, signal: { agent: string; note: string | null }): Promise<void> {
  const admin = createAdminClient()
  const [rosters, item] = await Promise.all([
    activeRosters(admin, [order.project_id], '결정 대기 알림의 명단'),
    (async () => {
      if (!order.wbs_item_id) return null
      const { data, error } = await admin.from('wbs_items').select('name, assignee_member_id').eq('id', order.wbs_item_id).maybeSingle()
      if (error) throw new Error(`결정 대기 알림의 항목 조회 실패: ${error.message}`)
      return data as { name: string; assignee_member_id: string | null } | null
    })(),
  ])
  const roster = rosters.get(order.project_id) ?? []
  const recipients = offlineRecipients(roster, { assigneeMemberId: item?.assignee_member_id ?? null, claimerUserId: order.claimed_by_user_id })
  if (recipients.length === 0) return
  await emitNotification({
    type: 'work.human_gate', projectId: order.project_id, actorUserId: order.claimed_by_user_id, includeActor: true,
    entityType: 'agent_order', entityId: order.id,
    payload: {
      title: item?.name ?? '작업',
      detail: humanGateDetail({ agent: signal.agent, ownerName: offlineOwnerName(roster, order.claimed_by_user_id) }, signal.note),
      href: `/p/${order.project_id}/agents/office`,
    },
    recipientUserIds: recipients,
    dedupeKey: humanGateKey(order.id, order),
  })
}
