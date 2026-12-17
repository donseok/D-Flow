'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { ChevronLeft, ChevronRight, CalendarDays, List, Plus, CalendarX2 } from 'lucide-react'
import type { Meeting, MeetingException, MeetingOccurrence, ProjectMember } from '@/lib/domain/types'
import { useLocale } from '@/components/providers/LocaleProvider'
import { SegmentedTabs } from '@/components/ui/SegmentedTabs'
import { EmptyState } from '@/components/ui/EmptyState'
import { fmtDate } from '@/components/wbs/shared'
import { expandMeetings, sortOccurrences, canEditMeeting } from '@/lib/domain/meetings'
import { vocabView, type MeetingCategoryDef } from '@/lib/settings/vocab'
import { MeetingCalendar } from './MeetingCalendar'
import { monthGridRange, type CalendarView } from '@/lib/domain/attendance'
import { currentRuleDay } from '@/lib/domain/calendar'
import { MeetingFormModal } from './MeetingFormModal'
import { MeetingDetailModal } from './MeetingDetailModal'
import { useBotPageContext } from '@/components/chat/BotPageContextProvider'
import { meetingsScreenAdapter, useScreenOps } from '@/lib/screen-ops'
import { formatYearMonth } from '@/lib/i18n/format'

const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/
type ViewKey = 'calendar' | 'list'

/** 챗봇 딥링크(?focus=&date=)를 열 회차로 해석한다 — 유효하지 않으면 null(조용히 무시). */
function resolveFocusOccurrence(
  meetings: Meeting[],
  exceptions: MeetingException[],
  focusId: string | null,
  date: string | null,
): MeetingOccurrence | null {
  if (!focusId) return null
  const meeting = meetings.find(m => m.id === focusId)
  if (!meeting) return null
  // date가 없거나 그 날짜에 회차가 없으면(취소 등) 시리즈 기준일로 폴백.
  const candidates = [...new Set([date, meeting.meetingDate])]
    .filter((day): day is string => !!day && ISO_DAY_RE.test(day))
  for (const day of candidates) {
    const occurrence = expandMeetings([meeting], exceptions, day, day)
      .find(o => o.seriesId === focusId)
    if (occurrence) return occurrence
  }
  return null
}

export function MeetingsView({
  projectId, meetings, exceptions, members, loadFailed = false, todayIso, currentUserId, canManage, canEdit, minutesHref = null, calendar, holidayNames, categories,
}: {
  projectId: string
  meetings: Meeting[]
  exceptions: MeetingException[]
  members: ProjectMember[]
  /** 회의 조회 실패 — 사유는 페이지가 고정 머리에 띄운다. 목록이 비어도 '등록된 회의가 없습니다'로 그리지 않는다(에러 처리 3원칙 ①). */
  loadFailed?: boolean
  todayIso: string
  currentUserId: string | null
  /** 이 프로젝트 관리자 이상(isProjectAdmin) — 남의 회의 수정·취소, 공지 등록. */
  canManage: boolean
  /** 이 프로젝트 멤버 이상(isProjectMember) — 회의 등록. */
  canEdit: boolean
  /** '이 프로젝트 회의록'(D53) — /w/<slug>/minutes?project=<pid>. 회의록 모듈이 꺼졌거나 슬러그를 모르면 null */
  minutesHref?: string | null
  /** 이 프로젝트의 달력 — 첫 열·쉬는 날·조회 그리드 범위(requireCalendar(cfg)) */
  calendar: CalendarView
  /** 이 프로젝트의 휴무 이름(holidays.name) */
  holidayNames?: Readonly<Record<string, string>>
  /** 이 프로젝트의 회의 범주(설정 meetings.categories) */
  categories: readonly MeetingCategoryDef[]
}) {
  const router = useRouter()
  const { t } = useLocale()
  const searchParams = useSearchParams()
  const categoryMap = useMemo(() => ({ [projectId]: [...categories] }), [projectId, categories])
  // 이 화면은 프로젝트 하나에 고정돼 있어 두 불리언이 곧 그 프로젝트의 판정이다 — 항목마다 프로젝트가
  // 섞이는 전역 목록(내 회의)은 adminProjectIds 로 항목별 판정한다.
  // 챗봇 딥링크는 최초 마운트에서 한 번만 소비한다 — 이후 내비게이션은 화면 상태가 소유.
  const [initialFocus] = useState(() => resolveFocusOccurrence(
    meetings, exceptions, searchParams.get('focus'), searchParams.get('date'),
  ))
  // ?edit=1 딥링크(대시보드·내 회의의 '수정') — 권한이 있을 때만 폼을 바로 연다.
  // 권한이 없으면 null 이 되어 평소처럼 상세 모달만 열린다(서버 액션도 다시 검증).
  const [initialEdit] = useState<Meeting | null>(() => {
    if (searchParams.get('edit') !== '1' || !initialFocus) return null
    const m = meetings.find(x => x.id === initialFocus.seriesId)
    return m && canEditMeeting(m, currentUserId, canManage) ? m : null
  })
  const [initY, initM] = useMemo(() => todayIso.split('-').map(Number), [todayIso])
  const [year, setYear] = useState(initialFocus ? Number(initialFocus.occurrenceDate.slice(0, 4)) : initY)
  const [month0, setMonth0] = useState(
    initialFocus ? Number(initialFocus.occurrenceDate.slice(5, 7)) - 1 : (initM || 1) - 1,
  )
  const [view, setView] = useState<ViewKey>('calendar')

  const [formOpen, setFormOpen] = useState(!!initialEdit)
  const [editing, setEditing] = useState<Meeting | null>(initialEdit)
  const [detailOcc, setDetailOcc] = useState<MeetingOccurrence | null>(initialEdit ? null : initialFocus)

  // 상세를 열며 주소에 ?focus=&date= 를 싣는다 — 링크 공유·북마크·뒤로 가기 닫기(2026-10-12 UAT DPL-02·NAV-03).
  // pushState 라 서버를 다시 태우지 않는다. 읽는 쪽은 위 딥링크 해석(resolveFocusOccurrence)과 같은 두 값이다.
  const focusParam = searchParams.get('focus')
  const pushedFocus = useRef(false)
  function openDetail(o: MeetingOccurrence) {
    setDetailOcc(o)
    const url = new URL(window.location.href)
    const replacing = url.searchParams.has('focus')
    url.searchParams.set('focus', o.seriesId)
    url.searchParams.set('date', o.occurrenceDate)
    url.searchParams.delete('edit')
    pushedFocus.current = true
    if (replacing) window.history.replaceState(window.history.state, '', url)
    else window.history.pushState(window.history.state, '', url)
  }
  /** 닫으면 주소에서 걷는다 — 남아 있으면 새로고침에 같은 회의가 다시 열린다 */
  function closeDetail() {
    setDetailOcc(null)
    pushedFocus.current = false
    const url = new URL(window.location.href)
    if (!url.searchParams.has('focus')) return
    for (const key of ['focus', 'date', 'edit']) url.searchParams.delete(key)
    window.history.replaceState(window.history.state, '', url)
  }
  // 뒤로 가기로 주소에서 focus 가 빠지면 화면을 떠나지 않고 상세만 닫는다
  useEffect(() => {
    if (focusParam !== null || !pushedFocus.current) return
    pushedFocus.current = false
    setDetailOcc(null)
  }, [focusParam])

  // 조회 범위 = 달력 그리드(첫 열 = 오늘 적용되는 규칙의 시작 요일) — 페이지의 첫 조회도 같은 규칙이다
  const firstDay = currentRuleDay(calendar.weekStart, todayIso)
  const [gridStart, gridEnd] = useMemo(() => monthGridRange(year, month0, firstDay), [year, month0, firstDay])
  useBotPageContext({
    domain: 'meetings',
    projectId,
    selectedEntity: detailOcc ? {
      type: 'meeting_occurrence',
      id: detailOcc.seriesId,
      qualifier: { occurrenceDate: detailOcc.occurrenceDate },
    } : null,
    view,
    range: { from: gridStart, to: gridEnd },
  })
  const occurrences = useMemo(
    () => expandMeetings(meetings, exceptions, gridStart, gridEnd),
    [meetings, exceptions, gridStart, gridEnd],
  )
  const listRows = useMemo(() => sortOccurrences(occurrences).sort((a, b) => a.occurrenceDate.localeCompare(b.occurrenceDate)), [occurrences])

  function shift(delta: number) {
    const base = new Date(Date.UTC(year, month0 + delta, 1))
    setYear(base.getUTCFullYear()); setMonth0(base.getUTCMonth())
  }
  const onSaved = () => { setFormOpen(false); setEditing(null); router.refresh() }
  const openEditFromDetail = (m: Meeting) => { closeDetail(); setEditing(m); setFormOpen(true) }

  useScreenOps(meetingsScreenAdapter({
    view,
    setView,
    year,
    month0,
    shiftMonth: shift,
    rows: listRows.map(o => ({
      key: `${o.seriesId}:${o.occurrenceDate}`,
      title: o.title,
      date: o.occurrenceDate,
      startTime: o.startTime ?? '',
      endTime: o.endTime ?? '',
      category: o.category ?? null,
      location: o.location ?? null,
    })),
    openDetail: key => {
      const occ = listRows.find(o => `${o.seriesId}:${o.occurrenceDate}` === key || o.seriesId === key)
      if (occ) openDetail(occ)
    },
    openCreate: canEdit ? () => { setEditing(null); setFormOpen(true) } : null,
  }))

  return (
    <div className="space-y-4">
      {/* 툴바 (스크롤 시 상단 고정) — 달 이동과 조작 묶음은 남는 폭으로 한 줄·두 줄을 고른다. 화면 폭(lg)으로 고르면 오른쪽 레일이 붙거나
          사이드바가 열린 좁은 본문에서도 한 줄을 강요해 둥근 단추가 눌렸고, 1023px 이하에서는 한 줄에 들어가도 늘 두 줄이었다(2026-12-17 반응형 점검) */}
      <div data-frame-filters className="sticky z-10 -mx-1 flex flex-wrap items-center justify-between gap-3 bg-canvas/95 px-1 pb-3 pt-1 backdrop-blur-sm">
        <div className="flex shrink-0 items-center gap-2">
          <button onClick={() => shift(-1)} className="chrome-icon shrink-0" aria-label={t('meet.prevMonth')}><ChevronLeft className="h-4 w-4" /></button>
          <div className="min-w-[116px] text-center text-base font-bold tabular-nums text-fg">
            {formatYearMonth(year, month0)}
          </div>
          <button onClick={() => shift(1)} className="chrome-icon shrink-0" aria-label={t('meet.nextMonth')}><ChevronRight className="h-4 w-4" /></button>
          <button onClick={() => { setYear(initY); setMonth0((initM || 1) - 1) }} className="btn btn-ghost h-10">{t('meet.today')}</button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {minutesHref && (
            // 글 한 줄(18px)짜리 링크라 터치로 누르기 어려웠다 — 옆 단추들과 같은 높이의 누름 자리를 준다(2026-12-17 반응형 점검)
            <Link href={minutesHref} className="inline-flex min-h-8 items-center px-2 text-meta font-semibold text-action hover:underline">{t('meet.projectMinutes')}</Link>
          )}
          <SegmentedTabs<ViewKey>
            tabs={[{ key: 'calendar', label: t('meet.view.calendar'), icon: CalendarDays }, { key: 'list', label: t('meet.view.list'), icon: List }]}
            value={view} onChange={setView} size="sm"
          />
          {/* 조회 전용에게는 숨긴다 — 서버 createMeeting 은 requireProjectMember 다(스펙 §6.3). */}
          {canEdit && (
            <button onClick={() => { setEditing(null); setFormOpen(true) }} className="btn btn-primary"><Plus className="h-4 w-4" />{t('meet.addMeeting')}</button>
          )}
        </div>
      </div>

      {view === 'calendar' ? (
        <MeetingCalendar year={year} month0={month0} todayIso={todayIso} occurrences={occurrences} onSelectOccurrence={openDetail} calendar={calendar} holidayNames={holidayNames} categories={categoryMap} />
      ) : listRows.length === 0 ? (
        loadFailed ? null : <EmptyState icon={CalendarX2} title={t('meet.empty.title')} description={t('meet.empty.desc')} />
      ) : (
        <div className="card overflow-hidden p-0">
          <div className="overflow-x-auto">
            <table className="data-table w-full min-w-[640px] border-collapse text-sm">
              <thead>
                <tr>
                  <th className="px-4 py-3">{t('meet.col.date')}</th>
                  <th className="px-4 py-3">{t('meet.col.time')}</th>
                  <th className="px-4 py-3">{t('meet.col.title')}</th>
                  <th className="px-4 py-3">{t('meet.col.category')}</th>
                  <th className="px-4 py-3">{t('meet.col.attendees')}</th>
                </tr>
              </thead>
              <tbody>
                {listRows.map(o => {
                  const meta = vocabView('meetings.categories', categories, o.category, t)
                  return (
                    <tr key={o.occurrenceId} onClick={() => openDetail(o)} role="button" tabIndex={0}
                      onKeyDown={e => { if (e.key === 'Enter') openDetail(o) }}
                      className="cursor-pointer border-b border-border/70 last:border-0 transition hover:bg-surface-subtle focus:outline-none focus-visible:bg-surface-subtle">
                      <td className="whitespace-nowrap px-4 py-3 font-medium tabular-nums text-fg">{fmtDate(o.occurrenceDate)}</td>
                      <td className="whitespace-nowrap px-4 py-3 tabular-nums text-fg-secondary">{o.startTime ?? t('meet.allDay')}</td>
                      <td className="px-4 py-3 text-fg">{o.title}</td>
                      <td className="px-4 py-3"><span className={`chip ${meta.chip}`}><span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} />{meta.label}</span></td>
                      <td className="px-4 py-3 text-fg-secondary">{o.attendeeCount}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <MeetingFormModal open={formOpen} projectId={projectId} members={members} initial={editing} todayIso={todayIso}
        canManage={canManage} categories={categories} onClose={() => { setFormOpen(false); setEditing(null) }} onSaved={onSaved} />
      <MeetingDetailModal open={!!detailOcc} occurrence={detailOcc}
        currentUserId={currentUserId} isAdmin={canManage}
        onClose={closeDetail} onEditSeries={openEditFromDetail} onChanged={() => router.refresh()} categories={categoryMap} />
    </div>
  )
}
