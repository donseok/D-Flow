// 끊김 알림의 순수 판정 — IO 없음. 훑기·발행은 src/lib/agent/offlineAlert.ts.
// 2026-12-23 결정(docs/2026-12-23-agent-flow-audit.md 6.7-1): 끊김 때 알림만 보내고, 회수는 사람이 화면의 「중단」·「이어서 시작」으로 한다.
import { deriveSeatState, lastSignalMs, OFFLINE_MS } from './seatState'

/** 훑기가 읽는 주문 행(agent_work_orders 의 열 이름 그대로) */
export type OfflineOrderRow = {
  id: string; project_id: string; wbs_item_id: string | null
  status: string; last_heartbeat_at: string | null; heartbeat_phase: string | null; updated_at: string
  claimed_by: string | null; claimed_by_user_id: string | null; heartbeat_agent: string | null
}
/** 끊김 한 회차 — dedupeKey 가 같으면 같은 끊김이다(알림 이벤트의 멱등 키로 쓴다) */
export type OfflineEpisode = { order: OfflineOrderRow; dedupeKey: string }
/** 프로젝트의 활성 명단 한 줄 — name 은 표시 이름(people.display_name) */
export type RosterEntry = { memberId: string; userId: string | null; accessRole: string | null; name: string | null }

/** 이 시각보다 앞에서 마지막 신호가 멈춘 주문이 끊김이다 — 조회 조건용. 화면의 "끊김"(OFFLINE_MS)과 같은 기준 */
export function offlineCutoffIso(nowMs: number): string {
  return new Date(nowMs - OFFLINE_MS).toISOString()
}

/**
 * 끊긴 주문을 고른다 — 좌석표가 "끊김" 으로 그리는 것과 같은 판정자(deriveSeatState)를 쓴다(화면과 알림이 어긋나지 않게).
 * 열쇠는 주문 + 마지막 신호 시각이다: 같은 끊김은 언제 훑어도 같고, 신호가 돌아왔다가 다시 끊기면 달라진다.
 */
export function offlineEpisodes(rows: readonly OfflineOrderRow[], nowMs: number): OfflineEpisode[] {
  const out: OfflineEpisode[] = []
  for (const order of rows) {
    const input = {
      status: order.status as 'claimed', lastHeartbeatAt: order.last_heartbeat_at, heartbeatPhase: order.heartbeat_phase,
      updatedAt: order.updated_at, lastReview: null, actualPct: null,
    }
    if (deriveSeatState(input, nowMs) !== 'OFFLINE') continue
    out.push({ order, dedupeKey: `work.offline:${order.id}:${lastSignalMs(input)}` })
  }
  return out
}

/**
 * 알림을 받을 계정 — 그 작업의 담당자, 작업을 쥔 사람(점유자), 프로젝트 관리자. 활성 명단에 계정이 연결된 사람만, 한 사람은 한 번.
 * 받는 사람은 명단으로 정한다 — 명단에서 빠진 점유자에게는 보내지 않는다(그 프로젝트를 더 볼 수 없는 사람일 수 있다).
 */
export function offlineRecipients(
  roster: readonly RosterEntry[], order: { assigneeMemberId: string | null; claimerUserId: string | null },
): string[] {
  const out = new Set<string>()
  for (const r of roster) {
    if (!r.userId) continue
    if (r.accessRole === 'admin' || r.memberId === order.assigneeMemberId || r.userId === order.claimerUserId) out.add(r.userId)
  }
  return [...out]
}

/** 작업을 쥔 사람의 이름 — 그 프로젝트의 활성 명단에서 찾는다(오피스 명찰과 같은 재료). 명단에 없거나 이름이 비면 null */
export function offlineOwnerName(roster: readonly RosterEntry[], claimerUserId: string | null): string | null {
  if (!claimerUserId) return null
  return roster.find(r => r.userId === claimerUserId)?.name?.trim() || null
}

/**
 * 알림 문장. 주인을 알면 오피스의 명찰과 같은 말("○○의 에이전트" — agents.owner.named)로 적는다: 받는 관리자가 누구에게 물을지 알 수 있게.
 * agent 는 좌석표와 같은 이름(심박이 알린 이름, 없으면 착수 때 이름)을 넘긴다.
 */
export function offlineAlertDetail(who: { agent: string | null; ownerName: string | null }): string {
  const agent = who.agent?.trim() || null
  const subject = who.ownerName ? `${who.ownerName}의 에이전트${agent ? `(${agent})` : ''}` : `${agent ?? '작업 PC'} 의`
  return `에이전트 끊김 — ${subject} 신호가 ${OFFLINE_MS / 60_000}분 넘게 없습니다`
}
