'use client'
import { useLayoutEffect, useRef, useState } from 'react'

/** 한 주 줄의 최소 높이 — 이보다 낮아지면 맞추기를 포기하고 화면이 스크롤된다(낮은 창·가로 폰) */
const MIN_ROW = 64
/** 칸 안 항목(칩·더보기·점 요약) 사이 간격과 날짜 줄 아래 간격(space-y-1·mt-1 = 0.25rem) */
const GAP_REM = 0.25
/** 재지 못했을 때(빈 달·jsdom)의 기본 치수(rem) — 칸 위아래 여백(p-1.5), 날짜 줄(h-6), 칩 한 줄(text-meta 줄 + py-0.5, 터치 기기는 py-1) */
const FALLBACK_REM = { padY: 0.75, head: 1.5, item: 1.375, itemCoarse: 1.625 }

export interface MonthFit {
  /** 달력 격자(요일 머리 + 날짜 칸)에 단다 */
  gridRef: React.RefObject<HTMLDivElement | null>
  /** 한 주 줄의 높이(px). 아직 재지 못했거나 화면이 너무 낮으면 null — 그때는 칸의 기본 최소 높이로 그린다.
   *  칸에는 최소 높이로만 준다(자르지 않는다) — 날짜 줄이 꺾이는 좁은 칸은 그 주만 조금 늘어난다 */
  rowHeight: number | null
  /** 한 칸에 그릴 수 있는 줄 수('+N 더보기' 줄 포함). 재기 전에는 fallbackRows */
  rowsPerCell: number
}

/** 0 이하·NaN 이면 대신 값 — jsdom 은 치수가 모두 0 이다 */
const orElse = (v: number, fallback: number) => (Number.isFinite(v) && v > 0 ? v : fallback)

/**
 * 월 달력을 화면 높이에 맞춘다 — 그 달의 주(4~6줄)가 스크롤 없이 한 화면에 들어오게 줄 높이를 나눈다.
 * 격자의 위치는 머리·도구 줄 높이에 따라 달라지므로 CSS 상수로 두지 않고 잰다: 스크롤 주인(main)의 보이는 높이에서
 * 격자 위쪽에 놓인 것과 격자 아래 여백을 빼고 주 수로 나눈다.
 * 칸 안의 치수(칸 여백·날짜 줄·칩 한 줄)도 상수가 아니라 그려진 것을 잰다 — 상수(칩 24px)는 실제 칩 간격(26px)보다 작아 꽉 찬 칸의
 * 마지막 칩이 2~8px 잘렸고, 좁은 격자(여백 4px·점 요약)와 터치 기기(칩 26px)를 따라가지 못했다(2026-12-17 반응형 점검).
 * 다시 재는 때: 주 수·내용(contentKey)이 바뀔 때, 창 크기·main 크기가 바뀔 때, 격자 위의 내용(경고·칩 줄 등)이 늘거나 줄 때(본문 크기 관찰),
 * 떠 있는 AI 단추의 바닥 자리가 생기거나 없어질 때.
 */
export function useMonthFit(weeks: number, fallbackRows: number, contentKey?: unknown): MonthFit {
  const gridRef = useRef<HTMLDivElement | null>(null)
  const [fit, setFit] = useState<{ rowHeight: number | null; rowsPerCell: number } | null>(null)

  useLayoutEffect(() => {
    const grid = gridRef.current
    if (!grid || weeks <= 0) return
    const main = grid.closest('main')
    const measure = () => {
      const rem = orElse(parseFloat(getComputedStyle(document.documentElement).fontSize), 16)
      const coarse = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches
      const viewTop = main ? main.getBoundingClientRect().top : 0
      const viewH = main ? main.clientHeight : window.innerHeight
      // 스크롤을 맨 위로 올렸을 때 격자가 놓이는 자리 — 지금 스크롤 위치와 무관하게 같은 답이 나온다
      const top = grid.getBoundingClientRect().top - viewTop + (main?.scrollTop ?? 0)
      // 격자 아래에 남는 것: 격자를 감싼 상자들의 아래 여백·테두리(main 까지). 달력은 화면의 마지막 요소다
      let below = 0
      for (let el: HTMLElement | null = grid.parentElement; el; el = el === main ? null : el.parentElement) {
        const cs = getComputedStyle(el)
        below += (parseFloat(cs.paddingBottom) || 0) + (parseFloat(cs.borderBottomWidth) || 0)
      }
      // 본문 끝의 빈 자리(떠 있는 AI 단추 밑 — globals.css 의 main::after)도 뺀다. 안 빼면 맞춘 달력의 마지막 줄 오른쪽 칸이 그 단추 밑에 깔렸다
      if (main) below += parseFloat(getComputedStyle(main, '::after').height) || 0
      const head = grid.querySelector<HTMLElement>('[data-cal-head]')?.offsetHeight ?? 0
      const gaps = weeks                                     // gap-px — 머리와 주 사이, 주와 주 사이
      const fitH = Math.floor((viewH - top - below - head - gaps - 2) / weeks)

      // 칸 안 치수 — 날짜 줄은 가장 낮은 것(꺾이지 않은 한 줄)을 쓴다. 꺾인 칸('쉼'·휴무 이름)은 그 주가 늘어난다
      const cell = grid.querySelector<HTMLElement>('[data-date]')
      const cellStyle = cell ? getComputedStyle(cell) : null
      const padY = orElse(cellStyle ? (parseFloat(cellStyle.paddingTop) || 0) + (parseFloat(cellStyle.paddingBottom) || 0) : 0, FALLBACK_REM.padY * rem)
      let headH = Infinity
      for (const h of grid.querySelectorAll<HTMLElement>('[data-date] > :first-child')) if (h.offsetHeight > 0) headH = Math.min(headH, h.offsetHeight)
      headH = orElse(headH === Infinity ? 0 : headH, FALLBACK_REM.head * rem)
      const shownItem = [...grid.querySelectorAll<HTMLElement>('[data-cal-item]')].find(el => el.offsetHeight > 0)
      const itemH = orElse(shownItem?.offsetHeight ?? 0, (coarse ? FALLBACK_REM.itemCoarse : FALLBACK_REM.item) * rem)
      const gap = GAP_REM * rem
      const chrome = padY + headH + gap

      const rowHeight = fitH >= Math.max(MIN_ROW, chrome + itemH) ? fitH : null
      // r 줄이 드는 높이 = chrome + r·item + (r-1)·gap
      const rowsPerCell = rowHeight === null ? fallbackRows : Math.max(1, Math.floor((rowHeight - chrome + gap) / (itemH + gap)))
      setFit(prev => (prev && prev.rowHeight === rowHeight && prev.rowsPerCell === rowsPerCell ? prev : { rowHeight, rowsPerCell }))
    }
    measure()
    // 관찰·이벤트로 다시 잴 때는 다음 그림 틀에 한 번 — 여러 신호가 한꺼번에 와도 한 번만 잰다
    let frame = 0
    const schedule = () => {
      if (frame) return
      if (typeof requestAnimationFrame !== 'function') { measure(); return }
      frame = requestAnimationFrame(() => { frame = 0; measure() })
    }
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null
    if (main) ro?.observe(main)
    // 격자 위의 내용(조회 경고·프로젝트 칩 줄 등)이 늘거나 줄면 격자의 자리가 바뀐다 — main 크기는 그대로라 본문 상자를 본다
    const body = grid.closest<HTMLElement>('[data-frame-body]')
    if (body) ro?.observe(body)
    // 떠 있는 AI 단추가 생기거나 없어지면 본문 끝 빈 자리(main::after)가 바뀐다 — 창 크기 이벤트보다 늦게 붙으므로 따로 본다
    const mo = typeof MutationObserver === 'function' ? new MutationObserver(schedule) : null
    mo?.observe(document.documentElement, { attributes: true, attributeFilter: ['data-ai-fab'] })
    window.addEventListener('resize', schedule)
    return () => {
      if (frame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame)
      ro?.disconnect()
      mo?.disconnect()
      window.removeEventListener('resize', schedule)
    }
  }, [weeks, fallbackRows, contentKey])

  return { gridRef, rowHeight: fit?.rowHeight ?? null, rowsPerCell: fit?.rowsPerCell ?? fallbackRows }
}

/** 칸에 n 개가 있을 때 보일 칩 수 — 다 들어가면 전부, 넘치면 한 줄을 '+N 더보기'에 내준다 */
export function visibleChips(n: number, rowsPerCell: number): number {
  return n <= rowsPerCell ? n : Math.max(0, rowsPerCell - 1)
}
