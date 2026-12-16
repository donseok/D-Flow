'use client'

import { useEffect, useRef, useState } from 'react'

/** 누르면 자기 일을 하는 요소 — 그 위의 클릭은 돋보기 고정으로 치지 않는다(label 은 감싼 체크 상자를 뒤집는다) */
const INTERACTIVE = 'button,input,select,textarea,label,a,[role="button"],[data-wbs-editable]'

/**
 * 진척 돋보기의 상태 — 작업 계획 표와 위임 표가 같이 쓴다(카드는 WbsProgressLens).
 * 켜져 있을 때만 행 hover/focus 를 따라가고, 행을 누르면 고정한다. 객체 대신 id 만 들고 있어 표가 새로고침돼도
 * 부르는 쪽의 최신 값이 카드에 나온다. 카드 위치는 세션 한정이며 돋보기를 끄면 기본 자리로 돌아온다.
 */
export function useProgressLens({ items, holdEscape }: {
  /** 지금 표에 있는 항목 — 삭제·재임포트로 사라진 항목의 카드를 걷는 데 쓴다 */
  items: ReadonlyMap<string, unknown>
  /** 상세 패널·편집처럼 Esc 를 먼저 받을 UI 가 열려 있다 — 그동안 돋보기는 Esc 를 쓰지 않는다 */
  holdEscape: boolean
}) {
  const [enabled, setEnabled] = useState(false)
  const [previewId, setPreviewId] = useState<string | null>(null)
  const [pinnedId, setPinnedId] = useState<string | null>(null)
  // 창 드래그 이동(2026-08-21 피드백) — 기본은 하단 중앙 고정이지만 그립을 잡아 옮길 수 있다.
  const [offset, setOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 })
  // grip: 누른 순간 그립의 화면 상자 — 끄는 동안 그립이 화면 밖으로 나가지 않게 이동량을 묶는 기준이다
  const dragRef = useRef<{ startX: number; startY: number; baseX: number; baseY: number; grip: DOMRect | null } | null>(null)

  const dragHandleProps = {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      e.preventDefault()
      if (e.pointerId != null) e.currentTarget.setPointerCapture?.(e.pointerId)
      dragRef.current = { startX: e.clientX, startY: e.clientY, baseX: offset.x, baseY: offset.y, grip: e.currentTarget.getBoundingClientRect?.() ?? null }
    },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      const d = dragRef.current
      if (!d) return
      let dx = e.clientX - d.startX, dy = e.clientY - d.startY
      // 그립이 화면 안에 남게 묶는다 — 끝까지 끌어 놓으면 카드를 다시 잡을 길이 없었다(2026-12-17 반응형 점검)
      if (d.grip && d.grip.width > 0) {
        dx = Math.min(window.innerWidth - d.grip.right, Math.max(-d.grip.left, dx))
        dy = Math.min(window.innerHeight - d.grip.bottom, Math.max(-d.grip.top, dy))
      }
      setOffset({ x: d.baseX + dx, y: d.baseY + dy })
    },
    onPointerUp: () => { dragRef.current = null },
  }

  // 창 크기가 바뀌면 옮겨 둔 자리를 버리고 기본 자리(아래 가운데)로 — 옛 창 기준의 이동량이라 좁아진 창에서는 카드가 화면 밖에 걸렸다
  // (2026-12-17 반응형 점검). 기본 자리는 화면 폭을 따르는 배치(inset-x)라 다시 잴 것이 없다
  // 높이만 바뀐 것(폰의 주소창·화면 키보드)은 두고 폭이 바뀔 때만 버린다
  useEffect(() => {
    if (!enabled) return
    let lastW = window.innerWidth
    const reset = () => {
      if (window.innerWidth === lastW) return
      lastW = window.innerWidth
      dragRef.current = null
      setOffset(o => (o.x === 0 && o.y === 0 ? o : { x: 0, y: 0 }))
    }
    window.addEventListener('resize', reset)
    return () => window.removeEventListener('resize', reset)
  }, [enabled])

  /** 선택만 지운다(돋보기는 켜 둔 채) — 상세 패널을 열 때 카드가 그 위에 겹치지 않게 한다 */
  const clear = () => {
    setPreviewId(null)
    setPinnedId(null)
  }
  const toggle = () => {
    if (enabled) {
      clear()
      setEnabled(false)
      setOffset({ x: 0, y: 0 })
      dragRef.current = null
      return
    }
    setEnabled(true)
  }
  const preview = (id: string) => {
    if (!enabled || pinnedId) return
    setPreviewId(id)
  }
  const togglePin = () => {
    if (pinnedId) {
      setPinnedId(null)
      return
    }
    if (previewId) setPinnedId(previewId)
  }
  /** 행에 그대로 펼쳐 붙인다 */
  const rowProps = (id: string) => ({
    onMouseEnter: () => preview(id),
    onFocusCapture: () => preview(id),
    onClick: (e: React.MouseEvent<HTMLElement>) => {
      if (!enabled) return
      if ((e.target as HTMLElement).closest(INTERACTIVE)) return
      setPreviewId(id)
      setPinnedId(current => (current === id ? null : id))
    },
  })

  // 삭제·재임포트로 선택 id 가 사라지면 오래된 카드가 남지 않게 정리한다.
  useEffect(() => {
    if (previewId && !items.has(previewId)) setPreviewId(null)
    if (pinnedId && !items.has(pinnedId)) setPinnedId(null)
  }, [items, pinnedId, previewId])

  const activeId = pinnedId ?? previewId
  /** 카드가 어떤 행을 보이고 있다 — 전체 화면의 Esc 가 첫 번째를 양보할지 판정한다 */
  const selecting = enabled && activeId !== null

  // 상세/보고서/추가/인라인 편집의 Esc 를 가로채지 않는다. 그 외에는 선택만 지우고
  // 돋보기 모드는 유지해 사용자가 곧바로 다른 행을 탐색할 수 있게 한다.
  useEffect(() => {
    if (!selecting || holdEscape) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      setPreviewId(null)
      setPinnedId(null)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [selecting, holdEscape])

  return { enabled, activeId, selecting, pinned: pinnedId !== null, offset, dragHandleProps, clear, toggle, togglePin, rowProps }
}

export type ProgressLens = ReturnType<typeof useProgressLens>
