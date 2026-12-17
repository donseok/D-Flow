'use client'

import { useEffect, useMemo, useRef, useState, useTransition } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { ChevronLeft, ChevronRight, CalendarDays, List, CalendarX2 } from 'lucide-react'
import type { Meeting, MeetingException, MeetingOccurrence } from '@/lib/domain/types'
import { useLocale } from '@/components/providers/LocaleProvider'
import { SegmentedTabs } from '@/components/ui/SegmentedTabs'
import { EmptyState } from '@/components/ui/EmptyState'
import { Spinner } from '@/components/ui/Spinner'
import { LoadErrorNotice } from '@/components/ui/LoadErrorNotice'
import { fmtDate } from '@/components/wbs/shared'
import { expandMeetings, sortOccurrences, meetingEditHref } from '@/lib/domain/meetings'
import { vocabOf, vocabView, type VocabByProject } from '@/lib/settings/vocab'
import { projectColorClass } from '@/lib/domain/projectColors'
import { MeetingCalendar } from './MeetingCalendar'
import { monthGridRange, type CalendarView } from '@/lib/domain/attendance'
import { currentRuleDay } from '@/lib/domain/calendar'
import { MeetingDetailModal } from './MeetingDetailModal'
import { fetchMyMeetings } from '@/app/actions/meetings'
import { useBotPageContext } from '@/components/chat/BotPageContextProvider'
import { myMeetingsScreenAdapter, useScreenOps } from '@/lib/screen-ops'
import { formatYearMonth } from '@/lib/i18n/format'

type ViewKey = 'calendar' | 'list'
type MyMeetingsFetch = Awaited<ReturnType<typeof fetchMyMeetings>>
const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/

export function MyMeetingsView({
  workspaceId, initialMeetings, initialExceptions, initialCategories, initialFailed = false, todayIso, currentUserId,
  adminProjectIds = [], isSuperuser = false, calendar,
}: {
  /** 화면의 워크스페이스(/w/[slug]) — 월 이동 재조회가 이 워크스페이스의 회의만 읽는다(D26) */
  workspaceId: string
  initialMeetings: Meeting[]
  initialExceptions: MeetingException[]
  /** 프로젝트별 회의 범주(getMyMeetings 의 categories) */
  initialCategories: VocabByProject<'meetings.categories'>
  /** 서버 첫 조회 실패 — 빈 달력 대신 경고와 재시도(M5) */
  initialFailed?: boolean
  todayIso: string
  currentUserId: string | null
  /**
   * 관리자 이상인 프로젝트 id. 이 화면은 여러 프로젝트의 회의가 섞인 목록이라 전역 shim 하나로는
   * 판정할 수 없다 — 서버 adminOrOwnerGate 는 **그 회의 프로젝트의** requireProjectAdmin 이므로,
   * A 프로젝트 관리자에게 B 프로젝트 회의의 수정·삭제·'공지로 등록'을 열면 전부 거부당한다.
   */
  adminProjectIds?: string[]
  /** 슈퍼유저는 모든 프로젝트의 관리자 — 목록으로 표현되지 않으므로 별도로 받아 OR 로 결합한다. */
  isSuperuser?: boolean
  /** 워크스페이스 달력 — 요일만(날짜 예외 없음, D36). 첫 열·쉬는 날·조회 그리드 범위 */
  calendar: CalendarView
}) {
  const router = useRouter()
  const { t } = useLocale()
  const searchParams = useSearchParams()
  // 챗봇 딥링크(?focus=&date=) — 최초 마운트에서 한 번만 소비하고, 데이터 도착 후 상세를 연다.
  const [deepLink] = useState(() => {
    const focus = searchParams.get('focus')
    if (!focus) return null
    const date = searchParams.get('date')
    return { focus, date: date && ISO_DAY_RE.test(date) ? date : null }
  })
  const [initY, initM] = useMemo(() => todayIso.split('-').map(Number), [todayIso])
  const [year, setYear] = useState(deepLink?.date ? Number(deepLink.date.slice(0, 4)) : initY)
  const [month0, setMonth0] = useState(
    deepLink?.date ? Number(deepLink.date.slice(5, 7)) - 1 : (initM || 1) - 1,
  )
  const [view, setView] = useState<ViewKey>('calendar')
  const [onlyMine, setOnlyMine] = useState(true)
  // 프로젝트 필터 — 저장 안 함(스펙 §5), 세션 로컬 상태.
  const [projectFilter, setProjectFilter] = useState<string | null>(null)
  // 조회 범위 = 달력 그리드(첫 열 = 오늘 적용되는 규칙의 시작 요일) — 페이지의 첫 조회도 같은 규칙이다
  const firstDay = currentRuleDay(calendar.weekStart, todayIso)
  const initialRange = useMemo(() => monthGridRange(initY, (initM || 1) - 1, firstDay).join('|'), [initY, initM, firstDay])
  // failed 는 range 와 한 덩어리다 — '그 범위의 조회가 실패했다'. 따로 두면 다른 달을 읽는 동안 앞 달의 실패가 남는다.
  const [data, setData] = useState<{ meetings: Meeting[]; exceptions: MeetingException[]; categories: VocabByProject<'meetings.categories'>; range: string; failed: boolean }>(
    { meetings: initialMeetings, exceptions: initialExceptions, categories: initialCategories, range: initialRange, failed: initialFailed },
  )
  const [reloadKey, setReloadKey] = useState(0)
  const [detailOcc, setDetailOcc] = useState<MeetingOccurrence | null>(null)
  const [pending, startTransition] = useTransition()

  const [gridStart, gridEnd] = useMemo(() => monthGridRange(year, month0, firstDay), [year, month0, firstDay])
  const currentRange = `${gridStart}|${gridEnd}`
  // 그리드 범위가 바뀌었는데 그 범위 데이터가 아직 도착하지 않았으면(stale) 회차를 비워
  // 이전 달 데이터가 새 달 그리드에 잘못 겹쳐 보이는 깜빡임을 막는다.
  const isStale = data.range !== currentRange
  // 지금 보이는 달의 조회가 실패했는가 — 빈 달('회의 없음')과 '못 읽음'을 가른다(에러 처리 3원칙 ①).
  // 읽는 중인 달(stale)은 아직 실패한 것이 아니다. 같은 달의 재시도는 범위가 그대로라 도는 동안에도 참이다.
  const failed = data.failed && !isStale
  // 딥링크 date가 서버 렌더 달과 다르면 첫 그리드도 재조회해야 한다(ref 초기값은 첫 렌더 기준).
  const skipFirstFetch = useRef(currentRange === initialRange)
  useBotPageContext({
    domain: 'meetings',
    // The global "내 회의" page itself is not project-scoped. Keep that stable
    // while a detail modal opens so AssistantChat does not discard the conversation;
    // the selected meeting's project remains a server-verified lookup hint.
    projectId: null,
    // 상세 모달의 프로젝트는 typed 필드로 전달(리뷰 M-4) — 'all'/빈 값은 null로 정규화.
    selectedProjectId: detailOcc && detailOcc.projectId && detailOcc.projectId !== 'all'
      ? detailOcc.projectId
      : null,
    selectedEntity: detailOcc ? {
      type: 'meeting_occurrence',
      id: detailOcc.seriesId,
      qualifier: { occurrenceDate: detailOcc.occurrenceDate },
    } : null,
    view,
    range: { from: gridStart, to: gridEnd },
  })

  // 초기 달은 서버 렌더 데이터로 첫 페인트(첫 실행은 fetch 생략).
  // 이후 달 이동 또는 변경(reloadKey) 시마다 현재 그리드를 재조회한다.
  // reloadKey 는 상세 모달의 회차 취소/삭제 후(onChanged) 증가해 현재 화면을 즉시 갱신한다.
  useEffect(() => {
    if (skipFirstFetch.current) { skipFirstFetch.current = false; return }
    let alive = true
    startTransition(async () => {
      // 호출 자체가 던진 것(네트워크 등)도 같은 실패다 — 화면 문구는 사전의 한 문구, 원인은 로그로.
      const res = await fetchMyMeetings(workspaceId, gridStart, gridEnd).catch((e: unknown): MyMeetingsFetch => {
        console.error('[MyMeetingsView] 내 회의 호출 실패:', e)
        return { ok: false, error: 'threw' }
      })
      if (!alive) return
      const range = `${gridStart}|${gridEnd}`
      if (res.ok) setData({ meetings: res.meetings, exceptions: res.exceptions, categories: res.categories, range, failed: false })
      // 실패한 달에는 앞 달의 회의를 남기지 않는다 — 비우되 '회의 없음'이 아니라 경고로 보인다.
      else setData({ meetings: [], exceptions: [], categories: {}, range, failed: true })
    })
    return () => { alive = false }
  }, [workspaceId, gridStart, gridEnd, reloadKey])

  // 서버 조회는 실패했는데 클라이언트 조회가 성공했으면 서버 렌더를 한 번 다시 읽힌다. 화면을 바꾸려는 것이 아니다 —
  // 이 뷰는 initial* 를 첫 상태로만 쓰고, 페이지 머리에는 조회 결과에서 나오는 값이 없다.
  // 목적은 라우터 캐시다: 실패한 서버 결과(initialFailed·빈 목록)가 30초(next.config 의 staleTimes.dynamic) 동안
  // 재방문·뒤로가기에 다시 쓰여, 이미 회복된 화면이 경고로 다시 뜨는 것을 막는다.
  // data.failed 는 조회가 끝났을 때만 바뀐다 — 읽는 중(stale)을 성공으로 치지 않는다.
  // 다시 읽은 서버 조회가 성공하면 initialFailed 가 false 로 내려와 멈춘다(또 실패하면 값이 그대로라 다시 돌지 않는다).
  useEffect(() => {
    if (initialFailed && !data.failed) router.refresh()
  }, [initialFailed, data.failed, router])

  // 재시도가 성공해 경고(와 그 안의 버튼)가 사라졌으면 포커스를 달 표시로 옮긴다 — body 로 떨어지지 않게.
  const refocus = useRef(false)
  const monthLabelRef = useRef<HTMLDivElement>(null)
  function retry() {
    refocus.current = true
    setReloadKey(k => k + 1)
  }
  useEffect(() => {
    if (pending || !refocus.current) return
    refocus.current = false
    if (!document.activeElement || document.activeElement === document.body) monthLabelRef.current?.focus()
  }, [pending, failed])

  // 딥링크 대상 회의는 현재 그리드 데이터가 준비된 뒤 한 번만 상세로 연다.
  // 대상 날짜에 회차가 없으면(취소 등) 시리즈 기준일 → 현재 그리드 첫 회차 순으로 폴백.
  const pendingDeepLink = useRef(deepLink)
  useEffect(() => {
    const target = pendingDeepLink.current
    // 조회 실패는 '그 회의가 없다'가 아니다 — 대상을 소비하지 않고 재조회 성공을 기다린다.
    if (!target || isStale || failed) return
    pendingDeepLink.current = null
    const meeting = data.meetings.find(m => m.id === target.focus)
    if (!meeting) return
    const occurrence = [target.date, meeting.meetingDate]
      .filter((day): day is string => !!day)
      .flatMap(day => expandMeetings([meeting], data.exceptions, day, day))
      .find(o => o.seriesId === target.focus)
      ?? expandMeetings([meeting], data.exceptions, gridStart, gridEnd)
        .find(o => o.seriesId === target.focus)
    if (occurrence) setDetailOcc(occurrence)
  }, [isStale, failed, data, gridStart, gridEnd])
  // 로드된 회의에서 (projectId, projectName) 유니크 목록 — 칩 행 + 색상 인덱스 기준.
  const projectOptions = useMemo(() => {
    const byId = new Map<string, string>()
    for (const m of data.meetings) {
      if (!byId.has(m.projectId)) byId.set(m.projectId, m.projectName ?? m.projectId)
    }
    return [...byId.entries()]
      .map(([projectId, projectName]) => ({ projectId, projectName }))
      .sort((a, b) => a.projectName.localeCompare(b.projectName, 'ko'))
  }, [data.meetings])
  const allProjectIds = useMemo(() => projectOptions.map(p => p.projectId), [projectOptions])
  const showProjectChips = projectOptions.length > 1
  const projectDotClass = useMemo(
    () => showProjectChips ? (projectId: string) => projectColorClass(allProjectIds, projectId) : undefined,
    [showProjectChips, allProjectIds],
  )
  // 달 이동으로 선택된 프로젝트가 이번 달 목록에서 사라지면(칩 행도 함께 사라짐) 필터를 무효로 친다.
  // "칩 행이 안 보이면 필터도 걸려 있지 않다" 불변식 — 리셋 수단 없는 빈 화면 고착을 막는다.
  const activeProjectFilter = projectFilter !== null && allProjectIds.includes(projectFilter) ? projectFilter : null
  const filteredMeetings = useMemo(() => {
    if (isStale) return []
    const base = onlyMine ? data.meetings.filter(m => m.isMine) : data.meetings
    return activeProjectFilter ? base.filter(m => m.projectId === activeProjectFilter) : base
  }, [data.meetings, onlyMine, isStale, activeProjectFilter])
  const occurrences = useMemo(
    () => expandMeetings(filteredMeetings, isStale ? [] : data.exceptions, gridStart, gridEnd),
    [filteredMeetings, data.exceptions, gridStart, gridEnd, isStale],
  )
  const listRows = useMemo(() => sortOccurrences(occurrences).sort((a, b) => a.occurrenceDate.localeCompare(b.occurrenceDate)), [occurrences])
  const myMeetingsAdapter = useMemo(
    () => myMeetingsScreenAdapter({
      view,
      setView,
      yearMonth: `${year}-${String(month0 + 1).padStart(2, '0')}`,
      rows: listRows.map(o => ({
        key: `${o.seriesId}:${o.occurrenceDate}`,
        date: o.occurrenceDate,
        time: o.startTime ?? '',
        title: o.title,
        projectName: o.projectName ?? '',
        location: o.location ?? '',
      })),
      openOccurrence: key => {
        const hit = listRows.find(o => `${o.seriesId}:${o.occurrenceDate}` === key)
        if (hit) setDetailOcc(hit)
      },
    }),
    [view, year, month0, listRows],
  )
  useScreenOps(myMeetingsAdapter)

  function shift(delta: number) {
    const base = new Date(Date.UTC(year, month0 + delta, 1))
    setYear(base.getUTCFullYear()); setMonth0(base.getUTCMonth())
  }

  return (
    <div className="space-y-4">
      {/* 툴바 (스크롤 시 상단 고정) — 달 이동과 조작 묶음은 남는 폭으로 한 줄·두 줄을 고른다(화면 폭 lg 로 고르지 않는다 — MeetingsView 와 같은 까닭,
          2026-12-17 반응형 점검) */}
      <div data-frame-filters className="sticky z-10 -mx-1 flex flex-wrap items-center justify-between gap-3 bg-canvas/95 px-1 pb-3 pt-1 backdrop-blur-sm">
        <div className="flex shrink-0 items-center gap-2">
          <button onClick={() => shift(-1)} className="chrome-icon shrink-0" aria-label={t('meet.prevMonth')}><ChevronLeft className="h-4 w-4" /></button>
          {/* 읽는 중 표시(…)는 달 표기 칸 안에 띄운다 — 줄에 한 칸을 더 차지하면 320px 폰에서 달을 옮길 때마다 '오늘'이 두 줄로 꺾이고
              둥근 단추가 눌렸다가 돌아왔다(2026-12-17 반응형 점검) */}
          <div ref={monthLabelRef} tabIndex={-1} className="relative min-w-[116px] text-center text-base font-bold tabular-nums text-fg">
            {formatYearMonth(year, month0)}
            {pending && <span className="absolute right-0 top-1/2 -translate-y-1/2 text-xs font-normal text-fg-muted">…</span>}
          </div>
          <button onClick={() => shift(1)} className="chrome-icon shrink-0" aria-label={t('meet.nextMonth')}><ChevronRight className="h-4 w-4" /></button>
          <button onClick={() => { setYear(initY); setMonth0((initM || 1) - 1) }} className="btn btn-ghost h-10">{t('meet.today')}</button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedTabs<'mine' | 'all'>
            tabs={[{ key: 'mine', label: t('meet.onlyMine') }, { key: 'all', label: t('meet.allProjects') }]}
            value={onlyMine ? 'mine' : 'all'} onChange={k => setOnlyMine(k === 'mine')} size="sm"
          />
          <SegmentedTabs<ViewKey>
            tabs={[{ key: 'calendar', label: t('meet.view.calendar'), icon: CalendarDays }, { key: 'list', label: t('meet.view.list'), icon: List }]}
            value={view} onChange={setView} size="sm"
          />
        </div>
      </div>

      {/* 달을 옮기면 읽는 동안 경고가 내려갔다가(stale) 그 달도 실패하면 새로 붙는다 — 보조기술이 두 번째 실패를 다시 알린다.
          같은 달의 재시도는 경고가 붙은 채라 버튼의 포커스를 지킨다. */}
      {failed && <LoadErrorNotice message={t('common.loadFailed.meetings')} onRetry={retry} busy={pending} />}

      {showProjectChips && (
        <div className="-mt-1 overflow-x-auto">
          {/* 칩 높이 min-h-7 — 알약(18px)만으로는 터치 누름 자리가 작았다(2026-12-17 반응형 점검) */}
          <div className="flex items-center gap-1.5 pb-1">
            <button
              onClick={() => setProjectFilter(null)}
              aria-pressed={activeProjectFilter === null}
              className={`chip min-h-7 shrink-0 cursor-pointer whitespace-nowrap border transition ${activeProjectFilter === null ? 'border-action bg-action-soft text-action' : 'border-border bg-surface text-fg-secondary hover:text-fg'}`}
            >
              {t('meet.allProjects')}
            </button>
            {projectOptions.map(p => (
              <button
                key={p.projectId}
                onClick={() => setProjectFilter(p.projectId)}
                aria-pressed={activeProjectFilter === p.projectId}
                className={`chip min-h-7 shrink-0 cursor-pointer whitespace-nowrap border transition ${activeProjectFilter === p.projectId ? 'border-action bg-action-soft text-action' : 'border-border bg-surface text-fg-secondary hover:text-fg'}`}
              >
                <span className={`inline-block size-2 shrink-0 rounded-full ${projectColorClass(allProjectIds, p.projectId)}`} />
                {p.projectName}
              </button>
            ))}
          </div>
        </div>
      )}

      {view === 'calendar' ? (
        // 못 읽은 달은 빈 달력으로도 그리지 않는다 — 격자를 걷으면 내용이 툴바와 경고로 줄어 스크롤이 맨 위로 돌아오므로,
        // 아래로 내려 보던 화면에서 실패해도 경고가 고정 툴바 뒤에 가려지지 않는다.
        failed ? null : <MeetingCalendar year={year} month0={month0} todayIso={todayIso} occurrences={occurrences} onSelectOccurrence={setDetailOcc} projectDotClass={projectDotClass} calendar={calendar} categories={data.categories} />
      ) : listRows.length === 0 ? (
        // 못 읽은 달을 '회의 없음'으로 그리지 않는다 — 사유는 위 경고가 보인다. 읽는 중인 달(stale)도 아직 '없음'이 아니다 —
        // 빈 화면 대신 읽는 중임을 보인다(SP5 B2 — D39, 개정 §8.1 #22 '목록 탭 로딩')
        failed ? null : isStale ? (
          <div data-my-meetings-loading className="card flex items-center justify-center gap-2 py-10 text-sm text-fg-secondary">
            <Spinner className="h-4 w-4" />{t('meet.list.loading')}
          </div>
        ) : <EmptyState icon={CalendarX2}
          title={onlyMine ? t('meet.empty.mineTitle') : t('meet.empty.title')}
          description={onlyMine ? t('meet.empty.mineDesc') : t('meet.empty.desc')} />
      ) : (
        <div className="card overflow-hidden p-0">
          <div className="overflow-x-auto">
            <table className="data-table w-full min-w-[720px] border-collapse text-sm">
              <thead>
                <tr>
                  <th className="px-4 py-3">{t('meet.col.date')}</th>
                  <th className="px-4 py-3">{t('meet.col.time')}</th>
                  <th className="px-4 py-3">{t('meet.col.title')}</th>
                  <th className="px-4 py-3">{t('meet.col.project')}</th>
                  <th className="px-4 py-3">{t('meet.col.category')}</th>
                </tr>
              </thead>
              <tbody>
                {listRows.map(o => {
                  const meta = vocabView('meetings.categories', vocabOf(data.categories, o.projectId), o.category, t)
                  return (
                    <tr key={o.occurrenceId} onClick={() => setDetailOcc(o)} role="button" tabIndex={0}
                      onKeyDown={e => { if (e.key === 'Enter') setDetailOcc(o) }}
                      className="cursor-pointer border-b border-border/70 last:border-0 transition hover:bg-surface-subtle focus:outline-none focus-visible:bg-surface-subtle">
                      <td className="whitespace-nowrap px-4 py-3 font-medium tabular-nums text-fg">{fmtDate(o.occurrenceDate)}</td>
                      <td className="whitespace-nowrap px-4 py-3 tabular-nums text-fg-secondary">{o.startTime ?? t('meet.allDay')}</td>
                      <td className="px-4 py-3 text-fg">{o.title}</td>
                      <td className="px-4 py-3 text-fg-secondary">
                        {o.projectName ? (
                          <span className="inline-flex items-center gap-1.5">
                            {projectDotClass && <span className={`inline-block size-2 shrink-0 rounded-full ${projectDotClass(o.projectId)}`} />}
                            {o.projectName}
                          </span>
                        ) : '-'}
                      </td>
                      <td className="px-4 py-3"><span className={`chip ${meta.chip}`}><span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} />{meta.label}</span></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 열려 있는 회차의 프로젝트로 항목별 판정 — isProjectAdmin(actor, occ.projectId) 의 등가식. */}
      <MeetingDetailModal open={!!detailOcc} occurrence={detailOcc}
        currentUserId={currentUserId}
        isAdmin={isSuperuser || (!!detailOcc && adminProjectIds.includes(detailOcc.projectId))}
        onClose={() => setDetailOcc(null)} onEditSeries={(m) => router.push(meetingEditHref(m.projectId, m.id, detailOcc?.occurrenceDate))}
        onChanged={() => { setReloadKey(k => k + 1); router.refresh() }} categories={data.categories} />
    </div>
  )
}
