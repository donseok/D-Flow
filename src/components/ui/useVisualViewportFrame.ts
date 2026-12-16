'use client'
import { useEffect, useState, type CSSProperties } from 'react'

/** 화상 키보드로 본다 — 보이는 높이가 레이아웃 높이보다 이만큼 넘게 줄었을 때. 주소창이 접혔다 펴지는 정도(수십 px)는 무시한다 */
const KEYBOARD_MIN_PX = 120

/**
 * 화면을 덮는 겹침창(모달 등)의 바깥 상자를 "실제로 보이는 영역"에 맞춘다 — 폰에서 화상 키보드가 올라왔을 때만.
 *
 * 왜: iOS Safari 와 안드로이드 크롬(기본값)은 키보드가 올라와도 레이아웃 높이(100dvh·inset-0)를 줄이지 않는다. 그래서 가운데 정렬된
 * 대화상자의 아래쪽(저장 단추·오류 문구)이 키보드에 가려 입력 중에는 볼 수도 누를 수도 없었다(2026-12-17 반응형 점검).
 * 키보드가 없을 때는 아무것도 하지 않는다(undefined — 원래 inset-0 그대로).
 *
 * 돌려주는 값: 바깥 상자(position: fixed)에 줄 style. top·height 를 보이는 영역에 맞추고 bottom 은 푼다.
 * 패널의 최대 높이는 maxPanelHeight(px)로 따로 준다 — 바깥 상자의 안쪽 여백 2rem 을 뺀 값.
 */
export function useVisualViewportFrame(active: boolean): { frameStyle?: CSSProperties; maxPanelHeight?: number } {
  const [box, setBox] = useState<{ top: number; height: number } | null>(null)
  useEffect(() => {
    const vv = typeof window === 'undefined' ? null : window.visualViewport
    if (!active || !vv) return
    const update = () => {
      const keyboard = window.innerHeight - vv.height > KEYBOARD_MIN_PX
      setBox((prev) => {
        if (!keyboard) return prev === null ? prev : null
        const next = { top: Math.round(vv.offsetTop), height: Math.round(vv.height) }
        return prev && prev.top === next.top && prev.height === next.height ? prev : next
      })
    }
    update()
    vv.addEventListener('resize', update)
    vv.addEventListener('scroll', update)
    return () => {
      vv.removeEventListener('resize', update)
      vv.removeEventListener('scroll', update)
      setBox(null)
    }
  }, [active])
  if (!box) return {}
  return { frameStyle: { top: box.top, height: box.height, bottom: 'auto' }, maxPanelHeight: Math.max(160, box.height - 32) }
}
