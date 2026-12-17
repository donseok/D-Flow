'use client'

import { useMemo, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import {
  ChevronLeft, ChevronRight, CalendarDays, List, Plus, CalendarX2,
} from 'lucide-react'
import type { AttendanceRecord, AttendanceType, ProjectMember, TeamCode } from '@/lib/domain/types'
import type { DictKey } from '@/lib/i18n/dict'
import { activeVocab, vocabColor, vocabLabel, vocabShort, type AttendanceTypeDef } from '@/lib/settings/vocab'
import { useLocale } from '@/components/providers/LocaleProvider'
import { useTeamCodes, useTeamLabel } from '@/components/app/TeamsProvider'
import { Modal } from '@/components/ui/Modal'
import { useModalDirty } from '@/lib/ui/useModalDirty'
import { ATTENDANCE_NOTE_MAX } from '@/lib/domain/attendance'
import { ASSISTANT_NAME } from '@/lib/branding'
import { SegmentedTabs } from '@/components/ui/SegmentedTabs'
import { MemberPickerViewToggle, MemberSelectOptions } from '@/components/members/MemberPicker'
import { EmptyState } from '@/components/ui/EmptyState'
import { DayPopover, type DayPopoverAnchor } from '@/components/ui/DayPopover'
import { fmtDate } from '@/components/wbs/shared'
import {
  calendarDayInfo, monthWeeks, recordsByDate, weekdayColumns, type CalendarView,
} from '@/lib/domain/attendance'
import { currentRuleDay } from '@/lib/domain/calendar'
import { compareKoreanName } from '@/lib/domain/nameSort'
import { memberBelongsToTeam, type MemberPickerView } from '@/lib/domain/memberPicker'
import { upsertAttendance, removeAttendance } from '@/app/actions/attendance'
import { useBotPageContext } from '@/components/chat/BotPageContextProvider'
import { attendanceScreenAdapter, useScreenOps } from '@/lib/screen-ops'
import { useMonthFit, visibleChips } from '@/components/calendar/useMonthFit'
import { RestDayMark } from '@/components/calendar/RestDayMark'
import grid from '@/components/calendar/monthGrid.module.css'
import { formatYearMonth } from '@/lib/i18n/format'

type ViewKey = 'calendar' | 'list'
const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/
/** 좁은 격자의 점 요약에 그릴 점 수 — 넘으면 점 둘 + '+N'(회의 달력과 같다) */
const SUMMARY_DOTS = 3
/** 두 칸 짝(날짜·유형) — 좁은 폰(384px 미만)에서는 한 칸씩 쌓는다(MeetingFormModal 의 FIELD_PAIR 와 같은 까닭, 2026-12-17 반응형 점검) */
const FIELD_PAIR = 'grid grid-cols-1 gap-3 min-[24rem]:grid-cols-2'

interface BotDeepLinkFilter {
  from: string | null
  to: string | null
  team: TeamCode | null
  type: AttendanceType | null
}

/** 챗봇 딥링크(?from&to&team&type) 초기 필터 — 유효값만 채택, 아무 것도 없으면 null. */
function readBotFilter(
  params: { get(name: string): string | null }, teamCodes: readonly string[], typeCodes: readonly string[],
): BotDeepLinkFilter | null {
  const rawFrom = params.get('from')
  const rawTo = params.get('to')
  // 기간은 from·to가 함께 유효할 때만 적용한다(도구 조회 계약과 동일).
  const rangeValid = !!rawFrom && !!rawTo
    && ISO_DAY_RE.test(rawFrom) && ISO_DAY_RE.test(rawTo) && rawFrom <= rawTo
  const rawTeam = params.get('team')
  const team = rawTeam && (teamCodes as readonly string[]).includes(rawTeam)
    ? (rawTeam as TeamCode)
    : null
  const rawType = params.get('type')
  const type = rawType && typeCodes.includes(rawType) ? rawType : null
  if (!rangeValid && !team && !type) return null
  return { from: rangeValid ? rawFrom : null, to: rangeValid ? rawTo : null, team, type }
}

export function AttendanceView({
  projectId, records, members, initialDate, canEdit, calendar, holidayNames, types,
}: {
  projectId: string
  records: AttendanceRecord[]
  members: ProjectMember[]
  initialDate: string // 'YYYY-MM-DD' (오늘 — 프로젝트 시간대, 서버가 계산)
  canEdit: boolean
  /** 첫 열·쉬는 날의 원천 — 이 프로젝트의 달력(requireCalendar(cfg)) */
  calendar: CalendarView
  /** 휴무·근무 예외의 이름(holidays.name) */
  holidayNames?: Readonly<Record<string, string>>
  /** 이 프로젝트의 근태 유형(설정 attendance.types — 해석된 값) */
  types: readonly AttendanceTypeDef[]
}) {
  const router = useRouter()
  const { t } = useLocale()
  // 근태 유형 표시 — 설정 어휘(기본 라벨이면 사전 문구). 등록 선택지·범례 = 활성이면서 등록 가능한 유형.
  const typeLabel = (ty: AttendanceType) => vocabLabel('attendance.types', types, ty, t)
  const typeShort = (ty: AttendanceType) => vocabShort(types, ty, t)
  const selectable = useMemo(() => activeVocab(types).filter(e => e.selectable), [types])
  const defaultType = selectable[0]?.code ?? ''
  const searchParams = useSearchParams()
  const teamCodes = useTeamCodes()
  const teamLabelOf = useTeamLabel()   // 표·필터 칩의 팀 글자는 이름 — ?team= 값과 대조는 code 그대로
  // 챗봇 딥링크 필터는 최초 마운트에서 한 번만 읽고, 해제 전까지 달력·목록에 적용한다.
  const [botFilter, setBotFilter] = useState(() => readBotFilter(searchParams, teamCodes, types.map(e => e.code)))
  const [initY, initM] = useMemo(() => initialDate.split('-').map(Number), [initialDate])
  const [year, setYear] = useState(botFilter?.from ? Number(botFilter.from.slice(0, 4)) : initY)
  const [month0, setMonth0] = useState(
    botFilter?.from ? Number(botFilter.from.slice(5, 7)) - 1 : (initM || 1) - 1,
  )
  const [memberFilter, setMemberFilter] = useState<string>('all')
  const [memberPickerView, setMemberPickerView] = useState<MemberPickerView>('name')
  const [view, setView] = useState<ViewKey>('calendar')
  const [more, setMore] = useState<DayPopoverAnchor | null>(null)

  // 등록/수정 모달
  const [open, setOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [formErr, setFormErr] = useState<string | null>(null)
  // 확인이 필요한 저장(같은 날 기존 기록 교체·쉬는 날 등록)을 한 번 알린 입력 — 같은 입력으로 다시 저장을 누르면 그대로 저장한다
  const [formWarn, setFormWarn] = useState<{ key: string; text: string } | null>(null)
  const [form, setForm] = useState<{ memberId: string; date: string; type: AttendanceType; note: string }>({
    memberId: members[0]?.id ?? '',
    date: initialDate,
    type: defaultType,
    note: '',
  })

  const memberMap = useMemo(() => {
    const map = new Map<string, ProjectMember>()
    members.forEach(m => map.set(m.id, m))
    return map
  }, [members])

  const filtered = useMemo(() => {
    const base = memberFilter === 'all' ? records : records.filter(r => r.memberId === memberFilter)
    if (!botFilter) return base
    return base.filter(r => {
      if (botFilter.from && r.date < botFilter.from) return false
      if (botFilter.to && r.date > botFilter.to) return false
      if (botFilter.type && r.type !== botFilter.type) return false
      if (botFilter.team) {
        const mem = memberMap.get(r.memberId)
        if (!mem || !memberBelongsToTeam(mem, botFilter.team)) return false
      }
      return true
    })
  }, [records, memberFilter, botFilter, memberMap])
  // 달력 셀·팝오버의 이름 칩도 가나다순. 셀은 앞 3건만 보여주므로(초과분은 '+N'),
  // 정렬하지 않으면 '누가 잘려 나가는지'가 DB 반환 순서에 따라 바뀐다.
  const byDate = useMemo(() => {
    const map = recordsByDate(filtered)
    for (const list of Object.values(map)) {
      list.sort((a, b) => compareKoreanName(memberMap.get(a.memberId)?.name, memberMap.get(b.memberId)?.name))
    }
    return map
  }, [filtered, memberMap])
  // 첫 열 = 오늘 적용되는 규칙의 시작 요일(SP5 §4.4) — 보는 달과 무관하다
  const firstDay = currentRuleDay(calendar.weekStart, initialDate)
  const columns = useMemo(() => weekdayColumns(firstDay), [firstDay])
  // 그 달의 주만 그린다(4~6줄) — 줄 높이는 화면 높이를 주 수로 나눠 스크롤 없이 한 달이 한 화면에 든다
  const matrix = useMemo(() => monthWeeks(year, month0, firstDay), [year, month0, firstDay])
  const fit = useMonthFit(view === 'calendar' ? matrix.length : 0, 4, filtered.length)
  const ym = `${year}-${String(month0 + 1).padStart(2, '0')}`
  const monthEnd = `${ym}-${String(new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate()).padStart(2, '0')}`
  useBotPageContext({
    domain: 'attendance',
    projectId,
    selectedEntity: editingId ? { type: 'attendance_record', id: editingId } : null,
    view,
    range: { from: `${ym}-01`, to: monthEnd },
    filters: {
      ...(memberFilter === 'all' ? {} : { memberId: memberFilter }),
      ...(botFilter?.team ? { team: botFilter.team } : {}),
    },
  })

  // 날짜 내림차순. 같은 날짜 안에서는 이름 가나다순 —
  // memberId(UUID)로 tiebreak 하면 사람 이름이 사실상 무작위 순서로 늘어선다.
  const listRows = useMemo(
    () => [...filtered].sort((a, b) => (
      a.date < b.date ? 1 : a.date > b.date ? -1
        : compareKoreanName(memberMap.get(a.memberId)?.name, memberMap.get(b.memberId)?.name)
    )),
    [filtered, memberMap],
  )

  // 셀·팝오버가 공유하는 근태 칩 — canEdit일 때만 클릭/키보드로 수정 진입.
  // 유형 약칭(grid.aside)·점(grid.itemDot)은 중간 폭 격자에서 빠지고 이름에 자리를 준다(칩 바탕색 + 범례가 유형을 말한다). min-w-0·overflow-hidden — 칸 밖으로 넘치지 않게.
  // 터치 기기는 칩을 26px 로(pointer-coarse:py-1)(2026-12-17 반응형 점검)
  function renderRecChip(r: AttendanceRecord, onOpen?: () => void) {
    const meta = vocabColor(types, r.type)
    const mem = memberMap.get(r.memberId)
    const open = canEdit ? () => { onOpen?.(); openEdit(r) } : undefined
    return (
      <div
        key={r.id}
        data-cal-item
        onClick={open}
        role={canEdit ? 'button' : undefined}
        tabIndex={canEdit ? 0 : undefined}
        onKeyDown={open ? e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open() } } : undefined}
        className={`${grid.item} flex min-w-0 items-center gap-1 overflow-hidden rounded-md px-1.5 py-0.5 text-meta font-medium pointer-coarse:py-1 ${meta.chip} ${canEdit ? 'cursor-pointer hover:ring-1 hover:ring-border-focus focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus' : ''}`}
        title={`${mem?.name ?? '?'} · ${typeLabel(r.type)}${r.note ? ` · ${r.note}` : ''}${canEdit ? ` · ${t('att.clickToEdit')}` : ''}`}
      >
        <span className={`${grid.itemDot} h-1.5 w-1.5 shrink-0 rounded-full ${meta.dot}`} />
        <span className="truncate">{mem?.name ?? '?'}</span>
        <span className={`${grid.aside} ml-auto shrink-0 opacity-75`}>{typeShort(r.type)}</span>
      </div>
    )
  }
  /** 그날 목록(팝오버)을 연다 — 기준 사각형은 누른 것(더보기 단추) 또는 그 칸(점 요약) */
  const openDay = (date: string, el: HTMLElement) => {
    const r = el.getBoundingClientRect()
    setMore({ date, rect: { top: r.top, bottom: r.bottom, left: r.left } })
  }

  function shift(delta: number) {
    const base = new Date(Date.UTC(year, month0 + delta, 1))
    setYear(base.getUTCFullYear())
    setMonth0(base.getUTCMonth())
  }
  const formDirty = useModalDirty(open, form, [editingId])

  function goToday() {
    setYear(initY)
    setMonth0((initM || 1) - 1)
  }

  function openCreate() {
    setEditingId(null)
    setForm({ memberId: members[0]?.id ?? '', date: initialDate, type: defaultType, note: '' })
    setFormErr(null)
    setFormWarn(null)
    setConfirmingDelete(false)
    setOpen(true)
  }

  useScreenOps(attendanceScreenAdapter({
    view,
    setView,
    memberFilter,
    setMemberFilter,
    memberOptions: [
      { value: 'all', label: t('att.allMembers') },
      ...members.map(m => ({ value: m.id, label: m.name })),
    ],
    rows: listRows.map(r => ({
      id: r.id,
      date: r.date,
      member: memberMap.get(r.memberId)?.name ?? '?',
      type: typeLabel(r.type),
      note: r.note,
    })),
    openCreate: canEdit ? openCreate : null,
  }))

  function openEdit(r: AttendanceRecord) {
    if (!canEdit) return
    setEditingId(r.id)
    setForm({ memberId: r.memberId, date: r.date, type: r.type, note: r.note ?? '' })
    setFormErr(null)
    setFormWarn(null)
    setConfirmingDelete(false)
    setOpen(true)
  }

  async function handleDelete() {
    if (!editingId) return
    setDeleting(true)
    const res = await removeAttendance(editingId)
    setDeleting(false)
    setConfirmingDelete(false)
    if (!res.ok) { setFormErr(res.error ?? t('att.err.deleteFailed')); return }
    setOpen(false)
    router.refresh()
  }

  async function submit() {
    if (!form.memberId) { setFormErr(t('att.err.selectMember')); return }
    if (!form.date) { setFormErr(t('att.err.selectDate')); return }
    // 저장은 사람·날짜당 한 건이라 같은 날 다시 등록하면 기존 기록이 바뀐다 — 조용히 덮어쓰지 않고 먼저 알린다. 쉬는 날 등록도 같다(2026-10-11 사용자 테스트).
    // 같은 종류로 다시 저장하는 것은 바뀌는 것이 없어 묻지 않는다(메모만 고쳐진다)
    const existing = records.find(r => r.memberId === form.memberId && r.date === form.date && r.id !== editingId && r.type !== form.type)
    const restDay = !calendarDayInfo(form.date, calendar, holidayNames).working
    const warnKey = `${form.memberId}|${form.date}|${form.type}`
    if ((existing || restDay) && formWarn?.key !== warnKey) {
      const parts = [
        existing ? t('att.warn.replace').replace('{old}', typeLabel(existing.type)).replace('{new}', typeLabel(form.type)) : '',
        restDay ? t('att.warn.restDay').replace('{date}', fmtDate(form.date)) : '',
      ].filter(Boolean)
      setFormErr(null)
      setFormWarn({ key: warnKey, text: `${parts.join(' ')} ${t('att.warn.again')}` })
      return
    }
    setFormWarn(null)
    setSaving(true)
    setFormErr(null)
    const res = await upsertAttendance(projectId, {
      memberId: form.memberId,
      date: form.date,
      type: form.type,
      note: form.note.trim() || null,
    })
    setSaving(false)
    if (!res.ok) { setFormErr(res.error ?? t('att.err.saveFailed')); return }
    setOpen(false)
    router.refresh()
  }

  return (
    <div className="space-y-4">
      {/* 툴바 + 범례 (스크롤 시 상단 고정) */}
      <div data-frame-filters className="sticky z-10 -mx-1 space-y-3 bg-canvas/95 px-1 pb-3 pt-1 backdrop-blur-sm">
        {/* 달 이동과 조작 묶음은 남는 폭으로 한 줄·두 줄을 고른다 — 화면 폭(lg)으로 고르면 오른쪽 레일·사이드바가 붙은 좁은 본문에서도
            한 줄을 강요해 단추가 눌렸고, 1023px 이하에서는 한 줄에 들어가도 늘 두 줄이었다(2026-12-17 반응형 점검) */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex shrink-0 items-center gap-2">
            <button onClick={() => shift(-1)} className="chrome-icon shrink-0" aria-label={t('att.prevMonth')}><ChevronLeft className="h-4 w-4" /></button>
            <div className="min-w-[116px] text-center text-base font-bold tabular-nums text-fg">
              {formatYearMonth(year, month0)}
            </div>
            <button onClick={() => shift(1)} className="chrome-icon shrink-0" aria-label={t('att.nextMonth')}><ChevronRight className="h-4 w-4" /></button>
            <button onClick={goToday} className="btn btn-ghost h-10">{t('att.today')}</button>
          </div>
          {/* min-w-0 — 줄을 바꿔 혼자 놓일 때 줄 폭까지 줄어들 수 있게(최소 폭이 내용 폭이면 줄 밖으로 나간다) */}
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <MemberPickerViewToggle value={memberPickerView} onChange={setMemberPickerView} compact />
            {/* max-w-[14rem] — 네이티브 select 의 제 폭은 가장 긴 선택지 폭이다. 외부 인력 이름(회사명 포함)이 길면 494px 로 벌어져 폰에서 화면이
                옆으로 밀렸고 넓은 화면에서도 도구 줄이 두 줄로 꺾였다. 정해진 폭으로 묶는다 — % 상한은 최소 폭 계산에 끼지 않아 소용없었다.
                고른 값의 글자는 select 가 스스로 자른다(2026-12-17 반응형 점검) */}
            <select
              value={memberFilter}
              onChange={e => setMemberFilter(e.target.value)}
              className="app-input h-10 w-auto min-w-[140px] max-w-[14rem]"
              aria-label={t('att.memberFilter')}
            >
              <option value="all">{t('att.allMembers')}</option>
              <MemberSelectOptions
                members={members}
                view={memberPickerView}
                categoryOrder={teamCodes}
                selectedId={memberFilter === 'all' ? null : memberFilter}
              />
            </select>
            <SegmentedTabs<ViewKey>
              tabs={[
                { key: 'calendar', label: t('att.view.calendar'), icon: CalendarDays },
                { key: 'list', label: t('att.view.list'), icon: List },
              ]}
              value={view}
              onChange={setView}
              size="sm"
            />
            {canEdit && (
              <button onClick={openCreate} className="btn btn-primary"><Plus className="h-4 w-4" />{t('att.addRecord')}</button>
            )}
          </div>
        </div>

        {/* 범례 */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          {selectable.map(e => (
            <span key={e.code} className="inline-flex items-center gap-1.5 text-meta font-medium text-fg-secondary">
              <span className={`h-2 w-2 rounded-full ${vocabColor(types, e.code).dot}`} />
              {typeLabel(e.code)}
            </span>
          ))}
        </div>

        {/* 챗봇 딥링크 필터 — 해제 전까지 달력·목록에 적용 (문구는 att.botFilter·att.botFilterClear) */}
        {botFilter && (
          <div className="flex flex-wrap items-center gap-1.5 text-meta font-medium text-fg-secondary">
            <span className="text-fg-muted">{t('att.botFilter').replace('{name}', ASSISTANT_NAME.ko)}</span>
            {botFilter.from && botFilter.to && (
              <span className="chip bg-surface-subtle tabular-nums text-fg-secondary">{botFilter.from} ~ {botFilter.to}</span>
            )}
            {botFilter.team && <span className="chip bg-surface-subtle text-fg-secondary">{teamLabelOf(botFilter.team)}</span>}
            {botFilter.type && <span className="chip bg-surface-subtle text-fg-secondary">{typeLabel(botFilter.type)}</span>}
            <button onClick={() => setBotFilter(null)} className="btn btn-ghost h-7 px-2 text-meta">
              {t('att.botFilterClear')}
            </button>
          </div>
        )}
      </div>

      {view === 'calendar' ? (
        <div className="card overflow-hidden p-0">
          {/* 격자의 폭 단계(넓음·중간·좁음)는 monthGrid.module.css 가 격자 자신의 폭으로 정한다 — 회의 달력과 같다(2026-12-17 반응형 점검) */}
          <div ref={fit.gridRef} data-cal-grid data-weeks={matrix.length} className={`${grid.grid} grid grid-cols-7 gap-px bg-border`}>
            {columns.map(c => (
              <div key={c.key} data-cal-head data-working={calendar.workingDays.has(c.iso)} className={`bg-surface-subtle py-2 text-center text-meta ${calendar.workingDays.has(c.iso) ? 'font-semibold text-fg' : 'font-normal text-fg-muted'}`}>{t(`att.weekday.${c.key}` as DictKey)}</div>
            ))}
            {matrix.flat().map(cell => {
              const inMonth = cell.startsWith(ym)
              const isToday = cell === initialDate
              const dayNum = Number(cell.slice(8, 10))
              const dayRecs = byDate[cell] ?? []
              // 쉬는 날 = 근무 요일 + 날짜 예외에서만(한국 특일 오버레이 없음 — 사용자 결정 5), 이름은 holidays.name
              const info = calendarDayInfo(cell, calendar, holidayNames)
              const shown = visibleChips(dayRecs.length, fit.rowsPerCell)
              const dots = dayRecs.length > SUMMARY_DOTS ? SUMMARY_DOTS - 1 : dayRecs.length
              const summary = `${fmtDate(cell)} · ${t('att.dayCount').replace('{n}', String(dayRecs.length))}`
              // 맞춘 줄 높이는 최소 높이로만 준다(자르지 않는다) — 날짜 줄이 꺾이는 좁은 칸에서 칩이 칸 아래로 잘렸다(MeetingCalendar 와 같다)
              return (
                <div key={cell} data-date={cell} style={fit.rowHeight === null ? undefined : { minHeight: fit.rowHeight }}
                  className={`${grid.cell} p-1.5 ${fit.rowHeight === null ? 'min-h-[96px]' : ''} ${info.working ? 'bg-surface' : 'bg-weekend'} ${inMonth ? '' : 'opacity-40'}`}>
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
                    {dayRecs.slice(0, shown).map(r => renderRecChip(r))}
                    {dayRecs.length > shown && (
                      <button
                        type="button"
                        data-cal-item
                        onClick={e => openDay(cell, e.currentTarget)}
                        className="w-full truncate rounded-md px-1 py-0.5 text-left text-meta font-medium text-fg-muted transition pointer-coarse:py-1 hover:bg-surface-subtle hover:text-fg focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
                      >
                        +{dayRecs.length - shown}{t('att.moreSuffix')}
                      </button>
                    )}
                  </div>
                  {/* 좁은 격자(폰) 전용 점 요약(유형 색) — 칸 전체가 누름 자리이고 그날 목록이 열린다. 보이고 숨는 것은 monthGrid.module.css */}
                  {dayRecs.length > 0 && (
                    <button
                      type="button"
                      data-cal-item
                      data-cal-summary
                      onClick={e => openDay(cell, e.currentTarget.closest<HTMLElement>('[data-date]') ?? e.currentTarget)}
                      title={summary}
                      aria-label={summary}
                      className={`${grid.summary} mt-1 min-h-6 w-full flex-wrap items-center gap-[3px] rounded-md text-meta font-semibold tabular-nums text-fg-secondary`}
                    >
                      {dayRecs.slice(0, dots).map(r => (
                        <span key={r.id} aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-full ${vocabColor(types, r.type).dot}`} />
                      ))}
                      {dots < dayRecs.length && <span aria-hidden="true">+{dayRecs.length - dots}</span>}
                    </button>
                  )}
                </div>
              )
            })}
          </div>
          {more && (
            <DayPopover anchor={more} count={(byDate[more.date] ?? []).length} onClose={() => setMore(null)}>
              {(byDate[more.date] ?? []).map(r => renderRecChip(r, () => setMore(null)))}
            </DayPopover>
          )}
        </div>
      ) : listRows.length === 0 ? (
        <EmptyState
          icon={CalendarX2}
          title={t('att.empty.title')}
          description={memberFilter === 'all' ? t('att.empty.all') : t('att.empty.member')}
        />
      ) : (
        <div className="card overflow-hidden p-0">
          <div className="overflow-x-auto">
            <table className="data-table w-full min-w-[640px] border-collapse text-sm">
              <thead>
                <tr>
                  <th className="px-4 py-3">{t('att.col.date')}</th>
                  <th className="px-4 py-3">{t('att.col.member')}</th>
                  <th className="px-4 py-3">{t('att.col.team')}</th>
                  <th className="px-4 py-3">{t('att.col.type')}</th>
                  <th className="px-4 py-3">{t('att.col.note')}</th>
                </tr>
              </thead>
              <tbody>
                {listRows.map(r => {
                  const meta = vocabColor(types, r.type)
                  const mem = memberMap.get(r.memberId)
                  return (
                    <tr
                      key={r.id}
                      onClick={canEdit ? () => openEdit(r) : undefined}
                      role={canEdit ? 'button' : undefined}
                      tabIndex={canEdit ? 0 : undefined}
                      onKeyDown={canEdit ? e => { if (e.key === 'Enter') openEdit(r) } : undefined}
                      className={`border-b border-border/70 last:border-0 transition hover:bg-surface-subtle ${canEdit ? 'cursor-pointer focus:outline-none focus-visible:bg-surface-subtle' : ''}`}
                    >
                      <td className="whitespace-nowrap px-4 py-3 font-medium tabular-nums text-fg">{fmtDate(r.date)}</td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-fg">{mem?.name ?? t('att.unknown')}</div>
                        {mem?.title && <div className="text-xs text-fg-muted">{mem.title}</div>}
                      </td>
                      {/* 표 칸(td)의 max-width 는 표 배치가 따르지 않는다 — 말줄임 폭은 안쪽 span 이 쥔다. 긴 팀 이름이 열을 벌려 비고 열이
                          39px 로 눌려 한 줄에 두세 글자씩 쌓였다(2026-12-17 반응형 점검) */}
                      <td className="px-4 py-3 text-fg-secondary" title={mem?.teams[0]?.code ? teamLabelOf(mem.teams[0].code) : undefined}>
                        <span className="block max-w-[12rem] truncate">{mem?.teams[0]?.code ? teamLabelOf(mem.teams[0].code) : '-'}</span>
                      </td>
                      <td className="px-4 py-3">
                        <span className={`chip whitespace-nowrap ${meta.chip}`}>
                          <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} />
                          {typeLabel(r.type)}
                        </span>
                      </td>
                      {/* 비고는 최소 10rem — 끊을 곳 아무 데나(anywhere) 줄바꿈하는 글은 표가 그 열을 한 글자 폭까지 줄일 수 있어 최소 폭을 쥔다.
                          모자란 폭은 표의 가로 스크롤(overflow-x-auto)이 받는다 */}
                      <td className="max-w-[24rem] px-4 py-3 text-fg-secondary"><span className="line-clamp-2 min-w-[10rem] [overflow-wrap:anywhere]" title={r.note ?? undefined}>{r.note || '-'}</span></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 근태 등록 모달 — 삭제 확인 모달과 상호배타로 렌더(포커스 트랩/Escape 충돌 방지) */}
      <Modal
        open={open && !confirmingDelete}
        onClose={() => setOpen(false)}
        dirty={formDirty && !saving}
        title={editingId ? t('att.editRecord') : t('att.addRecord')}
        footer={
          <>
            {editingId && (
              <button onClick={() => setConfirmingDelete(true)} disabled={deleting || saving} className="btn btn-ghost mr-auto text-danger hover:bg-danger-weak">
                {deleting ? t('att.deleting') : t('common.delete')}
              </button>
            )}
            <button onClick={() => setOpen(false)} className="btn btn-ghost">{t('common.cancel')}</button>
            <button onClick={submit} disabled={saving || deleting} className="btn btn-primary">{saving ? t('att.saving') : t('common.save')}</button>
          </>
        }
      >
        <div className="space-y-4">
          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <label htmlFor="attendance-member" className="text-xs font-semibold text-fg-secondary">
                {t('att.form.member')}
              </label>
              <MemberPickerViewToggle value={memberPickerView} onChange={setMemberPickerView} compact />
            </div>
            <select
              id="attendance-member"
              value={form.memberId}
              onChange={e => setForm(f => ({ ...f, memberId: e.target.value }))}
              disabled={!!editingId}
              className="app-input disabled:opacity-60"
            >
              {members.length === 0 && <option value="">{t('att.form.noMembers')}</option>}
              <MemberSelectOptions
                members={members}
                view={memberPickerView}
                categoryOrder={teamCodes}
                selectedId={form.memberId || null}
              />
            </select>
          </div>
          <div className={FIELD_PAIR}>
            <label className="block">
              <span className="mb-1.5 block text-xs font-semibold text-fg-secondary">{t('att.form.date')}</span>
              <input
                type="date"
                value={form.date}
                onChange={e => setForm(f => ({ ...f, date: e.target.value }))}
                disabled={!!editingId}
                className="app-input px-2 text-xs disabled:opacity-60"
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-semibold text-fg-secondary">{t('att.form.type')}</span>
              <select
                value={form.type}
                onChange={e => setForm(f => ({ ...f, type: e.target.value as AttendanceType }))}
                className="app-input"
              >
                {selectable.map(e => (
                  <option key={e.code} value={e.code}>{typeLabel(e.code)}</option>
                ))}
                {/* 수정 중인 기록의 유형이 선택지 밖(비활성·등록 불가)이면 그 값을 보존해 보인다 — 저장 시 서버가 활성 여부를 다시 본다 */}
                {form.type && !selectable.some(e => e.code === form.type) && (
                  <option value={form.type}>{typeLabel(form.type)}</option>
                )}
              </select>
            </label>
          </div>
          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold text-fg-secondary">{t('att.form.note')}</span>
            <textarea
              value={form.note}
              onChange={e => setForm(f => ({ ...f, note: e.target.value }))}
              rows={2}
              maxLength={ATTENDANCE_NOTE_MAX}
              placeholder={t('att.form.notePlaceholder')}
              className="app-textarea"
            />
          </label>
          {editingId && (
            <p className="text-meta leading-5 text-fg-muted">{t('att.form.lockedHint')}</p>
          )}
          {formErr && <p role="alert" className="text-xs font-medium text-danger">{formErr}</p>}
          {!formErr && formWarn && <p role="alert" data-att-warn className="rounded-lg bg-warning-weak px-3 py-2 text-xs font-medium text-warning">{formWarn.text}</p>}
        </div>
      </Modal>

      {/* 근태 삭제 확인 모달 — 취소 시 수정 모달로 복귀 */}
      <Modal
        open={open && confirmingDelete}
        onClose={() => { if (!deleting) setConfirmingDelete(false) }}
        size="sm"
        title={t('att.deleteTitle')}
        footer={
          <>
            <button onClick={() => setConfirmingDelete(false)} className="btn btn-ghost" disabled={deleting}>
              {t('common.cancel')}
            </button>
            <button
              onClick={handleDelete}
              disabled={deleting}
              className="btn bg-danger text-danger-fg transition hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {deleting ? t('att.deleting') : t('common.delete')}
            </button>
          </>
        }
      >
        <p className="text-sm leading-6 text-fg-secondary">
          {/* 이름(굵게)이 문장 안에 끼어 {name} 자리에서 문장을 둘로 가른다 */}
          {(() => {
            const [before, after = ''] = t('att.deleteConfirmBody').replace('{date}', fmtDate(form.date)).split('{name}')
            return <>{before}<strong className="text-fg">{memberMap.get(form.memberId)?.name ?? t('att.unknown')}</strong>{after}</>
          })()}
        </p>
      </Modal>
    </div>
  )
}
