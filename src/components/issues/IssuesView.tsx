'use client'
import dynamic from 'next/dynamic'
// 이슈 목록 — 필터(상태·심각도·내담당) + 테이블 + ?focus= 딥링크. (KPI 3장은 사용자 요청으로 제거)
// 보기 전환(?view=board — SPU2 이월)은 같은 필터 결과를 보드로 그리고, 목록의 다중 선택은 상태 일괄 이동(SPU3 이월)으로 간다.
// 테이블 골격은 MeetingsView(가로 스크롤 + 행 키보드 패턴), 모달·focus 소비는 AnnouncementsView 복제.
import { useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { ArrowRightLeft, ChevronLeft, ChevronRight, CircleAlert, Columns3, List, Paperclip, Plus, Presentation, X } from 'lucide-react'
import { SegmentedTabs } from '@/components/ui/SegmentedTabs'
import { EmptyState } from '@/components/ui/EmptyState'
import { useToast } from '@/components/ui/Toast'
import { useLocale } from '@/components/providers/LocaleProvider'
import { DeleteIssueModal, IssueDetailModal, IssueFormModal } from './IssueModals'

const IssueAnalysisModal = dynamic(() => import('./IssueAnalysisModal').then((m) => m.IssueAnalysisModal), { ssr: false })
import { IssueBoard } from './IssueBoard'
import { IssueBulkMoveDialog } from './IssueBulkMoveDialog'
import { sortByKoreanName } from '@/lib/domain/nameSort'
import {
  type IssueAreaFilter,
} from '@/lib/domain/issueAnalysis'
import {
  ISSUE_STATUSES,
  canEditIssue, dueDaysLeft, filterIssues, isDueUrgent, isOverdue, sortIssues,
  type Issue, type IssueSeverityFilter, type IssueStatusFilter,
} from '@/lib/domain/issues'
import { areaLabel } from '@/lib/domain/issueAreas'
import { StatusMessage } from '@/components/ui/StatusMessage'
import type { IssueEntryContext } from '@/lib/issues/context'
import { activeVocab, orderedVocab, vocabLabel, vocabView, DEFAULT_ISSUE_STATUSES, type IssueStatusDef, type SeverityDef, type SourceDef } from '@/lib/settings/vocab'
import { IssueStatusPill } from '@/components/ui/StatusPill'
import { CustomFieldInput } from '@/components/fields/CustomFieldInput'
import { formatCustomValue, orderedFields, type FieldDef, type FieldValue } from '@/lib/domain/customFields'
import { parseCustomValues } from '@/lib/domain/customFieldValues'
import { matchesCustomFieldFilter } from '@/lib/domain/customFieldFilter'
import type { ProjectMember } from '@/lib/domain/types'
import { useBotPageContext } from '@/components/chat/BotPageContextProvider'
import { issuesScreenAdapter, useScreenOps } from '@/lib/screen-ops'

/** 페이지당 행 수 선택지 — 'all' 은 페이징 없이 전량. 기본은 20(사용자 요청). */
const PAGE_SIZES = [10, 20, 30, 'all'] as const
type PageSize = (typeof PAGE_SIZES)[number]
const DEFAULT_PAGE_SIZE: PageSize = 20
type IssueViewMode = 'list' | 'board'

export function IssuesView({
  issues, members, projectId, workspaceId = null, currentUserId, canEdit, isProjectAdmin, myMemberIds, myMemberIdsFailed = false, today, dueUrgentDays, timeZone, entryContext, entryError, severities, sources, statuses, customFields = [],
}: {
  customFields?: FieldDef[] | null
  entryContext: IssueEntryContext | null
  entryError?: string
  issues: Issue[]
  members: ProjectMember[]
  projectId: string
  /** 이 프로젝트의 워크스페이스(서버의 actor.projectWorkspace) — 첨부 저장 경로 scope. null 이면 첨부 업로드를 막는다. */
  workspaceId?: string | null
  currentUserId: string | null
  /** 이 프로젝트 멤버 이상(isProjectMember) — 등록 어포던스. 조회 전용은 false. */
  canEdit: boolean
  /** 프로젝트 관리자 이상(isProjectAdmin) — 남의 이슈 전체 편집·삭제. */
  isProjectAdmin: boolean
  myMemberIds: string[]
  /** 내 명단 행 조회가 실패했다 — '내 담당' 필터가 비어 보이는 이유를 표시한다(빈 결과로 위장하지 않는다) */
  myMemberIdsFailed?: boolean
  today: string
  /** 남은 일수를 강조할 '임박' 창(설정 dashboard.due_soon_days) — 없으면 제품 기본 7일 */
  dueUrgentDays?: number
  /** 시각 표시의 시간대(프로젝트 calendar.timezone — 계획 P8) */
  timeZone: string
  /** 이 프로젝트의 심각도·출처(설정 어휘, SP5 B4) — 칩·정렬·필터·상세 라벨 */
  severities: readonly SeverityDef[]
  sources: readonly SourceDef[]
  /** 이 프로젝트의 표시 상태(SP5b — 설정 workflow.issue_statuses). 없으면 제품 기본 4정의 */
  statuses?: readonly IssueStatusDef[]
}) {
  const { t } = useLocale()
  const { toast } = useToast()
  const areas = entryContext?.areas ?? []
  const analysisVisible = !!entryContext && entryContext.rules.analysis !== 'off'
  const searchParams = useSearchParams()
  const router = useRouter()
  const pathname = usePathname()

  // 보기(목록·보드)는 URL ?view= 가 정본이다(작업 계획의 관례) — 목록이 기본이고 값이 없거나 모르는 값이면 목록
  const urlView: IssueViewMode = searchParams.get('view') === 'board' ? 'board' : 'list'
  const [view, setView] = useState<IssueViewMode>(urlView)
  useEffect(() => setView(urlView), [urlView])
  function changeView(next: IssueViewMode) {
    setView(next)
    const q = new URLSearchParams(searchParams.toString())
    if (next === 'board') q.set('view', 'board')
    else q.delete('view')
    const qs = q.toString()
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false })
  }
  // 일괄 상태 이동의 선택(목록 전용). 필터로 가려진 이슈는 선택돼 있어도 세지 않는다 — 보이지 않는 건을 옮기지 않는다
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [bulkIds, setBulkIds] = useState<string[] | null>(null)

  const [statusFilter, setStatusFilter] = useState<IssueStatusFilter>('all')
  // 필터 두 층(SP5b §5): 범주 4탭(제품 고정) + 표시 상태 드롭다운(설정 — 한 범주에 상태가 둘 이상인 프로젝트에서만 보인다)
  const [statusCodeFilter, setStatusCodeFilter] = useState<string>('all')
  const statusDefs = statuses ?? DEFAULT_ISSUE_STATUSES
  const showCodeFilter = new Set(statusDefs.map(d => d.category)).size < statusDefs.length
  const [severityFilter, setSeverityFilter] = useState<IssueSeverityFilter>('all')
  const [areaFilter, setAreaFilter] = useState<IssueAreaFilter>('all')
  const [mineOnly, setMineOnly] = useState(false)
  const [customKey, setCustomKey] = useState('')
  const [customCriterion, setCustomCriterion] = useState<FieldValue | undefined>()
  const fieldDefs = useMemo(() => orderedFields(customFields ?? []).filter(d => d.active), [customFields])
  const listFields = fieldDefs.filter(d => d.show_in_list)
  const filterDef = fieldDefs.find(d => d.key === customKey)
  const customFormat = { yes: t('wbs.custom.yes'), no: t('wbs.custom.no'), empty: '—' }

  // 페이징 — 필터를 바꾸면 1페이지로 돌아간다(안 그러면 결과가 줄었을 때 빈 페이지가 보인다).
  // 목록 자체가 줄어드는 경우(삭제·refresh)는 렌더 시점 clamp 로 잡는다.
  // 쪽 번호·쪽 크기는 주소(?page=·?size=)에 남긴다 — 화면 상태로만 두면 새로고침·링크 공유에 1쪽으로 돌아갔다(2026-10-12 UAT QRY-12).
  // 모르는 값은 기본으로 읽고, 기본값은 주소에 싣지 않는다. 범위를 넘는 쪽은 아래 렌더 시점 clamp 가 잡는다.
  const [pageSize, setPageSize] = useState<PageSize>(() => {
    const raw = searchParams.get('size')
    return PAGE_SIZES.find(size => String(size) === raw) ?? DEFAULT_PAGE_SIZE
  })
  const [page, setPage] = useState(() => {
    const raw = Number(searchParams.get('page'))
    return Number.isInteger(raw) && raw >= 1 ? raw : 1
  })
  useEffect(() => {
    const url = new URL(window.location.href)
    if (page > 1) url.searchParams.set('page', String(page)); else url.searchParams.delete('page')
    if (pageSize !== DEFAULT_PAGE_SIZE) url.searchParams.set('size', String(pageSize)); else url.searchParams.delete('size')
    // replaceState — 서버를 다시 태우지 않고 히스토리도 늘리지 않는다(위키 검색어 동기화와 같은 방식)
    if (url.href !== window.location.href) window.history.replaceState(window.history.state, '', url)
  }, [page, pageSize])
  // 딥링크 ?focus= — 최초 마운트에서 해당 이슈 상세를 연다. 무효 id 는 조용히 무시(공지·회의 관례).
  // viewing 은 id 만 상태로 갖고 issues 에서 파생한다 — conflict 후 router.refresh() 로 issues 가 새
  // 참조로 갱신되면 모달도 자동으로 최신값을 반영한다(객체 state 로 들고 있으면 refresh 가 못 미친다).
  const [viewingId, setViewingId] = useState<string | null>(() => searchParams.get('focus'))
  // 알림 클릭은 같은 라우트 소프트 내비게이션이라(HeaderChrome.tsx router.push) 위 useState
  // 초기화 함수가 다시 돌지 않는다 — 하필 이슈 화면에 머무는 사람이 조치 경과 알림의 주
  // 수신자라 마운트 이후 focus 변화도 여기서 잡아 모달을 연다.
  const focusParam = searchParams.get('focus')
  // 마지막으로 소비한 focus 값. 없으면 모달을 닫아도 같은 파라미터를 보고 곧바로 다시 열려
  // 무한 재오픈이 된다.
  const consumedFocus = useRef<string | null>(focusParam)
  // 반드시 추출한 원시값(focusParam)을 deps 에 둔다 — searchParams 자체를 넣지 않는다.
  // 실제 Next.js 의 useSearchParams() 는 재렌더마다 새 ReadonlyURLSearchParams 인스턴스를
  // 준다. 객체를 deps 에 두면 이 이펙트가 부모 재렌더마다(이슈 저장 후의 router.refresh()
  // 포함) 다시 돌게 되고, 그 순간부터 위 재오픈 가드가 닫힌 모달을 닫힌 채로 두는 유일한
  // 장치가 된다. 이 줄을 바꾸려면 그 결과를 먼저 이해할 것.
  useEffect(() => {
    if (focusParam === null) {
      // 주소에서 focus 가 빠졌다(뒤로 가기) — 그 주소로 열려 있던 상세를 닫는다. 뒤로 가기가 화면을 떠나지 않고 모달만 닫는다
      if (consumedFocus.current !== null) setViewingId(null)
      consumedFocus.current = null
      return
    }
    if (consumedFocus.current === focusParam) return
    consumedFocus.current = focusParam
    setViewingId(focusParam)
  }, [focusParam])
  /**
   * 상세를 열며 주소에 ?focus= 를 싣는다 — 링크 공유·북마크·뒤로 가기 닫기(2026-10-12 UAT DPL-01·NAV-03).
   * pushState 라 서버를 다시 태우지 않는다(Next 가 useSearchParams 를 맞춘다). 이미 다른 이슈가 열려 있으면 히스토리를 늘리지 않고 바꾼다.
   */
  function openDetail(id: string) {
    setViewingId(id)
    const url = new URL(window.location.href)
    const replacing = url.searchParams.has('focus')
    url.searchParams.set('focus', id)
    consumedFocus.current = id
    if (replacing) window.history.replaceState(window.history.state, '', url)
    else window.history.pushState(window.history.state, '', url)
  }
  const viewing = useMemo(
    () => (viewingId ? issues.find(i => i.id === viewingId) ?? null : null),
    [issues, viewingId],
  )
  const [formOpen, setFormOpen] = useState(false)
  const [analysisOpen, setAnalysisOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const editing = issues.find(i => i.id === editingId) ?? null
  const [deleting, setDeleting] = useState<Issue | null>(null)

  const myIds = useMemo(() => new Set(myMemberIds), [myMemberIds])
  const memberNameById = useMemo(() => new Map(members.map(m => [m.id, m.name])), [members])
  const memberName = (id: string | null) => (id ? memberNameById.get(id) ?? null : null)

  /** 테이블 셀용 담당자 표기 — 가나다순, 2명까지 이름·나머지는 개수. 없으면 null(셀이 '담당 없음' 폴백). */
  function assigneeLabel(issue: Issue): string | null {
    if (issue.assigneeMemberIds.length === 0) return null
    const names = sortByKoreanName(issue.assigneeMemberIds.map(id => memberNameById.get(id) ?? '—'), n => n)
    if (names.length <= 2) return names.join(', ')
    return `${names.slice(0, 2).join(', ')} ${t('issue.assigneeMore').replace('{n}', String(names.length - 2))}`
  }

  const visible = useMemo(
    () => sortIssues(filterIssues(issues, {
      status: statusFilter,
      severity: severityFilter,
      area: areaFilter,
      mineOnly,
      myMemberIds: myIds,
    }).filter(i => statusCodeFilter === 'all' || (i.statusCode ?? i.status) === statusCodeFilter)
      .filter(i => matchesCustomFieldFilter(i.custom, filterDef, customCriterion)), today, severities),
    [issues, statusFilter, statusCodeFilter, severityFilter, areaFilter, mineOnly, myIds, today, severities, filterDef, customCriterion],
  )

  const pageCount = pageSize === 'all' ? 1 : Math.max(1, Math.ceil(visible.length / pageSize))
  const currentPage = Math.min(page, pageCount)
  const pageStart = pageSize === 'all' ? 0 : (currentPage - 1) * pageSize
  const paged = useMemo(
    () => (pageSize === 'all' ? visible : visible.slice(pageStart, pageStart + pageSize)),
    [visible, pageSize, pageStart],
  )

  const selected = useMemo(() => visible.filter(i => selectedIds.has(i.id)), [visible, selectedIds])
  const pageAllSelected = paged.length > 0 && paged.every(i => selectedIds.has(i.id))
  function toggleSelected(id: string) {
    setSelectedIds(prev => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next })
  }
  function togglePage() {
    setSelectedIds(prev => {
      const next = new Set(prev)
      for (const i of paged) { if (pageAllSelected) next.delete(i.id); else next.add(i.id) }
      return next
    })
  }

  const statusTabs = [
    { key: 'all' as const, label: t('issue.filter.all') },
    ...ISSUE_STATUSES.map(s => ({ key: s, label: t(`issue.status.${s}`) })),
  ]
  const severityTabs = [
    { key: 'all' as const, label: t('issue.filter.all') },
    ...activeVocab(severities).map(s => ({ key: s.code, label: vocabView('issues.severities', severities, s.code, t).label })),
  ]

  function openWrite() {
    setEditingId(null)
    setFormOpen(true)
  }

  useBotPageContext({
    domain: 'issues',
    projectId,
    view,
    selectedEntity: viewing ? { type: 'issue', id: viewing.id } : null,
    filters: {
      ...(statusFilter === 'all' ? {} : { status: statusFilter }),
      ...(severityFilter === 'all' ? {} : { severity: severityFilter }),
      ...(areaFilter === 'all' ? {} : { area: areaFilter }),
      ...(mineOnly ? { mineOnly: true } : {}),
    },
  })

  useScreenOps(issuesScreenAdapter({
    view,
    setView: changeView,
    status: statusFilter,
    setStatus: v => { setStatusFilter(v as IssueStatusFilter); setPage(1) },
    statusOptions: statusTabs.map(s => ({ value: s.key, label: s.label })),
    severity: severityFilter,
    setSeverity: v => { setSeverityFilter(v as IssueSeverityFilter); setPage(1) },
    severityOptions: severityTabs.map(s => ({ value: s.key, label: s.label })),
    area: areaFilter,
    setArea: v => { setAreaFilter(v as IssueAreaFilter); setPage(1) },
    areaOptions: [{ value: 'all', label: t('issue.filter.all') }, ...areas.map(a => ({ value: a.id, label: areaLabel(a, a.id) }))],
    mineOnly,
    setMineOnly: v => { setMineOnly(v); setPage(1) },
    rows: visible.map(i => ({
      id: i.id,
      issueNo: i.issueNo,
      title: i.title,
      status: i.statusCode ?? i.status,
      severity: i.severity,
      area: i.areaId ? areas.find(a => a.id === i.areaId)?.name ?? null : null,
      dueDate: i.dueDate,
      assignee: assigneeLabel(i),
      progressPct: null,
    })),
    openDetail,
    openCreate: canEdit ? openWrite : null,
  }))
  function openEdit(issue: Issue) {
    setViewingId(null)
    setEditingId(issue.id)
    setFormOpen(true)
  }
  function openAnalysis() {
    if (areaFilter === 'all') {
      toast({ title: t('issue.analysis.selectOneArea'), variant: 'error' })
      return
    }
    setAnalysisOpen(true)
  }

  const filtered = statusFilter !== 'all'
    || statusCodeFilter !== 'all'
    || severityFilter !== 'all'
    || areaFilter !== 'all'
    || mineOnly
    || (!!filterDef && customCriterion !== undefined)
  // 조회 전용에게는 등록 어포던스를 숨긴다 — 서버 createIssue 는 requireProjectMember(스펙 §6.3).
  // 이슈별 전체 편집(canEditIssue — 작성자 또는 관리자)과는 다른 축이다.
  const canWrite = canEdit && !!entryContext

  function resetFilters() {
    setStatusFilter('all')
    setStatusCodeFilter('all')
    setSeverityFilter('all')
    setAreaFilter('all')
    setMineOnly(false)
    setCustomKey('')
    setCustomCriterion(undefined)
    setPage(1)
  }

  return (
    <div className="space-y-4">
      <div data-frame-filters className="sticky z-10 flex flex-wrap items-center gap-2 bg-canvas py-2">
        <SegmentedTabs<IssueViewMode>
          label={t('issue.view.label')}
          tabs={[
            { key: 'list', label: t('issue.view.list'), icon: List },
            { key: 'board', label: t('issue.view.board'), icon: Columns3 },
          ]}
          value={view}
          onChange={changeView}
          size="sm"
        />
        <SegmentedTabs
          label={t('issue.col.status')}
          tabs={statusTabs}
          value={statusFilter}
          onChange={v => { setStatusFilter(v); setPage(1) }}
          size="sm"
        />
        {showCodeFilter && (
          <select
            aria-label={t('issue.col.status')}
            value={statusCodeFilter}
            onChange={event => { setStatusCodeFilter(event.target.value); setPage(1) }}
            className="app-input h-9 w-full min-w-[140px] max-w-full text-xs sm:w-auto"
          >
            <option value="all">{t('issue.status.codeFilterAll')}</option>
            {orderedVocab(statusDefs).filter(d => statusFilter === 'all' || d.category === statusFilter).map(d => (
              <option key={d.code} value={d.code}>{vocabLabel('workflow.issue_statuses', statusDefs, d.code, t)}</option>
            ))}
          </select>
        )}
        <SegmentedTabs
          label={t('issue.col.severity')}
          tabs={severityTabs}
          value={severityFilter}
          onChange={v => { setSeverityFilter(v); setPage(1) }}
          size="sm"
        />
        <select
          aria-label={t('issue.filter.area')}
          value={areaFilter}
          onChange={event => { setAreaFilter(event.target.value as IssueAreaFilter); setPage(1) }}
          // sm 이상은 가장 긴 선택지 폭(w-auto)이다 — 긴 영역 이름이 도구 줄보다 넓어지지 않게 상한을 둔다(2026-12-17 반응형 점검)
          className="app-input h-9 w-full min-w-[180px] max-w-full text-xs sm:w-auto"
        >
          <option value="all">{t('issue.filter.areaAll')}</option>
          {areas.filter(area => area.active || issues.some(i => i.areaId === area.id)).map(area => (
            <option key={area.id} value={area.id}>
              {area.code} · {area.name}
            </option>
          ))}
        </select>
        <button
          onClick={() => { setMineOnly(v => !v); setPage(1) }}
          aria-pressed={mineOnly}
          className={`inline-flex h-9 cursor-pointer items-center rounded-(--radius-control) border px-3 text-xs transition ${mineOnly ? 'border-action bg-action-soft text-action font-semibold' : 'border-border bg-surface text-fg-secondary hover:text-fg hover:border-border-input'}`}
        >
          {t('issue.filter.mine')}
        </button>
        {customFields === null && <p role="alert" className="text-xs text-danger">{t('issue.custom.settingsUnreadable')}</p>}
        {fieldDefs.length > 0 && <div className="flex w-full flex-wrap items-end gap-2 sm:w-auto">
          <label className="space-y-1 text-xs text-fg-secondary">
            <span>{t('issue.custom.filter')}</span>
            <select aria-label={t('issue.custom.filter')} value={filterDef?.key ?? ''}
              className="app-input h-9 w-full min-w-[140px] text-xs"
              onChange={e => { setCustomKey(e.target.value); setCustomCriterion(undefined); setPage(1) }}>
              <option value="">{t('issue.filter.all')}</option>
              {fieldDefs.map(d => <option key={d.key} value={d.key}>{d.label}</option>)}
            </select>
          </label>
          {filterDef && <div className="min-w-0 max-w-full sm:w-48"><CustomFieldInput def={{ ...filterDef, required: false, options: filterDef.options?.map(o => ({ ...o, active: true })) }} value={customCriterion}
            label={filterDef.label} emptyLabel={t('issue.filter.all')} onChange={v => { setCustomCriterion(Array.isArray(v) && v.length === 0 ? undefined : v); setPage(1) }} /></div>}
        </div>}
        {myMemberIdsFailed && <StatusMessage compact kind="partial_error" title={t('issue.filter.mineFailed')} />}
        {filtered && <button type="button" onClick={resetFilters} className="btn btn-ghost text-control">{t('issue.filter.reset')}</button>}
        {canEdit && entryError && <StatusMessage compact kind="partial_error" title={entryError} />}
        {canWrite && (
          <div className="ml-auto flex items-center gap-2">
            {analysisVisible && <button
              type="button"
              onClick={openAnalysis}
              className="btn btn-ghost inline-flex items-center gap-1.5 text-xs"
            >
              <Presentation className="h-3.5 w-3.5" />
              {t('issue.analysis.open')}
            </button>}
            <button onClick={openWrite} data-guide="issues.create" className="btn btn-primary inline-flex items-center gap-1.5 text-xs">
              <Plus className="h-3.5 w-3.5" />{t('issue.new')}
            </button>
          </div>
        )}
      </div>

      {/* 선택 바 — 목록에서 한 건 이상 골랐을 때만. 조회 전용은 체크박스가 없어 이 바가 생기지 않는다 */}
      {view === 'list' && canEdit && selected.length > 0 && (
        <div role="region" aria-label={t('issue.bulk.title')} data-testid="issue-bulk-bar" className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-surface-raised px-3 py-2">
          <span className="text-sm font-medium text-fg" data-testid="issue-bulk-count">{t('issue.bulk.selected').replace('{n}', String(selected.length))}</span>
          {selected.length < visible.length && (
            <button type="button" className="btn btn-ghost text-xs text-action" onClick={() => setSelectedIds(new Set(visible.map(i => i.id)))}>
              {t('issue.bulk.selectAll').replace('{n}', String(visible.length))}
            </button>
          )}
          <div className="ml-auto flex items-center gap-2">
            <button type="button" className="btn btn-primary inline-flex items-center gap-1.5 text-xs" onClick={() => setBulkIds(selected.map(i => i.id))} data-testid="issue-bulk-open">
              <ArrowRightLeft className="h-3.5 w-3.5" aria-hidden />{t('issue.bulk.open')}
            </button>
            <button type="button" className="btn btn-ghost inline-flex items-center gap-1 text-xs" onClick={() => setSelectedIds(new Set())}>
              <X className="h-3.5 w-3.5" aria-hidden />{t('issue.bulk.clear')}
            </button>
          </div>
        </div>
      )}

      {/* 테이블 (MeetingsView 골격) */}
      {visible.length > 0 && view === 'board' ? (
        <IssueBoard
          issues={visible}
          statuses={statusDefs}
          severities={severities}
          areas={areas}
          assigneeLabel={assigneeLabel}
          today={today}
          dueUrgentDays={dueUrgentDays}
          canMove={canEdit}
          onOpen={openDetail}
        />
      ) : visible.length > 0 ? (
        <div className="card overflow-hidden p-0">
          <div className="md:hidden" data-testid="issue-mobile-list">
            {canEdit && <label className="flex min-h-11 cursor-pointer items-center gap-3 border-b border-border px-4 text-control text-fg-secondary">
              <input type="checkbox" className="h-4 w-4" checked={pageAllSelected} onChange={togglePage} />
              {t('issue.bulk.selectPage')}
            </label>}
            <ul className="divide-y divide-border">
              {paged.map(issue => {
                const area = areas.find(item => item.id === issue.areaId)
                const severity = vocabView('issues.severities', severities, issue.severity, t)
                const custom = parseCustomValues(issue.custom)
                return <li key={issue.id} className="space-y-3 p-4">
                  <div className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 break-words text-meta font-semibold text-fg-secondary">{issue.code}</span>
                    {canEdit && <label className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-(--radius-control) hover:bg-surface-hover">
                      <input type="checkbox" className="h-4 w-4" checked={selectedIds.has(issue.id)} onChange={() => toggleSelected(issue.id)}
                        aria-label={t('issue.bulk.select').replace('{code}', issue.code)} />
                    </label>}
                  </div>
                  <button type="button" onClick={() => openDetail(issue.id)}
                    className="block min-h-11 w-full break-words text-left text-section text-fg hover:text-action">{issue.title}</button>
                  <div className="flex flex-wrap items-center gap-2">
                    <IssueStatusPill category={issue.status} code={issue.statusCode} defs={statusDefs} />
                    <span className={`chip text-meta ${severity.chip}`}>{severity.label}</span>
                    <span className="break-words text-meta text-fg-secondary">{area ? `${area.code} · ${area.name}` : areaLabel(undefined, issue.areaId)}</span>
                  </div>
                  <dl className="grid grid-cols-2 gap-3 text-body">
                    <div className="min-w-0"><dt className="text-meta text-fg-muted">{t('issue.col.assignee')}</dt><dd className="break-words text-fg">{assigneeLabel(issue) ?? t('issue.unassigned')}</dd></div>
                    <div className="min-w-0"><dt className="text-meta text-fg-muted">{t('issue.col.endDate')}</dt><dd className={`tabular-nums ${isOverdue(issue, today) ? 'font-semibold text-danger' : 'text-fg'}`}>{issue.dueDate ?? '—'}</dd></div>
                  </dl>
                  <details className="text-body text-fg-secondary">
                    <summary className="min-h-11 cursor-pointer py-3 text-control text-action">{t('issue.mobile.details')}</summary>
                    <dl className="grid grid-cols-2 gap-3 pt-1">
                      <div><dt className="text-meta text-fg-muted">{t('issue.col.startDate')}</dt><dd className="tabular-nums">{issue.startDate ?? '—'}</dd></div>
                      <div><dt className="text-meta text-fg-muted">{t('issue.col.created')}</dt><dd className="break-words">{issue.createdByName ?? '—'}</dd></div>
                      {listFields.map(field => <div key={field.key} className="col-span-2 min-w-0"><dt className="text-meta text-fg-muted">{field.label}</dt><dd className="whitespace-pre-wrap break-words">{custom.ok ? formatCustomValue(field, custom.value[field.key], customFormat) : <span role="status">{t('issue.custom.unreadableValue')}</span>}</dd></div>)}
                    </dl>
                  </details>
                </li>
              })}
            </ul>
          </div>
          <div className="hidden overflow-x-auto md:block" tabIndex={0} role="region" aria-label={t('issue.view.list')}>
            <table className="data-table min-w-[1100px] w-full table-fixed border-collapse text-[13px]" style={listFields.length ? { minWidth: 1100 + 160 * listFields.length } : undefined}>
              {/* Core widths retain their proportions; custom columns receive 160px each. */}
              <colgroup>
                <col style={{ width: `${11 * 1100 / (1100 + 160 * listFields.length)}%` }} />
                <col style={{ width: `${9 * 1100 / (1100 + 160 * listFields.length)}%` }} />
                <col style={{ width: `${22 * 1100 / (1100 + 160 * listFields.length)}%` }} />
                <col style={{ width: `${7 * 1100 / (1100 + 160 * listFields.length)}%` }} />
                <col style={{ width: `${7 * 1100 / (1100 + 160 * listFields.length)}%` }} />
                <col style={{ width: `${12 * 1100 / (1100 + 160 * listFields.length)}%` }} />
                <col style={{ width: `${9 * 1100 / (1100 + 160 * listFields.length)}%` }} />
                <col style={{ width: `${9 * 1100 / (1100 + 160 * listFields.length)}%` }} />
                <col style={{ width: `${7 * 1100 / (1100 + 160 * listFields.length)}%` }} />
                <col style={{ width: `${7 * 1100 / (1100 + 160 * listFields.length)}%` }} />
                {listFields.map(d => <col key={d.key} style={{ width: `${16000 / (1100 + 160 * listFields.length)}%` }} />)}
              </colgroup>
              <thead>
                <tr className="whitespace-nowrap">
                  <th className="px-2.5 py-2.5">
                    {/* 선택 칸은 첫 열 안에 둔다 — 열을 더하면 colgroup 폭을 다시 나눠야 한다(위 주석) */}
                    <span className="flex items-center gap-2">
                      {/* 체크 상자(16px)를 감싼 라벨이 누르는 자리 24px 를 만든다 — 표는 768px 부터 보여 터치 태블릿·가로 폰도 이 상자를 누른다
                          (음수 여백으로 자리는 그대로, 2026-12-17 반응형 점검). 행 단추와 같은 꼴 */}
                      {canEdit && (
                        <label className="-m-1 inline-flex shrink-0 cursor-pointer p-1">
                          <input type="checkbox" className="h-4 w-4 shrink-0" checked={pageAllSelected} onChange={togglePage} aria-label={t('issue.bulk.selectPage')} data-testid="issue-select-page" />
                        </label>
                      )}
                      {t('issue.col.no')}
                    </span>
                  </th>
                  <th className="px-2.5 py-2.5">{t('issue.col.area')}</th>
                  <th className="px-2.5 py-2.5">{t('issue.col.title')}</th>
                  <th className="px-2.5 py-2.5">{t('issue.col.status')}</th>
                  <th className="px-2.5 py-2.5">{t('issue.col.severity')}</th>
                  <th className="px-2.5 py-2.5">{t('issue.col.assignee')}</th>
                  <th className="px-2.5 py-2.5">{t('issue.col.startDate')}</th>
                  <th className="px-2.5 py-2.5">{t('issue.col.endDate')}</th>
                  <th className="px-2.5 py-2.5">{t('issue.col.daysLeft')}</th>
                  <th className="px-2.5 py-2.5">{t('issue.col.created')}</th>
                  {listFields.map(d => <th key={d.key} className="px-2.5 py-2.5">{d.label}</th>)}
                </tr>
              </thead>
              <tbody>
                {paged.map(issue => {
                  const custom = parseCustomValues(issue.custom)
                  const overdue = isOverdue(issue, today)
                  // 남은일수(2026-08-28) — 오늘→종료일자 달력일. 7일 이내·경과는 빨강, 해결·기한 없음은 —.
                  const daysLeft = dueDaysLeft(issue, today)
                  const ddayText = daysLeft === null ? '—'
                    : daysLeft >= 0 ? t('issue.dday.left').replace('{n}', String(daysLeft))
                    : t('issue.dday.over').replace('{n}', String(-daysLeft))
                  const megaArea = areas.find(area => area.id === issue.areaId)
                  const assignees = assigneeLabel(issue) ?? t('issue.unassigned')
                  return (
                    <tr
                      key={issue.id}
                      onClick={() => openDetail(issue.id)}
                      className="cursor-pointer border-b border-border/60 transition last:border-0 hover:bg-surface-hover focus:outline-none focus-visible:bg-surface-hover"
                    >
                      <td className="whitespace-normal break-all px-2.5 py-2.5 tabular-nums">
                        <span className="flex items-start gap-2">
                          {canEdit && (
                            // 라벨이 누르는 자리 24px — 라벨 여백을 눌러도 행 클릭(상세 열기)으로 번지지 않게 라벨에서도 멈춘다
                            <label className="-m-1 inline-flex shrink-0 cursor-pointer p-1" onClick={e => e.stopPropagation()}>
                              <input
                                type="checkbox"
                                className="mt-0.5 h-4 w-4 shrink-0"
                                checked={selectedIds.has(issue.id)}
                                onChange={() => toggleSelected(issue.id)}
                                // 행 클릭·Enter(상세 열기)로 번지지 않게 한다
                                onClick={e => e.stopPropagation()}
                                onKeyDown={e => e.stopPropagation()}
                                aria-label={t('issue.bulk.select').replace('{code}', issue.code)}
                                data-testid="issue-select"
                              />
                            </label>
                          )}
                          <span className="font-semibold text-fg">{issue.code}</span>
                        </span>
                      </td>
                      <td className="overflow-hidden whitespace-nowrap px-2.5 py-2.5">
                        {megaArea ? (
                          <span
                            className="inline-block max-w-full overflow-hidden text-ellipsis whitespace-nowrap rounded-md border border-action/20 bg-action-soft px-2 py-0.5 text-meta font-medium text-action"
                            title={`${megaArea.code} · ${megaArea.name}`}
                          >
                            {megaArea.code} · {megaArea.name}
                          </span>
                        ) : (
                          <span className="text-fg-muted">{areaLabel(undefined, issue.areaId)}</span>
                        )}
                      </td>
                      <td className="whitespace-normal break-words px-2.5 py-2.5 font-medium leading-5 text-fg" title={issue.title}>
                        {/* 한 줄 제목도 누르는 자리 24px(py-0.5, 음수 여백으로 행 높이는 그대로 — 2026-12-17 반응형 점검) */}
                        <button type="button" className="-my-0.5 max-w-full break-words py-0.5 text-left hover:text-action"
                          onClick={e => { e.stopPropagation(); openDetail(issue.id) }}>{issue.title}</button>
                        {/* 첨부 배지는 제목 셀 안에 둔다(열 추가는 colgroup 폭 재배분이 따른다 — 위 주석).
                            셀에 이미 title 이 걸려 있어 배지에 자체 title 을 준다.
                            표시 토글은 JSX 조건부 렌더로 한다. 상태 변형 display 유틸은 globals.css 끝의
                            unlayered 안전망에 져서 조용히 동작하지 않는다(breakpoint-safety-net 테스트가 검사). */}
                        {(issue.attachmentCount ?? 0) > 0 && (
                          <span
                            className="ml-1.5 inline-flex items-center gap-0.5 align-middle text-meta font-normal text-fg-muted"
                            title={t('issue.attach.count').replace('{n}', String(issue.attachmentCount))}
                            aria-label={t('issue.attach.count').replace('{n}', String(issue.attachmentCount))}
                          >
                            <Paperclip className="h-3 w-3" aria-hidden />
                            {issue.attachmentCount}
                          </span>
                        )}
                      </td>
                      <td className="overflow-hidden whitespace-nowrap px-2.5 py-2.5">
                        <IssueStatusPill category={issue.status} code={issue.statusCode} defs={statusDefs} />
                      </td>
                      <td className="overflow-hidden whitespace-nowrap px-2.5 py-2.5">
                        <span className={`chip px-2 py-0.5 text-meta ${vocabView('issues.severities', severities, issue.severity, t).chip}`}>{vocabView('issues.severities', severities, issue.severity, t).label}</span>
                      </td>
                      <td className="overflow-hidden whitespace-nowrap px-2.5 py-2.5 text-fg-secondary" title={assignees}>
                        <span className="block truncate">{assignees}</span>
                      </td>
                      <td className="overflow-hidden whitespace-nowrap px-2.5 py-2.5 tabular-nums text-fg-secondary">
                        {issue.startDate ?? '—'}
                      </td>
                      <td className={`overflow-hidden whitespace-nowrap px-2.5 py-2.5 tabular-nums ${overdue ? 'font-semibold text-danger' : 'text-fg-secondary'}`}>
                        {issue.dueDate ?? '—'}
                      </td>
                      <td className={`overflow-hidden whitespace-nowrap px-2.5 py-2.5 tabular-nums ${isDueUrgent(daysLeft, dueUrgentDays) ? 'font-semibold text-danger' : 'text-fg-secondary'}`}>
                        {ddayText}
                      </td>
                      <td className="whitespace-normal break-words px-2.5 py-2.5 text-fg-secondary">
                        {issue.createdByName ?? '—'}
                      </td>
                      {listFields.map(d => <td key={d.key} className="whitespace-pre-wrap break-words px-2.5 py-2.5 text-fg-secondary">
                        {custom.ok ? formatCustomValue(d, custom.value[d.key], customFormat)
                          : <span role="status">{t('issue.custom.unreadableValue')}</span>}
                      </td>)}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {/* 페이징 바 — 페이지당 행 수 + 범위 + 이전/다음.
              상태 변형 display 유틸은 쓰지 않는다(globals.css unlayered 안전망에 진다). */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-border/80 bg-surface-subtle/50 px-3 py-2 text-xs text-fg-secondary">
            <label className="flex items-center gap-1.5">
              <span>{t('issue.page.size')}</span>
              <select
                aria-label={t('issue.page.size')}
                value={String(pageSize)}
                onChange={event => {
                  const raw = event.target.value
                  setPageSize(raw === 'all' ? 'all' : (Number(raw) as PageSize))
                  setPage(1)
                }}
                className="app-input h-8 w-auto text-xs"
              >
                {PAGE_SIZES.map(size => (
                  <option key={String(size)} value={String(size)}>
                    {size === 'all' ? t('issue.page.all') : size}
                  </option>
                ))}
              </select>
            </label>
            <span className="tabular-nums">
              {t('issue.page.range')
                .replace('{from}', String(visible.length === 0 ? 0 : pageStart + 1))
                .replace('{to}', String(pageStart + paged.length))
                .replace('{total}', String(visible.length))}
            </span>
            {pageCount > 1 && (
              <div className="ml-auto flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setPage(Math.max(1, currentPage - 1))}
                  disabled={currentPage <= 1}
                  className="btn btn-ghost inline-flex items-center gap-1 px-2 py-1 text-xs disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <ChevronLeft className="h-3.5 w-3.5" aria-hidden />
                  {t('issue.page.prev')}
                </button>
                <span className="tabular-nums px-1">
                  {t('issue.page.of')
                    .replace('{page}', String(currentPage))
                    .replace('{pages}', String(pageCount))}
                </span>
                <button
                  type="button"
                  onClick={() => setPage(Math.min(pageCount, currentPage + 1))}
                  disabled={currentPage >= pageCount}
                  className="btn btn-ghost inline-flex items-center gap-1 px-2 py-1 text-xs disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {t('issue.page.next')}
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden />
                </button>
              </div>
            )}
          </div>
        </div>
      ) : (
        <EmptyState
          icon={CircleAlert}
          title={filtered ? t('issue.emptyFiltered.title') : t('issue.empty.title')}
          description={filtered ? t('issue.emptyFiltered.desc') : t('issue.empty.desc')}
          action={!filtered && canWrite ? (
            <button onClick={openWrite} data-guide="issues.create" className="btn btn-primary inline-flex items-center gap-1.5 text-xs">
              <Plus className="h-3.5 w-3.5" />{t('issue.new')}
            </button>
          ) : undefined}
        />
      )}

      {viewing && (
        <IssueDetailModal
          areas={areas}
          severities={severities}
          sources={sources}
          statuses={statusDefs}
          analysisVisible={analysisVisible}
          issue={viewing}
          members={members}
          memberName={memberName}
          canEdit={entryContext ? canEditIssue(viewing, currentUserId, isProjectAdmin) : false}
          canWrite={canWrite}
          currentUserId={currentUserId}
          isProjectAdmin={isProjectAdmin}
          today={today}
          timeZone={timeZone}
          onClose={() => {
            setViewingId(null)
            // 파라미터가 남아 있으면 다음 소프트 내비게이션에서 같은 이슈가 다시 열린다.
            if (focusParam !== null) {
              const next = new URLSearchParams(searchParams.toString())
              next.delete('focus')
              const qs = next.toString()
              router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false })
            }
          }}
          onEdit={() => openEdit(viewing)}
          onDelete={() => {
            setDeleting(viewing)
            setViewingId(null)
          }}
        />
      )}
      {formOpen && (editingId === null || editing !== null) && (
        <IssueFormModal entryContext={entryContext ?? undefined} canManage={isProjectAdmin} open onClose={() => setFormOpen(false)} projectId={projectId} workspaceId={workspaceId} initial={editing} members={members} />
      )}
      {deleting && <DeleteIssueModal issue={deleting} onClose={() => setDeleting(null)} />}
      <IssueBulkMoveDialog
        open={bulkIds !== null}
        onClose={ran => { setBulkIds(null); if (ran) setSelectedIds(new Set()) }}
        selectedIds={bulkIds ?? []}
        issues={issues}
        statuses={statusDefs}
      />
      {analysisOpen && (
        <IssueAnalysisModal
          areas={areas}
          open
          onClose={() => setAnalysisOpen(false)}
          projectId={projectId}
          issues={issues}
          areaFilter={areaFilter}
        />
      )}
    </div>
  )
}
