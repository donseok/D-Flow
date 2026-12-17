'use client'

import { useEffect, useRef } from 'react'
import { screenOpsStore } from './store'
import type { ScreenAdapter } from './types'

/**
 * 업무 화면이 자신의 필터·목록·폼·단추 어댑터를 AI 도우미에 등록한다.
 * 최신 클로저를 ref 로 유지하므로 등록 자체가 화면을 다시 그리지 않는다.
 */
export function useScreenOps(adapter: ScreenAdapter | null | undefined) {
  const ref = useRef<ScreenAdapter | null>(adapter ?? null)
  ref.current = adapter ?? null
  const enabled = Boolean(adapter)

  useEffect(() => {
    if (!enabled) return
    const token = Symbol('screen-ops')
    return screenOpsStore.register(token, () => ref.current!)
  }, [enabled])
}
