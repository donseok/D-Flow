// 결정 대기 알림의 순수 판정 — IO 없음. 발행은 src/lib/agent/humanGateAlert.ts, 계기는 심박 라우트(phase=blocked).
import { lastSignalMs } from './seatState'

/** 주문이 기억하는 직전 신호(agent_work_orders 의 열 이름 그대로) — 이번 심박을 쓰기 전의 값 */
export type PriorSignal = {
  heartbeat_phase?: string | null; heartbeat_note?: string | null; last_heartbeat_at?: string | null; updated_at?: string | null
}
/** 알림에 싣는 질문의 길이 — 전문은 에이전트 오피스에 있다 */
export const GATE_NOTE_MAX = 200

/**
 * 이번 심박이 새로 사람을 부르는가. 결정 대기로 바뀌었거나, 결정 대기인 채 질문이 달라졌을 때다.
 * 같은 질문의 되풀이(재시도)는 새 부름이 아니다. note 는 앞뒤 공백을 뗀 값(없으면 null)을 넘긴다.
 */
export function isNewHumanGate(prior: PriorSignal, phase: string | null, note: string | null): boolean {
  if (phase !== 'blocked') return false
  return prior.heartbeat_phase !== 'blocked' || (prior.heartbeat_note ?? null) !== note
}

/** 멱등 열쇠 = 주문 + 직전 신호 시각. 동시에 온 같은 요청은 같은 직전 신호를 읽으므로 하나로 접히고, 다음 부름은 열쇠가 다르다. */
export function humanGateKey(orderId: string, prior: PriorSignal): string {
  const at = lastSignalMs({
    status: 'claimed', lastHeartbeatAt: prior.last_heartbeat_at ?? null, heartbeatPhase: null,
    updatedAt: prior.updated_at ?? '', lastReview: null, actualPct: null,
  })
  return `work.human_gate:${orderId}:${at}`
}

/** 알림 문장 — 누구의 어느 에이전트인지와 질문. 이름은 오피스의 명찰·끊김 알림과 같은 말이다. */
export function humanGateDetail(who: { agent: string | null; ownerName: string | null }, note: string | null): string {
  const agent = who.agent?.trim() || null
  const subject = who.ownerName ? `${who.ownerName}의 에이전트${agent ? `(${agent})` : ''}` : agent ?? '작업 PC'
  const chars = [...(note?.replace(/\s+/g, ' ').trim() ?? '')]
  if (chars.length === 0) return `결정 대기 — ${subject} · 사람의 답을 기다리고 있습니다`
  return `결정 대기 — ${subject} · ${chars.length > GATE_NOTE_MAX ? `${chars.slice(0, GATE_NOTE_MAX).join('')}…` : chars.join('')}`
}
