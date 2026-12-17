'use client'
import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react'

const WIDTH = { portal: 'max-w-[1440px]', doc: 'max-w-[760px]', form: 'max-w-[800px]', full: '' } as const

/** 문서형 머리와 도구 줄. main 하나가 스크롤하며, 본문 안 고정 요소와 초점 이동은 실제로 고정된 높이만큼 내려간다.
 *  unpinBelow — 화면(창) 높이가 이 값(px)보다 낮으면 머리를 붙이지 않는다. 회의록 보기의 머리가 가장 작은 폰(320×568)에서 화면의 36%를
 *  늘 차지해서, 읽는 화면은 낮은 화면에서 머리를 풀기로 했다(2026-12-17 사용자 결정 — 600). */
export function StickyPageHead({ children, toolbar, unpinBelow }: { children: ReactNode; toolbar?: ReactNode; unpinBelow?: number }) {
  const headRef = useRef<HTMLDivElement>(null)
  const barRef = useRef<HTMLDivElement>(null)
  const hasToolbar = !!toolbar
  useEffect(() => {
    const head = headRef.current, bar = barRef.current
    const root = head?.parentElement
    if (!head || !root || typeof ResizeObserver === 'undefined') return
    const main = root.closest('main')
    // 화면의 상태를 직접 쓰는 필터는 본문에 둔 채 같은 고정 영역으로 계산한다.
    const filters = root.querySelector<HTMLElement>('[data-frame-filters]')
    const rows = [head, bar, filters].filter((row): row is HTMLElement => row !== null)
    const heights = new Map<Element, number>()
    const ro = new ResizeObserver(entries => {
      for (const e of entries) {
        // padding·테두리를 포함한다. 도구가 줄바꿈하거나 제목이 바뀔 때도 다시 잰다.
        heights.set(e.target, e.borderBoxSize?.[0]?.blockSize ?? e.target.getBoundingClientRect().height)
      }
      // 가로 폰·확대 등에서 본문이 가려지면 아래쪽 줄부터 스크롤에 돌려준다. 짧은 화면(480 미만 — 가로로 든 폰)은 3분의 1, 그 밖은 42% 까지만 붙인다 —
      // 2분의 1이면 제목·도구 줄이 남은 자리의 절반을 늘 차지했다(전역 바까지 치면 화면의 절반 가까이 — 2026-12-17 반응형 점검)
      const h = main?.clientHeight ?? 0
      const low = unpinBelow !== undefined && window.innerHeight < unpinBelow
      const limit = low ? -1 : h ? (h < 480 ? h / 3 : h * 0.42) : Infinity
      let height = 0, pinned = 0
      for (const row of rows) {
        height += heights.get(row) ?? 0
        const fits = height <= limit
        row.style.position = fits ? '' : 'static'
        row.style.top = fits ? `${pinned}px` : ''
        if (fits) pinned = height
      }
      const offset = Math.ceil(pinned)
      root.style.setProperty('--frame-sticky-top', `${offset}px`)
      main?.style.setProperty('--main-scroll-pad', `${offset + 8}px`)
    })
    for (const row of rows) ro.observe(row, { box: 'border-box' })
    if (main) ro.observe(main)
    return () => {
      ro.disconnect()
      root.style.removeProperty('--frame-sticky-top')
      main?.style.removeProperty('--main-scroll-pad')
    }
  }, [hasToolbar, unpinBelow])
  return (
    <>
      <div ref={headRef} data-frame-head className="sticky top-0 z-(--z-sticky) shrink-0 bg-canvas">{children}</div>
      {toolbar && <div ref={barRef} data-frame-toolbar className="sticky z-(--z-sticky) bg-canvas py-2">{toolbar}</div>}
    </>
  )
}

/** 문서형은 제목과 도구 줄을 함께 고정한다. 채움형은 그리드가 남은 높이를 쓰고 직접 스크롤한다. */
export function PageFrame({ header, toolbar, variant = 'document', width = 'full', children }: {
  header: ReactNode; toolbar?: ReactNode; variant?: 'document' | 'fill'; width?: keyof typeof WIDTH; children: ReactNode
}) {
  const base = { '--frame-sticky-top': '0px' } as CSSProperties
  if (variant === 'fill') {
    return (
      <div data-frame="fill" style={base} className={`mx-auto flex h-full min-h-0 w-full flex-1 flex-col ${WIDTH[width]}`}>
        <div className="shrink-0">{header}</div>
        {toolbar && <div data-frame-toolbar className="shrink-0">{toolbar}</div>}
        <div data-frame-body className="min-h-0 flex-1">{children}</div>
      </div>
    )
  }
  return (
    <div data-frame="document" data-portal={width === 'portal' || undefined} style={base} className={`mx-auto w-full ${WIDTH[width]}`}>
      <StickyPageHead toolbar={toolbar}>{header}</StickyPageHead>
      <div data-frame-body>{children}</div>
    </div>
  )
}
