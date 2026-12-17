'use client'

import { useMemo } from 'react'
import { useRouter } from 'next/navigation'
import { snapshotScreenAdapter, useScreenOps, type SnapshotTableSpec } from '@/lib/screen-ops'

/**
 * 서버 컴포넌트(RSC) 화면의 이미 로드된 데이터를 AI 도우미 screen-ops 에 노출하는 경량 브리지.
 * DOM 을 렌더링하지 않으며, 행에 href 가 있으면 screen.openItem(key) 로 즉시 이동한다.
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
  const router = useRouter()
  const adapter = useMemo(
    () => snapshotScreenAdapter({
      screenId,
      title,
      view,
      stats,
      tables,
      navigate: href => router.push(href),
    }),
    [screenId, title, view, stats, tables, router],
  )
  useScreenOps(adapter)
  return null
}
