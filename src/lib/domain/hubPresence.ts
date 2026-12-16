/* ── 위임·승인 프레즌스 도메인(순수) — 온라인 접속자·행별 편집자 매핑. I/O 없음. ── */

import { compareKoreanName } from './nameSort'

/** 위임·승인 화면에서 타 사용자가 현재 수행 중인 행 단위 활동. 빈 문자열 = 화면만 보는 중. */
export type HubActivityKind = 'prompt' | 'note' | 'detail' | 'delegating' | ''

/** Realtime presence track/state 로 오가는 최소 페이로드 + 연결(탭) 키. */
export interface HubPresencePeer {
  connKey: string
  userId: string
  name: string
  itemId: string
  activity: HubActivityKind
  ts: number
}

export interface HubOnlineUser {
  userId: string
  name: string
}

/** 한 행에 표시할 타인 편집 칩 상한(초과분은 +N). */
export const HUB_ROW_PEERS_MAX = 2

const VALID_ACTIVITIES: ReadonlySet<string> = new Set(['prompt', 'note', 'detail', 'delegating', ''])

export function parseHubActivity(raw: unknown): HubActivityKind {
  return typeof raw === 'string' && VALID_ACTIVITIES.has(raw) ? (raw as HubActivityKind) : ''
}

/**
 * 행 id → 그 행을 현재 편집·검토 중인 타 사용자 목록.
 * 자기 자신(다른 탭 포함)은 제외하고, 같은 사용자의 다중 탭은 최신(ts 최대) 위치 1건만 남긴다.
 * 이름 가나다순으로 고정해 보는 사람마다 칩 순서가 같다(sheetPresence.buildPresenceMap 과 같은 규칙).
 */
export function buildHubRowPresenceMap(
  peers: readonly HubPresencePeer[],
  selfUserId?: string | null,
): Map<string, HubPresencePeer[]> {
  const latest = new Map<string, HubPresencePeer>()
  for (const p of peers) {
    if (!p.userId || (selfUserId && p.userId === selfUserId)) continue
    if (!p.itemId || !p.activity) continue
    const prev = latest.get(p.userId)
    if (!prev || (p.ts ?? 0) > (prev.ts ?? 0)) latest.set(p.userId, p)
  }
  const map = new Map<string, HubPresencePeer[]>()
  for (const p of latest.values()) {
    const list = map.get(p.itemId)
    if (list) list.push(p)
    else map.set(p.itemId, [p])
  }
  for (const list of map.values()) list.sort((a, b) => compareKoreanName(a.name, b.name))
  return map
}

/**
 * 툴바 접속자 스트립용 온라인 목록 — 본인은 presence 동기화 전에도 즉시 보이게 선두 고정
 * (WbsGanttSheet 와 동일한 UX), 타 사용자는 userId 단위 dedupe + 이름 가나다순.
 */
export function onlineHubUsers(
  peers: readonly HubPresencePeer[],
  me?: { id: string; name: string } | null,
): HubOnlineUser[] {
  const byId = new Map<string, string>()
  for (const p of peers) {
    if (!p.userId || (me && p.userId === me.id)) continue
    if (!byId.has(p.userId)) byId.set(p.userId, p.name)
  }
  const others = [...byId]
    .map(([userId, name]) => ({ userId, name }))
    .sort((a, b) => compareKoreanName(a.name, b.name))
  return me ? [{ userId: me.id, name: me.name }, ...others] : others
}
