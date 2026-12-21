'use client'

import { useEffect, useRef, useState } from 'react'
import type { createBrowserClient } from '@/lib/supabase/client'
import { pagePresenceTopic } from '@/lib/domain/presenceTopics'
import { parseHubActivity, type HubActivityKind, type HubPresencePeer } from '@/lib/domain/hubPresence'

/** 행 이동·편집 전환 시 재track 을 짧게 묶어 이벤트 폭주를 막는다(weekly/usePresence 와 동일). */
const TRACK_DEBOUNCE_MS = 150

interface TrackPayload {
  userId: string
  name: string
  itemId?: string
  activity?: HubActivityKind
  ts?: number
}

/**
 * 위임·승인 화면 프레즌스 — `project-<pid>-presence-agents` private 채널(0007 정책 허용 토픽)에
 * 현재 접속자와 편집 중인 행(프롬프트·사유·위임 변경·상세 패널)을 track 한다.
 * 데이터 동기화 채널(useWbsRealtimeBurst)과 분리해 기존 실시간 경로에 리스크를 얹지 않는다.
 */
export function useHubPresence({ projectId, me, itemId, activity, enabled }: {
  projectId: string
  me: { id: string; name: string } | null
  itemId: string | null
  activity: HubActivityKind
  enabled: boolean
}): HubPresencePeer[] {
  const [peers, setPeers] = useState<HubPresencePeer[]>([])

  // 연결(탭) 단위 키 — 컴포넌트 수명 동안 고정. 같은 사용자의 다중 탭을 구분한다.
  const connKeyRef = useRef<string | null>(null)
  if (connKeyRef.current === null) {
    connKeyRef.current = `${me?.id ?? 'anon'}:${Math.random().toString(36).slice(2, 10)}`
  }

  const normalizedItemId = itemId && activity ? itemId : ''
  const normalizedActivity: HubActivityKind = normalizedItemId ? activity : ''

  const payloadRef = useRef<Omit<TrackPayload, 'ts'> | null>(null)
  payloadRef.current = me
    ? { userId: me.id, name: me.name, itemId: normalizedItemId, activity: normalizedActivity }
    : null

  type Tracker = { track: (p: Omit<TrackPayload, 'ts'>) => void } | null
  const trackerRef = useRef<Tracker>(null)

  useEffect(() => {
    if (!enabled || !me) { setPeers([]); return }
    type Sb = ReturnType<typeof createBrowserClient>
    let sb: Sb | null = null
    let channel: ReturnType<Sb['channel']> | null = null
    let alive = true
    let subscribed = false

    // 향상 계층 — 클라이언트 생성·토픽 검증·구독 어디서 던져도 화면은 산다(usePagePresence 와 같은 순서).
    ;(async () => {
      try {
        const topic = pagePresenceTopic(projectId, 'agents')
        const mod = await import('@/lib/supabase/client')
        if (!alive) return
        sb = mod.createBrowserClient()
        const { data } = await sb.auth.getSession()
        if (!alive || !data.session) return
        sb.realtime.setAuth() // private 채널 인가 토큰 갱신
        const ch = sb.channel(topic, {
          config: { private: true, presence: { key: connKeyRef.current! } },
        })
        channel = ch
        ch
          .on('presence', { event: 'sync' }, () => {
            if (!alive) return
            const state = ch.presenceState<TrackPayload>()
            const flat: HubPresencePeer[] = []
            for (const [connKey, metas] of Object.entries(state)) {
              for (const m of metas) {
                if (!m.userId) continue
                flat.push({
                  connKey,
                  userId: m.userId,
                  name: m.name,
                  itemId: typeof m.itemId === 'string' ? m.itemId : '',
                  activity: parseHubActivity(m.activity),
                  ts: typeof m.ts === 'number' && Number.isFinite(m.ts) ? m.ts : 0,
                })
              }
            }
            setPeers(flat)
          })
          .subscribe(st => {
            if (st !== 'SUBSCRIBED') return
            subscribed = true
            if (payloadRef.current) void ch.track({ ...payloadRef.current, ts: Date.now() })
          })
        trackerRef.current = { track: p => { if (subscribed) void ch.track({ ...p, ts: Date.now() }) } }
      } catch {
        // 삼킨다 — presence 가 죽어도 위임·승인 화면은 산다.
      }
    })()

    return () => {
      alive = false
      trackerRef.current = null
      if (sb && channel) void sb.removeChannel(channel)
      setPeers([])
    }
  }, [projectId, me?.id, me?.name, enabled]) // eslint-disable-line react-hooks/exhaustive-deps -- me는 원시값으로 구독(객체 참조는 렌더마다 새것)

  // 편집 대상·활동 변경 → 디바운스 재track. 채널 재구독 없이 페이로드만 갱신한다.
  useEffect(() => {
    if (!enabled || !me) return
    const timer = setTimeout(() => {
      if (payloadRef.current && trackerRef.current) trackerRef.current.track(payloadRef.current)
    }, TRACK_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [normalizedItemId, normalizedActivity, enabled, me?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  return peers
}
