'use client'
import Link from 'next/link'
import { useEffect, useRef, useState, type ComponentProps } from 'react'

/** 메뉴 전체의 동적 조회 대신, 사용자가 가리키거나 누르기 시작할 때 목적지를 미리 읽어 화면 전환 체감 시간을 줄인다. */
export function NavigationLink({ onMouseEnter, onMouseLeave, onPointerDown, onFocus, onBlur, ...props }: ComponentProps<typeof Link>) {
  const [ready, setReady] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const cancel = () => { if (timer.current) clearTimeout(timer.current); timer.current = null }
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])
  return <Link {...props} prefetch={ready && props['aria-current'] !== 'page'}
    onMouseEnter={(e) => { cancel(); timer.current = setTimeout(() => { timer.current = null; setReady(true) }, 120); onMouseEnter?.(e) }}
    onMouseLeave={(e) => { cancel(); setReady(false); onMouseLeave?.(e) }}
    onPointerDown={(e) => { cancel(); setReady(true); onPointerDown?.(e) }}
    onFocus={(e) => { cancel(); setReady(true); onFocus?.(e) }}
    onBlur={(e) => { cancel(); setReady(false); onBlur?.(e) }} />
}
