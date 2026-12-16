'use client'

import { useMemo, useState } from 'react'
import type { MeetingOccurrence } from '@/lib/domain/types'
import type { DictKey } from '@/lib/i18n/dict'
import { useLocale } from '@/components/providers/LocaleProvider'
import { calendarDayInfo, monthWeeks, weekdayColumns, type CalendarView } from '@/lib/domain/attendance'
import { currentRuleDay } from '@/lib/domain/calendar'
import { occurrencesByDate, sortOccurrences } from '@/lib/domain/meetings'
import { vocabColor, vocabOf, type VocabByProject } from '@/lib/settings/vocab'
import { DayPopover, type DayPopoverAnchor } from '@/components/ui/DayPopover'
import { RestDayMark } from '@/components/calendar/RestDayMark'
import { useMonthFit, visibleChips } from '@/components/calendar/useMonthFit'
import { fmtDate } from '@/components/wbs/shared'
import grid from '@/components/calendar/monthGrid.module.css'

/** 좁은 격자의 점 요약에 그릴 점 수 — 넘으면 점 둘 + '+N'(320px 폰 칸 안쪽 32px 에 한 줄로 든다) */
const SUMMARY_DOTS = 3

function OccurrenceChip({ o, onSelect, t, projectDotClass, categories }: {
  o: MeetingOccurrence
  categories: VocabByProject<'meetings.categories'>
  onSelect: (o: MeetingOccurrence) => void
  t: (k: DictKey) => string
  projectDotClass?: (projectId: string) => string | null
}) {
  const meta = vocabColor(vocabOf(categories, o.projectId), o.category)
  const timeLabel = o.startTime ?? t('meet.allDay')
  const dotClass = projectDotClass?.(o.projectId)
  // min-w-0·overflow-hidden — 칸보다 넓은 내용(점·시각)이 칸 밖 옆 날짜로 넘어가지 않는다. 시각(grid.aside)은 중간 폭 격자에서 빠진다(monthGrid.module.css).
  // 터치 기기는 칩을 26px 로(pointer-coarse:py-1) — 22px 칩이 4px 간격으로 쌓여 잘못 누르기 쉬웠다(2026-12-17 반응형 점검)
  return (
    <button
      type="button"
      data-cal-item
      onClick={() => onSelect(o)}
      className={`${grid.item} flex w-full min-w-0 items-center gap-1 overflow-hidden rounded-md px-1.5 py-0.5 text-left text-meta font-medium pointer-coarse:py-1 ${meta.chip} cursor-pointer transition hover:ring-1 hover:ring-border-focus focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus`}
      title={`${timeLabel} · ${o.title}`}
    >
      {dotClass && <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotClass}`} />}
      <span className={`${grid.itemDot} h-1.5 w-1.5 shrink-0 rounded-full ${meta.dot}`} />
      <span className={`${grid.aside} shrink-0 tabular-nums opacity-80`}>{timeLabel}</span>
      <span className="truncate">{o.title}</span>
    </button>
  )
}

export function MeetingCalendar({
  year, month0, todayIso, occurrences, onSelectOccurrence, projectDotClass, calendar, holidayNames, categories,
}: {
  year: number
  month0: number
  todayIso: string
  occurrences: MeetingOccurrence[]
  onSelectOccurrence: (o: MeetingOccurrence) => void
  /** 내 회의 뷰(여러 프로젝트 혼재)에서만 전달 — 프로젝트별 색점. 프로젝트별 달력(/p/[id]/meetings)은 미전달로 무변경. */
  projectDotClass?: (projectId: string) => string | null
  /** 첫 열·쉬는 날의 원천 — 프로젝트 달력이면 그 프로젝트, 내 회의는 워크스페이스 달력(날짜 예외 없음, D36) */
  calendar: CalendarView
  /** 휴무 이름(프로젝트 holidays.name) — 워크스페이스 달력은 없다 */
  holidayNames?: Readonly<Record<string, string>>
  /** 회의 범주(설정 meetings.categories) — 프로젝트별 */
  categories: VocabByProject<'meetings.categories'>
}) {
  const { t } = useLocale()
  const [more, setMore] = useState<DayPopoverAnchor | null>(null)
  // 첫 열 = 오늘 적용되는 규칙의 시작 요일(SP5 §4.4) — 보는 달과 무관하다. 페이지의 조회 범위도 같은 규칙이다
  const firstDay = currentRuleDay(calendar.weekStart, todayIso)
  const columns = useMemo(() => weekdayColumns(firstDay), [firstDay])
  // 그 달의 주만 그린다(4~6줄) — 줄 높이는 화면 높이를 주 수로 나눠 스크롤 없이 한 달이 한 화면에 든다
  const matrix = useMemo(() => monthWeeks(year, month0, firstDay), [year, month0, firstDay])
  const fit = useMonthFit(matrix.length, 4, occurrences.length)
  const byDate = useMemo(() => occurrencesByDate(occurrences), [occurrences])
  const ym = `${year}-${String(month0 + 1).padStart(2, '0')}`
  const moreOcc = more ? sortOccurrences(byDate[more.date] ?? []) : []
  /** 그날 목록(팝오버)을 연다 — 기준 사각형은 누른 것(더보기 단추) 또는 그 칸(점 요약 — 칸 전체가 누름 자리라 칸 아래에 붙인다) */
  const openDay = (date: string, el: HTMLElement) => {
    const r = el.getBoundingClientRect()
    setMore({ date, rect: { top: r.top, bottom: r.bottom, left: r.left } })
  }

  return (
    <div className="card overflow-hidden p-0">
      <div ref={fit.gridRef} data-cal-grid data-weeks={matrix.length} className={`${grid.grid} grid grid-cols-7 gap-px bg-border`}>
        {columns.map(c => (
          <div key={c.key} data-cal-head data-working={calendar.workingDays.has(c.iso)} className={`bg-surface-subtle py-2 text-center text-meta ${calendar.workingDays.has(c.iso) ? 'font-semibold text-fg' : 'font-normal text-fg-muted'}`}>
            {t(`att.weekday.${c.key}` as DictKey)}
          </div>
        ))}
        {matrix.flat().map(cell => {
          const inMonth = cell.startsWith(ym)
          const isToday = cell === todayIso
          const dayNum = Number(cell.slice(8, 10))
          const dayOcc = sortOccurrences(byDate[cell] ?? [])
          const info = calendarDayInfo(cell, calendar, holidayNames)
          const shown = visibleChips(dayOcc.length, fit.rowsPerCell)
          const dots = dayOcc.length > SUMMARY_DOTS ? SUMMARY_DOTS - 1 : dayOcc.length
          const summary = `${fmtDate(cell)} · ${t('meet.dayCount').replace('{n}', String(dayOcc.length))}`
          // 맞춘 줄 높이는 최소 높이로만 준다(자르지 않는다) — 날짜 줄이 두 줄로 꺾이는 좁은 칸(휴무 이름·'쉼')에서 칩·더보기가
          // 칸 아래로 잘려 안 보였다. 넘치는 칸은 그 주의 줄만 조금 늘어난다(2026-12-17 반응형 점검)
          return (
            <div key={cell} data-date={cell} style={fit.rowHeight === null ? undefined : { minHeight: fit.rowHeight }}
              className={`${grid.cell} p-1.5 ${fit.rowHeight === null ? 'min-h-[104px]' : ''} ${info.working ? 'bg-surface' : 'bg-weekend'} ${inMonth ? '' : 'opacity-40'}`}>
              {/* 좁은 화면(sm 미만)은 이름이 날짜 아래 한 줄을 통째로 쓰고 줄바꿈, sm 이상은 날짜 옆 한 줄 말줄임(title 로 전체) */}
              <div className="flex flex-wrap items-center justify-between gap-x-1 px-0.5 sm:flex-nowrap">
                <span className={`inline-flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full px-1 text-xs font-semibold tabular-nums ${isToday ? 'bg-action text-action-fg' : info.working ? 'text-fg' : 'text-fg-secondary'}`}>
                  {dayNum}
                </span>
                {info.name && (
                  <span className="basis-full break-all text-meta font-medium leading-tight text-fg-muted sm:min-w-0 sm:basis-auto sm:truncate" title={info.name}>
                    {info.name}
                  </span>
                )}
                {!info.working && <RestDayMark named={!!info.name} mark={t('att.restMark')} label={t('att.restDay')} />}
              </div>
              <div className={`${grid.items} mt-1 space-y-1`}>
                {dayOcc.slice(0, shown).map(o => (
                  <OccurrenceChip key={o.occurrenceId} o={o} t={t} onSelect={onSelectOccurrence} projectDotClass={projectDotClass} categories={categories} />
                ))}
                {dayOcc.length > shown && (
                  // 한 줄(truncate) — 좁은 칸에서 '+2건 더'가 '+2'·'건'·'더' 세 줄로 쌓였다(2026-12-17 반응형 점검)
                  <button
                    type="button"
                    data-cal-item
                    onClick={e => openDay(cell, e.currentTarget)}
                    className="w-full truncate rounded-md px-1 py-0.5 text-left text-meta font-medium text-fg-muted transition pointer-coarse:py-1 hover:bg-surface-subtle hover:text-fg focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
                  >
                    +{dayOcc.length - shown}{t('meet.moreSuffix')}
                  </button>
                )}
              </div>
              {/* 좁은 격자(폰) 전용 점 요약 — 보이고 숨는 것은 monthGrid.module.css 가 정한다. 칸 전체가 누름 자리이고 그날 목록이 열린다.
                  title 은 넓은 화면의 '+N건 더'(title 없는 단추)와 갈라 두는 표지이기도 하다 */}
              {dayOcc.length > 0 && (
                <button
                  type="button"
                  data-cal-item
                  data-cal-summary
                  onClick={e => openDay(cell, e.currentTarget.closest<HTMLElement>('[data-date]') ?? e.currentTarget)}
                  title={summary}
                  aria-label={summary}
                  className={`${grid.summary} mt-1 min-h-6 w-full flex-wrap items-center gap-[3px] rounded-md text-meta font-semibold tabular-nums text-fg-secondary`}
                >
                  {dayOcc.slice(0, dots).map(o => (
                    <span key={o.occurrenceId} aria-hidden="true"
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${projectDotClass?.(o.projectId) ?? vocabColor(vocabOf(categories, o.projectId), o.category).dot}`} />
                  ))}
                  {dots < dayOcc.length && <span aria-hidden="true">+{dayOcc.length - dots}</span>}
                </button>
              )}
            </div>
          )
        })}
      </div>
      {more && (
        <DayPopover anchor={more} count={moreOcc.length} onClose={() => setMore(null)}>
          {moreOcc.map(o => (
            <OccurrenceChip key={o.occurrenceId} o={o} t={t} onSelect={occ => { setMore(null); onSelectOccurrence(occ) }} projectDotClass={projectDotClass} categories={categories} />
          ))}
        </DayPopover>
      )}
    </div>
  )
}
