import 'server-only'
// 끊김 알림 훑기 — 작업을 쥔 에이전트의 신호가 30분 넘게 없으면(화면의 "끊김") 담당자·점유자·프로젝트 관리자에게 알림을 한 번 만든다.
// 2026-12-23 결정(docs/2026-12-23-agent-flow-audit.md 6.7-1): 알림만 보낸다. 작업을 푸는 것은 사람이 에이전트 오피스의 「중단」·「이어서 시작」으로 한다.
//
// 계기는 화면이다 — 누군가 D'Flow 를 열 때 셸 조회(/api/shell) 뒤에 그 사람의 명단 프로젝트를 훑는다. 알림은 화면 안(알림함)으로만 전달되므로
// "받을 사람이 화면을 열 때는 알림이 있다" 로 충분하고, 크론(하루 한 번)에 기대지 않는다. 메일 같은 화면 밖 전달이 생기면 정해진 주기의 계기가 따로 필요하다.
// 같은 끊김은 한 번만 알린다(멱등 키 = 주문 + 마지막 신호 시각 — src/lib/domain/offlineAlert.ts). 신호가 돌아왔다가 다시 끊기면 새 끊김이다.
// 발행은 기존 관문(emitNotification)의 성질을 그대로 따른다 — 이벤트를 남긴 뒤 수신자 기록이 실패하면 그 끊김은 다시 알리지 않는다(최대 한 번).
import { createAdminClient } from '@/lib/supabase/admin'
import { emitNotification } from '@/lib/notify/emit'
import { projectsWithModule } from '@/lib/modules/gate'
import { fetchAllByKeyset, fetchInChunks, type PageResult } from '@/lib/data/paging'
import { personOf } from '@/lib/data/memberSelect'
import {
  offlineAlertDetail, offlineCutoffIso, offlineEpisodes, offlineOwnerName, offlineRecipients, type OfflineOrderRow, type RosterEntry,
} from '@/lib/domain/offlineAlert'

const ORDER_COLS = 'id, project_id, wbs_item_id, status, last_heartbeat_at, heartbeat_phase, updated_at, claimed_by, claimed_by_user_id, heartbeat_agent'
/**
 * 한 묶음(프로젝트 100개)에서 보는 끊긴 주문 수 — 가장 최근에 조용해진 것부터. 오래 버려진 주문이 쌓여도 화면을 열 때마다 다 읽지 않는다.
 * 새로 끊긴 주문은 늘 맨 앞이다(심박·진행 보고가 updated_at 을 올리므로 마지막 신호 = updated_at). 상한에 닿으면 그 뒤의 더 오래된 끊김은
 * 보지 못한 것이므로 경고를 남긴다.
 */
const SWEEP_LIMIT = 100

/** offline = 이번에 본 끊긴 주문 수(화면과 같은 판정 — 모듈 판정 전), emitted = 이번에 새로 알림을 만든 수 */
export type SweepResult = { offline: number; emitted: number }

type ItemRow = { id: string; name: string; assignee_member_id: string | null }
type MemberRow = { id: string; project_id: string; access_role: string | null }

/**
 * 이 프로젝트들에서 끊긴 주문을 찾아, 아직 알리지 않은 끊김마다 알림을 만든다. 끊긴 주문이 없으면 조회 한 번으로 끝난다.
 * projectIds 는 호출자가 세션에서 확정한 것만 넘긴다(행위자의 명단 프로젝트) — 여기서는 범위를 다시 판정하지 않는다.
 * 조회가 실패하면 던진다(끊김 없음으로 넘기지 않는다). 보관된 워크스페이스와 꺼진 알림 유형은 발행 관문(emitNotification)이 닫는다.
 */
export async function sweepOfflineAlerts(projectIds: readonly string[], nowMs: number = Date.now()): Promise<SweepResult> {
  const ids = [...new Set(projectIds)]
  if (ids.length === 0) return { offline: 0, emitted: 0 }
  const admin = createAdminClient()
  const cutoff = offlineCutoffIso(nowMs)
  const rows = await fetchInChunks(ids, async (part) => {
    const { data, error } = await admin.from('agent_work_orders').select(ORDER_COLS)
      .in('project_id', part).eq('status', 'claimed').lt('updated_at', cutoff)
      .or(`last_heartbeat_at.is.null,last_heartbeat_at.lt.${cutoff}`)
      .order('updated_at', { ascending: false }).limit(SWEEP_LIMIT)
    if (error) throw new Error(`끊긴 주문 조회 실패: ${error.message}`)
    const page = (data ?? []) as unknown as OfflineOrderRow[]
    if (page.length >= SWEEP_LIMIT) {
      console.warn(`[offline-alert] 끊긴 주문이 ${SWEEP_LIMIT}건 이상이라 최근 것만 봤다 — 더 오래된 끊김은 알리지 못했을 수 있다(프로젝트 ${part.length}개)`)
    }
    return page
  })
  // 조회 조건은 거르기일 뿐이다 — 끊김인지는 화면과 같은 판정자가 정한다(결정 대기는 끊김이 아니다)
  const episodes = offlineEpisodes(rows, nowMs)
  if (episodes.length === 0) return { offline: 0, emitted: 0 }
  const offline = episodes.length

  // 이미 알린 끊김은 뺀다. 끊긴 채 남은 주문이 있는 동안에는 화면을 열 때마다 여기까지 온다 — 그래서 값싼 이력 조회를 모듈 판정보다 먼저 둔다
  // (발행의 멱등 키가 중복을 막아 주지만, 실패할 쓰기와 프로젝트마다의 설정 조회를 매번 보내지 않는다)
  const known = new Set((await fetchInChunks(episodes.map(e => e.dedupeKey), async (keys) => {
    const { data, error } = await admin.from('notification_events').select('dedupe_key').in('dedupe_key', keys)
    if (error) throw new Error(`끊김 알림 이력 조회 실패: ${error.message}`)
    return (data ?? []) as unknown as { dedupe_key: string }[]
  })).map(r => r.dedupe_key))
  const unseen = episodes.filter(e => !known.has(e.dedupeKey))
  if (unseen.length === 0) return { offline, emitted: 0 }

  // 에이전트 모듈이 꺼진 프로젝트는 닫는다 — 켜져 있던 때의 주문이 남아 있을 수 있다. 여기까지는 아무것도 내보내지 않았다(읽기만 했다)
  const on = new Set(await projectsWithModule([...new Set(unseen.map(e => e.order.project_id))], 'agents', { client: admin }))
  const fresh = unseen.filter(e => on.has(e.order.project_id))
  if (fresh.length === 0) return { offline, emitted: 0 }

  const itemIds = [...new Set(fresh.map(e => e.order.wbs_item_id).filter((id): id is string => !!id))]
  const [items, members] = await Promise.all([
    fetchInChunks(itemIds, async (part) => {
      const { data, error } = await admin.from('wbs_items').select('id, name, assignee_member_id').in('id', part)
      if (error) throw new Error(`끊긴 주문의 항목 조회 실패: ${error.message}`)
      return (data ?? []) as unknown as ItemRow[]
    }),
    // 명단은 끝까지 읽는다 — 서버는 한 응답을 1,000행에서 조용히 자르고, 잘린 명단으로는 일부에게만 알림이 간다.
    // people 임베드는 !inner — 아니면 people.active 필터가 임베드만 거르고 비활성 인물의 명단 행도 돌아온다
    fetchInChunks([...new Set(fresh.map(e => e.order.project_id))], (part) =>
      fetchAllByKeyset<MemberRow>('끊긴 주문의 명단', (m) => m.id, (after, limit) => {
        const q = admin.from('project_members').select('id, project_id, access_role, people!inner(user_id, active, display_name)', { count: 'exact' })
          .in('project_id', part).eq('active', true).eq('people.active', true)
        return (after ? q.gt('id', after.id) : q).order('id').limit(limit) as unknown as PromiseLike<PageResult<MemberRow>>
      })),
  ])
  const itemById = new Map(items.map(i => [i.id, i]))
  const rosterByProject = new Map<string, RosterEntry[]>()
  for (const m of members) {
    const person = personOf(m)
    const entry: RosterEntry = { memberId: m.id, userId: person?.user_id ?? null, accessRole: m.access_role, name: person?.display_name ?? null }
    rosterByProject.set(m.project_id, [...(rosterByProject.get(m.project_id) ?? []), entry])
  }

  let emitted = 0
  for (const { order, dedupeKey } of fresh) {
    const item = order.wbs_item_id ? itemById.get(order.wbs_item_id) : undefined
    const roster = rosterByProject.get(order.project_id) ?? []
    const recipients = offlineRecipients(roster, { assigneeMemberId: item?.assignee_member_id ?? null, claimerUserId: order.claimed_by_user_id })
    if (recipients.length === 0) continue
    const res = await emitNotification({
      type: 'work.offline', projectId: order.project_id, actorUserId: null,
      entityType: 'agent_order', entityId: order.id,
      payload: {
        title: item?.name ?? '작업',
        // 에이전트 이름은 좌석표와 같다(src/lib/domain/seatmap.ts toSeat) — 심박이 알린 이름이 먼저, 없으면 착수 때 이름
        detail: offlineAlertDetail({ agent: order.heartbeat_agent ?? order.claimed_by, ownerName: offlineOwnerName(roster, order.claimed_by_user_id) }),
        href: `/p/${order.project_id}/agents/office`,
      },
      recipientUserIds: recipients,
      dedupeKey,
    })
    if (res.ok && !res.deduped && !res.suppressed && (res.recipients ?? 0) > 0) emitted++
  }
  return { offline, emitted }
}
