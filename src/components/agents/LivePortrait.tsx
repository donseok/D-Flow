// src/components/agents/LivePortrait.tsx — 사진 위에 겹치는 입체 인물 캔버스. 준비되기 전과 WebGL 을 못 쓰는 PC 에서는 밑의 사진이 보인다.
'use client'
import { useEffect, useRef } from 'react'
import { fnv1a32, type AnimName } from '@/lib/domain/seatState'
import type { LiveMotion } from './livePortraitEngine'
import { LIVE_PORTRAITS } from './portraitLive'
import { SPRITE_CLASSES as s } from './spriteArt'

/** 사진 경로 → live 자료 이름. 자료가 없는 사진(빈자리 등)은 null. */
export function liveName(src: string): string | null {
  const name = src.replace(/^.*\//, '').replace(/\.webp$/, '')
  return Object.hasOwn(LIVE_PORTRAITS, name) ? name : null
}

/** 동작 + 고른 사진의 자세 → 움직임. 사진에 없는 동작은 시키지 않는다 — 손을 안 든 사진에 손 흔들기를 걸면 팔이 일그러진다. */
export function liveMotion(anim: AnimName, name: string): LiveMotion {
  if (anim === 'stale') return 'sleep'
  if (name.endsWith('-blocked')) return 'wave'
  if (name.endsWith('-relax')) return 'sip'
  return anim === 'typing' || anim === 'refactor' || anim === 'design' || anim === 'rejected' ? 'type' : 'calm'
}

export function LivePortrait({ src, anim, seed }: { src: string; anim: AnimName; seed: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const name = liveName(src)
  useEffect(() => {
    const canvas = ref.current
    if (!canvas || !name || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    let off: (() => void) | null = null, gone = false
    // 렌더러는 이 보기를 열 때만 받는다
    import('./livePortraitEngine')
      .then(m => {
        if (gone) return
        off = m.mountLivePortrait({
          canvas, name, spec: LIVE_PORTRAITS[name], motion: liveMotion(anim, name), phase: (fnv1a32(seed) % 6000) / 100,
          eyesClosed: anim === 'stale' && !name.endsWith('-stale'),
        })
      })
      .catch(err => console.warn('[agents] 입체 인물 렌더러를 받지 못해 사진으로 보입니다', err))
    return () => { gone = true; off?.() }
  }, [name, anim, seed])
  return name ? <canvas ref={ref} data-live={name} className={s.live} /> : null
}
