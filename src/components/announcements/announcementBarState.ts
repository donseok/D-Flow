'use client'
/**
 * '새 공지' 알림 줄의 보임 판정 — 셸 상태(배지 projectUnreadAnnouncements + projectAnnouncementNewest)만 읽는다. 따로 조회하지 않는다.
 * 셸은 이동마다 다시 읽으므로, 「확인」·공지 화면 방문 직후 셸이 따라오기 전까지는 이 탭에서 확인한 시각(acked)으로 먼저 가린다 —
 * 그보다 새로 생성된 공지가 셸에 실리면 다시 보인다. 알림 줄과 개요의 공지 띠가 같은 판정을 써서 둘 중 하나만 보인다.
 * 셸이 아직 모르면(null — 첫 조회 전·실패) 줄은 없다. 셸 값이 다른 프로젝트의 것(범위 전환 직후)이어도 없다.
 */
import { useSyncExternalStore } from 'react'
import { useShellBadges } from '@/components/app/ShellStateProvider'
import { isoMicros } from '@/lib/domain/announcements'
import type { UnreadAnnouncementNewest } from '@/app/actions/announcements'

const acked = new Map<string, string>()   // projectId → 이 탭에서 읽음으로 확인한 마지막 created_at
const listeners = new Set<() => void>()
let version = 0
const emit = () => { version += 1; for (const l of listeners) l() }
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }

const micros = (iso: string) => isoMicros(iso) ?? BigInt(Date.parse(iso) || 0) * BigInt(1000)

/** createdAt 까지 확인한 것으로 둔다(뒤로 가지 않는다). 되돌릴 때 쓸 이전 값을 돌려준다 */
export function ackAnnouncements(projectId: string, createdAt: string): string | undefined {
  const prev = acked.get(projectId)
  if (prev === undefined || micros(createdAt) > micros(prev)) { acked.set(projectId, createdAt); emit() }
  return prev
}
/** 「확인」 저장 실패 — 이전 확인 시각으로 되돌린다 */
export function restoreAck(projectId: string, prev: string | undefined) {
  if (prev === undefined) acked.delete(projectId); else acked.set(projectId, prev)
  emit()
}
/** 테스트 전용 — 모듈 상태 초기화 */
export function resetAnnouncementAcks() { acked.clear(); emit() }

export type UnreadAnnouncementBarState = { newest: UnreadAnnouncementNewest; count: number }

/** 지금 알림 줄을 보일지 — 보이면 최신 1건과 안읽음 수, 아니면 null */
export function useUnreadAnnouncementBar(projectId: string): UnreadAnnouncementBarState | null {
  const b = useShellBadges()
  useSyncExternalStore(subscribe, () => version, () => 0)
  const count = b.projectUnreadAnnouncements
  const newest = b.projectAnnouncementNewest
  if (!count || !newest) return null
  // 범위를 바꾼 직후 셸에 남은 다른 프로젝트의 값은 쓰지 않는다 — 그 공지 시각으로 이 프로젝트를 읽음 처리하면 워터마크가 틀린다
  if (newest.projectId !== projectId) return null
  const a = acked.get(projectId)
  if (a !== undefined && micros(newest.createdAt) <= micros(a)) return null
  return { newest, count }
}
