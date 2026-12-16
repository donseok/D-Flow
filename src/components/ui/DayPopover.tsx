'use client'

import { useEffect, useRef, type ReactNode } from 'react'
import type { DictKey } from '@/lib/i18n/dict'
import { useLocale } from '@/components/providers/LocaleProvider'
import { fmtDate } from '@/components/wbs/shared'
import { isoDowOf } from '@/lib/domain/calendar'

/** isoDowOf 1(월)~7(일) 순 */
const ISO_WEEKDAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const

export interface DayPopoverAnchor {
  date: string // 'YYYY-MM-DD'
  rect: { top: number; bottom: number; left: number }  // getBoundingClientRect 스냅샷
}

/** 달력 "+N건" 팝오버 셸 — fixed 배치(셀 하단 우선·상단 플립·좌우 클램프), 외부 클릭 시 닫힘. */
export function DayPopover({ anchor, count, onClose, children }: {
  anchor: DayPopoverAnchor
  count: number
  onClose: () => void
  children: ReactNode
}) {
  const { t } = useLocale()
  const panelRef = useRef<HTMLDivElement>(null)
  // 창 크기가 바뀌거나 본문이 스크롤되면 닫는다 — 자리를 연 순간의 칸 위치로 고정해 두어, 창을 줄이거나 스크롤하면 엉뚱한 날짜 옆에 남았다
  // (2026-12-17 반응형 점검). 팝오버 안 목록의 스크롤은 제외한다
  const onCloseRef = useRef(onClose)
  useEffect(() => { onCloseRef.current = onClose }, [onClose])
  useEffect(() => {
    const close = () => onCloseRef.current()
    const onScroll = (e: Event) => { if (!panelRef.current?.contains(e.target as Node)) close() }
    window.addEventListener('resize', close)
    window.addEventListener('scroll', onScroll, true)
    return () => { window.removeEventListener('resize', close); window.removeEventListener('scroll', onScroll, true) }
  }, [])
  // date-only 의 요일은 순수 계산으로(브라우저 tz 의 자정으로 다시 읽지 않는다 — K15, [RF1])
  const weekdayKey = ISO_WEEKDAY_KEYS[isoDowOf(anchor.date) - 1]
  const W = 264
  const H = 300  // 최대 높이 추정치 — 목록 max-h 바운드로 실제 높이가 이 안에 든다
  const left = Math.min(Math.max(8, anchor.rect.left - 8), window.innerWidth - W - 8)
  // 아래에 다 들어가면 아래, 아니면 자리가 넓은 쪽. 위로 열 때는 칸의 윗변에 아랫변을 맞춘다(추정 높이를 빼면 실제가 낮을 때 칸과 떨어졌다).
  // 남은 자리보다 크면 목록이 줄어들며 스크롤한다 — 가로로 든 폰처럼 위아래 모두 좁을 때 화면 밖으로 나가지 않게
  const roomBelow = window.innerHeight - anchor.rect.bottom - 14
  const roomAbove = anchor.rect.top - 14
  const below = roomBelow >= H || roomBelow >= roomAbove
  const pos = below
    ? { top: anchor.rect.bottom + 6, left, maxHeight: Math.max(120, roomBelow) }
    : { bottom: window.innerHeight - anchor.rect.top + 6, left, maxHeight: Math.max(120, roomAbove) }
  return (
    <>
      <button className="fixed inset-0 z-[90] cursor-default" aria-label={t('common.close')} onClick={onClose} />
      <div ref={panelRef} style={{ position: 'fixed', width: W, ...pos }}
        className="z-[95] flex flex-col overflow-hidden rounded-2xl border border-border bg-surface p-2.5 shadow-[var(--shadow-lg)]">
        <p className="mb-1.5 shrink-0 px-1 text-meta font-semibold text-fg-muted">
          {fmtDate(anchor.date)} ({t(`att.weekday.${weekdayKey}` as DictKey)}) · {count}
        </p>
        <div className="min-h-0 max-h-56 shrink space-y-1 overflow-y-auto overscroll-contain">
          {children}
        </div>
      </div>
    </>
  )
}
