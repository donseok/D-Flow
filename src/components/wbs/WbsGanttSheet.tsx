'use client'
import dynamic from 'next/dynamic'
import { createPortal } from 'react-dom'
import type { PredecessorGate } from '@/lib/domain/agentWork'
import { useCallback, useState, useEffect, useId, useLayoutEffect, useMemo, useRef } from 'react'
import { useRouter } from 'next/navigation'
import type { ComputedItem, ProjectMember, TaskDependency } from '@/lib/domain/types'
import { actorFromView, isProjectAdmin, type ProjectActorView } from '@/lib/domain/authz'
import { computeDependencySchedule, type TaskSchedule } from '@/lib/domain/dependencySchedule'
import { centeredTimelineScrollLeft, ganttWeekSpans, groupGanttMilestones } from '@/lib/domain/ganttScale'
import { milestoneTimeline, type MilestoneStatus } from '@/lib/domain/dashboard'
import { calendarOf, isoDowOf, isWorkingDay, nextWeekKey, weekKeyOf, weekPeriodOf } from '@/lib/domain/calendar'
import type { CalendarInput } from '@/lib/calendar/load'
import { canEditActual, canEditWeight, canEditDeliverable, canAttachDeliverable } from '@/lib/domain/permissions'
import { computeHideDone } from '@/lib/domain/hideDone'
import { weightWarnings, zeroShareItemIds } from '@/lib/domain/rollup'
import { evaluateStartReadiness } from '@/lib/domain/dependencyReadiness'
import { ganttAxisRange, nextDetailSelection, outOfProjectRangeIds, outlineNumbers as outlineNumbersOf, shownSchedules, type ShownSchedule } from '@/lib/domain/wbsDerived'
import { updateActual, updateWeight, addWbsItem, getWbsCellSnapshot } from '@/app/actions/wbs'
import { wbsToastText } from '@/lib/wbs/actionErrors'
import { classifyCasOutcome, editSessionStore } from '@/lib/sync/editSession'
import { sheetUndoManager } from '@/lib/sync/sheetUndo'
import { queueWbsCollapse, queueUiPref } from '@/lib/prefs/debouncedSave'
import { useCompactViewport, useNarrowViewport, useRoomyViewport } from '@/lib/hooks/useCompactViewport'
import { Maximize2, Minimize2, FileText, Flag, ListChecks, ChevronRight, Hash, Sparkles, ZoomIn, ZoomOut } from 'lucide-react'
import { Icon } from '@/components/ui/Icon'
import { weightToPct, formatWeightPct, formatPct1 } from '@/lib/domain/format'
import { actualPctViolation, weightPctToFraction, weightViolation, WBS_NAME_MAX } from '@/lib/domain/wbsValueRules'
import { OwnerBadges, STATUS, StageChip, fmtDate, levelBadgeText } from './shared'
import { bulkUpdateWbsItems, createWbsBulkSnapshot, type WbsBulkSnapshotRow } from '@/app/actions/wbsBulk'
import { type WbsPasteField } from '@/lib/domain/wbsPaste'
import { WbsBulkBar } from './WbsBulkBar'
import { GanttImpactConfirmDialog } from './GanttImpactConfirmDialog'
import { StageLabelsProvider } from './StageLabelsProvider'
import type { StageLabels } from '@/lib/settings/defs/project'
import { ProgressLensOverlay } from './WbsProgressLens'
import { useProgressLens } from './useProgressLens'
import { WbsFontSizeControl } from './WbsFontSizeControl'
import { useWbsFontScale } from './useWbsFontScale'

const RowDetailPanel = dynamic(() => import('./RowDetailPanel').then((m) => m.RowDetailPanel), { ssr: false })
const WbsPasteDialog = dynamic(() => import('./WbsPasteDialog').then((m) => m.WbsPasteDialog), { ssr: false })
const WbsBulkEditDialog = dynamic(() => import('./WbsBulkEditDialog').then((m) => m.WbsBulkEditDialog), { ssr: false })
const ReportModal = dynamic(() => import('@/components/report/ReportModal').then((m) => m.ReportModal), { ssr: false })
import { usePagePresence } from '@/components/app/usePagePresence'
import { PresenceStrip } from '@/components/app/PresenceStrip'
import { TaskFinder, useTaskFinder } from '@/components/wbs/TaskFinder'
import { useLocale } from '@/components/providers/LocaleProvider'
import { useTeamCodes, useTeamLabel, useTeamSlot } from '@/components/app/TeamsProvider'
import { useBotPageContext } from '@/components/chat/BotPageContextProvider'
import { useScreenOps, wbsScreenAdapter } from '@/lib/screen-ops'
import { useRightRailOptional } from '@/components/app/RightRail'
import { t as translate, type DictKey } from '@/lib/i18n/dict'
import { wbsFontScaleVariables } from '@/lib/wbsFontScale'
import { WBS_ADD_PHASE_EVENT } from './WbsAddButton'
import { useWbsRealtime } from '@/lib/hooks/useWbsRealtime'
import { applyWbsChange } from '@/lib/domain/wbsRealtime'
import { useCustomFieldScope } from '@/components/fields/CustomFieldValuesEditor'
import { orderedFields } from '@/lib/domain/customFields'
import { parseCustomValues } from '@/lib/domain/customFieldValues'
import { WbsCustomFieldCell, cellEditableField } from './WbsCustomFieldCell'
import { ConflictResolver } from '@/components/ui/ConflictResolver'
import { editMove, extendRowRange, gridKeyAction, gridModel, shiftRowRange, type GridCoord, type RowRangeAnchor } from '@/lib/domain/wbsGridNav'
import { useWbsGridNav, WBS_CELL_ATTR } from './useWbsGridNav'
import { cellCopyText, type CopyLabels, type RangeItem } from '@/lib/domain/wbsCellRange'
import { useWbsCellRange } from './useWbsCellRange'
import { WbsCellRangeDialog } from './WbsCellRangeDialog'

/* ── 컬럼 메타 (좌→우). frozen=true면 sticky 동결, sk=누적 left offset ──
   구분(LevelBadge) 열은 삭제됐다(2026-08-21 개편) — 계층은 들여쓰기·타이포·1단계 스트립이
   전달하고, 반납한 60px 는 작업명 열이 흡수했다(300→360). 개요 번호(outline) 열은 토글
   옵션이라 동결 오프셋(sk)이 가변 — buildCols 가 켜짐 여부에 따라 재계산한다. */
type Col = { key: string; w: number; frozen?: boolean; sk?: number }
const PLAN_COLS: Col[] = [
  { key: 'owners', w: 128 },
  { key: 'assignee', w: 96 },
  { key: 'status', w: 76 },
  { key: 'stage', w: 84 },
  { key: 'deliverable', w: 150 },
  // 날짜 칸은 'YYYY-MM-DD' 10자를 담는다(BUG-20) — 안쪽 여백 16 + 테두리 1 을 빼고 13px 고정폭 숫자 10자(약 76px)가 들어가야 한다
  { key: 'pstart', w: 100 },
  { key: 'pend', w: 100 },
  { key: 'weight', w: 64 },
  { key: 'pplan', w: 68 },
  { key: 'pactual', w: 72 },
  { key: 'achieve', w: 76 },
]
/* narrow(모바일)에선 작업명 열을 줄인다 — 동결 열(44+360=404px)이 모바일 뷰포트(≈375px)를
   넘어 캘린더가 아예 화면에 못 들어오던 문제. 44+176=220px 이면 캘린더가 150px 이상 보인다.
   nameWidth 는 사용자 드래그(§항목3)로 조절되는 값 — 기본값(narrow?176:360)과 표 상자 폭 상한은 호출부가 정한다.
   freezeOutline=false 면 개요 번호 열은 동결하지 않는다 — 좁은 상자에서 동결 예산(FROZEN_MAX_RATIO)에 들지 못할 때다.
   풀린 열은 가로 스크롤을 따라 움직이고 작업명 열(sticky)이 그 위를 덮고 지나간다. sk 는 동결 열끼리만 쌓는다. */
const NO_COL_W = 44
const OUTLINE_COL_W = 96
function buildCols(outline: boolean, nameWidth: number, freezeOutline = true): Col[] {
  const frozenCols: Col[] = [
    { key: 'no', w: NO_COL_W, frozen: true },
    ...(outline ? [{ key: 'outline', w: OUTLINE_COL_W, frozen: freezeOutline }] : []),
    { key: 'name', w: nameWidth, frozen: true },
  ]
  let acc = 0
  for (const c of frozenCols) {
    if (!c.frozen) continue
    c.sk = acc
    acc += c.w
  }
  return [...frozenCols, ...PLAN_COLS]
}
/* 타임라인 집중 모드에서 보이는 컬럼(나머지 수치/상세 열은 숨겨 간트 폭을 확보) */
const TIMELINE_COLS = new Set(['no', 'outline', 'name', 'owners', 'status', 'stage'])
/* 1단계(루트) 색 스트립 팔레트 — 루트 순서대로 순환(rootIdx % 길이). 스트립은 3px 라
   채도 있는 색이 소음이 되지 않고, 팀 원색(MS_LINE)처럼 양 테마 고정 hex 를 쓴다. */
const L1_BAND = ['#3b82f6', '#14b8a6', '#8b5cf6', '#f59e0b', '#f43f5e', '#22c55e', '#06b6d4', '#64748b']
/* 간트 배율 슬라이더 범위 — 일 폭(px). 저장값도 이 범위로 clamp 한다.
   축소 쪽(4px, 반년이 화면 하나)을 확대 쪽(36px)보다 넓게 잡는다 — 실사용은 개관이 잦다(피드백). */
const GANTT_DAY_MIN = 4
const GANTT_DAY_MAX = 36
const GANTT_DAY_DEFAULT = 24
/* 이 폭 미만이면 일 단위 정보(일 격자)를 접고 주 단위로만 그린다 — 4~10px 일 격자는 줄무늬 소음. */
const GANTT_WEEK_VIEW_PX = 12
/* 일반 WBS에서 사용자가 한 번에 숨길 수 있는 연속 열 범위: 담당~계획% */
const HIDEABLE_PLAN_COLS = new Set(['owners', 'assignee', 'status', 'stage', 'deliverable', 'pstart', 'pend', 'weight', 'pplan'])
/* 작업명 컬럼 폭 드래그 조절(§항목3) — clamp 범위와 localStorage 키. 저장값은 사용자가
   드래그를 한 번이라도 했다는 신호라 narrow 여부와 무관하게 우선한다(RowDetailPanel 폭과 같은 계열). */
const NAME_COL_MIN = 120
const NAME_COL_MAX = 720
const NAME_COL_STORAGE_KEY = 'wbs.nameColWidth'
/* 동결 열(번호·개요 번호·작업명)이 표 상자 폭에서 차지할 수 있는 최대 비율 — 세로 폰(320)에서 작업명 176px 이 상자의 4분의 3을 덮어
   간트·수치 열이 거의 보이지 않았고, 넓은 창에서 끌어 저장한 폭(최대 720)이 좁아진 창에 그대로 쓰였다. 작업명 열은 이 예산 안으로
   줄이되 NAME_COL_MIN 아래로는 줄이지 않는다(2026-12-17 반응형 점검). 넓은 화면(상자 ≥ 약 730px)의 기본 360px 은 그대로다 */
const FROZEN_MAX_RATIO = 0.55
/* 본문 행 높이(px) — CSS 변수(--wbs-row-h)와 배경 격자/오늘선 높이(rowsH)의 단일 진실원본.
   과거 rowsH 가 36 으로 하드코딩돼 실제 40px 행과 어긋나면서, 아래쪽 행들의 타임라인 격자·
   주말/공휴일 밴드·붉은 기준일선이 끝까지 그려지지 않던 버그가 있었다. 반드시 함께 움직여야 한다. */
const ROW_H = 40
/* 셀 포커스 링 — 전역 :focus-visible 외곽선(2px + 바깥 2px)을 그대로 쓰되 offset 만 안쪽으로 당긴다. 바깥으로 나간 링은 아래 행(뒤에 그려진다)과
   sticky 동결 열에 잘린다(개정 §5.5.5 "sticky 경계가 focus 링을 가리지 않는다"). 전역 규칙이 @layer 밖이라 유틸 클래스로는 못 이기므로 인라인이다. */
const CELL_FOCUS: React.CSSProperties = { outlineOffset: -2 }
/* 인라인 편집 필드 → 그 칸의 열 key */
const EDIT_COL = { weight: 'weight', actual: 'pactual' } as const
const EMPTY_DEPENDENCIES: TaskDependency[] = []
// 매 렌더 새 리터럴을 만들면 하위 memo 가 매번 깨진다 — 모듈 상수로 고정.
const EMPTY_UNRESOLVED: Record<string, string[]> = {}
const EMPTY_REFS: string[] = []
const EMPTY_MILESTONE_KEYWORDS: readonly string[] = []
const EMPTY_MEMBERS: ProjectMember[] = []
/* 마일스톤 기준선 색 — 간트는 초록·청록(brand/done)이 바·상태색으로 포화라 대시보드 배색(MS_TONE)과
   의도적으로 다르다. 예정=바이올렛(category-3 — 값은 옛 #7c3aed 와 같다),
   완료=phasebar 슬레이트(가라앉음), 지연=delayed 빨강(전역 지연 경보와 일치). */
const MS_LINE: Record<MilestoneStatus, string> = { done: 'border-phasebar', overdue: 'border-danger', upcoming: 'border-category-3' }
/** 칩은 채움과 전경을 짝으로 둔다(D12·판정 Q13) */
const MS_CHIP: Record<MilestoneStatus, string> = { done: 'bg-phasebar text-phasebar-fg', overdue: 'bg-danger text-danger-fg', upcoming: 'bg-category-3 text-category-fg' }
/** 막대 안 % 라벨 — STATUS[…].bar 채움의 전경 */
const BAR_FG: Record<keyof typeof STATUS, string> = { not_started: 'text-pending-fg', in_progress: 'text-progress-fg', delayed: 'text-danger-fg', done: 'text-success-fg' }

function iso(d: Date) {
  return d.toISOString().slice(0, 10)
}
function flatten(items: ComputedItem[], collapsed: Set<string>): ComputedItem[] {
  const out: ComputedItem[] = []
  const walk = (ns: ComputedItem[]) =>
    ns.forEach(n => {
      out.push(n)
      if (!collapsed.has(n.id)) walk(n.children)
    })
  walk(items)
  return out
}
/* 담당별 분리 부모(isOwnerSplit 자식을 가진 노드) id — 기본 접힘 대상 */
function splitParentIds(items: ComputedItem[]): Set<string> {
  const s = new Set<string>()
  const walk = (ns: ComputedItem[]) =>
    ns.forEach(n => {
      if (n.children.some(c => c.isOwnerSplit)) s.add(n.id)
      walk(n.children)
    })
  walk(items)
  return s
}
/* 프로젝트에 개인 담당자가 하나라도 지정돼 있는지(§항목1) — 담당자 컬럼 표시 조건.
   items(전체 트리, collapse 무관) 위에서 직접 재귀한다 — allFlatItems 는 이 값보다 뒤에서
   선언돼 TDZ 라 여기선 쓸 수 없다. */
function hasAnyAssignee(items: ComputedItem[]): boolean {
  return items.some(n => !!n.assigneeMemberId || hasAnyAssignee(n.children))
}
/** 「단계」 컬럼 표시 조건(스펙 D9) — 에이전트 위임 항목이 트리 어디든 하나라도 있으면. 담당자 컬럼과 같은 규칙. */
function hasAnyDelegation(items: ComputedItem[]): boolean {
  return items.some(n => n.agentDelegated === true || hasAnyDelegation(n.children))
}
/* sub-act 트리 표시명 — 저장 이름 "{부모명} ({팀} 주관/지원)"에서 부모명 접두를 벗겨
   팀 부분만 남긴다(트리에선 부모가 바로 위에 보여 접두가 중복). 접두가 없으면(개명된
   경우) 풀네임 그대로. 저장 이름·검색·챗봇·보고서는 풀네임을 유지한다. */
function subActLabel(name: string, parentName: string): string {
  if (name.startsWith(parentName)) {
    const rest = name.slice(parentName.length).trim()
    const m = rest.match(/^\((.*)\)$/)
    if (m && m[1]) return m[1]
    if (rest) return rest
  }
  return name
}
/* focus 대상의 조상 id 경로(루트→부모 순). 트리에 없으면 null */
function ancestorPath(items: ComputedItem[], id: string): string[] | null {
  const walk = (ns: ComputedItem[], anc: string[]): string[] | null => {
    for (const n of ns) {
      if (n.id === id) return anc
      const found = walk(n.children, [...anc, n.id])
      if (found) return found
    }
    return null
  }
  return walk(items, [])
}
export function WbsGanttSheet({
  items: serverItems,
  dependencies = EMPTY_DEPENDENCIES,
  unresolvedDepends = EMPTY_UNRESOLVED,
  calendar,
  today,
  actorView,
  canExportReport = false,
  me = null,
  projectId,
  projectName = '',
  projectDescription,
  startDate,
  endDate,
  readOnly = false,
  defaultView = 'sheet',
  initialCollapsed,
  initialHideDone = false,
  initialOutline = false,
  initialGanttScale,
  focusId = null,
  levelLabels,
  extraAxisLabel = null,
  maxDepth = null,
  milestoneKeywords = EMPTY_MILESTONE_KEYWORDS,
  members = EMPTY_MEMBERS,
  predecessorGate = 'reached',
  approvedItemIds,
  stageLabels = null,
}: {
  items: ComputedItem[]
  dependencies?: TaskDependency[]
  /**
   * 해석 못 한 선행 ref — 후행 항목 id → ref 목록.
   * 빈 값으로 두면 claim 이 409 를 내는 작업이 '선행 없음 → 시작 가능'으로 보인다.
   */
  unresolvedDepends?: Record<string, string[]>
  /** 프로젝트 달력(직렬화 꼴) — 비근무일 띠·실시간 재계산·의존성 일정이 쓴다 */
  calendar: CalendarInput
  today: string
  /** 이 프로젝트 스코프의 직렬화 가능한 권한 스냅샷 — Actor(Map)는 RSC 경계를 못 넘는다. */
  actorView: ProjectActorView | null
  canExportReport?: boolean
  /** 프레즌스 신원 — 서버(getSession)에서 전달. 없으면 접속자 표시 비활성. */
  me?: { id: string; name: string } | null
  projectId: string
  /** 주간 보고서 모달용 프로젝트 메타 */
  projectName?: string
  projectDescription?: string | null
  startDate?: string | null
  endDate?: string | null
  /** 데모 모드 등에서 인라인 편집 비활성화 */
  readOnly?: boolean
  /** 'timeline'이면 타임라인 집중 모드로 시작(통합된 간트 메뉴 진입용) */
  defaultView?: 'sheet' | 'timeline'
  /** 계정에 저장된 접힘 id 목록. 있으면 기본 접힘 대신 이 값으로 초기화. */
  initialCollapsed?: string[]
  /** 계정에 저장된 완료 숨김 토글(UiPrefs.wbsHideDone) — 전 프로젝트 공통. */
  initialHideDone?: boolean
  /** 계정에 저장된 개요 번호 열 토글(UiPrefs.wbsOutline) — 전 프로젝트 공통. */
  initialOutline?: boolean
  /** 계정에 저장된 간트 배율(UiPrefs.wbsGanttScale, 일 폭 px) — 프리셋 밖 값은 기본 24 로 복구. */
  initialGanttScale?: number
  /** 대시보드 액션 큐 등에서 ?focus= 로 진입한 항목 id — 조상을 펼치고 해당 행으로 스크롤+플래시 */
  focusId?: string | null
  /** 프로젝트별 depth 라벨(§7.3 ProjectConfig) — 서버 페이지가 getProjectConfig 로 로드해 주입. */
  levelLabels: string[]
  /** 프로젝트의 추가 축 이름(core.extra_axis_label) — 일괄 편집·붙여넣기·변경 이력의 그 칸 이름. null 은 화면마다의 기본 문구 */
  extraAxisLabel?: string | null
  /** 프로젝트별 최대 깊이(§7.3 ProjectConfig, null=무제한) — RowDetailPanel 자식추가 어포던스 판정에 전파. */
  maxDepth?: number | null
  /** 프로젝트별 마일스톤 키워드(§7.4 ProjectConfig) — 빈 배열이면 마커 0건이 정답(설정 부재 신호, 폴백 금지). */
  milestoneKeywords?: readonly string[]
  /** 프로젝트 로스터 — WbsAssigneeStagePanel 의 담당자 셀렉트 데이터 소스(§2.5). */
  members?: ProjectMember[]
  /** 프로젝트의 선행 기준(SP5b D21) — 상세 패널의 spec 선행 판정이 claim 게이트와 같은 기준이 되게. 생략은 reached */
  predecessorGate?: PredecessorGate
  /** approved 주문이 있는 항목 id(SP5b D21 — 승인 축). agents 꺼짐이거나 승인 조회가 실패하면 생략 */
  approvedItemIds?: readonly string[]
  /** 프로젝트의 단계 이름(SP5b W2 — workflow.wbs_stage_labels). null·없는 칸은 사전 이름 */
  stageLabels?: StageLabels | null
}) {
  const router = useRouter()
  const { t } = useLocale()
  // 1레벨 단계 이름 — 추가 입력·토스트·가중치 합계 툴팁·보고서 모달이 'Phase' 대신 프로젝트 설정의 이름을 쓴다(라벨 밖이면 배지 규칙 'N단')
  const topLevelLabel = levelBadgeText(0, false, levelLabels, t)
  const legendTeams = useTeamCodes()
  const cal = useMemo(() => calendarOf(calendar), [calendar])
  const slotOf = useTeamSlot()
  const teamLabelOf = useTeamLabel()   // 범례 글자는 팀 이름(code 는 key 로만)
  /* 실시간 반영(0098) — 서버가 준 트리를 상태로 미러링하고 broadcast 가 오면 그 행만 갈아끼운다.
     조상 롤업은 applyWbsChange 가 computeNode 를 다시 돌려 낸다: 리프만 고치면 공정율·달성률·
     상태가 낡은 채 남아 화면이 조용히 틀린 숫자를 보여준다.
     서버가 새 트리를 주면(경로 전환·router.refresh) 그쪽이 정본이므로 덮어쓴다 — 렌더 중에
     맞추는 React 표준 패턴이라 낡은 값이 한 프레임 비치지 않는다. */
  const [items, setItems] = useState(serverItems)
  const [seenServerItems, setSeenServerItems] = useState(serverItems)
  if (seenServerItems !== serverItems) {
    setSeenServerItems(serverItems)
    setItems(serverItems)
  }
  useWbsRealtime({
    projectId,
    onChange: payload => {
      if (payload.kind === 'structure') return
      // 실시간 규칙 2: 편집 중인 셀의 원격 값은 초안을 덮지 않고 보관/충돌 유도
      if (edit && edit.id === payload.id) {
        editSessionStore.setSession(`wbs:${edit.id}:${edit.field}`, 'wbs_cell', `${edit.id}:${edit.field}`, 'conflict', {
          error: {
            kind: 'conflict',
            message: t('wbs.conflictRemoteChanged'),
          },
        })
      }
      setItems(cur => applyWbsChange(cur, payload, { today, calendar: cal }) ?? cur)
    },
    // 끊긴 사이의 변경은 페이로드가 오지 않았다 — 재연결에서 한 번 받아 메운다(설계 §6-2).
    onReconnect: () => {
      router.refresh()
      editSessionStore.setConnectionState('online')
    },
  })
  // 담당별 분리 부모는 기본 접힘 — 첫 화면이 엑셀 원본과 같은 행 구성이 된다.
  // 계정에 저장된 접힘 상태가 있으면(initialCollapsed) 그 값을 우선한다.
  const [collapsed, setCollapsed] = useState<Set<string>>(
    () => (initialCollapsed ? new Set(initialCollapsed) : splitParentIds(items)),
  )
  // 사용자 토글 시에만 개인 뷰 상태를 계정에 저장. 초기 렌더(마운트, StrictMode 이중 호출 포함)는
  // collapsed 참조가 초기값 그대로라 저장하지 않는다. setCollapsed 는 변경 시 항상 새 Set 을 만든다.
  const savedCollapsedRef = useRef(collapsed)
  useEffect(() => {
    if (collapsed === savedCollapsedRef.current) return
    savedCollapsedRef.current = collapsed
    queueWbsCollapse(projectId, [...collapsed])
  }, [collapsed, projectId])
  // 화면이 내려가면 편집기도 사라진다 — 끝나지 않은 셀 세션(초안·실패·충돌)이 헤더에 영영 남지 않게 걷는다. 저장 중·저장됨은 둔다
  useEffect(() => () => {
    editSessionStore.removeWhere(x => x.surface === 'wbs_cell' && x.status !== 'saving' && x.status !== 'saved')
  }, [])
  // focus 진입으로 임시 펼친 조상 id — 사용자 접힘 상태(collapsed)와 분리해 계정 저장을 건드리지 않는다.
  const [forcedOpen, setForcedOpen] = useState<Set<string>>(() => new Set())
  const [flashId, setFlashId] = useState<string | null>(null) // focus 행 하이라이트(잠시 후 해제)
  const handledFocusRef = useRef<string | null>(null) // router.refresh(items 갱신)마다 재점프하지 않게 1회 처리
  const rootRef = useRef<HTMLDivElement>(null)
  const timelineScrollRef = useRef<HTMLDivElement>(null)
  const centeredViewRef = useRef<string | null>(null)
  const [bulkSelection, setBulkSelection] = useState<Set<string>>(new Set())
  const [pasteSnapshot, setPasteSnapshot] = useState<{ rows: WbsBulkSnapshotRow[]; columns: WbsPasteField[] } | null>(null)
  const [bulkSnapshot, setBulkSnapshot] = useState<{ rows: WbsBulkSnapshotRow[]; selectedIds: string[] } | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [addPhase, setAddPhase] = useState<string | null>(null) // null=닫힘

  const [addBusy, setAddBusy] = useState(false)
  // 간트 배율 — 일 폭(px), 슬라이더 연속 조절. 계정 전역 저장(UiPrefs.wbsGanttScale).
  // 저장값이 범위 밖이거나 숫자가 아니면(옛 버전 잔재 등) clamp/기본값으로 복구한다.
  const [dayPx, setDayPx] = useState(() =>
    typeof initialGanttScale === 'number' && Number.isFinite(initialGanttScale)
      ? Math.min(GANTT_DAY_MAX, Math.max(GANTT_DAY_MIN, Math.round(initialGanttScale)))
      : GANTT_DAY_DEFAULT,
  )
  const setGanttScale = (next: number) => {
    setDayPx(next)
    queueUiPref({ wbsGanttScale: next }) // debounce 저장이라 드래그 중 연타도 마지막 값만 나간다
  }
  const compact = useCompactViewport() // 크롬 압축(툴바 걷기·범례 숨김) — 폭<1280 또는 높이<800
  const narrow = useNarrowViewport() // 열 축소(작업명 176px·계획 열 숨김) — 폭<640 또는 높이<520
  const showLabels = useRoomyViewport() // 툴바 글자 라벨 — 폭 1600px 이상에서만(미만이면 2줄로 감김)
  // 엑셀 열 숨김과 같은 일시적 화면 상태 — 계정에 저장하지 않는다. 사용자가 고른 적이 없으면(null) 좁은 화면을 따른다: 좁은 화면은
  // 계획 열 숨김(캘린더가 작업명 바로 옆에 온다), 넓은 화면은 펼침. 예전에는 첫 진입 때 한 번만 재서 창을 줄이거나 넓혀도
  // 그대로였다(2026-12-17 반응형 점검). 토글로 고른 뒤에는 화면 크기와 무관하게 그 뜻대로.
  const [planningColsChoice, setPlanningColsChoice] = useState<boolean | null>(null)
  const planningColsHidden = planningColsChoice ?? narrow
  // 이정표 기준선 — 열 숨김과 같은 일시적 화면 상태. 매 진입 기본값은 켜짐이며 계정에 저장하지 않는다.
  const [showMilestones, setShowMilestones] = useState(true)
  // 완료 숨김 — 계정 전역 저장(UiPrefs.wbsHideDone). 접힘(user_wbs_state)과 달리 프로젝트 무관.
  const [hideDone, setHideDone] = useState(initialHideDone)
  // 모바일 툴바 접힘 — 좁은 화면에서 컨트롤이 3줄을 차지해 표를 가리므로 기본 접힘.
  // sm 이상에서는 CSS(sm:flex)가 항상 펼치므로 이 상태는 모바일에서만 의미 있다.
  // focus 딥링크가 숨겨진 구간을 가리킬 때의 임시 노출 — forcedOpen 과 같은 계열(계정 저장 무접촉)
  const [hideExempt, setHideExempt] = useState<Set<string>>(() => new Set())
  const toggleHideDone = () => {
    // 토글 조작은 명시적 의사표시 — focus 임시 노출을 함께 걷어낸다(스펙 §데이터 흐름 3).
    setHideExempt(s => (s.size ? new Set() : s))
    // 다음 값을 한 번 계산해 화면(setHideDone)과 저장(queueUiPref)이 같은 소스를 쓴다
    // — 클로저/함수형 업데이트 혼용으로 화면·저장값이 어긋나는 창을 없앤다.
    const next = !hideDone
    setHideDone(next)
    queueUiPref({ wbsHideDone: next })
  }
  // 개요 번호 열 — 계정 전역 저장(UiPrefs.wbsOutline). hideDone 과 같은 저장 계열.
  const [outlineVisible, setOutlineVisible] = useState(initialOutline)
  const toggleOutline = () => {
    const next = !outlineVisible
    setOutlineVisible(next)
    queueUiPref({ wbsOutline: next })
  }
  // 숨김 판정 — 아래쪽 focus 효과의 의존성 배열이 참조하므로 그보다 먼저 선언해야 한다(TDZ).
  const hideDoneResult = useMemo(() => computeHideDone(items), [items])
  const fontScale = useWbsFontScale()
  // 타임라인 집중 모드는 대시보드 '간트' 링크(?view=timeline) 진입 시에만 활성.
  // 툴바 토글 버튼은 제거됨 — 값은 defaultView에서 파생.
  const timelineFocus = defaultView === 'timeline'
  const [fullscreen, setFullscreen] = useState(false) // 팝업(전체화면 모달)로 크게 보기
  // 전체 화면은 전역 바(AI 아이콘)를 덮는다 — 전체 화면 툴바의 AI 토글이 레일 API 로 연다(AA3, D56). aiAvailable = 탐침 통과 + 레일 API 로 열 수 있음
  const aiRail = useRightRailOptional()
  const closeRail = aiRail?.close
  // 페이지를 떠나면 자신의 점유만 회수한다. AI 전환/패널 교체는 선택과 AI 점유를 보존한다.
  useEffect(() => () => closeRail?.('inspector'), [closeRail])
  const aiOpen = aiRail?.occupant === 'ai'
  const [reportOpen, setReportOpen] = useState(false) // 주간 보고서 모달
  // 의존성 연결선은 상시 표시하지 않는다 — 두 축을 합치면서 선이 너무 많아졌다(2026-08-28).
  // 간트 바에 마우스를 올린 동안 그 작업에 걸린 선만 그린다. 툴바 토글은 제거했다.
  const [hoveredDepItemId, setHoveredDepItemId] = useState<string | null>(null)
  const [edit, setEdit] = useState<{ id: string; field: 'weight' | 'actual' } | null>(null)
  const [draft, setDraft] = useState('')
  const [editOriginal, setEditOriginal] = useState('') // 편집 시작 시 값(낙관적 잠금용)
  const [busy, setBusy] = useState(false)
  const [invalid, setInvalid] = useState(false)
  // 같은 잘못된 초안을 blur 로 다시 알리지 않기 위한 기억(Enter 는 매번 알린다).
  const lastRejected = useRef<string | null>(null)
  // 저장 충돌 비교(개정 §5.8) — 편집기를 닫지 않고 내 값·서버 값을 나란히 보인다. ref 는 상자가 포커스를 가져갈 때의 blur 저장을 막는다
  type CellConflict = { id: string; field: 'weight' | 'actual'; latest: number | null; target: string; label: string; mineText: string; latestText: string; baseText: string }
  const [cellConflict, setCellConflict] = useState<CellConflict | null>(null)
  const cellConflictRef = useRef<CellConflict | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const [toast, setToast] = useState<{ kind: 'ok' | 'warn' | 'err'; msg: string } | null>(null)
  useBotPageContext({
    domain: 'wbs',
    projectId,
    selectedEntity: selectedId ? { type: 'wbs_item', id: selectedId } : null,
    view: timelineFocus ? 'timeline' : 'sheet',
    search: null,
  })
  // 접속자 프레즌스 — 같은 프로젝트 WBS 메뉴에 머무는 사용자(주간 시트 접속자 아바타와 동일 UX).
  // 본인은 presence 동기화 전에도 즉시 보이게 로컬로 선두 고정(주간 시트와 동일한 사용자 결정).
  const presencePeers = usePagePresence({ projectId, pageKey: 'wbs', me, enabled: !!me })
  const online = useMemo(() => {
    const others = presencePeers.filter(o => o.userId !== me?.id)
    return me ? [{ userId: me.id, name: me.name }, ...others] : others
  }, [presencePeers, me?.id, me?.name]) // eslint-disable-line react-hooks/exhaustive-deps -- me는 원시값으로 구독(객체 참조는 렌더마다 새것)
  // 담당자 컬럼 표시 조건(§항목1) — 프로젝트에 지정된 담당자가 하나도 없으면 열 자체를 뺀다.
  // items(prop) 위에서 직접 재귀 — allFlatItems 는 아래에서 선언돼 여기선 TDZ.
  const hasAssignee = useMemo(() => hasAnyAssignee(items), [items])
  // 「단계」 컬럼 표시 조건(D9) — 위임이 없는 프로젝트는 표가 그대로다.
  const hasDelegation = useMemo(() => hasAnyDelegation(items), [items])
  // id → 표시명. 표시명은 저장하지 않고(WbsRow.assigneeMemberId 주석 참고) 이미 받는 members
  // prop(project_members)으로 렌더 시점에 해석한다 — 별도 조회 없이 기존 로스터를 재사용.
  const memberNameById = useMemo(() => new Map(members.map(m => [m.id, m.name])), [members])
  // 작업명 컬럼 폭 드래그 조절(§항목3) — RowDetailPanel 패널 폭과 같은 lifecycle(초기 렌더는
  // 반응형 기본값과 동일하게 그려 하이드레이션 파리티를 지키고, 저장값은 마운트 후 적용).
  // null = "드래그로 커스텀한 적 없음" — 이 경우에만 narrow 반응형 기본값을 계속 따라간다.
  const [nameColWidthSaved, setNameColWidthSaved] = useState<number | null>(null)
  const nameColWidthRef = useRef<number | null>(null)
  useEffect(() => {
    let saved = NaN
    try { saved = Number(window.localStorage?.getItem(NAME_COL_STORAGE_KEY)) } catch { /* 기본 폭 유지 */ }
    if (Number.isFinite(saved) && saved >= NAME_COL_MIN && saved <= NAME_COL_MAX) {
      nameColWidthRef.current = saved
      setNameColWidthSaved(saved)
    }
  }, [])
  // 표 상자(가로 스크롤 영역)의 실제 폭 — 동결 열 예산의 기준. 0 = 아직 재지 않음(SSR·첫 렌더·jsdom)이라 상한을 걸지 않는다.
  // 창 크기·사이드바 접힘·우측 레일·전체 화면이 바뀌면 상자 폭이 바뀌므로 한 번 재고 끝내지 않고 따라간다(2026-12-17 반응형 점검).
  // 칠하기 전(레이아웃 효과)에 재서 좁은 화면 첫 화면에 넓은 작업명 열이 한 번 비치지 않게 한다.
  // 8px 단위로 내려 적고 1600px 에서 멈춘다 — 창을 끄는 동안 픽셀마다 수백 행의 표 전체를 다시 그리지 않게. 1600px 상자의 예산(880)은
  // 동결 열이 가질 수 있는 최대 폭(44+96+720)보다 커서 그 위로는 열 폭이 달라지지 않는다
  const [regionW, setRegionW] = useState(0)
  useLayoutEffect(() => {
    const el = timelineScrollRef.current
    if (!el) return
    const read = () => setRegionW(Math.min(1600, Math.floor(el.clientWidth / 8) * 8))
    read()
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', read)
      return () => window.removeEventListener('resize', read)
    }
    const ro = new ResizeObserver(read)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const frozenBudget = regionW > 0 ? Math.floor(regionW * FROZEN_MAX_RATIO) : Infinity
  // 개요 번호 열은 번호·작업명(최소 폭)과 함께 예산에 들지 못하면 동결을 푼다 — 무엇의 줄인지 알려 주는 작업명이 먼저다
  const freezeOutline = !outlineVisible || NO_COL_W + OUTLINE_COL_W + NAME_COL_MIN <= frozenBudget
  const nameColCap = Math.max(NAME_COL_MIN, frozenBudget - NO_COL_W - (outlineVisible && freezeOutline ? OUTLINE_COL_W : 0))
  const nameColWidth = Math.min(nameColWidthSaved ?? (narrow ? 176 : 360), nameColCap)
  // 단계 들여쓰기 한 단의 폭 — 좁은 작업명 열(폰에서 동결 예산에 걸린 120~170px)에서는 줄인다. 14px 씩 다섯 단이면 깊은 행의
  // 이름 자리가 20px 남짓이라 두 글자만 보였다(2026-12-17 반응형 점검). 넓은 열은 종전 14px 그대로다
  const indentStep = nameColWidth < 200 ? 8 : 14
  const startNameColResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    const handle = e.currentTarget
    handle.setPointerCapture?.(e.pointerId)
    const prevUserSelect = document.body.style.userSelect
    document.body.style.userSelect = 'none' // 드래그 중 본문 텍스트 선택 방지
    const startX = e.clientX
    const startW = nameColWidth
    // 지금 창의 동결 예산까지만 늘린다 — 보이는 폭과 저장되는 폭이 같아야 한다(예산 밖으로 끌면 열은 멈췄는데 저장값만 커졌다)
    const maxW = Math.min(NAME_COL_MAX, nameColCap)
    const onMove = (ev: PointerEvent) => {
      const w = Math.round(Math.min(maxW, Math.max(NAME_COL_MIN, startW + (ev.clientX - startX))))
      nameColWidthRef.current = w
      setNameColWidthSaved(w)
    }
    const onUp = () => {
      document.body.style.userSelect = prevUserSelect
      handle.removeEventListener('pointermove', onMove)
      handle.removeEventListener('pointerup', onUp)
      handle.removeEventListener('pointercancel', onUp)
      try {
        if (nameColWidthRef.current != null) {
          window.localStorage?.setItem(NAME_COL_STORAGE_KEY, String(nameColWidthRef.current))
        }
      } catch { /* 저장 실패는 무시 */ }
    }
    handle.addEventListener('pointermove', onMove)
    handle.addEventListener('pointerup', onUp)
    handle.addEventListener('pointercancel', onUp)
  }
  // 개요 번호 열 켜짐 여부에 따라 동결 오프셋(sk)이 달라져 컬럼 메타 자체가 파생값이다.
  const fieldScope = useCustomFieldScope()
  const customListDefs = useMemo(() => orderedFields(fieldScope?.defs ?? []).filter(d => d.active && d.show_in_list), [fieldScope?.defs])
  const customFormat = useMemo(() => ({ yes: translate('wbs.custom.yes'), no: translate('wbs.custom.no'), empty: '—' }), [])
  const cols = useMemo(() => [
    ...buildCols(outlineVisible, nameColWidth, freezeOutline),
    ...customListDefs.map((d): Col => ({ key: `cf:${d.key}`, w: 140 })),
  ], [outlineVisible, nameColWidth, freezeOutline, customListDefs])
  const colOf = (key: string) => cols.find(c => c.key === key)!
  const W = (k: string) => colOf(k).w
  const visibleCols = useMemo(() => {
    const base = cols.filter(col => (col.key !== 'assignee' || hasAssignee) && (col.key !== 'stage' || hasDelegation))
    const viewCols = timelineFocus ? base.filter(col => TIMELINE_COLS.has(col.key)) : base
    return !timelineFocus && planningColsHidden
      ? viewCols.filter(col => !HIDEABLE_PLAN_COLS.has(col.key))
      : viewCols
  }, [cols, hasAssignee, hasDelegation, planningColsHidden, timelineFocus])
  const showCol = (key: string) => visibleCols.some(c => c.key === key)
  const LEFT_W = visibleCols.reduce((sum, col) => sum + col.w, 0)
  const FROZEN_W = visibleCols.filter(col => col.frozen).reduce((sum, col) => sum + col.w, 0)
  // 굴러가는 데이터 칸의 왼쪽 스크롤 여백 = 동결 열(번호·개요 번호·작업명 — sticky, left 가 sk 로 쌓인다) 폭의 합.
  // scrollIntoView(따라하기가 실적% 칸을 짚을 때)가 칸을 동결 열 아래가 아니라 그 오른쪽으로 데려온다(2026-12-20 브라우저 점검)
  const scrollCell = (key: string, extra?: React.CSSProperties): React.CSSProperties =>
    ({ ...CELL_FOCUS, width: W(key), scrollMarginLeft: FROZEN_W, ...extra })
  // 타임라인 오버레이(이정표·오늘선·의존선)의 동결 열 침범 방지 clip.
  // 행이 z-10 스태킹 컨텍스트라 동결 셀 zIndex는 행 내부에서만 유효하고, 형제인 오버레이가 항상
  // 그 위에 그려진다 — z 로는 "행 콘텐츠 위 + 동결 셀 아래"를 동시에 만족할 수 없어 clip 으로 자른다.
  // 동결 열은 스크롤 위치 S 부터 S+FROZEN_W 까지를 덮으므로, 오버레이(콘텐츠 x = LEFT_W 시작)의
  // 왼쪽을 S - (LEFT_W - FROZEN_W) 만큼 잘라내면 경계가 정확히 일치한다.
  const frozenClipPath = `inset(0 0 0 max(0px, calc(var(--wbs-scroll-x, 0px) - ${LEFT_W - FROZEN_W}px)))`

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 2600)
    return () => clearTimeout(t)
  }, [toast])

  // focus 진입: 조상을 임시로 펼치고 대상 행에 플래시를 켠다. focus 가 사라지면 처리 표식을
  // 리셋해 같은 항목으로 재진입(뒤로가기·재클릭) 시 다시 점프한다. 대상이 없으면(삭제·재임포트로
  // id 변경) 조용히 삼키지 않고 토스트로 알린다 — 무응답 화면 금지 원칙.
  useEffect(() => {
    if (!focusId) {
      handledFocusRef.current = null
      return
    }
    if (handledFocusRef.current === focusId) return
    handledFocusRef.current = focusId
    const path = ancestorPath(items, focusId)
    if (!path) {
      setToast({ kind: 'err', msg: t('wbs.focusNotFound') })
      return
    }
    if (path.length) setForcedOpen(new Set(path))
    // 대상이 숨겨진 구간 안이면 조상 경로+대상 서브트리를 임시 노출(스펙 §데이터 흐름 3).
    // flashId 와 같은 배치로 set — 스크롤 효과는 다음 렌더 후 DOM 을 찾으므로 순서 문제 없음.
    if (hideDone && (hideDoneResult.hiddenIds.has(focusId) || path.some(id => hideDoneResult.hiddenIds.has(id)))) {
      const exempt = new Set(path)
      const findNode = (ns: ComputedItem[]): ComputedItem | null => {
        for (const n of ns) {
          if (n.id === focusId) return n
          const c = findNode(n.children)
          if (c) return c
        }
        return null
      }
      const addSubtree = (n: ComputedItem) => {
        exempt.add(n.id)
        n.children.forEach(addSubtree)
      }
      const target = findNode(items)
      if (target) addSubtree(target)
      setHideExempt(exempt)
    }
    setFlashId(focusId)
  }, [focusId, items, t, hideDone, hideDoneResult])

  // 플래시 해제 — toast 와 동일한 타이머 패턴(StrictMode 이중 실행 안전). 2000ms 는 minutes
  // 소스 점프(mblock-flash)와 같은 지속시간.
  useEffect(() => {
    if (!flashId) return
    const t = setTimeout(() => setFlashId(null), 2000)
    return () => clearTimeout(t)
  }, [flashId])

  // 펼침이 렌더에 반영된 뒤 대상 행으로 스크롤 + 키보드 포커스 이동(minutes 소스 점프와 동일 규약)
  useEffect(() => {
    if (!flashId) return
    const el = rootRef.current?.querySelector<HTMLElement>(`[data-row-id="${flashId}"]`)
    if (!el) return
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' })
    el.focus({ preventScroll: true })
  }, [flashId])

  const toggle = (id: string) => {
    if (forcedOpen.has(id)) {
      // focus 로 임시 펼친 노드를 접는 경우 — 임시 펼침만 걷어낸다. 저장된 접힘(collapsed)에
      // 이미 있으면 참조를 유지해 계정 저장(queueWbsCollapse)이 불필요하게 돌지 않는다.
      setForcedOpen(s => {
        const n = new Set(s)
        n.delete(id)
        return n
      })
      setCollapsed(s => (s.has(id) ? s : new Set(s).add(id)))
      return
    }
    setCollapsed(s => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  }

  /* ── 계층 평탄화 + 깊이 + 검색 ── */
  const depthMap = useMemo(() => {
    const m = new Map<string, number>()
    const walk = (ns: ComputedItem[], d: number) =>
      ns.forEach(n => {
        m.set(n.id, d)
        walk(n.children, d + 1)
      })
    walk(items, 0)
    return m
  }, [items])

  // act 하위의 담당자별 분리 항목(sub-act) — 구분 배지 SUB-ACT + 트리 축약 표시명
  const subActLabels = useMemo(() => {
    const m = new Map<string, string>()
    const walk = (ns: ComputedItem[]) =>
      ns.forEach(n => {
        n.children.filter(c => c.isOwnerSplit).forEach(c => m.set(c.id, subActLabel(c.name, n.name)))
        walk(n.children)
      })
    walk(items)
    return m
  }, [items])

  // 접기/펼치기는 자식이 있는 모든 노드에 허용 — 보통의 PM 도구(MS Project·ag-grid) 동작.
  // 기본 접힘 초기값(splitParentIds)은 그대로다: 첫 화면 행 구성은 종전과 동일하다.
  // 접힌 행 배지용 자손 수(자식만이 아니라 자손 전체 — 숨는 행 수와 일치해야 한다).
  const descendantCounts = useMemo(() => {
    const m = new Map<string, number>()
    const walk = (n: ComputedItem): number => {
      const c = n.children.reduce((sum, ch) => sum + 1 + walk(ch), 0)
      m.set(n.id, c)
      return c
    }
    items.forEach(walk)
    return m
  }, [items])

  // 개요 번호(1.2.1) — 저장 code 가 아니라 렌더 시점 트리 위치 파생(N단 세션 합의). 계산은 wbsDerived 한 곳이다 —
  // 상세 패널·진척 돋보기·의존 그래프·검색이 같은 번호를 보인다(BUG-05). code 는 재임포트 추적 키라 화면에 보이지 않는다.
  const outlineNumbers = useMemo(() => outlineNumbersOf(items), [items])
  // 표시 일정(BUG-12) — 직접 입력이 없으면 하위의 min/max. 표·간트 막대·상세 패널이 같은 값을 쓴다(DB 에 쓰지 않는다)
  const schedules = useMemo(() => shownSchedules(items), [items])
  // 프로젝트 기간 밖 작업(BUG-14) — 저장은 막지 않고 알린다
  const outOfRangeIds = useMemo(() => outOfProjectRangeIds(items, startDate, endDate), [items, startDate, endDate])
  // 1단계 스트립·경계선 — 노드 id → 루트(1단계) 순번(비순환). 스트립 색은 사용처에서
  // % L1_BAND.length 로 순환시키고, 1단계 경계 판정은 비순환 순번으로 해야
  // 팔레트를 한 바퀴 돈 인접 1단계 루트(0번째와 8번째)가 같은 그룹으로 오인되지 않는다.
  const l1Index = useMemo(() => {
    const m = new Map<string, number>()
    items.forEach((root, i) => {
      const walk = (n: ComputedItem) => {
        m.set(n.id, i)
        n.children.forEach(walk)
      }
      walk(root)
    })
    return m
  }, [items])

  // task(2단) 경계선 — 노드 id → depth 1 조상 id(자신이 depth 1 이면 자신, depth 0 은 null).
  const l2GroupId = useMemo(() => {
    const m = new Map<string, string | null>()
    const walk = (ns: ComputedItem[], anc: string | null, depth: number) =>
      ns.forEach(n => {
        const g = depth === 0 ? null : depth === 1 ? n.id : anc
        m.set(n.id, g)
        walk(n.children, g, depth + 1)
      })
    walk(items, null, 0)
    return m
  }, [items])

  const allFlatItems = useMemo(() => flatten(items, new Set()), [items])
  const searchable = useMemo(() => hideDone
    ? allFlatItems.filter(n => !hideDoneResult.hiddenIds.has(n.id) || hideExempt.has(n.id))
    : allFlatItems, [allFlatItems, hideDone, hideDoneResult, hideExempt])
  const finder = useTaskFinder(searchable, outlineNumbers)

  // 표시용 접힘 = 저장된 접힘 − focus 임시 펼침
  const effCollapsed = useMemo(() => {
    if (!forcedOpen.size && !finder.open.size) return collapsed
    const n = new Set(collapsed)
    forcedOpen.forEach(id => n.delete(id))
    finder.open.forEach(id => n.delete(id))
    return n
  }, [collapsed, forcedOpen, finder.open])

  const flatRows = useMemo(() => {
    const rows = flatten(items, effCollapsed)
    if (!hideDone) return rows
    return rows.filter(n => !hideDoneResult.hiddenIds.has(n.id) || hideExempt.has(n.id))
  }, [items, effCollapsed, hideDone, hideDoneResult, hideExempt])

  useScreenOps(wbsScreenAdapter({
    view: timelineFocus ? 'timeline' : 'sheet',
    hideDone,
    setHideDone: next => {
      setHideDone(next)
      queueUiPref({ wbsHideDone: next })
    },
    selectRow: id => setSelectedId(id),
    rows: flatRows.map(n => ({
      id: n.id,
      code: n.code,
      name: n.name,
      level: n.depth,
      status: n.status,
      plannedStart: n.plannedStart,
      plannedEnd: n.plannedEnd,
      plannedPct: n.plannedPct,
      actualPct: n.rolledActualPct,
      owners: n.owners.map(o => teamLabelOf(o.team)).join(', '),
    })),
  }))
  // 가중치 헤더 밑 합계 — 1레벨(Phase) 가중치의 합. 가중치는 형제 그룹 안에서만 의미가 있어
  // '전체 합'이 성립하는 층은 루트뿐이다(하위까지 더하면 그룹 수만큼 100%가 쌓인다).
  // 100%에서 벗어나면 배분 누락·오타 신호이므로 색으로 구분한다.
  const rootWeightTotalPct = useMemo(() => {
    const weighted = items.filter(n => n.weight != null)
    if (weighted.length === 0) return null
    return Number(weighted.reduce((sum, n) => sum + weightToPct(n.weight as number), 0).toFixed(2))
  }, [items])
  // 가중치를 비운 항목 수(SP4 D20) — 가중치를 가진 형제가 있는 그룹의 null 만 센다(그 그룹에서 1 = 같은 몫으로 계산된다). 모두 비운 그룹은 뜻이 같아 세지 않는다
  const { unset: unsetWeights, overGroups: overWeightGroups } = useMemo(() => weightWarnings(items), [items])
  const zeroShareIds = useMemo(() => zeroShareItemIds(items), [items])
  // 이 작업의 선행 가운데 아직 충족되지 않은 건수 — 상세 패널의 "선행 N건 대기 중"과 같은 판정·같은 입력이다
  const predecessorsWaiting = (id: string): number => {
    const item = allFlatItems.find(c => c.id === id)
    if (!item) return 0
    const approved = new Set(approvedItemIds ?? [])
    const byId = new Map(allFlatItems.map(c => [c.id, { ...c, orderApproved: approved.has(c.id) }]))
    return evaluateStartReadiness(
      { id: item.id, rolledActualPct: item.rolledActualPct, stage: item.stage ?? null },
      dependencies.filter(dep => dep.successorId === id),
      byId,
      unresolvedDepends[id] ?? EMPTY_REFS,
      predecessorGate,
    ).waitingCount
  }
  const dependencySchedule = useMemo(
    () => computeDependencySchedule(
      allFlatItems.map(item => ({
        id: item.id,
        plannedStart: item.plannedStart,
        plannedEnd: item.plannedEnd,
        actualPct: item.rolledActualPct,
      })),
      dependencies,
      today,
      cal,
    ),
    [allFlatItems, dependencies, cal, today],
  )
  // hover 중이거나 현재 선택된 작업에 걸린 선을 그린다 (D6-§8-gantt).
  const activeDepItemId = hoveredDepItemId || selectedId
  const activeDependencies = useMemo(
    () => activeDepItemId === null
      ? EMPTY_DEPENDENCIES
      : dependencies.filter(
          dep => dep.predecessorId === activeDepItemId || dep.successorId === activeDepItemId,
        ),
    [dependencies, activeDepItemId],
  )
  const itemById = useMemo(() => new Map(allFlatItems.map(item => [item.id, item])), [allFlatItems])

  // 상세 패널·보고서·작업 추가·셀 편집이 열려 있는가 — 첫 Esc 는 그 UI 의 것이다(돋보기도 전체화면도 양보한다)
  const innerUiOpen = (selectedId !== null && (!aiRail || aiRail.occupant === 'inspector')) || reportOpen || addPhase !== null || edit !== null
  // 진척 돋보기 — 위임·승인 화면과 같은 상태·카드를 쓴다(useProgressLens·ProgressLensOverlay)
  const lens = useProgressLens({ items: itemById, holdEscape: innerUiOpen })

  // 전체화면 팝업: Escape 로 닫기 + 배경 스크롤 잠금.
  useEffect(() => {
    if (!fullscreen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      // 확대 카드 선택과 내부 패널/편집이 열려 있으면 첫 Esc를 해당 UI에 양보한다.
      // aiOpen: 전체 화면 안에서 연 AI — 첫 Esc 는 AI 를 닫는다(AA3)
      if (lens.selecting || innerUiOpen || aiOpen) return
      setFullscreen(false)
    }
    document.addEventListener('keydown', onKey)
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = ''
    }
  }, [aiOpen, fullscreen, innerUiOpen, lens.selecting])

  // 간트 바 드래그 및 선후행 영향 검토 상태 (D6-§8-gantt, Q08)
  // 리스너는 드래그 상태와 분리한다. state 를 의존성에 넣으면 픽셀마다 끊겨 mouseup 을 놓친다.
  type BarDrag = {
    itemId: string
    startX: number
    currentX: number
    originalStart: string
    originalEnd: string
    updatedAt: string | null
  }
  const [draggingBar, setDraggingBar] = useState<BarDrag | null>(null)
  const dragRef = useRef<BarDrag | null>(null)
  const dayPxRef = useRef(dayPx)
  const itemByIdRef = useRef(itemById)
  dayPxRef.current = dayPx
  itemByIdRef.current = itemById

  const [impactDialogState, setImpactDialogState] = useState<{
    item: ComputedItem
    originalStart: string
    originalEnd: string
    proposedStart: string
    proposedEnd: string
    updatedAt: string | null
  } | null>(null)
  const [isSavingImpact, setIsSavingImpact] = useState(false)

  useEffect(() => {
    const addDaysToIso = (iso: string, days: number) => {
      const date = new Date(`${iso.slice(0, 10)}T00:00:00Z`)
      date.setUTCDate(date.getUTCDate() + days)
      return date.toISOString().slice(0, 10)
    }
    const handleMouseMove = (e: MouseEvent) => {
      const prev = dragRef.current
      if (!prev) return
      const next = { ...prev, currentX: e.clientX }
      dragRef.current = next
      setDraggingBar(next)
    }
    const handleMouseUp = () => {
      const prev = dragRef.current
      if (!prev) return
      dragRef.current = null
      setDraggingBar(null)
      const dayDelta = Math.round((prev.currentX - prev.startX) / dayPxRef.current)
      if (dayDelta === 0 || !prev.originalStart || !prev.originalEnd) return
      const item = itemByIdRef.current.get(prev.itemId)
      if (!item) return
      setImpactDialogState({
        item,
        originalStart: prev.originalStart,
        originalEnd: prev.originalEnd,
        proposedStart: addDaysToIso(prev.originalStart, dayDelta),
        proposedEnd: addDaysToIso(prev.originalEnd, dayDelta),
        updatedAt: prev.updatedAt,
      })
    }
    window.addEventListener('mousemove', handleMouseMove)
    window.addEventListener('mouseup', handleMouseUp)
    return () => {
      window.removeEventListener('mousemove', handleMouseMove)
      window.removeEventListener('mouseup', handleMouseUp)
    }
  }, [])

  const handleConfirmImpact = async () => {
    if (!impactDialogState) return
    setIsSavingImpact(true)
    try {
      const { item, proposedStart, proposedEnd, updatedAt } = impactDialogState
      const res = await bulkUpdateWbsItems(projectId, [item.id], {
        plannedStart: { mode: 'set', value: proposedStart },
        plannedEnd: { mode: 'set', value: proposedEnd },
      }, [{ id: item.id, updatedAt }])
      if (res.ok) {
        setImpactDialogState(null)
        router.refresh()
      } else {
        setToast({ kind: 'err', msg: res.failed[0]?.message || res.error || t('wbs.scheduleSaveFail') })
      }
    } finally {
      setIsSavingImpact(false)
    }
  }
  const rowIndex = useMemo(() => new Map(flatRows.map((item, index) => [item.id, index])), [flatRows])

  /* ── 키보드 이동(개정 §5.9.2) — 보이는 행·열만 모델에 넣는다(접힘·완료 숨김·검색·열 숨김이 그대로 반영된다).
     검색 중에는 접힘이 화면에 반영되지 않으므로(전부 펼쳐 보인다) 접기·펴기 키를 끈다. 포커스 좌표는 훅의 ref 에 있다 — 상태가 아니다. */
  const parentById = useMemo(() => new Map(allFlatItems.map(n => [n.id, n.parentId])), [allFlatItems])
  const gridNav = useMemo(
    () => gridModel(
      flatRows.map(n => ({ id: n.id, parentId: n.parentId, expandable: n.children.length > 0, expanded: !effCollapsed.has(n.id) })),
      visibleCols.map(c => c.key),
      'name',
    ),
    [flatRows, visibleCols, effCollapsed],
  )
  const grid = useWbsGridNav({ model: gridNav, parentOf: id => parentById.get(id), scrollerRef: timelineScrollRef })
  const { setActive: setActiveCell, focusCell } = grid
  // 딥링크 도착 행(위 flash 효과가 행에 포커스를 준다) — 탭 정지도 그 행으로 옮겨, 표를 나갔다 들어와도 그 행에서 이어 간다
  useEffect(() => {
    if (flashId) setActiveCell({ rowId: flashId, col: 'name' })
  }, [flashId, setActiveCell])
  // 편집기가 닫힌 뒤 포커스가 갈 칸 — Enter 는 아래, Tab 은 옆, Esc 는 제자리. 편집기가 DOM 에서 빠진 다음(레이아웃 효과)에 옮긴다
  const pendingFocusRef = useRef<GridCoord | null>(null)


  // 레벨 N 펼치기(MS Project 개요 수준) — 종전 전체 접기/펼치기의 일반화.
  // 레벨 1 = 루트만(종전 전체 접기), 최대 레벨 = 전부 펼침(종전 전체 펼치기).
  // "레벨 N까지 표시" = depth ≥ N-1 인 부모를 전부 접는다. 화면 밖(이미 숨은) 깊은 부모도
  // 접어 두므로 이후 개별 펼침 때 깊은 층이 한꺼번에 쏟아지지 않는다.
  const deepestLevel = useMemo(
    () => allFlatItems.reduce((max, n) => Math.max(max, (depthMap.get(n.id) ?? 0) + 1), 1),
    [allFlatItems, depthMap],
  )
  const expandToLevel = (lvl: number) => {
    setForcedOpen(s => (s.size ? new Set() : s)) // 레벨 조작은 임시 펼침도 함께 정리
    setHideExempt(s => (s.size ? new Set() : s)) // 레벨 조작은 숨김 임시 노출도 함께 정리
    // focus 임시 펼침만 걷어내는 경우 목표 집합이 저장 상태와 같을 수 있다 — 그때는 참조를
    // 유지해 내용이 같은 값의 불필요한 계정 저장을 막는다(저장 가드는 참조 비교).
    setCollapsed(s => {
      const target = new Set<string>()
      if (lvl < deepestLevel) {
        allFlatItems.forEach(n => {
          if (n.children.length > 0 && (depthMap.get(n.id) ?? 0) >= lvl - 1) target.add(n.id)
        })
      }
      if (target.size === s.size && [...target].every(id => s.has(id))) return s
      return target
    })
  }

  // 선택된 행(상세 패널). items가 갱신돼도 id로 다시 찾아 최신값 표시 —
  // itemById(전체 펼침 flatten 색인)가 모든 노드를 담고 있어 트리 재귀 탐색이 불필요하다.
  const selectedItem = selectedId ? itemById.get(selectedId) ?? null : null
  const selectRow = useCallback((id: string) => { setSelectedId(id); aiRail?.open('inspector') }, [aiRail])
  const showDetail = !!selectedItem && (!aiRail || aiRail.occupant === 'inspector')
  /* 오버레이로 뜬 상세 패널(좁은 화면)은 화면 전체를 덮는 막이 바깥 누름을 받아 닫는다 — 그래서 다른 행의 이름을 눌러도 패널이
     닫히기만 하고 한 번 더 눌러야 했다(BUG-15). 막 아래에서 눌린 자리가 다른 행의 이름이면 닫지 않고 그 행으로 바꾼다.
     눌린 자리는 누름(capture)에서 잠깐만 적어 둔다 — Esc·닫기 버튼으로 닫을 때 옛 좌표로 행을 바꾸지 않게 다음 틱에 지운다. */
  const outsidePressRef = useRef<{ x: number; y: number } | null>(null)
  useEffect(() => {
    if (!showDetail) return
    const onDown = (e: MouseEvent) => {
      outsidePressRef.current = { x: e.clientX, y: e.clientY }
      setTimeout(() => { outsidePressRef.current = null }, 0)
    }
    document.addEventListener('mousedown', onDown, true)
    document.addEventListener('click', onDown, true)
    return () => { document.removeEventListener('mousedown', onDown, true); document.removeEventListener('click', onDown, true) }
  }, [showDetail])
  const closeDetail = () => {
    const at = outsidePressRef.current
    outsidePressRef.current = null
    if (at && typeof document.elementsFromPoint === 'function') {
      // 패널 안(닫기 버튼 등)에서 누른 것이면 맨 위 요소가 패널이다 — 그때는 아래를 뒤지지 않는다
      const stack = document.elementsFromPoint(at.x, at.y)
      const inPanel = stack[0]?.closest('[data-rail="inspector"], [data-wbs-detail-panel]') != null
      const hit = inPanel ? null : stack.map(el => el.closest<HTMLElement>('[data-wbs-open-detail]')).find(Boolean)
      const id = hit?.dataset.wbsOpenDetail
      if (id && rootRef.current?.contains(hit!) && nextDetailSelection(selectedId, id) !== null) { selectRow(id); return }
    }
    setSelectedId(null); aiRail?.close('inspector')
  }
  /** 행 이름 누름 — 열려 있는 그 행이면 닫고, 아니면 그 행으로(전환 포함) */
  const toggleDetail = (id: string) => {
    if (showDetail && nextDetailSelection(selectedId, id) === null) { setSelectedId(null); aiRail?.close('inspector') }
    else selectRow(id)
  }

  // 상세 패널의 선행·후속 항목 클릭 — 대상이 접힌 구간이나 완료 숨김 뒤에 있어도
  // 조상 경로를 임시로 펼쳐 표에서 같이 보이게 한 뒤 선택을 옮긴다(focus 딥링크와 같은 계열).
  const selectLinkedItem = useCallback((id: string) => {
    const path = ancestorPath(items, id)
    if (path?.length) setForcedOpen(prev => new Set([...prev, ...path]))
    if (path && hideDone && (hideDoneResult.hiddenIds.has(id) || path.some(p => hideDoneResult.hiddenIds.has(p)))) {
      setHideExempt(prev => new Set([...prev, ...path, id]))
    }
    selectRow(id)
  }, [hideDone, hideDoneResult, items, selectRow])

  /* ── 날짜 스케일 ── */
  const allDates = items.flatMap(function dates(n): string[] {
    return [n.plannedStart, n.plannedEnd, ...n.children.flatMap(dates)].filter(Boolean) as string[]
  })
  dependencySchedule.byId.forEach(schedule => {
    allDates.push(schedule.forecastStart, schedule.forecastEnd)
  })
  // WBS 진입 시 기준일 선을 항상 보여 줄 수 있도록 일정 범위 밖이어도 날짜 축에 포함한다.
  // 프로젝트 기간도 축에 든다(BUG-14) — 작업이 기간 밖에 있어도, 기간 안에 작업이 없어도 둘 다 보이게: min(프로젝트 시작, 가장 이른 날) ~ max(프로젝트 종료, 가장 늦은 날)
  const { start: rangeStart, end: rangeEnd } = ganttAxisRange([...allDates, today], startDate, endDate, today)!
  // 축 여백 — 계획 최댓값에서 축이 뚝 끊기면 마지막 주의 마일스톤 라벨이 잘리고 "끊긴
  // 느낌"이 든다(2026-08-21 피드백). 끝은 마지막 날이 속한 주의 다음 주 끝까지 덧대되(주 끝 = 그 프로젝트 규칙의 다음 키
  // 기간의 마지막 날, SP5 §4.4), 시작주는 시작날짜 그대로 시작한다(같은 날 후속 피드백 — 앞쪽 여백은 두지 않는다).
  const start = new Date(rangeStart + 'T00:00:00Z')
  const nextKey = nextWeekKey(cal.weekStart, weekKeyOf(cal.weekStart, rangeEnd))
  const end = new Date(weekPeriodOf(cal.weekStart, nextKey).endExclusive + 'T00:00:00Z')
  end.setUTCDate(end.getUTCDate() - 1)
  const days: string[] = []
  for (let d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) days.push(iso(d))
  const holSet = cal.offDates                    // 휴무 예외 띠 — 특정일 근무 날은 isWorkingDay 가 근무로 본다
  const xOf = (date: string) =>
    ((new Date(date + 'T00:00:00Z').getTime() - start.getTime()) / 86400000) * dayPx
  const isOffDow = (d: string) => !cal.workingDays.has(isoDowOf(d))
  const ganttW = days.length * dayPx

  const months: { ym: string; label: string; left: number; width: number }[] = []
  days.forEach((d, i) => {
    const ym = d.slice(0, 7)
    const last = months[months.length - 1]
    if (last && last.ym === ym) {
      last.width += dayPx
    } else {
      months.push({ ym, label: t(`wbs.month${Number(d.slice(5, 7))}` as DictKey), left: i * dayPx, width: dayPx })
    }
  })
  // 주 머리는 프로젝트의 주 시작 설정이 정한 주로 끊는다(BUG-16) — 주간보고와 같은 주 경계다. 축이 주 중간에서 시작하면 첫 칸이 짧다
  const weeks = ganttWeekSpans(days, cal.weekStart).map(w => ({ label: w.label, sub: w.sub, left: w.startIndex * dayPx, width: w.length * dayPx }))
  // axisDates 가 today 를 항상 포함하므로 rangeStart ≤ today ≤ rangeEnd 가 구조적으로 보장된다
  // — 범위 밖 분기(null)는 성립할 수 없어 두지 않는다.
  const todayX = xOf(today) + dayPx / 2
  const rowsH = flatRows.length * ROW_H

  // 첫 페인트 전에 기준일을 sticky 열 오른쪽의 실제 가시 영역 중앙에 배치한다.
  // 직접 scrollLeft를 지정해 사용자가 보는 애니메이션이나 뒤늦은 가로 이동을 만들지 않는다.
  // 상자 폭을 잰 뒤(regionW > 0)에 맞춘다 — 재기 전 폭으로 맞추면 동결 예산이 작업명 열을 줄인 만큼 기준일이 가운데서 밀린다.
  useLayoutEffect(() => {
    const viewKey = `${projectId}:${timelineFocus ? 'timeline' : planningColsHidden ? 'sheet-hidden' : 'sheet-expanded'}:${outlineVisible ? 'outline' : 'no-outline'}`
    if (centeredViewRef.current === viewKey) return
    const el = timelineScrollRef.current
    if (!el || el.clientWidth <= 0 || regionW <= 0) return
    el.scrollLeft = centeredTimelineScrollLeft({
      timelineLeft: LEFT_W,
      dateX: todayX,
      frozenWidth: FROZEN_W,
      viewportWidth: el.clientWidth,
      scrollWidth: el.scrollWidth,
    })
    // 프로그래매틱 스크롤의 scroll 이벤트는 비동기라, 첫 페인트에 오버레이 clip 이 구식 값(0)으로
    // 남지 않게 변수를 즉시 동기화한다.
    el.style.setProperty('--wbs-scroll-x', `${el.scrollLeft}px`)
    centeredViewRef.current = viewKey
  }, [FROZEN_W, LEFT_W, outlineVisible, planningColsHidden, projectId, regionW, timelineFocus, todayX])

  /* ── 마일스톤 기준선 — 판정·정렬은 대시보드와 단일 출처(milestoneTimeline) ── */
  const milestoneMarkers = useMemo(
    () => groupGanttMilestones(milestoneTimeline(items, today, milestoneKeywords)),
    [items, today, milestoneKeywords],
  )

  /* ── 편집 (WbsSheet 이식) ── */
  const actor = useMemo(() => actorFromView(actorView, projectId), [actorView, projectId])
  const isAdmin = isProjectAdmin(actor, projectId)
  useEffect(() => {
    if (!isAdmin || readOnly) return
    const open = () => setAddPhase(p => p == null ? '' : p)
    window.addEventListener(WBS_ADD_PHASE_EVENT, open)
    return () => window.removeEventListener(WBS_ADD_PHASE_EVENT, open)
  }, [isAdmin, readOnly])
  const canEditW = canEditWeight(actor, projectId) && !readOnly
  const startEdit = (id: string, field: 'weight' | 'actual', current: string, original = current) => {
    setEdit({ id, field })
    setDraft(current)
    setEditOriginal(original)
    setInvalid(false)
    lastRejected.current = null
    editSessionStore.setSession(`wbs:${id}:${field}`, 'wbs_cell', `${id}:${field}`, 'editing')
  }
  // refocus: 키보드로 닫을 때 포커스가 갈 칸(Esc = 그 칸, 무변경 Enter·Tab = 다음 칸). 마우스·blur 로 닫을 때는 포커스를 가져오지 않는다
  const cancel = (refocus?: GridCoord | 'self') => {
    if (edit) {
      editSessionStore.removeSession(`wbs:${edit.id}:${edit.field}`)
      if (refocus) pendingFocusRef.current = refocus === 'self' ? { rowId: edit.id, col: EDIT_COL[edit.field] } : refocus
    }
    setEdit(null)
    setDraft('')
    setInvalid(false)
    lastRejected.current = null
  }
  // 검증은 서버 호출(busy) 전에 한다 — 실패하면 편집기와 초안을 그대로 두고 알린다(입력 보존).
  // 저장 실패(!ok)도 편집기를 유지한다. 충돌은 닫지 않고 비교(ConflictResolver)로 간다(개정 §5.8, Q05) — 내 입력을 지킨 채
  // 서버의 현재 값을 보이고, '내 값으로 저장'을 고르면 그 값을 기대값으로 한 번만 다시 쓴다. 편집 원본을 몰래 바꾸지 않는다.
  // rebase: 비교에서 '내 값으로 저장'을 고른 재저장 — 사용자가 본 서버 값(최신)을 기대값으로 쓴다.
  // move: 키보드 확정(Enter·Tab) 뒤 옮겨 갈 방향 — 저장이 반영돼 편집기가 닫힐 때만 옮긴다(검증 실패·충돌·거부는 편집기에 남는다)
  /* 숫자 칸은 들어갈 때 값 전체를 고른다(BUG-24) — 그대로 치면 옛 값을 덮는다('0' 뒤에 '150' 이 붙어 '0150' 이 되지 않는다).
     type=number 는 Ctrl+A 도 듣지 않아 지우기가 번거롭다. 거부된 값도 다시 통째로 골라 바로 고쳐 치게 한다. */
  const refocusEditor = () => { inputRef.current?.focus(); inputRef.current?.select() }
  const commit = async (via: 'enter' | 'blur', rebase?: { latest: number | null }, move?: 'down' | 'right' | 'left') => {
    if (!edit || busy) return
    // 비교가 떠 있는 동안의 blur(상자가 포커스를 가져간다)는 저장이 아니다
    if (cellConflictRef.current && !rebase) return
    const { id, field } = edit
    const sessionId = `wbs:${id}:${field}`
    const here: GridCoord = { rowId: id, col: EDIT_COL[field] }
    // 키보드로 닫히면 포커스를 표에 남긴다(다음 칸 또는 그 칸) — blur 로 닫히면 사용자가 이미 다른 곳을 눌렀다
    const after: GridCoord | undefined = via === 'enter' ? (move ? editMove(gridNav, here, move) : here) : undefined
    const reject = (msg: string) => {
      setInvalid(true)
      if (via === 'enter' || lastRejected.current !== draft) setToast({ kind: 'err', msg })
      lastRejected.current = draft
      if (via === 'enter') refocusEditor()
    }
    type SaveResult = { ok: boolean; error?: string; conflict?: boolean; latest?: number | null; code?: 'actual_locked' | 'approval_required' }
    let run: () => Promise<SaveResult>
    let mine: number | null
    let base: number | null
    // 값 CAS 의 같음 — 실적%는 null 을 0 으로 본다(서버 판정과 같다), 가중치는 null(균등)을 구분한다
    let sameValue: (a: number | null, b: number | null) => boolean
    let show: (v: number | null) => string
    if (field === 'actual') {
      if (draft.trim() === '') return reject(t('wbs.toastEmpty'))
      const pct = Number(draft)
      if (Number.isNaN(pct)) return reject(t('wbs.toastNumbersOnly'))
      if (actualPctViolation(pct)) return reject(t('wbs.toastRange'))
      const prevVal = rebase ? Number(rebase.latest ?? 0) : Number(editOriginal)
      mine = pct; base = prevVal
      sameValue = (a, b) => Number(a ?? 0) === Number(b ?? 0)
      show = v => `${Number(v ?? 0)}%`
      sheetUndoManager.pushPending({
        sessionId,
        targetId: id,
        field: 'actual',
        previousValue: prevVal,
        appliedValue: pct,
        revert: async ({ targetValue }) => {
          const revertRes = await updateActual(id, targetValue as number, pct)
          if (revertRes.ok) router.refresh()
          return revertRes
        },
      })
      run = () => updateActual(id, pct, prevVal)
    } else {
      // 입력은 % 기준, 저장·충돌 비교는 1기준 원본(editOriginal). 무변경 커밋은
      // %↔분수 왕복 반올림값이 재저장되지 않게 서버 호출 없이 닫는다.
      const origPct = editOriginal.trim() === '' ? '' : String(weightToPct(Number(editOriginal)))
      if (!rebase && draft.trim() === origPct) return cancel(after)
      const pv = draft.trim() === '' ? null : Number(draft)
      if (pv != null && weightViolation(pv)) return reject(t('wbs.toastWeightMin'))
      const prevVal = rebase ? rebase.latest : editOriginal.trim() === '' ? null : Number(editOriginal)
      const nextVal = pv == null ? null : weightPctToFraction(pv)
      mine = nextVal; base = prevVal
      sameValue = (a, b) => (a == null || b == null ? a == null && b == null : Number(a) === Number(b))
      show = v => (v == null ? '' : `${weightToPct(v)}%`)
      sheetUndoManager.pushPending({
        sessionId,
        targetId: id,
        field: 'weight',
        previousValue: prevVal,
        appliedValue: nextVal,
        revert: async ({ targetValue }) => {
          const revertRes = await updateWeight(id, targetValue as number | null, nextVal)
          if (revertRes.ok) router.refresh()
          return revertRes
        },
      })
      run = () => updateWeight(id, nextVal, prevVal)
    }
    const applied = () => {
      // D6-§8-undo: 서버 확인 뒤에만 되돌리기(Undo) 활성화
      sheetUndoManager.confirmActive(sessionId)
      // D6-§5-motion: 셀 저장 성공 토스트는 제거하고 조용한 헤더 SyncStatus로 흡수
      editSessionStore.setSession(sessionId, 'wbs_cell', `${id}:${field}`, 'saved')
      // 선행이 끝나지 않은 작업의 실적을 올렸다 — 막지는 않는다(화면에서 그은 의존성은 사람의 실적 입력을 막지 않는다 — 에이전트 착수만 claim 게이트가 막는다, 계약 v2.8). 저장됐다는 것과 함께 알리기만 한다(DF-005)
      if (field === 'actual' && Number(mine ?? 0) > Number(base ?? 0)) {
        const waiting = predecessorsWaiting(id)
        if (waiting > 0) setToast({ kind: 'warn', msg: t('wbs.toastPredecessorWaiting').replace('{n}', String(waiting)) })
      }
      router.refresh()
      if (after) pendingFocusRef.current = after
      setEdit(null)
      setDraft('')
      setInvalid(false)
      lastRejected.current = null
    }
    // 충돌 — 편집기와 초안을 둔 채 비교를 연다. 덮지도 버리지도 않는다
    const conflicted = (latest: number | null) => {
      sheetUndoManager.rejectPending(sessionId)
      editSessionStore.setSession(sessionId, 'wbs_cell', `${id}:${field}`, 'conflict', {
        error: { kind: 'conflict', message: `${t('wbs.toastConflict')} — ${t('wbs.toastYourValue')}: ${draft}` }
      })
      const next = {
        id, field, latest,
        target: itemById.get(id)?.name ?? '',
        label: field === 'actual' ? t('wbs.colActualPct') : t('wbs.colWeight'),
        mineText: show(mine), latestText: show(latest), baseText: show(base),
      }
      cellConflictRef.current = next
      setCellConflict(next)
    }
    setInvalid(false)
    setBusy(true)
    editSessionStore.setSession(sessionId, 'wbs_cell', `${id}:${field}`, 'saving')
    try {
      let res: SaveResult
      try {
        res = await run()
      } catch {
        // 응답 유실(§5.8.1 Saving → OutcomeUnknown, Q10) — 실패로 단정하지 않고, 다시 보내지도 않고, 서버 값을 읽어 가린다
        editSessionStore.setSession(sessionId, 'wbs_cell', `${id}:${field}`, 'outcome_unknown', {
          error: { kind: 'outcome_unknown', message: t('common.outcomeChecking') }
        })
        const snap = await getWbsCellSnapshot(id).catch(() => null)
        if (!snap?.ok) {
          sheetUndoManager.rejectPending(sessionId)
          editSessionStore.setSession(sessionId, 'wbs_cell', `${id}:${field}`, 'outcome_unknown', {
            error: { kind: 'outcome_unknown', message: t('common.outcomeUnknown') }
          })
          setToast({ kind: 'err', msg: t('common.outcomeUnknown') })
          return
        }
        const latest = field === 'actual' ? snap.actualPct : snap.weight
        const outcome = classifyCasOutcome({ mine, base, latest }, sameValue)
        if (outcome === 'applied') return applied()
        if (outcome === 'conflict') return conflicted(latest)
        sheetUndoManager.rejectPending(sessionId)
        editSessionStore.setSession(sessionId, 'wbs_cell', `${id}:${field}`, 'failed', {
          error: { kind: 'not_applied', message: t('common.outcomeNotApplied') }
        })
        setToast({ kind: 'err', msg: t('common.outcomeNotApplied') })
        if (via === 'enter') refocusEditor()
        return
      }
      if (res.ok) {
        applied()
      } else if (res.conflict && res.latest !== undefined) {
        // 서버 값이 이미 내 값이다 = 앞선 내 저장이 반영돼 있었다(응답만 잃었다) — 충돌이 아니다
        if (sameValue(res.latest, mine)) applied()
        else conflicted(res.latest)
      } else if (res.conflict) {
        // 서버가 현재 값을 주지 못한 충돌 — 비교할 것이 없어 알리고 새로 읽는다. 닫히는 입력은 안내에 남긴다
        sheetUndoManager.rejectPending(sessionId)
        editSessionStore.setSession(sessionId, 'wbs_cell', `${id}:${field}`, 'conflict', {
          error: { kind: 'conflict', message: `${t('wbs.toastConflict')} — ${t('wbs.toastYourValue')}: ${draft}` }
        })
        setToast({ kind: 'err', msg: `${t('wbs.toastConflict')} — ${t('wbs.toastYourValue')}: ${draft}` })
        router.refresh()
        if (via === 'enter') pendingFocusRef.current = here
        setEdit(null)
        setDraft('')
        setInvalid(false)
        lastRejected.current = null
      } else {
        sheetUndoManager.rejectPending(sessionId)
        // 잠금 거부는 사유 코드로, 나머지는 액션 문구를 사전 키로 바꿔 고른다(SP4 D21) — 액션 문구를 그대로 싣지 않는다.
        const errMsg = res.code === 'actual_locked' ? t('wbs.actualLocked') : res.code === 'approval_required' ? t('wbs.err.approvalRequired') : wbsToastText(t, res.error, 'wbs.toastSaveFail')
        editSessionStore.setSession(sessionId, 'wbs_cell', `${id}:${field}`, 'failed', {
          error: { kind: 'server_reject', message: errMsg }
        })
        setToast({ kind: 'err', msg: errMsg })
        if (via === 'enter') refocusEditor()
      }
    } finally {
      setBusy(false)
    }
  }
  // 비교의 세 선택(개정 §5.8.1 Conflict) — 내 값으로 저장(본 서버 값을 기대값으로 한 번) · 서버 값 받기(쓰지 않는다) · 계속 편집(입력 유지)
  const closeCellConflict = () => { cellConflictRef.current = null; setCellConflict(null) }
  const keepMineCell = () => {
    const c = cellConflictRef.current
    if (!c) return
    closeCellConflict()
    void commit('enter', { latest: c.latest })
  }
  const takeLatestCell = () => {
    closeCellConflict()
    cancel('self')
    router.refresh()
  }
  const continueCellEdit = () => {
    const c = cellConflictRef.current
    closeCellConflict()
    // 저장 전 초안으로 돌아간다 — 기준은 그대로라 다시 저장하면 다시 비교한다
    if (c) editSessionStore.setSession(`wbs:${c.id}:${c.field}`, 'wbs_cell', `${c.id}:${c.field}`, 'editing')
    inputRef.current?.focus()
  }

  // 편집기가 닫혔으면 맡아 둔 칸으로 포커스를 돌려준다 — 닫힌 입력과 함께 포커스가 문서로 떨어지지 않게
  useLayoutEffect(() => {
    if (edit) return
    const to = pendingFocusRef.current
    pendingFocusRef.current = null
    if (to) focusCell(to)
  }, [edit, focusCell])

  // WBS Undo 단축키 (Ctrl+Z / Cmd+Z)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        // 셀 인라인 입력 중이 아닐 때만 WBS 되돌리기 실행
        if (!edit && sheetUndoManager.canUndo()) {
          e.preventDefault()
          void sheetUndoManager.undo()
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [edit])
  async function submitAddPhase() {
    if (!addPhase?.trim() || addBusy) return
    setAddBusy(true)
    const name = addPhase.trim()
    // 같은 이름은 막지 않는다(WBS 에서는 흔하다) — 다만 같은 자리에 같은 이름이 이미 있으면 실수일 수 있어 추가 뒤에 알린다(2026-10-12 UAT WBS-07)
    const sameName = items.some(i => i.name.trim() === name)
    const res = await addWbsItem(projectId, null, name)
    setAddBusy(false)
    if (res.ok) {
      setAddPhase(null)
      setToast(sameName
        ? { kind: 'warn', msg: t('wbs.toastPhaseAddedSameName').replace('{level}', topLevelLabel) }
        : { kind: 'ok', msg: t('wbs.toastPhaseAdded').replace('{level}', topLevelLabel) })
      router.refresh()
    }
    else setToast({ kind: 'err', msg: wbsToastText(t, res.error, 'wbs.toastAddFail') })
  }

  const editInput = (current: string, field: 'weight' | 'actual') => (
    <input
      ref={inputRef}
      autoFocus
      type="number"
      // 판정은 commit 이 한다(범위 밖이면 토스트) — 여기는 스핀 버튼·모바일 자판이 범위를 알게 하는 보강이다
      min={0} max={field === 'actual' ? 100 : undefined} step="any"
      value={draft}
      // 들어올 때마다 전체 선택(BUG-24) — autoFocus 의 첫 포커스와, 거부 뒤 다시 누른 포커스 둘 다
      onFocus={e => e.currentTarget.select()}
      // disabled 는 포커스를 빼앗아 저장 실패 뒤 이어 고칠 수 없게 한다 — 읽기 전용으로만 잠근다.
      readOnly={busy}
      aria-busy={busy}
      aria-invalid={invalid || undefined}
      aria-label={field === 'weight' ? t('wbs.ariaEditWeight') : t('wbs.ariaEditActual')}
      onChange={e => {
        setDraft(e.target.value)
        setInvalid(false)
      }}
      onBlur={() => void commit('blur')}
      onKeyDown={e => {
        // Enter = 확정 후 아래 칸, Tab/Shift+Tab = 확정 후 오른쪽/왼쪽 칸, Esc = 취소하고 그 칸으로(개정 §5.9.2 편집 모드). 방향키는 입력의 것이다
        if (e.key === 'Enter') void commit('enter', undefined, 'down')
        else if (e.key === 'Tab') { e.preventDefault(); void commit('enter', undefined, e.shiftKey ? 'left' : 'right') }
        else if (e.key === 'Escape') cancel('self')
      }}
      placeholder={current}
      className="h-6 w-full rounded border border-action bg-surface px-1 text-right tabular-nums text-fg outline-none focus:ring-2 focus:ring-border-focus"
      style={{ fontSize: 'var(--wbs-cell-font, 12px)' }}
    />
  )

  /* ── 표 키보드(탐색 모드) — 표 래퍼 하나에서 받는다. 이동은 DOM 포커스만 옮기고 상태를 건드리지 않는다 ── */
  const canSelectRows = isAdmin && !readOnly
  /* 행 범위 선택(Shift+↑↓·Shift+Space) — 선택 자체는 체크박스·대량 작업 바와 같은 bulkSelection 하나다. 범위의 기준만 ref 에 둔다
     (기준이 바뀐다고 다시 그릴 것은 없다). 셀 범위(개정 §5.9.2 의 직사각형 선택)는 다른 상태다 — 아래 cellRange(useWbsCellRange):
     식별 열(번호·개요·작업명)의 Shift+↑↓ 는 여기 행 범위, 그 밖의 열의 Shift+방향키는 셀 범위다. */
  const rangeAnchorRef = useRef<RowRangeAnchor | null>(null)
  /** 한 행의 선택을 뒤집거나(checked 생략) 정한다 — 그 행이 다음 범위의 기준이 된다 */
  const setRowSelected = (id: string, checked?: boolean) => {
    const next = new Set(bulkSelection)
    if (checked ?? !next.has(id)) next.add(id)
    else next.delete(id)
    rangeAnchorRef.current = { rowId: id, base: next, head: id }
    setBulkSelection(next)
  }
  const clearRowSelection = () => { rangeAnchorRef.current = null; setBulkSelection(new Set()) }
  const selectAllRows = () => { rangeAnchorRef.current = null; setBulkSelection(new Set(flatRows.map(row => row.id))) }
  const bulkSelectedCount = canSelectRows ? flatRows.reduce((sum, row) => sum + (bulkSelection.has(row.id) ? 1 : 0), 0) : 0
  // 선택 수의 낭독 — 대량 작업 바는 0개일 때 사라져 라이브 영역이 될 수 없다. 늘 있는 숨은 영역에 글자만 바꿔 쓴다(다시 그리지 않는다)
  const selectionLiveRef = useRef<HTMLParagraphElement | null>(null)
  const announcedCountRef = useRef(0)
  useEffect(() => {
    const el = selectionLiveRef.current
    if (!el || announcedCountRef.current === bulkSelectedCount) return
    announcedCountRef.current = bulkSelectedCount
    el.textContent = bulkSelectedCount > 0 ? `${bulkSelectedCount}${t('wbs.bulk.selectedSuffix')}` : t('wbs.bulk.clearedLive')
  }, [bulkSelectedCount, t])
  /** 그 칸의 편집 진입 — 편집할 수 있는 칸·권한일 때만. seed 가 있으면(숫자 키) 그 글자로 초안을 시작한다. 들어갔으면 true */
  const enterCellEdit = (at: GridCoord, seed?: string): boolean => {
    const n = itemById.get(at.rowId)
    if (!n) return false
    if (at.col === 'weight' && canEditW) {
      const original = n.weight == null ? '' : String(n.weight)
      startEdit(n.id, 'weight', seed ?? (n.weight == null ? '' : String(weightToPct(n.weight))), original)
      return true
    }
    if (at.col === 'pactual' && canEditActual(n, actor, projectId) && !readOnly) {
      startEdit(n.id, 'actual', seed ?? String(n.rolledActualPct), String(n.rolledActualPct))
      return true
    }
    return false
  }
  /* ── 셀 범위(직사각형) 선택·복사·붙여넣기·지우기 — 범위는 훅의 ref 와 DOM 속성에 있다(상태가 아니다). 여기서는 재료만 넘긴다:
     칸의 글자(복사), 칸을 쓸 수 있는지(지금 인라인 편집·대량 작업·상세 패널이 쓰는 판정 그대로), 저장에 필요한 범위 정보 ── */
  const rangeItemOf = (id: string): RangeItem | undefined => {
    const n = itemById.get(id)
    if (!n) return undefined
    // 사용자 정의 필드 칸과 같은 읽기 — 손상된 저장값은 null(그 행의 필드는 복사도 쓰기도 하지 않는다)
    const parsed = parseCustomValues(n.custom ?? {})
    return { ...n, custom: parsed.ok ? parsed.value : null }
  }
  const rangeLabels: CopyLabels<RangeItem> = {
    rowNo: n => String((rowIndex.get(n.id) ?? 0) + 1),
    outline: n => outlineNumbers.get(n.id) ?? '',
    owners: n => (itemById.get(n.id)?.owners ?? []).map(o => teamLabelOf(o.team)).join(', '),
    assignee: n => { const m = itemById.get(n.id)?.assigneeMemberId; return !m ? '' : memberNameById.get(m) ?? t('wbs.unknownActor') },
    status: n => { const st = itemById.get(n.id)?.status; return st ? t(`status.${st}` as DictKey) : '' },
    stage: n => itemById.get(n.id)?.stage?.toUpperCase() ?? '',   // 칩에 찍히는 글자(코드 두 자)
    fieldDef: key => customListDefs.find(d => d.key === key),
    bool: { yes: customFormat.yes, no: customFormat.no },
  }
  const rangeColLabel = (col: string): string => {
    const keys: Record<string, DictKey> = {
      outline: 'wbs.colOutline', name: 'wbs.colName', owners: 'wbs.colOwners', assignee: 'wbs.colAssignee', status: 'wbs.colStatus', stage: 'wbs.colStage',
      deliverable: 'wbs.colDeliverable', pstart: 'wbs.colPlannedStart', pend: 'wbs.colPlannedEnd', weight: 'wbs.colWeight', pplan: 'wbs.colPlannedPct',
      pactual: 'wbs.colActualPct', achieve: 'wbs.colAchievement',
    }
    if (col.startsWith('cf:')) return customListDefs.find(d => d.key === col.slice(3))?.label ?? col
    return keys[col] ? t(keys[col]) : '#'
  }
  const cellRange = useWbsCellRange({
    grid,
    model: gridNav,
    readOnly,
    // 행을 고르는 화면은 React 가 aria-multiselectable 을 그린다 — 그 밖(조회 전용)은 범위가 있는 동안만 훅이 붙인다
    ownsMultiselectable: !canSelectRows,
    itemOf: rangeItemOf,
    textOf: (rowId, col) => { const n = rangeItemOf(rowId); return n ? cellCopyText(n, col, rangeLabels) : '' },
    perms: {
      weight: canEditW,
      dates: isAdmin && !readOnly,
      actual: id => { const n = itemById.get(id); return !!n && !readOnly && canEditActual(n, actor, projectId) },
      deliverable: id => { const n = itemById.get(id); return !!n && !readOnly && canEditDeliverable(n, actor, projectId) },
      custom: id => { const n = itemById.get(id); return !!n && !readOnly && (isAdmin || canEditDeliverable(n, actor, projectId)) },
      customDefs: fieldScope?.defs ?? [],
      cellField: cellEditableField,
      canAdminFields: fieldScope?.canAdmin === true,
      bool: { yes: customFormat.yes, no: customFormat.no },
    },
    write: { projectId, admin: isAdmin, customDefs: fieldScope?.defs ?? [], canAdminFields: fieldScope?.canAdmin === true },
    t,
    notify: (kind, msg) => setToast({ kind, msg }),
    refresh: () => router.refresh(),
  })
  const onGridKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    // 한글 조합 중의 키는 조합의 것이다(개정 §5.8.4, Q04)
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    const target = e.target as HTMLElement
    // 편집기 안의 키는 편집기가 처리한다(방향키 = 커서). 체크박스는 편집기가 아니다 — 거기서도 방향키로 옮겨 갈 수 있다
    if (target.closest('input:not([type="checkbox"]),select,textarea,[contenteditable="true"]')) return
    const at = grid.coordOf(target)
    if (!at) return
    // 셀 범위의 키(데이터 열의 Shift+방향키·범위가 있을 때의 Esc·Delete) — 행 범위·행 선택 해제보다 먼저 본다
    if (cellRange.handleKey(e, at)) return
    const sc = timelineScrollRef.current
    const pageRows = sc ? Math.floor(sc.clientHeight / ROW_H) - 2 : 10
    const action = gridKeyAction(gridNav, at, e.key, { ctrl: e.ctrlKey || e.metaKey, alt: e.altKey, shift: e.shiftKey }, pageRows)
    if (action?.kind === 'range') {
      // 행을 고를 수 없는 화면(조회 전용)에서는 가로채지 않는다 — 종전처럼 아무 일도 없다
      if (!canSelectRows) return
      e.preventDefault()
      const r = shiftRowRange(gridNav, bulkSelection, rangeAnchorRef.current, at.rowId, action.to.rowId)
      rangeAnchorRef.current = r.anchor
      setBulkSelection(r.selection)
      focusCell(action.to)
      return
    }
    if (action) {
      e.preventDefault()
      if (action.kind === 'toggle') toggle(action.rowId)
      else focusCell(action.to)
      return
    }
    if (canSelectRows && !e.altKey) {
      // Ctrl/⌘+A = 보이는 행 전체(대량 작업 바의 '전체 선택'과 같다). 편집기 안의 키는 위에서 이미 돌려보냈다 — 입력의 전체 선택은 그대로다
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && (e.key === 'a' || e.key === 'A')) {
        e.preventDefault()
        selectAllRows()
        return
      }
      // Esc = 선택 해제. 고른 행이 있을 때만 먹는다 — 없으면 전체 화면·돋보기의 Esc(document 리스너)로 넘어간다
      if (e.key === 'Escape' && !e.ctrlKey && !e.metaKey && !e.shiftKey && bulkSelectedCount > 0) {
        e.preventDefault()
        e.stopPropagation()
        clearRowSelection()
        return
      }
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return
    // 칸 안의 버튼·체크박스에 포커스가 있으면 Enter·Space 는 그 컨트롤의 것이다(마우스로 누른 뒤)
    const onControl = target.closest('button,a,input') !== null
    // 사용자 정의 필드 칸은 편집 진입을 스스로 처리한다(WbsCustomFieldCell — Enter·F2·Space). 고칠 수 없는 칸의 Space 가 표를 스크롤하지 않게만 막는다
    if (at.col.startsWith('cf:')) {
      if (e.key === ' ' && !onControl) e.preventDefault()
      return
    }
    if (e.key === 'Enter' || e.key === 'F2') {
      if (onControl && e.key === 'Enter') return
      if (enterCellEdit(at)) e.preventDefault()
      else if (e.key === 'Enter' && at.col === 'name') {
        // 작업명은 셀에서 고치지 않는다 — 이름 버튼과 같은 동작(상세 패널)
        e.preventDefault()
        lens.clear()
        selectRow(at.rowId)
      }
      return
    }
    if (e.key === ' ') {
      if (onControl) return
      e.preventDefault()   // 표가 스크롤되지 않게
      // Shift+Space = 기준 행(마지막으로 뒤집은 행·범위의 시작)부터 이 행까지. 어느 열에서든 — 편집에 들어가지 않는다
      if (e.shiftKey) {
        if (!canSelectRows) return
        const r = extendRowRange(gridNav, bulkSelection, rangeAnchorRef.current, at.rowId, at.rowId)
        rangeAnchorRef.current = r.anchor
        setBulkSelection(r.selection)
        return
      }
      if (enterCellEdit(at)) return
      // 식별 열(번호·개요 번호·작업명)에서는 행 선택 — 체크박스와 같은 상태다
      if (canSelectRows && (at.col === 'no' || at.col === 'outline' || at.col === 'name')) setRowSelected(at.rowId)
      return
    }
    // 숫자 키로 바로 편집 — 그 숫자가 초안의 첫 글자가 된다(가중치·실적%)
    if (!onControl && !e.shiftKey && /^[0-9]$/.test(e.key) && enterCellEdit(at, e.key)) e.preventDefault()
  }
  /** 본문 셀 공통 속성 — 탭 정지는 표 전체에서 한 칸뿐이다(roving). 여기서는 늘 -1 이고 현재 칸의 0 은 useWbsGridNav 가 DOM 에 쓴다 */
  const gridCell = (key: string) => ({
    role: 'gridcell' as const,
    'aria-colindex': (gridNav.colIndex.get(key) ?? 0) + 1,
    tabIndex: -1,
    [WBS_CELL_ATTR]: '',
  })

  /* ── 셀 helpers ── */
  const headBase =
    'box-border flex h-[var(--wbs-head-h)] min-w-0 shrink-0 items-center overflow-hidden whitespace-nowrap bg-surface-subtle px-2 font-semibold text-fg-secondary border-b border-border-input'
  /* 셀 범위 표시(data-wbs-range — useWbsCellRange 가 DOM 에 쓴다): 칸 배경 위에 안쪽 그림자로 엷은 강조색을 덮는다. 배경 유틸(줄무늬·hover·플래시)과
     같은 속성을 다투지 않아 어느 배경 위에서도 같은 농도로 보이고, 포커스 링(outline)은 그 위에 그대로 그려진다. 범위는 동결 열 밖의 칸뿐이라
     sticky 열과 겹치지 않는다(가로로 밀리면 동결 열 아래로 들어가는 것은 다른 칸과 같다 — 끝 칸은 포커스 이동이 보이는 자리로 끌어온다) */
  const cellBase = 'box-border flex h-full shrink-0 items-center border-b border-border px-2 data-[wbs-range]:shadow-[inset_0_0_0_999px_color-mix(in_srgb,var(--color-action)_16%,transparent)]'

  const headCell = (
    col: Col,
    label: string,
    align = 'justify-start',
    extra = '',
    sub?: { text: string; title: string; warn?: boolean },
    /** 라벨 아래 두 번째 줄에 얹는 컨트롤(§항목2 — 레벨 펼침 버튼을 작업명 헤더 셀 안으로). sub 와 함께 오면 sub 아래 줄(가중치 미지정 N개 — SP4 D20) */
    actions?: React.ReactNode,
  ) => {
    const frozen = col.frozen
    const isName = col.key === 'name'
    const subAlign = align === 'justify-end' ? 'items-end' : align === 'justify-center' ? 'items-center' : 'items-start'
    return (
      <div
        key={col.key}
        role="columnheader"
        aria-colindex={(gridNav.colIndex.get(col.key) ?? 0) + 1}
        data-wbs-col={col.key}
        data-wbs-col-kind="header"
        className={`${headBase} ${align} ${isName ? 'freeze-edge relative' : 'border-r border-border-input'} ${extra}`}
        style={{
          width: col.w,
          fontSize: 'var(--wbs-head-font, 12px)',
          ...(frozen ? { position: 'sticky', left: col.sk, zIndex: 50 } : {}),
        }}
        title={sub ? `${label} — ${sub.title}` : label}
      >
        {actions && !sub ? (
          <div className="flex h-full min-w-0 flex-1 flex-col justify-center gap-0.5 overflow-hidden">
            <span className="truncate">{label}</span>
            {actions}
          </div>
        ) : sub ? (
          <span className={`flex min-w-0 flex-col gap-0.5 leading-none ${subAlign}`}>
            <span className="truncate">{label}</span>
            <span
              data-wbs-head-sub={col.key}
              className={`truncate font-semibold normal-case tabular-nums tracking-normal ${
                sub.warn ? 'text-danger' : 'text-fg-muted'
              }`}
            >
              {sub.text}
            </span>
            {actions}
          </span>
        ) : (
          label
        )}
        {/* 작업명 폭 드래그 핸들(§항목3) — hover 등 상태 변형을 건 display 전환 유틸은 이 리포의
            unlayered 반응형 안전망에 져서 안 먹는다(CLAUDE.md, tests/css/breakpoint-safety-net).
            그래서 항상 렌더해 두고 배경색만 hover 로 바꾼다 — RowDetailPanel 패널 폭 핸들(305-309)과
            같은 패턴. */}
        {isName && (
          <div
            data-wbs-name-col-resize
            role="separator"
            aria-orientation="vertical"
            aria-label={t('wbs.nameColResizeTitle')}
            title={t('wbs.nameColResizeTitle')}
            onPointerDown={startNameColResize}
            // touch-none: 손가락으로 끌어도 브라우저가 표 가로 스크롤로 가로채지 않게 한다(2026-12-17 반응형 점검)
            className="absolute right-0 top-0 z-10 h-full w-1.5 cursor-col-resize touch-none bg-transparent transition-colors hover:bg-action/40 active:bg-action/60"
          />
        )}
      </div>
    )
  }

  return (
    <StageLabelsProvider labels={stageLabels}>
    <div
      ref={rootRef}
      data-wbs-gantt-sheet
      data-wbs-font-scale={fontScale.scale}
      className={
        fullscreen
          ? // 층은 --z-fullscreen(120) — AI 버튼·패널은 --z-rail(90)로 내려가 그 아래다(z 대응표 §1). 우측 레일은 아래 레일 자리로 포털된다(D56)
            'fixed inset-0 z-(--z-fullscreen) flex min-h-0 overflow-hidden bg-canvas'
          : 'relative flex h-full min-h-[260px] w-full min-w-0 max-w-full flex-col'
      }
      role={fullscreen ? 'dialog' : undefined}
      aria-modal={fullscreen || undefined}
      aria-label={fullscreen ? t('wbs.ariaFullscreen') : undefined}
      data-wbs-fullscreen={fullscreen ? 'open' : undefined}
      data-wbs-view={defaultView}
      style={
        {
          '--wbs-row-h': `${ROW_H}px`,
          '--wbs-head-h': '58px',
          '--wbs-left-w': `${LEFT_W}px`,
          '--gantt-day': `${dayPx}px`,
        } as React.CSSProperties
      }
    >
      {/* 전체 화면 안 레일 자리(D56) — 열린 동안 우측 레일(AI·인스펙터)이 전체 화면 층 아래로 숨지 않게 여기로 포털된다(RightRail 의 useRailHost) */}
      <div className={`relative flex min-h-0 min-w-0 flex-1 flex-col ${fullscreen ? 'px-3 py-3 sm:px-6 sm:py-5' : ''}`}>
      {/* ── 툴바 ── */}
      {/* 툴바는 컴팩트에서도 늘 보인다 — 펼치기/접기 토글은 없앴다(2026-10-11 사용자 요청). 컴팩트는 글자 라벨만 숨긴다 */}
      <div data-wbs-toolbar className="card mb-1.5 flex w-full min-w-0 max-w-full shrink-0 flex-wrap items-center gap-1.5 overflow-hidden p-1.5 sm:mb-3 sm:gap-2 sm:p-2.5">
        {/* 제목 글자는 툴바 가로폭을 아껴 두 줄 줄바꿈을 막으려고 뺐다. 아이콘만 남기고 이름은 title·sr-only 로 유지 */}
        {!compact && (
          <div className="mr-1 flex items-center px-0.5 text-sm font-semibold text-fg">
            <span title={t('wbs.board')} className="flex h-8 w-8 items-center justify-center rounded-xl bg-action-soft text-action"><Icon name="grid" className="h-4 w-4" /></span>
            <span className="sr-only">{t('wbs.board')}</span>
          </div>
        )}
        <div
          data-wbs-toolbar-rest
          className={
            compact
              ? 'flex w-full flex-wrap items-center gap-1.5'
              : 'flex w-full min-w-0 flex-wrap items-center gap-2 sm:w-auto sm:flex-1'
          }
        >
        <TaskFinder finder={finder} scope={rootRef} />
        {/* 레벨 펼침 버튼 그룹은 작업명 헤더 셀 안으로 옮겼다(2026-09-15, §항목2) —
            표 폭이 아니라 표 자체(작업명 열) 안에 있는 게 발견 가능성이 높다는 판단.
            data-level-btn·role="group"·expandToLevel 배선은 그대로(headCell 의 name 분기). */}
        <button
          type="button"
          data-outline-toggle
          onClick={toggleOutline}
          aria-pressed={outlineVisible}
          title={t('wbs.outlineToggleTitle')}
          className={`btn h-9 px-3 text-xs ${
            outlineVisible ? 'border border-border-focus bg-action-soft text-action' : 'btn-ghost'
          }`}
        >
          <Hash className="h-3.5 w-3.5" />
        </button>
        {/* 간트 배율 — 일 폭 슬라이더(12~48px) */}
        <div className="flex h-9 items-center gap-1 rounded-xl border border-border px-1.5" title={t('wbs.ganttZoomGroup')}>
          <button
            type="button"
            data-gantt-zoom-out
            onClick={() => setGanttScale(Math.max(GANTT_DAY_MIN, dayPx - 2))}
            title={t('wbs.ganttZoomOut')}
            aria-label={t('wbs.ganttZoomOut')}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-fg-muted hover:bg-border hover:text-fg"
          >
            <ZoomOut aria-hidden className="h-3.5 w-3.5" />
          </button>
          <input
            type="range"
            data-gantt-zoom
            min={GANTT_DAY_MIN}
            max={GANTT_DAY_MAX}
            step={2}
            value={dayPx}
            onChange={e => setGanttScale(Number(e.target.value))}
            aria-label={t('wbs.ganttZoomGroup')}
            // h-6: 손가락 누름 자리 — 막대는 가운데 그대로다(2026-12-17 반응형 점검)
            className="h-6 w-20 accent-[var(--color-action)]"
          />
          <button
            type="button"
            data-gantt-zoom-in
            onClick={() => setGanttScale(Math.min(GANTT_DAY_MAX, dayPx + 2))}
            title={t('wbs.ganttZoomIn')}
            aria-label={t('wbs.ganttZoomIn')}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-fg-muted hover:bg-border hover:text-fg"
          >
            <ZoomIn aria-hidden className="h-3.5 w-3.5" />
          </button>
        </div>
        {!timelineFocus && (
          <button
            type="button"
            data-wbs-columns-toggle
            data-guide="wbs.toggle.columns"
            onClick={() => setPlanningColsChoice(!planningColsHidden)}
            aria-expanded={!planningColsHidden}
            title={t(planningColsHidden ? 'wbs.showPlanningColumns' : 'wbs.hidePlanningColumns')}
            className={`btn h-9 px-3 text-xs ${
              planningColsHidden ? 'border border-border-focus bg-action-soft text-action' : 'btn-ghost'
            }`}
          >
            <Icon name={planningColsHidden ? 'eye' : 'eyeOff'} className="h-3.5 w-3.5" />
            {showLabels && <span data-btn-label>{t(planningColsHidden ? 'wbs.showPlanningColumnsShort' : 'wbs.hidePlanningColumnsShort')}</span>}
          </button>
        )}
        <button
          type="button"
          data-wbs-progress-lens-toggle
          onClick={lens.toggle}
          aria-pressed={lens.enabled}
          title={t('wbs.progressLensTitle')}
          className={`btn h-9 px-3 text-xs ${
            lens.enabled ? 'border border-border-focus bg-action-soft text-action' : 'btn-ghost'
          }`}
        >
          <Icon name="search" className="h-3.5 w-3.5" />
          {showLabels && <span data-btn-label>{t('wbs.progressLensShort')}</span>}
        </button>
        <button
          type="button"
          data-wbs-hide-done-toggle
          data-guide="wbs.toggle.hide-done"
          onClick={toggleHideDone}
          aria-pressed={hideDone}
          title={t('wbs.hideDoneTitle')}
          className={`btn h-9 px-3 text-xs ${hideDone ? 'border border-border-focus bg-action-soft text-action' : 'btn-ghost'}`}
        >
          <ListChecks className="h-3.5 w-3.5" />
          {showLabels && <span data-btn-label>{t('wbs.hideDone')}</span>}
          {/* N = 접힘 무관 '감춘 작업 수'. 검색 중엔 숨김이 일시 미적용이라 거짓 신호 방지 위해 생략 */}
          {hideDone && <span className="tabular-nums">· {hideDoneResult.hiddenCount}</span>}
        </button>
        <WbsFontSizeControl
          scale={fontScale.scale}
          onDecrease={fontScale.decrease}
          onIncrease={fontScale.increase}
          onReset={fontScale.reset}
          canDecrease={fontScale.canDecrease}
          canIncrease={fontScale.canIncrease}
        />
        <button data-wbs-fullscreen-toggle onClick={() => setFullscreen(v => !v)} aria-pressed={fullscreen} title={fullscreen ? t('wbs.exitFullscreenTitle') : t('wbs.enterFullscreenTitle')} className={`btn h-9 px-3 text-xs ${fullscreen ? 'border border-border-focus bg-action-soft text-action' : 'btn-ghost'}`}>
          {fullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />} {showLabels && <span data-btn-label>{fullscreen ? t('wbs.viewSmaller') : t('wbs.viewLarger')}</span>}
        </button>
        {fullscreen && aiRail?.aiAvailable && (
          <button type="button" data-wbs-ai-toggle onClick={() => (aiOpen ? aiRail.close('ai') : aiRail.open('ai'))} aria-pressed={aiOpen}
            aria-label={t('chat.open')} title={t('chat.open')}
            className={`btn h-9 px-3 text-xs ${aiOpen ? 'border border-border-focus bg-action-soft text-action' : 'btn-ghost'}`}>
            <Sparkles className="h-3.5 w-3.5" aria-hidden />{showLabels && <span data-btn-label>AI</span>}
          </button>
        )}
        {/* 종전 '작업 의존성' 토글 버튼과 그 안의 크리티컬·지연 요약 칩이 있던 자리.
            선이 상시로 그려져 난잡하다는 판단으로 둘 다 제거했다(2026-08-28) —
            연결선은 간트 바에 마우스를 올린 동안만 그린다. 크리티컬 여부는 행의 붉은 점으로 남는다. */}
        {milestoneMarkers.length > 0 && (
          <button
            type="button"
            data-wbs-milestones-toggle
            onClick={() => setShowMilestones(value => !value)}
            aria-pressed={showMilestones}
            title={t('wbs.milestonesToggleTitle')}
            className={`btn h-9 px-3 text-xs ${showMilestones ? 'border border-border-focus bg-action-soft text-action' : 'btn-ghost'}`}
          >
            <Flag className="h-3.5 w-3.5" />
            {showLabels && <span data-btn-label>{t('wbs.milestones')}</span>}
          </button>
        )}
        <button data-wbs-weekly-report onClick={() => setReportOpen(true)} title={t('wbs.weeklyReportTitle')} className="btn btn-ghost h-9 px-3 text-xs">
          <FileText className="h-3.5 w-3.5" /> {showLabels && <span data-btn-label>{t('wbs.weeklyReport')}</span>}
        </button>
        {/* 접속자 아바타 — 지금 이 WBS 메뉴를 보고 있는 사용자(본인 포함) */}
        <div className="ml-auto hidden sm:block">
          <PresenceStrip online={online} meId={me?.id} />
        </div>
        </div>
      </div>

      {/* 새 Phase 입력 (관리자) */}
      {addPhase != null && (
        <div className="card mb-3 flex shrink-0 items-center gap-2 p-2.5">
          <input
            autoFocus
            maxLength={WBS_NAME_MAX}
            value={addPhase}
            onChange={e => setAddPhase(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') submitAddPhase(); else if (e.key === 'Escape') setAddPhase(null) }}
            placeholder={t('wbs.newPhasePlaceholder').replace('{level}', topLevelLabel)}
            aria-label={t('wbs.newPhaseAria').replace('{level}', topLevelLabel)}
            className="app-input h-9 flex-1 text-sm"
          />
          <button onClick={submitAddPhase} disabled={addBusy || !addPhase.trim()} className="btn btn-primary h-9 shrink-0 whitespace-nowrap px-4 text-xs">{addBusy ? t('wbs.adding') : t('common.add')}</button>
          <button onClick={() => setAddPhase(null)} className="btn btn-ghost h-9 shrink-0 whitespace-nowrap px-3 text-xs">{t('common.cancel')}</button>
        </div>
      )}

      {/* 주간 보고서 모달 (대시보드 히어로의 보고서 버튼과 동일 기능) */}
      {reportOpen && <ReportModal
        open canExport={canExportReport}
        onClose={() => setReportOpen(false)}
        projectId={projectId}
        items={items}
        projectName={projectName}
        projectDescription={projectDescription}
        today={today}
        startDate={startDate}
        endDate={endDate}
        canGenerate={isAdmin}
        topLevelLabel={topLevelLabel}
      />}

      {/* 프로젝트 기간 밖 작업(BUG-14) — 저장은 막지 않는다. 해당 행의 날짜 칸이 같은 색으로 표시된다 */}
      {outOfRangeIds.size > 0 && (
        <p data-wbs-out-of-range role="status" className="mb-2 rounded-(--radius-control) border border-warning bg-warning-weak px-3 py-1.5 text-xs font-medium text-warning">
          {t('wbs.outOfRange').replace('{n}', String(outOfRangeIds.size)).replace('{start}', fmtDate(startDate ?? null)).replace('{end}', fmtDate(endDate ?? null))}
        </p>
      )}

      {/* ── 단일 스크롤 컨테이너 ── */}
      <div
        ref={timelineScrollRef}
        data-wbs-scroll-region
        onScroll={e => e.currentTarget.style.setProperty('--wbs-scroll-x', `${e.currentTarget.scrollLeft}px`)}
        // 전체 화면에서도 남은 높이를 채운다 — 예전의 고정 상한(100dvh - 150px)은 툴바가 한 줄인 넓은 화면에서는 아래를 비웠고
        // 세 줄로 감기는 폰에서는 모자랐다. 전체 화면 틀(fixed·flex)이 높이를 정하므로 상한이 필요 없다(2026-12-17 반응형 점검)
        className={`card min-h-0 w-full max-w-full flex-1 overflow-auto ${
          lens.enabled ? 'scroll-pb-96 lg:scroll-pb-52' : bulkSelectedCount > 0 && !compact ? 'scroll-pb-24' : ''
        }`}
        style={wbsFontScaleVariables(fontScale.scale) as React.CSSProperties}
      >
        {/* 아래에 떠 있는 것(돋보기 카드·대량 작업 바)만큼 끝에 자리를 둔다 — 없으면 마지막 행들이 그 아래에 깔려 끝까지 내려도
            꺼낼 수 없었다. 컴팩트 화면의 대량 작업 바는 떠 있지 않고 표 아래 흐름에 놓여(bulkBar.module.css) 자리가 필요 없다(2026-12-17 반응형 점검) */}
        <div
          data-wbs-scroll-content
          data-lens-clearance={lens.enabled ? 'true' : undefined}
          className={`relative ${lens.enabled ? 'pb-96 lg:pb-52' : bulkSelectedCount > 0 && !compact ? 'pb-24' : ''}`}
          style={{ width: LEFT_W + ganttW }}
        >
          {/* 배경 격자 + 주말/공휴일 (행 뒤) */}
          <div
            className="pointer-events-none absolute z-0"
            style={{ left: LEFT_W, top: 'var(--wbs-head-h)', width: ganttW, height: rowsH }}
          >
            {dayPx >= GANTT_WEEK_VIEW_PX
              ? days.map((d, i) => {
                  const workException = cal.workDates.has(d)
                  const hol = holSet.has(d)
                  const off = !workException && (hol || isOffDow(d))
                  return (
                    <div
                      key={d}
                      data-gantt-grid="day"
                      className="absolute top-0 box-border border-r border-border"
                      style={{
                        left: i * dayPx,
                        width: dayPx,
                        height: rowsH,
                        background: hol
                          ? 'var(--color-holiday-band)'
                          : off
                            ? 'var(--color-weekend)'
                            : undefined,
                      }}
                    />
                  )
                })
              : // 주 단위 보기 — 일 격자·주말 밴드를 접고 주 경계선만 남긴다
                weeks.map(w => (
                  <div
                    key={w.left}
                    data-gantt-grid="week"
                    className="absolute top-0 box-border border-r border-border"
                    style={{ left: w.left, width: w.width, height: rowsH }}
                  />
                ))}
          </div>

          {/* 표(treegrid) — 머리 행과 본문 행만 담는다(배경 격자·오버레이·빈 상태는 바깥 형제). 위치를 잡지 않는 블록이라 행의 z 층·sticky 는
              종전과 같은 스크롤 컨테이너 기준이다. 키보드는 여기 한 곳에서 받는다(개정 §5.9.2): 본문의 탭 정지는 한 칸, 방향키로 옮긴다 */}
          <div
            ref={grid.gridRef}
            role="treegrid"
            aria-label={t('wbs.gridLabel')}
            aria-rowcount={flatRows.length + 1}
            aria-colcount={visibleCols.length + 1}
            aria-multiselectable={canSelectRows || undefined}
            data-wbs-grid
            onKeyDown={onGridKeyDown}
            onFocusCapture={e => { grid.onFocusCapture(e); cellRange.onFocusCapture(e) }}
            onMouseDownCapture={cellRange.onMouseDownCapture}
            onClickCapture={cellRange.onClickCapture}
          >
          {/* 헤더 행 (sticky top) */}
          <div role="row" aria-rowindex={1} className="sticky top-0 z-40 flex w-max">
            {headCell(colOf('no'), '#', 'justify-center')}
            {showCol('outline') && headCell(colOf('outline'), t('wbs.colOutline'), 'justify-start')}
            {headCell(
              colOf('name'),
              t('wbs.colName'),
              'justify-start',
              '',
              undefined,
              deepestLevel >= 2 ? (
                <div
                  role="group"
                  aria-label={t('wbs.expandToLevelGroup')}
                  data-guide="wbs.expand-level"
                  className="flex min-w-0 items-center gap-px overflow-x-auto"
                >
                  {Array.from({ length: Math.min(deepestLevel, 8) }, (_, i) => i + 1).map(lvl => (
                    <button
                      key={lvl}
                      type="button"
                      data-level-btn={lvl}
                      onClick={() => expandToLevel(lvl)}
                      // 터치 기기에서는 조금 키운다(20×24) — 좁은 작업명 머리(폰 120px)에 다섯 개가 들어가는 한도다(2026-12-17 반응형 점검)
                      className="btn btn-ghost h-5 w-4 shrink-0 px-0 text-meta leading-none tabular-nums [@media(pointer:coarse)]:h-6 [@media(pointer:coarse)]:w-5"
                      title={
                        lvl === 1
                          ? t('wbs.collapseAll')
                          : lvl === deepestLevel
                            ? t('wbs.expandAll')
                            : `${t('wbs.expandToLevel')} ${lvl}`
                      }
                    >
                      {lvl}
                    </button>
                  ))}
                </div>
              ) : null,
            )}
            {showCol('owners') && headCell(colOf('owners'), t('wbs.colOwners'), 'justify-start')}
            {showCol('assignee') && headCell(colOf('assignee'), t('wbs.colAssignee'), 'justify-start')}
            {showCol('status') && headCell(colOf('status'), t('wbs.colStatus'), 'justify-center')}
            {showCol('stage') && headCell(colOf('stage'), t('wbs.colStage'), 'justify-center')}
            {showCol('deliverable') && headCell(colOf('deliverable'), t('wbs.colDeliverable'), 'justify-start')}
            {showCol('pstart') && headCell(colOf('pstart'), t('wbs.colPlannedStart'), 'justify-center')}
            {showCol('pend') && headCell(colOf('pend'), t('wbs.colPlannedEnd'), 'justify-center')}
            {showCol('weight') && headCell(
              colOf('weight'),
              t('wbs.colWeight'),
              'justify-end',
              '',
              rootWeightTotalPct == null
                ? undefined
                : {
                    text: `(${rootWeightTotalPct}%)`,
                    title: t('wbs.weightTotalTitle').replace('{level}', topLevelLabel),
                    warn: Math.abs(rootWeightTotalPct - 100) > 0.01,
                  },
              unsetWeights > 0
                ? <span data-unset-weight data-weight-over={overWeightGroups > 0 || undefined} className="truncate font-semibold normal-case tabular-nums tracking-normal text-warning"
                    title={overWeightGroups > 0 ? `${t('wbs.unsetWeightTitle')} ${t('wbs.weightOverTitle')}` : t('wbs.unsetWeightTitle')}>
                    {overWeightGroups > 0 ? `${t('wbs.unsetWeight').replace('{n}', String(unsetWeights))} · ${t('wbs.weightOver')}` : t('wbs.unsetWeight').replace('{n}', String(unsetWeights))}
                  </span>
                : undefined,
            )}
            {showCol('pplan') && headCell(colOf('pplan'), t('wbs.colPlannedPct'), 'justify-end')}
            {showCol('pactual') && headCell(colOf('pactual'), t('wbs.colActualPct'), 'justify-end')}
            {showCol('achieve') && headCell(colOf('achieve'), t('wbs.colAchievement'), 'justify-center')}
            {customListDefs.map(d => showCol(`cf:${d.key}`) && headCell(colOf(`cf:${d.key}`), d.label, 'justify-start'))}
            {/* 간트 헤더 (월/주/일 3단) — 표의 마지막 열. 키보드 이동 대상은 아니다(막대 조작은 마우스·상세 패널의 날짜) */}
            <div
              role="columnheader"
              aria-colindex={visibleCols.length + 1}
              className="relative box-border h-[var(--wbs-head-h)] shrink-0 border-b-2 border-border-input bg-surface-subtle"
              style={{ width: ganttW }}
            >
              {months.map(m => (
                <div
                  key={m.left}
                  className="absolute top-0 box-border flex h-5 items-center overflow-hidden border-r border-border px-1.5 font-semibold text-fg-secondary"
                  style={{ left: m.left, width: m.width, fontSize: 'var(--wbs-head-font, 12px)' }}
                >
                  {m.label}
                </div>
              ))}
              {weeks.map(w => (
                <div
                  key={w.left}
                  className="absolute box-border flex h-[19px] items-center gap-1 overflow-hidden border-r border-border px-1.5 font-medium text-fg-muted"
                  style={{
                    top: 20,
                    left: w.left,
                    width: w.width,
                    fontSize: 'var(--wbs-timeline-font, 9.5px)',
                  }}
                >
                  <span className="font-semibold text-fg-secondary">{w.label}</span>
                  <span>{w.sub}</span>
                </div>
              ))}
              {/* 일자 숫자 행 — '주' 줌(16px)에서는 폭이 좁아 숫자가 넘쳐 깨지므로 숨김 */}
              {dayPx >= 24 &&
                days.map((d, i) => (
                  <div
                    key={d}
                    className={`absolute box-border overflow-hidden border-r border-border text-center leading-[18px] ${
                      !isWorkingDay(d, cal) ? 'font-semibold text-fg-muted' : 'text-fg-muted'
                    }`}
                    style={{
                      top: 39,
                      left: i * dayPx,
                      width: dayPx,
                      height: 19,
                      fontSize: 'var(--wbs-day-font, 9px)',
                      background: holSet.has(d)
                        ? 'var(--color-holiday-band)'
                        : isOffDow(d) && !cal.workDates.has(d)
                          ? 'var(--color-weekend)'
                          : undefined,
                    }}
                  >
                    {new Date(d + 'T00:00:00Z').getUTCDate()}
                  </div>
                ))}
            </div>
          </div>

          {/* 본문 행 */}
          {flatRows.map((n, idx) => {
            const depth = depthMap.get(n.id) ?? 0
            const hasChildren = n.children.length > 0
            const canToggle = hasChildren
            const isCollapsed = effCollapsed.has(n.id)
            const isFlash = flashId === n.id || finder.id === n.id
            const schedule = dependencySchedule.byId.get(n.id)
            const shown = schedules.get(n.id) ?? OWN_SCHEDULE(n)
            const outOfRange = outOfRangeIds.has(n.id)
            const isCritical = schedule?.critical ?? false
            const isDim = hideDone && hideDoneResult.dimIds.has(n.id)
            const rowNo = idx + 1
            // 1단계 경계("~까지") — 이 행이 소속 루트(1단계) 서브트리의 마지막 표시 행이면
            // 아래에 가로 구분선을 긋는다. 접힌 루트는 자신이 곧 마지막 행이라 자연히 경계가 된다.
            const nextRow = flatRows[idx + 1]
            const isL1End = !nextRow || l1Index.get(nextRow.id) !== l1Index.get(n.id)
            // 2단계 경계 — 같은 1단계 그룹 안에서 depth 1 그룹이 바뀌는 지점. 1단계 경계가 우선.
            const isL2End =
              !isL1End && l2GroupId.get(n.id) != null && l2GroupId.get(nextRow.id) !== l2GroupId.get(n.id)
            // 레벨별 배경은 종전 그대로 유지(사용자 결정 2026-08-21) — 구분 열이 사라져도
            // depth 0/1 틴트가 레벨 식별을 계속 담당한다. depth 2+ 는 zebra.
            // 배경은 불투명이어야 한다 — 번호·이름 칸은 sticky 라 그 아래로 가로 스크롤된 칸이 지나간다. depth 1 은
            // 불투명 surface 위에 옅은 action-soft 층(배경 이미지)을 얹는다: 합성은 옛 #f8faff(판정 Q19).
            const rowBg =
              depth === 0
                ? 'bg-surface-subtle'
                : depth === 1
                  ? 'bg-surface bg-linear-to-r from-action-soft/40 to-action-soft/40'
                  : rowNo % 2 === 0
                    ? 'bg-surface-zebra'
                    : 'bg-surface'
            // focus 플래시는 hover 와 같은 틴트(bg-action-soft) + 좌측 브랜드 악센트 바로 강조 —
            // 악센트가 있어야 커서가 우연히 올라간 행(hover)과 도착 행이 구분된다.
            const progressLensActive = lens.activeId === n.id
            const cellBg = `${
              isFlash || progressLensActive ? 'bg-action-soft' : rowBg
            } group-hover:bg-action-soft`
            const subLabel = subActLabels.get(n.id)
            // 레벨별 타이포도 종전 그대로(depth 기준) — 배경 틴트와 한 몸으로 레벨을 식별한다.
            const nameWeight =
              depth === 0
                ? 'font-semibold text-fg'
                : depth === 1
                  ? 'font-medium text-fg'
                  : subLabel != null
                    ? 'text-fg-secondary'
                    : 'text-fg'

            const editingWeight = edit?.id === n.id && edit.field === 'weight'
            const editingActual = edit?.id === n.id && edit.field === 'actual'
            const editableW = canEditW
            const editableA = canEditActual(n, actor, projectId) && !readOnly
            const zeroShare = zeroShareIds.has(n.id)   // 형제 합이 이미 100% — '균등'이라 적으면 몫이 있는 것처럼 읽힌다
            const weightLabel = n.weight == null ? t(zeroShare ? 'wbs.weightZeroShare' : 'wbs.weightEqual') : formatWeightPct(n.weight)

            // 동결을 푼 열(좁은 상자의 개요 번호 열 — buildCols)은 폭만 준다. 작업명 칸(sticky·z 20)이 그 위를 덮고 지나간다
            const frozen = (key: string, z = 20): React.CSSProperties => {
              const c = colOf(key)
              return c.frozen ? { ...CELL_FOCUS, width: c.w, position: 'sticky', left: c.sk, zIndex: z } : { ...CELL_FOCUS, width: c.w, scrollMarginLeft: FROZEN_W }
            }

            return (
              <div
                key={n.id}
                role="row"
                aria-rowindex={rowNo + 1}
                aria-level={depth + 1}
                aria-expanded={hasChildren ? !isCollapsed : undefined}
                aria-selected={canSelectRows ? bulkSelection.has(n.id) : undefined}
                data-row-id={n.id}
                data-task-match={finder.id === n.id || undefined}
                data-flash={isFlash ? 'true' : undefined}
                data-lens-active={progressLensActive ? 'true' : undefined}
                tabIndex={isFlash ? -1 : undefined}
                className={`group relative z-10 box-border flex h-[var(--wbs-row-h)] w-max outline-none ${isDim ? 'opacity-50' : ''}`}
                style={{ fontSize: 'var(--wbs-cell-font, 12px)' }}
                {...lens.rowProps(n.id)}
              >
                {/* 1단계 가로 구분선 — 동결 열(z 20~)까지 덮도록 z-30, 행 전폭(시트+간트).
                    "~까지" 개념이라 끝나는 1단계 그룹(윗쪽)의 스트립 색을 그대로 쓴다.
                    두께는 스트립(6px)의 절반인 3px — 6px 는 간트 진도율 바와 헷갈린다(피드백). */}
                {isL1End && (
                  <span
                    aria-hidden
                    data-l1-end
                    className="pointer-events-none absolute inset-x-0 bottom-0 z-30 h-[3px]"
                    style={{ backgroundColor: L1_BAND[(l1Index.get(n.id) ?? 0) % L1_BAND.length] }}
                  />
                )}
                {/* 2단계 가로 구분선 — 두께는 격자선 그대로(1px), 색만 진하게 */}
                {isL2End && (
                  <span
                    aria-hidden
                    data-l2-end
                    className="pointer-events-none absolute inset-x-0 bottom-0 z-30 h-px bg-fg-muted"
                  />
                )}
                {/* # */}
                <div
                  {...gridCell('no')}
                  data-wbs-col="no"
                  className={`${cellBase} border-r border-border-input justify-center tabular-nums text-fg-muted ${cellBg}`}
                  style={{ ...frozen('no'), fontSize: 'var(--wbs-index-font, 12px)' }}
                >
                  {/* 1단계 스트립 — 루트(1단계) 소속을 10px 색 띠로(구분은 가로선보다 세로
                      스트립이 주도, 훨씬 두껍게 — 피드백). 동결(#) 셀 좌단이라 항상 보인다 */}
                  <span
                    aria-hidden
                    data-l1-band={(l1Index.get(n.id) ?? 0) % L1_BAND.length}
                    className="pointer-events-none absolute inset-y-0 left-0 w-2.5"
                    style={{ backgroundColor: L1_BAND[(l1Index.get(n.id) ?? 0) % L1_BAND.length] }}
                  />
                  {/* focus 도착 마커 — 동결(#) 셀 안에 두어 가로 스크롤에도 항상 보인다 */}
                  {isFlash && <span aria-hidden data-flash-accent className="absolute inset-y-0 left-0 z-10 w-1 bg-action" />}
                  {isAdmin && !readOnly ? (
                    // 13px 체크 상자를 28px 누름 자리(label)로 감싼다 — 손가락으로는 상자를 맞히기 어려웠다(2026-12-17 반응형 점검)
                    <label className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center">
                      <input type="checkbox" tabIndex={-1} aria-label={t('wbs.bulk.rowSelectAria').replace('{name}', n.name)}
                        checked={bulkSelection.has(n.id)}
                        onChange={e => setRowSelected(n.id, e.currentTarget.checked)} />
                    </label>
                  ) : rowNo}
                </div>
                {/* 개요 번호(토글) — 저장 code 아님, 트리 위치 파생 */}
                {showCol('outline') && (
                  <div
                    {...gridCell('outline')}
                    data-wbs-col="outline"
                    className={`${cellBase} overflow-hidden border-r border-border-input tabular-nums text-fg-muted ${cellBg}`}
                    style={{ ...frozen('outline'), fontSize: 'var(--wbs-index-font, 12px)' }}
                  >
                    <span className="truncate">{outlineNumbers.get(n.id)}</span>
                  </div>
                )}
                {/* 작업명 */}
                <div {...gridCell('name')} data-wbs-col="name" className={`${cellBase} freeze-edge relative ${cellBg}`} style={frozen('name')}>
                  {/* 들여쓰기 가이드 — 조상 깊이마다 세로선. 행마다 같은 x에 그려져 열처럼 이어진다.
                      left = 셀 패딩(px-2=8) + 조상 들여쓰기(i*indentStep) + 토글 아이콘 중심(12). */}
                  {Array.from({ length: depth }, (_, i) => (
                    <span
                      key={i}
                      aria-hidden
                      data-indent-guide
                      className="pointer-events-none absolute inset-y-0 w-px bg-border"
                      style={{ left: 8 + i * indentStep + 12 }}
                    />
                  ))}
                  {/* self-stretch: 이름 버튼이 행 높이를 다 쓴다 — 글자 줄(약 16px)만 누를 수 있어 손가락으로 행을 열기 어려웠다.
                      버튼은 글자를 세로 가운데 두므로 보이는 모양은 같다(2026-12-17 반응형 점검) */}
                  <div className="flex min-w-0 items-center self-stretch" style={{ paddingLeft: depth * indentStep }}>
                    {canToggle ? (
                      <button
                        tabIndex={-1}
                        onClick={() => toggle(n.id)}
                        className="mr-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-fg-muted hover:bg-border hover:text-fg"
                        aria-label={isCollapsed ? t('wbs.expand') : t('wbs.collapse')}
                        aria-expanded={!isCollapsed}
                      >
                        <ChevronRight
                          size={14}
                          strokeWidth={2}
                          className={`transition-transform duration-150 ${isCollapsed ? '' : 'rotate-90'}`}
                        />
                      </button>
                    ) : (
                      <span aria-hidden data-toggle-spacer className="mr-1 w-6 shrink-0" />
                    )}
                    <button
                      type="button"
                      tabIndex={-1}
                      data-wbs-open-detail={n.id}
                      onClick={() => {
                        lens.clear()
                        toggleDetail(n.id)
                      }}
                      className={`self-stretch truncate text-left ${nameWeight} ${isCritical ? 'font-semibold text-critical' : ''} hover:text-action hover:underline`}
                      title={`${n.name} · ${
                        // 툴팁은 그 깊이의 단계 이름(설정값 levelLabels) 그대로 — 라벨 밖 깊이·sub-act 만 배지 규칙(levelBadgeText) 재사용
                        n.isOwnerSplit ? levelBadgeText(n.depth, true, levelLabels, t) : levelLabels[n.depth] ?? levelBadgeText(n.depth, false, levelLabels, t)
                      } · ${t('wbs.rowDetailTitle')}${isCritical ? ` · ${t('wbs.criticalPath')}` : ''}`}
                    >
                      {subLabel != null ? (
                        <>
                          <span aria-hidden className="mr-1 text-fg-muted">└</span>
                          {subLabel}
                        </>
                      ) : (
                        n.name
                      )}
                    </button>
                    {isCritical && <span className="ml-1 h-1.5 w-1.5 shrink-0 rounded-full bg-critical" aria-label={t('wbs.criticalPath')} />}
                    {isCollapsed && (
                      <span
                        data-collapsed-count
                        className="ml-1.5 shrink-0 rounded-full bg-surface px-1.5 py-px tabular-nums text-neutral ring-1 ring-inset ring-border"
                        style={{ fontSize: 'var(--wbs-badge-font, 12px)' }}
                        title={t('wbs.hiddenDescendants')}
                      >
                        {descendantCounts.get(n.id) ?? 0}
                      </span>
                    )}
                  </div>
                </div>
                {/* 담당 */}
                {showCol('owners') && (
                  <div
                    {...gridCell('owners')}
                    data-wbs-col="owners"
                    className={`${cellBase} border-r border-border ${cellBg}`}
                    style={scrollCell('owners')}
                  >
                    <OwnerBadges owners={n.owners} nowrap />
                  </div>
                )}
                {/* 담당자 — 개인. team(담당팀)과 별개 축, 지정된 프로젝트에만 열이 뜬다(hasAssignee). */}
                {showCol('assignee') && (
                  <div
                    {...gridCell('assignee')}
                    data-wbs-col="assignee"
                    className={`${cellBase} overflow-hidden border-r border-border text-fg-secondary ${cellBg}`}
                    style={scrollCell('assignee')}
                  >
                    <span className="block truncate">
                      {!n.assigneeMemberId
                        ? '-'
                        : memberNameById.get(n.assigneeMemberId) ?? t('wbs.unknownActor')}
                    </span>
                  </div>
                )}
                {/* 진척(파생 상태) */}
                {showCol('status') && (
                  <div
                    {...gridCell('status')}
                    data-wbs-col="status"
                    className={`${cellBase} overflow-hidden border-r border-border justify-center ${cellBg}`}
                    style={scrollCell('status', { paddingInline: 4 })}
                  >
                    <span
                      className={`chip max-w-full overflow-hidden whitespace-nowrap ${STATUS[n.status].chip}`}
                      style={{
                        fontSize: 'var(--wbs-chip-font, 12px)',
                        paddingInline: 4,
                      }}
                      title={t(`status.${n.status}` as DictKey)}
                      aria-label={t(`status.${n.status}` as DictKey)}
                    >
                      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${STATUS[n.status].dot}`} />
                      <span className="min-w-0 truncate">{t(`status.${n.status}` as DictKey)}</span>
                    </span>
                  </div>
                )}
                {/* 단계 — 위임 1건 이상인 프로젝트에만 뜬다(D9). 칩은 코드 대문자·라벨 title(§3.2), 미지정은 -. */}
                {showCol('stage') && (
                  <div
                    {...gridCell('stage')}
                    data-wbs-col="stage"
                    className={`${cellBase} overflow-hidden border-r border-border justify-center ${cellBg}`}
                    style={scrollCell('stage', { paddingInline: 4 })}
                  >
                    {n.stage ? <StageChip stage={n.stage} t={t} /> : <span className="text-fg-muted">-</span>}
                  </div>
                )}
                {/* 산출물 */}
                {showCol('deliverable') && (
                  <div
                    {...gridCell('deliverable')}
                    data-wbs-col="deliverable"
                    className={`${cellBase} overflow-hidden border-r border-border text-fg-secondary ${cellBg}`}
                    style={scrollCell('deliverable')}
                  >
                    <span className="block truncate" title={n.deliverable ?? undefined}>
                      {n.deliverable ?? '-'}
                    </span>
                  </div>
                )}
                {/* 계획시작 */}
                {showCol('pstart') && (
                  <div
                    {...gridCell('pstart')}
                    data-wbs-col="pstart"
                    data-derived={shown.startDerived || undefined}
                    data-out-of-range={outOfRange || undefined}
                    title={dateCellTitle(shown.startDerived, outOfRange)}
                    className={`${cellBase} overflow-hidden whitespace-nowrap border-r border-border justify-center tabular-nums ${dateCellTone(shown.startDerived, outOfRange)} ${cellBg}`}
                    style={scrollCell('pstart')}
                  >
                    {fmtDate(shown.start)}
                  </div>
                )}
                {/* 계획종료 */}
                {showCol('pend') && (
                  <div
                    {...gridCell('pend')}
                    data-wbs-col="pend"
                    data-derived={shown.endDerived || undefined}
                    data-out-of-range={outOfRange || undefined}
                    title={dateCellTitle(shown.endDerived, outOfRange)}
                    className={`${cellBase} overflow-hidden whitespace-nowrap border-r border-border justify-center tabular-nums ${dateCellTone(shown.endDerived, outOfRange)} ${cellBg}`}
                    style={scrollCell('pend')}
                  >
                    {fmtDate(shown.end)}
                  </div>
                )}
                {/* 가중치 — overflow-hidden: 표시 반올림을 우회하는 긴 값이 이웃 날짜 칸을 덮지 않게 */}
                {showCol('weight') && <div
                  {...gridCell('weight')}
                  aria-readonly={!editableW}
                  data-wbs-editable={editableW ? '' : undefined}
                  data-wbs-col="weight"
                  className={`${cellBase} overflow-hidden border-r border-border justify-end tabular-nums ${
                    editableW ? 'cursor-pointer' : ''
                  } ${n.weight == null ? 'text-fg-muted' : 'text-fg'} ${cellBg}`}
                  style={scrollCell('weight')}
                  // 키보드 진입(Enter·F2·Space·숫자)은 표의 onGridKeyDown 이 같은 startEdit 로 한다
                  onClick={() =>
                    editableW &&
                    !editingWeight &&
                    startEdit(n.id, 'weight', n.weight == null ? '' : String(weightToPct(n.weight)), n.weight == null ? '' : String(n.weight))
                  }
                  title={zeroShare ? t('wbs.weightZeroShareTitle') : editableW ? t('wbs.editWeightTitle') : undefined}
                >
                  {editingWeight ? editInput(weightLabel, 'weight') : zeroShare ? <span data-weight-zero-share className="font-semibold text-warning">{weightLabel}</span> : weightLabel}
                </div>}
                {/* 계획% */}
                {showCol('pplan') && (
                <div
                  {...gridCell('pplan')}
                  data-wbs-col="pplan"
                  className={`${cellBase} overflow-hidden border-r border-border justify-end tabular-nums text-fg-secondary ${cellBg}`}
                  style={scrollCell('pplan')}
                >
                  {formatPct1(n.plannedPct)}%
                </div>
                )}
                {/* 실적% (데이터바) */}
                {showCol('pactual') && (
                <div
                  {...gridCell('pactual')}
                  aria-readonly={!editableA}
                  data-wbs-editable={editableA ? '' : undefined}
                  // 따라하기 표지 — 고칠 수 있는 칸에만(남의 팀·합산 줄을 짚지 않게). 입력칸은 이 칸 안에 그려져 같은 표지 안에서 입력이 잡힌다
                  data-guide={editableA ? 'wbs.cell.actual' : undefined}
                  data-wbs-col="pactual"
                  className={`${cellBase} relative justify-end overflow-hidden border-r border-border font-medium tabular-nums ${
                    editableA ? 'cursor-pointer' : ''
                  } ${n.status === 'delayed' ? 'text-danger' : 'text-fg'} ${cellBg}`}
                  style={scrollCell('pactual')}
                  onClick={() =>
                    editableA && !editingActual && startEdit(n.id, 'actual', String(n.rolledActualPct))
                  }
                  title={
                    editableA ? t('wbs.editActualTitle') : hasChildren ? t('wbs.autoRollupTitle') : undefined
                  }
                >
                  {!editingActual && (
                    <span
                      className={`pointer-events-none absolute inset-y-0 left-0 z-0 ${STATUS[n.status].bar} opacity-[0.16]`}
                      style={{ width: `${n.rolledActualPct}%` }}
                    />
                  )}
                  <span className="relative z-10">
                    {/* 편집 시드·잠금 기준(editOriginal)은 원시값 유지 — 반올림하면 저장값이
                        소수일 때 낙관적 잠금이 영구 불일치. 표시만 소수 1자리 반올림. */}
                    {editingActual ? editInput(String(n.rolledActualPct), 'actual') : `${formatPct1(n.rolledActualPct)}%`}
                  </span>
                </div>
                )}
                {/* 달성율 (미니바) */}
                {showCol('achieve') && (
                <div
                  {...gridCell('achieve')}
                  data-wbs-col="achieve"
                  className={`${cellBase} flex-col items-end justify-center gap-0.5 border-r border-border tabular-nums ${cellBg}`}
                  style={scrollCell('achieve')}
                >
                  <span
                    className={`leading-none ${
                      n.achievement == null
                        ? 'text-fg-muted'
                        : n.achievement >= 100
                          ? 'text-success'
                          : n.achievement >= 80
                            ? 'text-progress'
                            : 'text-danger'
                    }`}
                  >
                    {n.achievement == null ? '—' : `${n.achievement}%`}
                  </span>
                  {n.achievement != null && (
                    <span className="h-1 w-full overflow-hidden rounded-full bg-border">
                      <span
                        className={`block h-full rounded-full ${STATUS[n.status].bar}`}
                        style={{ width: `${Math.min(100, n.achievement)}%` }}
                      />
                    </span>
                  )}
                </div>
                )}
                {/* 사용자 정의 필드 열(show_in_list) — 멤버 필드의 한 줄 유형은 셀에서 고친다(§3.6.9), 그 밖은 읽기 전용(편집은 상세 패널) */}
                {customListDefs.map(d => {
                  if (!showCol(`cf:${d.key}`)) return null
                  const parsed = parseCustomValues(n.custom ?? {})
                  return (
                    <WbsCustomFieldCell
                      key={`cf:${d.key}`}
                      def={d}
                      defs={fieldScope?.defs ?? []}
                      projectId={projectId}
                      rowId={n.id}
                      custom={parsed.ok ? parsed.value : null}
                      // 상세 패널의 '추가 정보'와 같은 행 판정 — 관리자이거나 그 항목의 산출물을 고칠 수 있는 멤버
                      canEdit={!readOnly && (isAdmin || canEditDeliverable(n, actor, projectId))}
                      canAdmin={fieldScope?.canAdmin === true}
                      format={customFormat}
                      className={`${cellBase} items-center justify-start border-r border-border ${cellBg}`}
                      width={W(`cf:${d.key}`)}
                      onError={msg => setToast({ kind: 'err', msg })}
                      grid={{
                        colIndex: (gridNav.colIndex.get(`cf:${d.key}`) ?? 0) + 1,
                        // 편집기가 닫힌 뒤의 포커스 — 확정이면 다음 칸, 취소면 그 칸(가중치·실적% 편집기와 같은 규칙)
                        onClosed: move => { focusCell(move === 'self' ? { rowId: n.id, col: `cf:${d.key}` } : editMove(gridNav, { rowId: n.id, col: `cf:${d.key}` }, move)) },
                      }}
                    />
                  )
                })}
                {/* 간트 셀 */}
                <div
                  role="gridcell"
                  aria-colindex={visibleCols.length + 1}
                  data-wbs-col="gantt"
                  className={`relative box-border h-full shrink-0 border-b border-border ${isFlash || progressLensActive ? 'bg-action-soft/60' : ''} group-hover:bg-action-soft`}
                  style={{ width: ganttW }}
                >
                  {shown.start && shown.end && (
                    <Bar
                      n={n} schedule={schedule} xOf={xOf} dayPx={dayPx}
                      start={shown.start} end={shown.end}
                      derivedTitle={shown.startDerived || shown.endDerived ? `${t('wbs.derivedSchedule')} — ${fmtDate(shown.start)} ~ ${fmtDate(shown.end)}` : undefined}
                      onHover={hovering => setHoveredDepItemId(
                        // 떠날 때 무조건 null 로 두면, 옆 바로 옮겨간 뒤 도착한 leave 가 새 hover 를 지운다.
                        prev => (hovering ? n.id : prev === n.id ? null : prev),
                      )}
                      onDragStart={isAdmin && !readOnly && n.depth > 0 && n.plannedStart && n.plannedEnd ? e => {
                        e.stopPropagation()
                        const next = {
                          itemId: n.id,
                          startX: e.clientX,
                          currentX: e.clientX,
                          originalStart: n.plannedStart!,
                          originalEnd: n.plannedEnd!,
                          updatedAt: n.updatedAt ?? null,
                        }
                        dragRef.current = next
                        setDraggingBar(next)
                      } : undefined}
                      isDragging={draggingBar?.itemId === n.id}
                      dragOffsetPx={draggingBar?.itemId === n.id ? draggingBar.currentX - draggingBar.startX : 0}
                    />
                  )}
                </div>
              </div>
            )
          })}
          </div>

          {activeDependencies.length > 0 && rowsH > 0 && (
            <DependencyOverlay
              dependencies={activeDependencies}
              itemById={itemById}
              scheduleById={dependencySchedule.byId}
              criticalDependencyIds={dependencySchedule.criticalDependencyIds}
              cycleTaskIds={dependencySchedule.cycleTaskIds}
              rowIndex={rowIndex}
              xOf={xOf}
              dayPx={dayPx}
              width={ganttW}
              height={rowsH}
              left={LEFT_W}
              clipPath={frozenClipPath}
            />
          )}

          {/* 빈 상태 — 항목 없음 / 검색 결과 없음 / 전량 완료 숨김 (가로 스크롤에도 좌측 고정) */}
          {flatRows.length === 0 && (
            <div
              className="sticky left-0 z-10 flex flex-col items-center justify-center gap-1.5 px-3 py-10 text-center"
              // 보이는 표 상자 폭(잰 값) 안에서 가운데 — 화면 폭(100vw)은 상자보다 넓어 좁은 화면에서 안내가 오른쪽으로 밀렸다(2026-12-17 반응형 점검)
              style={{ width: regionW > 0 ? Math.min(560, regionW) : 'min(560px, 100vw)' }}
              role="status"
            >
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-action-soft text-action" aria-hidden>
                <Icon name={items.length === 0 ? 'folder' : 'eyeOff'} />
              </span>
              <span className="text-sm font-medium text-fg-secondary">
                {items.length === 0 ? t('wbs.emptyNoItems') : t('wbs.allDoneHidden')}
              </span>
              <span className="text-[12px] text-fg-muted">
                {items.length === 0 ? t('wbs.emptyNoItemsHint') : t('wbs.allDoneHiddenHint')}
              </span>
              {items.length > 0 && (
                <button type="button" onClick={toggleHideDone} className="btn btn-ghost mt-1 h-8 px-3 text-xs">
                  {t('wbs.showDone')}
                </button>
              )}
              {/* 항목이 하나도 없을 때의 다음 행동 — 쓸 수 있는 사람(관리자·읽기 전용 아님)에게만. 추가는 최상위 항목 입력을 열고, 가져오기는 그 화면으로 간다 */}
              {items.length === 0 && isAdmin && !readOnly && (
                <span data-wbs-empty-actions className="mt-2 flex flex-wrap items-center justify-center gap-2">
                  <button type="button" onClick={() => setAddPhase('')} className="btn btn-primary h-8 px-3 text-xs">
                    {t('wbs.emptyAddTask')}
                  </button>
                  <a href={`/p/${projectId}/import`} className="btn btn-ghost h-8 px-3 text-xs">{t('wbs.emptyImportExcel')}</a>
                </span>
              )}
            </div>
          )}

          {/* 이정표 세로 기준선 (오늘선 아래 레이어) — 같은 날짜는 병합, 칩은 2단 교차 배치 */}
          {showMilestones && milestoneMarkers.length > 0 && (
            <div
              data-wbs-milestone-overlay
              className="pointer-events-none absolute z-[25]"
              style={{ left: LEFT_W, top: 'var(--wbs-head-h)', width: ganttW, height: rowsH, clipPath: frozenClipPath }}
            >
              {milestoneMarkers.map(m => {
                const x = xOf(m.date) + dayPx / 2
                const dday = m.status === 'upcoming' ? ` · D-${m.dday}` : m.status === 'overdue' ? ` · D+${-m.dday}` : ''
                const label = m.names[0] + (m.names.length > 1 ? ` +${m.names.length - 1}` : '') + dday
                return (
                  <div key={m.date}>
                    <div
                      data-wbs-milestone-line
                      className={`absolute top-0 w-0 -translate-x-1/2 border-l-2 border-dashed opacity-60 ${MS_LINE[m.status]}`}
                      style={{ left: x, height: rowsH }}
                    />
                    {/* 칩은 세로 스크롤을 따라오도록 sticky — 0폭 컬럼 안에서 헤더 바로 아래에 붙는다 */}
                    <div className="absolute top-0 h-full w-0" style={{ left: x }}>
                      <div
                        data-wbs-milestone-chip
                        className={`pointer-events-auto sticky truncate rounded-sm px-1 py-0.5 font-bold leading-none ${MS_CHIP[m.status]}`}
                        style={{
                          // 글자 12px 하한(오늘 칩과 같음, 개정 §5.5.4) → 칩 높이 16 — 2단 칩은 그 아래로 2px 띄운다
                          top: m.tier === 0 ? 'var(--wbs-head-h)' : 'calc(var(--wbs-head-h) + 18px)',
                          width: 'max-content',
                          maxWidth: 120,
                          transform: 'translateX(-50%)',
                          fontSize: 'max(12px, var(--wbs-day-font, 9px))',
                        }}
                        title={`${m.names.join(', ')} — ${fmtDate(m.date)}`}
                      >
                        {label}
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          )}

          {/* 오늘 세로선 (행 위) — todayX 는 항상 유효(축이 today 를 포함)하므로 무조건 그린다 */}
          <div
            data-wbs-today-overlay
            className="pointer-events-none absolute z-30"
            style={{ left: LEFT_W, top: 'var(--wbs-head-h)', width: ganttW, height: rowsH, clipPath: frozenClipPath }}
          >
            <div className="absolute top-0 w-0.5 -translate-x-1/2 bg-today" style={{ left: todayX, height: rowsH }} />
            {/* '오늘' 칩도 이정표 칩과 같이 sticky — 세로 스크롤을 따라온다 */}
            <div className="absolute top-0 h-full w-0" style={{ left: todayX }}>
              <div
                data-wbs-today-chip
                className="sticky rounded-sm bg-today px-1 py-0.5 font-bold leading-none text-today-fg"
                style={{ top: 'var(--wbs-head-h)', width: 'max-content', transform: 'translateX(-50%)', fontSize: 'max(12px, var(--wbs-day-font, 9px))' }}
              >
                {t('wbs.today')}
              </div>
            </div>
          </div>
        </div>
      </div>

      <ProgressLensOverlay
        lens={lens}
        itemById={itemById}
        numbers={outlineNumbers}
        schedules={schedules}
        levelLabels={levelLabels}
        raised={bulkSelection.size > 0}
      />

      {/* ── 범례 — 컴팩트(세로 폰·가로 폰)에선 표 공간 확보 위해 렌더하지 않음 ── */}
      {!compact && (
      <div data-wbs-legend className="mt-2 flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1.5 rounded-xl border border-border/70 bg-surface/70 px-3 py-2 text-meta text-fg-muted">
        <span className="inline-flex items-center gap-2">
          {(['done', 'in_progress', 'delayed', 'not_started'] as const).map(s => (
            <span key={s} className="inline-flex items-center gap-1">
              <span className={`h-2 w-2 rounded-full ${STATUS[s].dot}`} />
              {t(`status.${s}` as DictKey)}
            </span>
          ))}
        </span>
        {/* 팀 묶음은 줄을 바꾼다 — 팀이 많은 프로젝트(20여 팀)에서 한 줄 inline-flex 가 1200px 로 늘어 1280·1440 화면에서도
            본문이 옆으로 넘쳤다(2026-12-17 반응형 점검) */}
        <span className="inline-flex min-w-0 max-w-full flex-wrap items-center gap-x-2 gap-y-1">
          {legendTeams.map(t => (
            <span key={t} className="inline-flex min-w-0 max-w-[12rem] items-center gap-0.5" title={teamLabelOf(t)}>
              <span className={`${slotOf(t).fg} shrink-0 text-[9px]`}>●</span>
              <span className="truncate">{teamLabelOf(t)}</span>
            </span>
          ))}
          <span>{t('wbs.legendOwnerMarks')}</span>
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-4 rounded-full bg-plan-track ring-1 ring-border" />
          {t('wbs.legendPlanned')}
          <span className="ml-1 h-2 w-4 rounded-full bg-progress" />
          {t('wbs.legendActual')}
        </span>
        {dependencies.length > 0 && (
          <span className="inline-flex items-center gap-2">
            <span className="inline-flex items-center gap-1"><span className="w-5 border-t border-fg-muted" />FS</span>
            <span className="inline-flex items-center gap-1"><span className="w-5 border-t border-dashed border-fg-muted" />SS</span>
            <span className="inline-flex items-center gap-1"><span className="h-2 w-4 rounded-full border-2 border-critical" />{t('wbs.criticalPath')}</span>
            <span className="inline-flex items-center gap-1"><span className="w-5 border-t-2 border-dashed border-pending" />{t('wbs.forecast')}</span>
          </span>
        )}
        {milestoneMarkers.length > 0 && (
          <span className="inline-flex items-center gap-2">
            <span>{t('wbs.milestones')}</span>
            <span className="inline-flex items-center gap-1"><span className={`h-3 w-0 border-l-2 border-dashed ${MS_LINE.upcoming}`} />{t('wbs.msUpcoming')}</span>
            <span className="inline-flex items-center gap-1"><span className={`h-3 w-0 border-l-2 border-dashed ${MS_LINE.done}`} />{t('wbs.msDone')}</span>
            <span className="inline-flex items-center gap-1"><span className={`h-3 w-0 border-l-2 border-dashed ${MS_LINE.overdue}`} />{t('wbs.msOverdue')}</span>
          </span>
        )}
        <span className="inline-flex items-center gap-1">
          <span className="h-3 w-3 rounded-sm" style={{ background: 'var(--color-weekend)' }} />
          {t('wbs.legendWeekend')}
          <span className="ml-1 h-3 w-3 rounded-sm" style={{ background: 'var(--color-holiday-band)' }} />
          {t('wbs.legendHoliday')}
        </span>
        {/* [RF5] 근무일 탐색 상한 — 일정 계산만 건너뛰었다(데이터는 그대로) */}
        {dependencySchedule.calendarError && <p role="status" className="text-[12px] text-danger">{t('wbs.noWorkday')}</p>}
        <span className="text-fg-secondary">
          {timelineFocus
            ? t('wbs.legendHintTimeline')
            : isAdmin
              ? t('wbs.legendHintPmo')
              : t('wbs.legendHintOwner')}
        </span>
      </div>
      )}

      {/* body 로 올려 그린다 — 시트 안에 두면 조상의 overflow 에 오른쪽이 잘렸다. 자리는 떠 있는 AI 버튼(bottom-16·52px) 위,
          폭은 화면을 넘지 않게 묶는다(2026-10-12 UAT UX-03) */}
      {toast && typeof document !== 'undefined' && createPortal(
        <div
          className={`fixed right-6 z-(--z-toast) max-w-[min(calc(100vw-3rem),360px)] break-words rounded-lg px-4 py-2.5 text-sm font-medium shadow-lg ${bulkSelection.size > 0 ? 'bottom-36' : 'bottom-32'} ${
            toast.kind === 'ok' ? 'bg-success text-success-fg' : toast.kind === 'warn' ? 'bg-warning text-warning-fg' : 'bg-danger text-danger-fg'
          }`}
          role={toast.kind === 'err' ? 'alert' : 'status'}
        >
          {toast.msg}
        </div>,
        document.body,
      )}

      {showDetail && selectedItem && (
        <RowDetailPanel
          item={selectedItem}
          numbers={outlineNumbers}
          shown={schedules.get(selectedItem.id)}
          outOfRange={outOfRangeIds.has(selectedItem.id)}
          zeroShare={zeroShareIds.has(selectedItem.id)}
          onDeleted={name => setToast({ kind: 'ok', msg: t('wbs.toastDeleted').replace('{name}', () => name) })}
          timeZone={cal.timezone}
          allItems={allFlatItems}
          dependencies={dependencies}
          schedule={dependencySchedule.byId.get(selectedItem.id)}
          onClose={closeDetail}
          editable={isAdmin && !readOnly}
          canAttach={!readOnly && canAttachDeliverable(selectedItem, actor, projectId)}
          canEditDeliverable={!readOnly && canEditDeliverable(selectedItem, actor, projectId)}
          projectId={projectId}
          workspaceId={actorView?.workspaceId ?? null}
          levelLabels={levelLabels}
          extraAxisLabel={extraAxisLabel}
          maxDepth={maxDepth}
          members={members}
          onSelectItem={selectLinkedItem}
          unresolvedRefs={unresolvedDepends[selectedItem.id] ?? EMPTY_REFS}
          predecessorGate={predecessorGate}
          approvedItemIds={approvedItemIds} viewerId={actorView?.userId}
        />
      )}

      {canSelectRows && <p ref={selectionLiveRef} role="status" aria-live="polite" data-wbs-selection-live className="sr-only" />}
      {/* 셀 범위의 낭독(N행 × M열 선택·복사·붙여넣음·지움) — 조회 전용에서도 범위·복사는 되므로 늘 둔다. 글자는 훅이 DOM 에 쓴다(다시 그리지 않는다) */}
      <p ref={cellRange.liveRef} role="status" aria-live="polite" data-wbs-range-live className="sr-only" />
      <WbsCellRangeDialog job={cellRange.job} rowLabel={id => itemById.get(id)?.name ?? ''} colLabel={rangeColLabel}
        onConfirm={cellRange.confirm} onClose={cellRange.close} />
      {isAdmin && !readOnly && (
        <WbsBulkBar selectedCount={bulkSelectedCount}
          totalCount={flatRows.length}
          onClearSelection={clearRowSelection}
          onSelectAll={selectAllRows}
          isAllSelected={flatRows.length > 0 && flatRows.every(row => bulkSelection.has(row.id))}
          onOpenPaste={async () => {
            const fields: Array<[string, WbsPasteField]> = [['deliverable', 'deliverable'], ['pstart', 'plannedStart'], ['pend', 'plannedEnd']]
            const columns = fields.filter(([key]) => showCol(key)).map(([, field]) => field)
            if (!columns.length) { setToast({ kind: 'err', msg: t('wbs.paste.noColumns') }); return }
            const ids = flatRows.filter(row => bulkSelection.has(row.id)).map(row => row.id)
            const snapshot = await createWbsBulkSnapshot(projectId, ids)
            if (!snapshot.ok) { setToast({ kind: 'err', msg: snapshot.error }); return }
            setPasteSnapshot({ rows: snapshot.rows, columns })
          }}
          onOpenBulkEdit={async () => {
            const selectedIds = flatRows.filter(row => bulkSelection.has(row.id)).map(row => row.id)
            const snapshot = await createWbsBulkSnapshot(projectId, flatRows.map(row => row.id))
            if (!snapshot.ok) { setToast({ kind: 'err', msg: snapshot.error }); return }
            setBulkSnapshot({ rows: snapshot.rows, selectedIds })
          }} />
      )}
      {pasteSnapshot && <WbsPasteDialog projectId={projectId} rows={pasteSnapshot.rows} columns={pasteSnapshot.columns} extraAxisLabel={extraAxisLabel}
        onClose={() => setPasteSnapshot(null)} onSuccess={() => router.refresh()} />}
      {bulkSnapshot && (
        <WbsBulkEditDialog open projectId={projectId}
          selectedItems={bulkSnapshot.rows.filter(row => bulkSnapshot.selectedIds.includes(row.id))}
          totalCount={bulkSnapshot.rows.length} allItemIdsSnapshot={bulkSnapshot.rows.map(row => row.id)}
          snapshotRows={bulkSnapshot.rows} members={members} extraAxisLabel={extraAxisLabel}
          onClose={() => setBulkSnapshot(null)} onSuccess={() => router.refresh()} />
      )}
      <ConflictResolver
        open={!!cellConflict}
        target={cellConflict?.target}
        fields={cellConflict ? [{ key: cellConflict.field, label: cellConflict.label, mine: cellConflict.mineText, latest: cellConflict.latestText, base: cellConflict.baseText }] : []}
        onKeepMine={keepMineCell}
        onTakeLatest={takeLatestCell}
        onContinue={continueCellEdit}
        busy={busy}
      />
      {impactDialogState && (
        <GanttImpactConfirmDialog
          open={!!impactDialogState}
          item={impactDialogState.item}
          originalStart={impactDialogState.originalStart}
          originalEnd={impactDialogState.originalEnd}
          proposedStart={impactDialogState.proposedStart}
          proposedEnd={impactDialogState.proposedEnd}
          dependencies={dependencies}
          calendar={cal}
          itemById={itemById}
          onConfirm={handleConfirmImpact}
          onCancel={() => setImpactDialogState(null)}
          isSaving={isSavingImpact}
        />
      )}
      </div>
      {fullscreen && <div data-rail-host="fullscreen" className="relative z-(--z-rail) flex min-h-0 shrink-0" />}
    </div>
    </StageLabelsProvider>
  )
}

/* ── FS/SS 의존성 연결선 ── */
function DependencyOverlay({
  dependencies,
  itemById,
  scheduleById,
  criticalDependencyIds,
  cycleTaskIds,
  rowIndex,
  xOf,
  dayPx,
  width,
  height,
  left,
  clipPath,
}: {
  dependencies: TaskDependency[]
  itemById: Map<string, ComputedItem>
  scheduleById: Map<string, TaskSchedule>
  criticalDependencyIds: Set<string>
  cycleTaskIds: Set<string>
  rowIndex: Map<string, number>
  xOf: (date: string) => number
  dayPx: number
  width: number
  height: number
  left: number
  /** 동결 열 침범 방지 clip (frozenClipPath) — 오늘선·이정표 오버레이와 동일 규칙 */
  clipPath: string
}) {
  const uid = useId().replace(/:/g, '')
  const normalMarker = `dependency-arrow-${uid}`
  const criticalMarker = `critical-arrow-${uid}`
  const cycleMarker = `cycle-arrow-${uid}`
  const clampX = (value: number) => Math.min(Math.max(value, 3), Math.max(3, width - 3))

  return (
    <svg
      data-testid="gantt-dependency-overlay"
      className="pointer-events-none absolute z-20 overflow-visible"
      style={{ left, top: 'var(--wbs-head-h)', clipPath }}
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      aria-hidden="true"
    >
      <defs>
        <marker id={normalMarker} markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto" markerUnits="userSpaceOnUse">
          <path d="M0,0 L7,3.5 L0,7 z" fill="var(--color-fg-muted)" />
        </marker>
        <marker id={criticalMarker} markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto" markerUnits="userSpaceOnUse">
          <path d="M0,0 L8,4 L0,8 z" fill="var(--color-critical)" />
        </marker>
        <marker id={cycleMarker} markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto" markerUnits="userSpaceOnUse">
          <path d="M0,0 L8,4 L0,8 z" fill="var(--color-danger)" />
        </marker>
      </defs>
      {dependencies.map(dep => {
        const predecessorRow = rowIndex.get(dep.predecessorId)
        const successorRow = rowIndex.get(dep.successorId)
        if (predecessorRow == null || successorRow == null) return null
        const predecessor = itemById.get(dep.predecessorId)
        const successor = itemById.get(dep.successorId)
        if (!predecessor?.plannedStart || !predecessor.plannedEnd || !successor?.plannedStart) return null
        const predecessorSchedule = scheduleById.get(dep.predecessorId)
        const successorSchedule = scheduleById.get(dep.successorId)
        const predecessorStart = predecessorSchedule?.forecastStart ?? predecessor.plannedStart
        const predecessorEnd = predecessorSchedule?.forecastEnd ?? predecessor.plannedEnd
        const successorStart = successorSchedule?.forecastStart ?? successor.plannedStart
        const sourceX = clampX(dep.type === 'FS' ? xOf(predecessorEnd) + dayPx - 3 : xOf(predecessorStart) + 3)
        const targetX = clampX(xOf(successorStart) + 3)
        const sourceY = (predecessorRow + 0.5) * ROW_H
        const targetY = (successorRow + 0.5) * ROW_H
        // 선행이 끝나자마자 후속이 시작하면 두 x 가 6px 밖에 안 벌어진다. 종전에는 엘보를 목표보다
        // 더 오른쪽으로 빼서 마지막 구간이 오른쪽→왼쪽이 됐고, 화살표가 뒤집혀 ']' 로 보였다.
        // 중점 엘보로 바꿔도 마지막 가로가 3px 라 7px 짜리 화살촉이 모서리에서 뭉개졌다.
        // 그래서 이 구간만 세로로 내려오며 끝낸다 — 화살표가 아래를 향하고 행 높이만큼 여유가 생긴다.
        const forward = targetX >= sourceX
        const enoughRoom = Math.abs(targetX - sourceX) >= 18
        // 막대는 h-3.5(14px)를 행 중심에 걸쳐 그린다 — 윗변이 중심에서 7px 위다. 세로선을 중심까지
        // 끌고 오면 화살촉이 막대 위에 겹쳐 그려지므로 윗변에서 멈춘다.
        const dropIn = forward && !enoughRoom
        const dropEndY = targetY - 7
        const elbowX = enoughRoom
          ? (sourceX + targetX) / 2
          : Math.max(4, Math.min(sourceX, targetX) - 10)
        const critical = criticalDependencyIds.has(dep.id)
        const cycle = cycleTaskIds.has(dep.predecessorId) || cycleTaskIds.has(dep.successorId)
        const color = cycle ? 'var(--color-danger)' : critical ? 'var(--color-critical)' : 'var(--color-fg-muted)'
        const marker = cycle ? cycleMarker : critical ? criticalMarker : normalMarker
        return (
          <path
            key={dep.id}
            data-dep-id={dep.id}
            d={dropIn
              ? `M ${sourceX} ${sourceY} H ${targetX} V ${dropEndY}`
              : `M ${sourceX} ${sourceY} H ${elbowX} V ${targetY} H ${targetX}`}
            fill="none"
            stroke={color}
            strokeWidth={critical || cycle ? 2.25 : 1.25}
            strokeDasharray={cycle ? '2 2' : dep.type === 'SS' ? '5 3' : undefined}
            strokeLinejoin="round"
            markerEnd={`url(#${marker})`}
            opacity={critical || cycle ? 0.95 : 0.7}
          />
        )
      })}
    </svg>
  )
}

/** 트리 밖 행(방어) — 자기 값 그대로 */
const OWN_SCHEDULE = (n: ComputedItem): ShownSchedule => ({ start: n.plannedStart, end: n.plannedEnd, startDerived: false, endDerived: false })
/** 날짜 칸의 글자색 — 기간 밖(경고)이 먼저, 하위에서 계산된 값은 연하게, 직접 입력은 평소 색 */
const dateCellTone = (derived: boolean, outOfRange: boolean) => (outOfRange && !derived ? 'font-semibold text-warning' : derived ? 'italic text-fg-muted' : 'text-fg-secondary')
const dateCellTitle = (derived: boolean, outOfRange: boolean) => (derived ? translate('wbs.derivedSchedule') : outOfRange ? translate('wbs.outOfRangeCell') : undefined)

/* ── 간트 바 ── */
function Bar({
  n,
  schedule,
  xOf,
  dayPx,
  start,
  end,
  derivedTitle,
  onHover,
  onDragStart,
  isDragging = false,
  dragOffsetPx = 0,
}: {
  n: ComputedItem
  schedule?: TaskSchedule
  xOf: (d: string) => number
  dayPx: number
  /** 표시 일정(BUG-12) — 직접 입력이 없는 상위 행은 하위의 min/max 다 */
  start: string
  end: string
  /** 하위에서 계산된 일정이면 그 안내(툴팁). 막대를 옅게 그려 직접 입력한 일정과 구분한다 */
  derivedTitle?: string
  /** 바 위에 마우스가 올라오고 내려갈 때 — 의존성 연결선 표시의 방아쇠. */
  onHover?: (hovering: boolean) => void
  onDragStart?: (e: React.MouseEvent) => void
  isDragging?: boolean
  dragOffsetPx?: number
}) {
  const left = xOf(start)
  const width = Math.max(dayPx * 0.5, xOf(end) + dayPx - left)
  const derivedCls = derivedTitle ? 'opacity-60' : ''
  const pct = Math.min(100, Math.max(0, n.rolledActualPct))
  const pctLabel = `${formatPct1(pct)}%`
  const showInside = width >= 54 && pct >= 45 && n.status !== 'done'
  const showOutside = !showInside && n.status !== 'done'
  const critical = schedule?.critical ?? false
  const shifted = !!schedule && (
    schedule.forecastStart !== schedule.plannedStart || schedule.forecastEnd !== schedule.plannedEnd
  )
  const forecastLeft = schedule ? xOf(schedule.forecastStart) : left
  const forecastWidth = schedule
    ? Math.max(dayPx * 0.5, xOf(schedule.forecastEnd) + dayPx - forecastLeft)
    : width
  const forecastBar = shifted ? (
    <div
      className="absolute bottom-1 h-1.5 rounded-full border border-dashed border-pending bg-pending-weak/70"
      style={{ left: forecastLeft, width: forecastWidth }}
      title={`${schedule!.forecastStart} ~ ${schedule!.forecastEnd}`}
    />
  ) : null

  if (n.depth === 0) {
    return (
      <>
        <div
          data-derived-bar={derivedTitle ? '' : undefined}
          title={derivedTitle}
          className={`absolute top-1/2 h-2.5 -translate-y-1/2 rounded-[3px] bg-phasebar ${derivedCls} ${critical ? 'ring-2 ring-critical ring-offset-1 ring-offset-surface' : ''}`}
          style={{ left, width }}
          onMouseEnter={onHover ? () => onHover(true) : undefined}
          onMouseLeave={onHover ? () => onHover(false) : undefined}
        >
          <div
            className="h-full rounded-[3px] bg-phasebar-fill"
            style={{ width: `${pct}%` }}
          />
          {showOutside && (
            <span
              className={`absolute top-1/2 -translate-y-1/2 whitespace-nowrap pl-1 tabular-nums ${critical ? 'font-semibold text-critical' : 'text-fg-secondary'}`}
              style={{ left: width, fontSize: 'var(--wbs-bar-font, 9px)' }}
            >
              {pctLabel}
            </span>
          )}
        </div>
        {forecastBar}
      </>
    )
  }

  return (
    <>
      {isDragging && (
        <div
          data-testid="gantt-bar-original-dashed"
          className="absolute top-1/2 h-3.5 -translate-y-1/2 rounded-full border border-dashed border-action/70 bg-action/10 pointer-events-none"
          style={{ left, width }}
        />
      )}
      <div
        data-testid={`gantt-bar-${n.id}`}
        data-derived-bar={derivedTitle ? '' : undefined}
        title={derivedTitle}
        className={`absolute top-1/2 h-3.5 -translate-y-1/2 overflow-visible rounded-full select-none ${derivedCls} ${
          onDragStart ? 'cursor-grab active:cursor-grabbing' : ''
        } ${isDragging ? 'shadow-lg ring-2 ring-action z-30' : ''}`}
        style={{ left: left + (isDragging ? dragOffsetPx : 0), width }}
        onMouseDown={onDragStart}
        onMouseEnter={onHover ? () => onHover(true) : undefined}
        onMouseLeave={onHover ? () => onHover(false) : undefined}
      >
        <div className={`h-full overflow-hidden rounded-full bg-plan-track ring-1 ${critical ? 'ring-2 ring-critical ring-offset-1 ring-offset-surface' : 'ring-border'}`}>
          <div
            className={`h-full rounded-full ${STATUS[n.status].bar}`}
            style={{ width: `${pct}%` }}
          />
        </div>
        {showInside && (
          <span
            className={`absolute top-1/2 -translate-x-full -translate-y-1/2 pr-1 font-medium tabular-nums ${BAR_FG[n.status]}`}
            style={{ left: `${pct}%`, fontSize: 'var(--wbs-bar-font, 9px)' }}
          >
            {pctLabel}
          </span>
        )}
        {showOutside && (
          <span
            className={`absolute top-1/2 -translate-y-1/2 whitespace-nowrap pl-1 tabular-nums ${critical ? 'font-semibold text-critical' : 'text-fg-secondary'}`}
            style={{
              left: Math.min(width, Math.max(0, width * pct / 100)),
              fontSize: 'var(--wbs-bar-font, 9px)',
            }}
          >
            {pctLabel}
          </span>
        )}
      </div>
      {forecastBar}
    </>
  )
}
