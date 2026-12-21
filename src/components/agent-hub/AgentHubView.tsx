'use client'
// 에이전트 허브 클라이언트 루트 — 상태 줄 → 위임 표 → 승인 큐. 폴링 없음(조작 화면).
// 좌석 층은 /agents/office 가 그린다(2026-09-14 스튜디오 분리). 위임 체크는 묶음 저장 응답에 실린 허브로 교체하고(재조회 없음),
// 그 밖의 변경 뒤 refreshAgentHub 1회, 탭이 다시 보이면 1회. 실패는 마지막 데이터 유지 + 상단 표시. 페이지 전체 refresh 금지(허브 스펙 §7).
// 표에서 이름을 누르면 WBS 상세 패널(RowDetailPanel)을 이 화면 위에 그대로 띄운다(2026-09-15) — WBS 페이지로 이동하지 않는다.
// 그 패널이 요구하는 계산된 WBS 데이터(ComputedItem·의존·일정)는 서버 페이지가 허브와 함께 실어 준다.
// 돋보기와 전체 화면(2026-12-16)은 표와 승인 큐에 걸쳐 있어 여기서 쥔다 — 카드·층·상세 패널 자리는 작업 계획과 같은 것이다.
import type { PredecessorGate } from '@/lib/domain/agentWork'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import dynamic from 'next/dynamic'
import { RefreshCw } from 'lucide-react'
import type { AgentHub } from '@/lib/domain/agentHub'
import type { ComputedItem, ProjectMember, TaskDependency } from '@/lib/domain/types'
import { actorFromView, isProjectAdmin, type ProjectActorView } from '@/lib/domain/authz'
import { computeDependencySchedule } from '@/lib/domain/dependencySchedule'
import { calendarOf } from '@/lib/domain/calendar'
import type { CalendarInput } from '@/lib/calendar/load'
import { canAttachDeliverable, canEditDeliverable } from '@/lib/domain/permissions'
import { refreshAgentHub } from '@/app/actions/agentHub'
import { useWbsRealtimeBurst } from '@/lib/hooks/useWbsRealtimeBurst'
import { applyWbsChange } from '@/lib/domain/wbsRealtime'
import { hubOutlineNumbers, rowsInPlanOrder } from '@/lib/domain/hubRows'
import { shownSchedules } from '@/lib/domain/wbsDerived'
import { buildHubRowPresenceMap, onlineHubUsers, type HubActivityKind } from '@/lib/domain/hubPresence'
import { editSessionStore } from '@/lib/sync/editSession'
import { StageLabelsProvider } from '@/components/wbs/StageLabelsProvider'
import { ProgressLensOverlay } from '@/components/wbs/WbsProgressLens'
import { useProgressLens } from '@/components/wbs/useProgressLens'
import { useRightRailOptional } from '@/components/app/RightRail'
import { agentHubScreenAdapter, useScreenOps } from '@/lib/screen-ops'
import { trapTab } from '@/components/app/focusTrap'
import type { StageLabels } from '@/lib/settings/defs/project'
import { RosterLoadError } from '@/components/members/RosterLoadError'
import { ConfigLoadError } from '@/components/settings/ConfigLoadError'
import { useLocale } from '@/components/providers/LocaleProvider'
import { formatTimeIn } from '@/lib/i18n/format'
import { fill } from '@/components/agents/labelKeys'
import { HubStatusBar } from './HubStatusBar'
import { AgentFrame, type HeroTile } from './AgentFrame'
import { DelegationTable, type HubFilter } from './DelegationTable'
import { AgentGuide } from './AgentGuide'
import { ApprovalQueue } from './ApprovalQueue'
import { useHubPresence } from './useHubPresence'

const hhmmss = (iso: string, timeZone: string) => formatTimeIn(iso, timeZone)
/** 글을 쓰거나 고르는 칸 — 그 안의 Esc 는 전체 화면을 닫는 뜻이 아니다(쓰던 화면이 갑자기 바뀌지 않게) */
const ENTRY = 'textarea,select,input:not([type="checkbox"]),[contenteditable="true"]'
const EMPTY_REFS: string[] = [] // 매 렌더 새 리터럴이면 패널 readiness useMemo 가 매번 다시 돈다 — 모듈 상수로 고정.
const RowDetailPanel = dynamic(
  () => import('@/components/wbs/RowDetailPanel').then(m => m.RowDetailPanel),
  { ssr: false },
)

/** RowDetailPanel 이 요구하는 계산된 WBS 묶음 — WBS 페이지가 WbsGanttSheet 에 넘기는 것과 같은 데이터(서버 페이지가 로드). */
export type HubWbsBundle = {
  items: ComputedItem[]
  dependencies: TaskDependency[]
  unresolvedDepends: Record<string, string[]>
  /** 프로젝트 달력(직렬화 꼴 — RSC 경계) — 실시간 재계산·의존성 일정의 근무일 판정 */
  calendar: CalendarInput
  today: string
  /** 단계 이름 — null 이면 손상·부재다. 상세 패널만 쓰므로 허브는 그리고 패널 자리에 levelsError 를 띄운다(개정 §2.5) */
  levelLabels: string[] | null
  /** 추가 축 이름(core.extra_axis_label) — 상세 패널의 변경 이력이 쓴다. null 은 기본 문구 */
  extraAxisLabel?: string | null
  levelsError: { error: string; key: string } | null
  /** 달력 손상(A-4 리뷰 N3) — 상세 패널 데이터를 계산할 수 없다. 허브는 그리고 패널 자리에 이 사유를 띄운다(FN-8). 정상이면 null */
  calendarError: { error: string; key: string } | null
  maxDepth: number | null
  members: ProjectMember[]
  /** 명단 조회 실패 사유 — null 이면 정상. 실패면 members 는 비어 있고 표 위에 사유를 띄운다(0명으로 위장하지 않는다). */
  membersError: string | null
  actorView: ProjectActorView | null
  /** 선행 기준·승인 주문 축(SP5b D21) — 상세 패널의 spec 선행 판정 재료. 옛 호출부·시험은 생략할 수 있다(reached·승인 축 없음) */
  predecessorGate?: PredecessorGate
  approvedItemIds?: readonly string[]
  /** 프로젝트의 단계 이름(SP5b W2) — 없으면 기본 이름 */
  stageLabels?: StageLabels | null
}

/** 트리를 전위 순서로 평탄화 — 색인·일정 계산용(WbsGanttSheet 의 지역 flatten 과 같은 규칙). */
function flattenComputed(items: ComputedItem[]): ComputedItem[] {
  const out: ComputedItem[] = []
  const walk = (ns: ComputedItem[]) => ns.forEach(n => { out.push(n); walk(n.children) })
  walk(items)
  return out
}

export function AgentHubView({ initial, wbs, me = null, timeZone, showTimeZone = false, initialOutline = false, initialHideDone = false }: {
  initial: AgentHub; wbs: HubWbsBundle
  /** 프레즌스 신원 — 작업 계획과 동일하게 서버 세션에서 내려준다. 생략하면 프레즌스 비활성. */
  me?: { id: string; name: string } | null
  /** 시각을 찍을 시간대(프로젝트 calendar.timezone) — 서버가 내려준다 */
  timeZone: string
  /** 시각 뒤에 시간대 이름을 붙인다 — 프로젝트 달력을 못 읽어 기준 UTC 로 찍을 때(A-4 리뷰 N3, 라벨이 사실이게) */
  showTimeZone?: boolean
  /** 계정에 남은 보기 값(번호 열·완료 숨김) — 작업 계획과 같은 값을 쓴다 */
  initialOutline?: boolean
  initialHideDone?: boolean
}) {
  const { t } = useLocale()
  const [hub, setHub] = useState(initial)
  const [error, setError] = useState<{ at: string; message: string } | null>(null)
  // 관리자는 프로젝트 전체를 관리하니 all, 멤버는 자기 담당부터.
  const [filter, setFilter] = useState<HubFilter>(initial.viewer.isAdmin ? 'all' : 'mine')
  const [nowMs, setNowMs] = useState(() => Date.parse(initial.fetchedAt))
  // 이름 클릭으로 연 상세 패널 대상 — WBS 항목 id.
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const agentHubAdapter = useMemo(
    () => agentHubScreenAdapter({
      filter,
      setFilter: v => setFilter(v as HubFilter),
      filterOptions: [
        { value: 'all', label: 'all' },
        { value: 'mine', label: 'mine' },
        { value: 'delegated', label: 'delegated' },
        { value: 'working', label: 'working' },
        { value: 'waiting', label: 'waiting' },
      ],
      counters: hub.counters,
      rows: hub.rows.map(r => ({
        itemId: r.itemId,
        code: r.code,
        name: r.name,
        delegated: r.delegated,
        stage: r.stage,
        status: r.order?.state ?? (r.done ? 'done' : 'idle'),
        agent: r.order?.agent ?? null,
        done: r.done,
      })),
      approvals: hub.queue.map(a => ({
        orderId: a.orderId,
        itemId: a.itemId,
        code: a.code,
        name: a.name,
        agent: a.agent,
        summary: a.summary,
        canApprove: a.canApprove,
      })),
      openDetail: id => setSelectedId(id),
    }),
    [filter, hub.counters, hub.rows, hub.queue],
  )
  useScreenOps(agentHubAdapter)
  // 표·승인 큐에서 현재 편집 중인 행·활동(프롬프트·사유·위임 변경) — 타 접속자에게 행 단위 편집자 배지로 전파한다.
  const [tableActivity, setTableActivity] = useState<{ itemId: string; activity: HubActivityKind } | null>(null)
  const [queueActivity, setQueueActivity] = useState<{ itemId: string; activity: HubActivityKind } | null>(null)
  const inflight = useRef(false)
  /* 상세 패널이 읽는 계산된 트리. 서버 페이지가 준 값을 미러링하고 실시간 신호로 그 행만 고친다.
     서버가 새 트리를 주면(경로 전환) 그쪽이 정본이라 덮어쓴다 — 렌더 중에 맞추는 React 표준 패턴. */
  const [wbsItems, setWbsItems] = useState(wbs.items)
  const [seenWbsItems, setSeenWbsItems] = useState(wbs.items)
  if (seenWbsItems !== wbs.items) {
    setSeenWbsItems(wbs.items)
    setWbsItems(wbs.items)
  }

  const applyHub = useCallback((h: AgentHub) => { setHub(h); setNowMs(Date.parse(h.fetchedAt)); setError(null) }, [])
  const refresh = useCallback(async () => {
    if (inflight.current) return
    inflight.current = true
    try {
      const r = await refreshAgentHub(hub.projectId)
      if (r.ok) applyHub(r.hub)
      else setError({ at: new Date().toISOString(), message: r.error })
    } catch (e) {
      setError({ at: new Date().toISOString(), message: e instanceof Error ? e.message : String(e) })
    } finally { inflight.current = false }
  }, [hub.projectId, applyHub])

  useEffect(() => {
    const onVis = () => { if (document.visibilityState === 'visible') void refresh() }
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [refresh])

  // 실시간(0098) — 에이전트가 단계를 올리면 탭을 보고 있지 않아도 큐가 따라온다.
  // **부분 패치가 아니라 재조회**인 이유: 승인 대기 카드는 주문 상태·보고 본문(agent·percent·
  // summary·links)·서브트리 관리자 판정으로 조립되는데 트리거 페이로드에는 그 정보가 없다.
  // 새 보고로 카드가 "뜨는" 것이 이 화면에서 가장 값진 실시간이라, 제거만 되는 부분 패치로는
  // 반쪽이 된다. refreshAgentHub 1회면 추가·갱신·제거를 모두 덮는다(페이지 전체 refresh 아님, §7).
  // 대시보드보다 짧게 잡는다 — 조작 화면이라 체감이 중요하고, 서버 액션 1회는 RSC 전량
  // 재렌더보다 훨씬 싸며, 보는 사람이 그 프로젝트 관리자 몇뿐이라 쇄도 위험이 작다.
  //
  // 상세 패널 데이터(wbs.items)는 서버 페이지가 실어 준 값이라 refreshAgentHub 로 갱신되지 않는다.
  // 허브만 바뀌고 패널이 낡으면 같은 화면이 서로 다른 숫자를 보여준다. 그쪽은 행 정체성이 있으니
  // 같은 구독에서 즉시 부분 패치한다(채널은 하나만 연다).
  const cal = useMemo(() => calendarOf(wbs.calendar), [wbs.calendar])
  useWbsRealtimeBurst({
    projectId: hub.projectId,
    run: () => { void refresh() },
    delayMs: 1_000, maxWaitMs: 5_000, jitterMs: 2_000,
    onChange: payload => setWbsItems(cur =>
      applyWbsChange(cur, payload, { today: wbs.today, calendar: cal }) ?? cur),
    onReconnect: () => editSessionStore.setConnectionState('online'),
  })
  // 접속자·행별 편집 프레즌스 — 작업 계획(WbsGanttSheet)과 같은 private presence 채널 규약(0007).
  const activeEdit = tableActivity ?? queueActivity
  const presenceItemId = activeEdit?.itemId ?? selectedId
  const presenceActivity: HubActivityKind = activeEdit ? activeEdit.activity : (selectedId ? 'detail' : '')
  const presencePeers = useHubPresence({
    projectId: hub.projectId,
    me,
    itemId: presenceItemId,
    activity: presenceActivity,
    enabled: !!me,
  })
  const online = useMemo(() => onlineHubUsers(presencePeers, me), [presencePeers, me?.id, me?.name]) // eslint-disable-line react-hooks/exhaustive-deps -- me 는 원시값으로 구독
  const rowPeers = useMemo(() => buildHubRowPresenceMap(presencePeers, me?.id), [presencePeers, me?.id])
  // 화면을 벗어나면 끝나지 않은 편집 세션(초안·실패·충돌)이 전역 동기화 표시에 남지 않게 걷는다(WbsGanttSheet 와 동일).
  useEffect(() => () => {
    editSessionStore.removeWhere(x => x.surface === 'agent_hub' && x.status !== 'saving' && x.status !== 'saved')
  }, [])
  // 경과 시간 표시만 1초마다 — 데이터는 건드리지 않는다.
  useEffect(() => { const tick = window.setInterval(() => setNowMs(n => n + 1000), 1000); return () => window.clearInterval(tick) }, [])

  // 상세 패널 데이터 — WBS 페이지(WbsGanttSheet)와 같은 계산. 허브 갱신과 무관하게 서버 페이지 데이터로 고정된다.
  const allFlat = useMemo(() => flattenComputed(wbsItems), [wbsItems])
  const itemById = useMemo(() => new Map(allFlat.map(i => [i.id, i])), [allFlat])
  const schedule = useMemo(
    () => computeDependencySchedule(
      allFlat.map(i => ({ id: i.id, plannedStart: i.plannedStart, plannedEnd: i.plannedEnd, actualPct: i.rolledActualPct })),
      wbs.dependencies, wbs.today, cal,
    ),
    [allFlat, wbs.dependencies, wbs.today, cal],
  )
  const actor = useMemo(() => actorFromView(wbs.actorView, hub.projectId), [wbs.actorView, hub.projectId])
  const isAdmin = isProjectAdmin(actor, hub.projectId)
  const selectedItem = selectedId ? itemById.get(selectedId) ?? null : null
  const tzTag = showTimeZone ? ` (${timeZone})` : ''

  // 줄 순서·번호는 작업 계획과 같게 — 같은 작업이 두 화면에서 다른 번호로 보이지 않는다(hubRows)
  const rows = useMemo(() => rowsInPlanOrder(hub.rows, wbsItems), [hub.rows, wbsItems])
  const numbers = useMemo(() => hubOutlineNumbers(rows), [rows])
  const schedules = useMemo(() => shownSchedules(wbsItems), [wbsItems])

  // Esc 는 한 번에 하나만 닫는다: 상세 패널·AI → 돋보기 선택 → 전체 화면
  const panelOpen = selectedItem !== null && wbs.levelLabels !== null
  const aiOpen = useRightRailOptional()?.occupant === 'ai'
  const lens = useProgressLens({ items: itemById, holdEscape: panelOpen })
  const [fullscreen, setFullscreen] = useState(false)
  useEffect(() => {
    if (!fullscreen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || panelOpen || aiOpen || lens.selecting) return
      if (e.target instanceof Element && e.target.closest(ENTRY)) return
      setFullscreen(false)
    }
    document.addEventListener('keydown', onKey)
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = ''
    }
  }, [fullscreen, panelOpen, aiOpen, lens.selecting])
  const openDetail = (id: string) => { lens.clear(); setSelectedId(id) }

  const c = hub.counters
  const tiles: HeroTile[] = [
    { key: 'delegated', label: t('agentHub.tile.delegated'), value: c.delegated, color: 'var(--color-border-input)', valueColor: 'var(--color-fg)', bar: false },
    { key: 'ready', label: t('agentHub.tile.ready'), value: c.ready, color: 'var(--color-pending)' },
    { key: 'working', label: t('agentHub.tile.working'), value: c.working, color: 'var(--color-progress)' },
    { key: 'waiting', label: t('agents.state.wait'), value: c.waiting, color: 'var(--color-warning)' },
    // 막힘은 대기의 부분집합(선행 대기·에이전트 꺼짐) — 막대에 넣으면 이중으로 센다.
    { key: 'stuck', label: t('agentHub.tile.stuck'), value: c.stuck, color: 'var(--color-danger)', bar: false },
  ]
  const lede = (
    <>
      {t('agentHub.lede.before')}<b>{fill(t('agentHub.lede.count'), { n: c.delegated })}</b>{t('agentHub.lede.mid')}<b>{fill(t('agentHub.lede.count'), { n: c.working })}</b>{t('agentHub.lede.after')}
      {c.waiting > 0 && <> <em>{fill(t('agentHub.lede.waiting'), { n: c.waiting })}</em></>}
    </>
  )
  const stamp = error
    ? fill(t('agents.stamp.fail'), { time: `${hhmmss(error.at, timeZone)}${tzTag}`, message: error.message })
    : fill(t('agents.stamp.ok'), { time: `${hhmmss(hub.fetchedAt, timeZone)}${tzTag}` })
  const tools = (
    <>
      <span aria-hidden className="h-4 w-px bg-border" />
      <HubStatusBar key={hub.projectId} members={wbs.members} projectId={hub.projectId} workspaceId={wbs.actorView?.workspaceId ?? null} timeZone={timeZone} registered={hub.registered} enabled={hub.enabled}
        watchers={hub.watchers} isAdmin={hub.viewer.isAdmin} />
      {/* 갱신 실패 문구는 길다(오류 메시지가 붙는다) — 문구가 줄을 바꾸고 새로고침 단추는 제 폭을 지킨다. 실패한 바로 그때 단추가
          한 글자씩 세로로 눌렸다(2026-12-17 반응형 점검) */}
      <div className="ml-auto flex min-w-0 max-w-full items-center justify-end gap-2 text-xs text-fg-secondary">
        <span data-hub-stamp className={`min-w-0 tabular-nums [overflow-wrap:anywhere] ${error ? 'text-warning' : 'text-fg-muted'}`}>{stamp}</span>
        <button type="button" data-hub-refresh className="btn btn-ghost h-8 shrink-0 gap-1.5 px-2.5 text-xs" onClick={() => { void refresh() }}>
          <RefreshCw className="h-3.5 w-3.5" aria-hidden />
          {t('agentHub.refresh')}
        </button>
      </div>
    </>
  )

  return (
    <StageLabelsProvider labels={wbs.stageLabels}>
    <AgentFrame variant="fill" flush projectId={hub.projectId} projectName={hub.projectName} title={t('agentHub.title')} lede={lede} tiles={tiles} tools={tools}>
      {/* 전체 화면은 표와 승인 큐를 함께 덮는다. 요소 구조를 바꾸지 않아 쓰던 글·접은 줄이 들어가고 나와도 그대로 남는다 */}
      <div data-hub-body data-wbs-fullscreen={fullscreen ? 'open' : undefined}
        role={fullscreen ? 'dialog' : undefined} aria-modal={fullscreen || undefined} aria-label={fullscreen ? t('agentHub.ariaFullscreen') : undefined}
        /* Tab 이 가려진 머리·메뉴의 링크로 나가지 않게 안에서 돌린다. 포털로 뜬 창(충돌 비교 등)의 키는 DOM 이 바깥이라 거른다 */
        onKeyDown={e => { if (fullscreen && e.currentTarget.contains(e.target as Node)) trapTab(e, e.currentTarget) }}
        className={fullscreen ? 'fixed inset-0 z-(--z-fullscreen) flex min-h-0 overflow-hidden bg-canvas' : 'flex h-full min-h-0'}>
      {/* 자리가 모자라면(휴대폰·낮은 창·도구 줄이 여러 줄) 표가 승인 대기를 덮는 대신 이 칸이 스크롤된다. -m-1 p-1 은 카드 그림자·초점 테두리가 잘리지 않을 여유다 */}
      <div data-hub-column className={`flex min-h-0 min-w-0 flex-1 flex-col gap-2.5 overflow-y-auto ${fullscreen ? 'px-3 py-3 sm:px-6 sm:py-5' : '-m-1 p-1'}`}>
        {/* 상태 줄이 가려져 있는 동안의 갱신 실패 — 낡은 표를 최신으로 읽지 않게 안에서도 알린다 */}
        {fullscreen && error && <p data-hub-fullscreen-stamp role="status" className="shrink-0 text-xs tabular-nums text-warning">{stamp}</p>}
        {wbs.membersError && <div className="shrink-0"><RosterLoadError error={wbs.membersError} /></div>}
        {!fullscreen && <AgentGuide hub={hub} onSelect={openDetail} />}
        <DelegationTable rows={rows} numbers={numbers} projectId={hub.projectId} isAdmin={hub.viewer.isAdmin} filter={filter} onFilter={setFilter}
          nowMs={nowMs} onHub={applyHub} onChanged={refresh} onSelect={openDetail}
          online={online} meId={me?.id} rowPeers={rowPeers} onActivityChange={setTableActivity}
          initialOutline={initialOutline} initialHideDone={initialHideDone}
          lens={lens} lensBlocked={wbs.calendarError ? t('agentHub.lensBlocked') : null}
          fullscreen={fullscreen} onFullscreen={() => setFullscreen(v => !v)} />
        <ApprovalQueue queue={hub.queue} projectId={hub.projectId} isAdmin={hub.viewer.isAdmin} onHub={applyHub} onChanged={refresh} timeZone={timeZone} showTimeZone={showTimeZone}
          rowPeers={rowPeers} onActivityChange={setQueueActivity} lensOn={lens.enabled} />
        {selectedId && wbs.calendarError && (
          <div data-hub-detail-unavailable className="shrink-0">
            <ConfigLoadError error={wbs.calendarError.error} keyName={wbs.calendarError.key} />
          </div>
        )}
        {selectedItem && wbs.levelLabels === null && (
          <div data-hub-detail-unavailable className="shrink-0">
            <ConfigLoadError error={wbs.levelsError?.error ?? ''} keyName={wbs.levelsError?.key ?? 'core.level_labels'} />
          </div>
        )}
        {/* [RF5] 근무일을 찾지 못하면 일정 계산을 건너뛴다 — 간트와 같은 문구로 그 사유를 보인다(A-3 리뷰 P3) */}
        {selectedItem && schedule.calendarError && <p role="status" data-hub-no-workday className="shrink-0 text-[12px] text-danger">{t('wbs.noWorkday')}</p>}
        {selectedItem && wbs.levelLabels !== null && (
          <RowDetailPanel
            item={selectedItem}
            timeZone={timeZone}
            allItems={allFlat}
            dependencies={wbs.dependencies}
            schedule={schedule.byId.get(selectedItem.id)}
            // 패널에서 이름·일정 등을 고치면 표의 그 행이 낡는다(hub 는 useState 라 페이지 refresh 로 갱신되지 않는다).
            // 닫을 때 허브만 1회 재조회해 표를 맞춘다 — 페이지 전체 재렌더는 하지 않는다(§7).
            onClose={() => { setSelectedId(null); void refresh() }}
            editable={isAdmin}
            canAttach={canAttachDeliverable(selectedItem, actor, hub.projectId)}
            canEditDeliverable={canEditDeliverable(selectedItem, actor, hub.projectId)}
            projectId={hub.projectId}
            workspaceId={wbs.actorView?.workspaceId ?? null}
            levelLabels={wbs.levelLabels}
            extraAxisLabel={wbs.extraAxisLabel}
            maxDepth={wbs.maxDepth}
            members={wbs.members}
            predecessorGate={wbs.predecessorGate}
            approvedItemIds={wbs.approvedItemIds} viewerId={wbs.actorView?.userId}
            onSelectItem={setSelectedId}
            unresolvedRefs={wbs.unresolvedDepends[selectedItem.id] ?? EMPTY_REFS}
          />
        )}
        {/* 돋보기 카드는 화면 아래에 붙어 있다(휴대폰에서 화면의 40% 남짓) — 표 상자 안의 여백만으로는 상자 자체가 카드 밑에 깔렸다.
            열 끝에도 같은 여백을 두어 표와 승인 대기를 카드 위로 밀어 올릴 수 있게 한다(2026-12-17 반응형 점검) */}
        {lens.enabled && <div aria-hidden data-lens-clearance className="h-96 shrink-0 lg:h-52" />}
        <ProgressLensOverlay lens={lens} itemById={itemById} numbers={numbers} schedules={schedules} levelLabels={wbs.levelLabels ?? []} />
      </div>
      {/* 전체 화면 안의 상세 패널·AI 자리 — 작업 계획과 같은 규약(RightRail 의 useRailHost 가 찾는다) */}
      {fullscreen && <div data-rail-host="fullscreen" className="relative z-(--z-rail) flex min-h-0 shrink-0" />}
      </div>
    </AgentFrame>
    </StageLabelsProvider>
  )
}
