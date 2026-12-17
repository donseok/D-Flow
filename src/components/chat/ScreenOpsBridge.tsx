'use client'

import { useMemo } from 'react'
import { snapshotScreenAdapter, useScreenOps, type SnapshotTableSpec } from '@/lib/screen-ops'

/**
 * 서버 컴포넌트(RSC) 화면의 이미 로드된 데이터를 AI 도우미 screen-ops 에 노출하는 경량 브리지.
 * DOM 을 렌더링하지 않으며, 행에 href 가 있으면 AssistantChat 의 SPA 라우터 이벤트(dflow:navigate)로 이동한다.
 */
export function ScreenOpsBridge({
  screenId,
  title,
  view,
  stats,
  tables,
}: {
  screenId: string
  title: string
  view?: string | null
  stats?: Record<string, string | number | boolean | null>
  tables?: readonly SnapshotTableSpec[]
}) {
  const adapter = useMemo(
    () => snapshotScreenAdapter({
      screenId,
      title,
      view,
      stats,
      tables,
      navigate: href => {
        if (typeof window === 'undefined') return
        const ev = new CustomEvent('dflow:navigate', { detail: href, cancelable: true })
        window.dispatchEvent(ev)
        if (!ev.defaultPrevented) window.location.assign(href)
      },
    }),
    [screenId, title, view, stats, tables],
  )
  useScreenOps(adapter)
  return null
}
