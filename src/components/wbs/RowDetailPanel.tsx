'use client'
import { CustomFieldValuesEditor } from '@/components/fields/CustomFieldValuesEditor'
import type { PredecessorGate } from '@/lib/domain/agentWork'
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { useRouter } from 'next/navigation'
import { AlertTriangle, X, FileText, Pencil, Plus, ChevronUp, ChevronDown, ChevronRight, Trash2, Paperclip, Upload, GitBranchPlus, GitBranch } from 'lucide-react'
import type { ComputedItem, DependencyType, OwnerKind, ProjectMember, TaskDependency, TeamCode } from '@/lib/domain/types'
import type { TaskSchedule } from '@/lib/domain/dependencySchedule'
import { evaluateStartReadiness, type PredecessorState } from '@/lib/domain/dependencyReadiness'
import {
  getChangeLogs, updateWbsFields, updateDeliverable, addWbsItem, addSubAct, deleteWbsItem, moveWbsItem,
  addTaskDependency, removeTaskDependency, type ChangeLogEntry,
} from '@/app/actions/wbs'
import { availableSubActTeams, willDiscardActual } from '@/lib/domain/subact'
import { canAddChild, canSplit } from '@/lib/domain/wbsAffordance'
import { getAttachmentUrl, listAttachments, recordAttachment, removeAttachment, type AttachmentList } from '@/app/actions/attachments'
import { LoadErrorNotice } from '@/components/ui/LoadErrorNotice'
import { ConflictResolver } from '@/components/ui/ConflictResolver'
import { removeErrorKey } from '@/lib/attachments/removeErrors'
import { wbsToastText } from '@/lib/wbs/actionErrors'
import { moveExpectation } from '@/lib/wbs/moveExpectation'
import { makeStoragePath } from '@/lib/domain/storagePath'
import { stampedFileName } from '@/lib/domain/minutes'
import { formatWeightPct, formatPct1, fmtSize } from '@/lib/domain/format'
import { DependencyEgoGraph, type EgoNode } from './DependencyEgoGraph'
import { LevelBadge, OwnerBadges, STATUS, StatusChip, fmtDate } from './shared'
import { WBS_NAME_MAX } from '@/lib/domain/wbsValueRules'
import type { ShownSchedule } from '@/lib/domain/wbsDerived'
import { WbsAssigneeStagePanel } from './WbsAssigneeStagePanel'
import { ChangeHistoryList } from './ChangeHistoryList'
import { WbsMinuteSourceSection } from './WbsMinuteSourceSection'
import { useLocale } from '@/components/providers/LocaleProvider'
import { useTeamCodes, useTeamLabel, useTeamSlot } from '@/components/app/TeamsProvider'
import { RightRail, useRightRailOptional, useShellSidebarWidth, useRailMode } from '@/components/app/RightRail'
import { INSPECTOR_WIDTH, clampInspectorWidth, inspectorRailWidth } from '@/lib/wbs/inspectorWidth'
import type { DictKey } from '@/lib/i18n/dict'
const EMPTY_MEMBERS: ProjectMember[] = []
// 매 렌더 새 리터럴이면 readiness useMemo 가 매번 다시 돈다 — 모듈 상수로 고정.
const EMPTY_REFS: string[] = []
const EMPTY_NUMBERS: ReadonlyMap<string, string> = new Map()

/** WBS 행 상세 패널 — 읽기(개요/담당/일정/진척/산출물 + 변경 이력)
 *  + 관리자 편집(이름·일정·산출물 수정, 하위 추가, 순서 이동, 삭제). */
export function RowDetailPanel({
  item, allItems = [], dependencies = [], schedule, onClose, editable = false, canAttach = false,
  canEditDeliverable = false, projectId, workspaceId = null, levelLabels, maxDepth = null,
  members = EMPTY_MEMBERS, onSelectItem, unresolvedRefs = EMPTY_REFS, timeZone,
  predecessorGate = 'reached', approvedItemIds, viewerId, extraAxisLabel = null, numbers = EMPTY_NUMBERS, shown, outOfRange = false, zeroShare = false, onDeleted,
}: {
  item: ComputedItem
  /** 개요 번호(항목 id → 1.2.1) — 표의 번호 열과 같은 계산(wbsDerived.outlineNumbers)을 숙주가 넘긴다. 저장 code 는 보이지 않는다(BUG-05) */
  numbers?: ReadonlyMap<string, string>
  /** 표시 일정(BUG-12) — 직접 입력이 없으면 하위에서 계산한 값. 없으면 항목의 값 그대로 */
  shown?: ShownSchedule
  /** 직접 입력한 일정이 프로젝트 기간을 벗어났는가(BUG-14) */
  outOfRange?: boolean
  /** 형제의 가중치 합이 이미 100% 이상이라 이 미지정 항목의 몫이 0 이다 — '남은 몫 균등' 대신 0% 를 알린다 */
  zeroShare?: boolean
  /** 삭제가 끝났다 — 패널은 닫히므로 숙주가 완료를 알린다(토스트) */
  onDeleted?: (name: string) => void
  allItems?: ComputedItem[]
  dependencies?: TaskDependency[]
  schedule?: TaskSchedule
  onClose: () => void
  editable?: boolean
  canAttach?: boolean
  /** 산출물 텍스트 인라인 편집 권한 — 관리자 또는 담당팀(첨부와 동일). editable(관리자 전체 폼)과 별개. */
  canEditDeliverable?: boolean
  projectId: string
  /** 프로젝트의 워크스페이스(서버의 toProjectActorView) — 산출물 첨부 저장 경로 scope. null 이면 업로드하지 않는다. */
  workspaceId?: string | null
  /** 프로젝트별 depth 라벨(§7.3 ProjectConfig) — 상위(WbsGanttSheet)가 서버 페이지에서 받아 전파. */
  levelLabels: string[]
  /** 프로젝트의 추가 축 이름(core.extra_axis_label) — 변경 이력의 그 칸 이름. null 은 사전 기본 문구 */
  extraAxisLabel?: string | null
  /** 프로젝트별 최대 깊이(§7.3 ProjectConfig, null=무제한) — 자식 추가 어포던스 판정(canAddChild)에 사용. */
  maxDepth?: number | null
  /** 프로젝트 로스터 — 담당·단계 섹션(WbsAssigneeStagePanel)의 담당자 셀렉트 데이터 소스(§2.5). */
  members?: ProjectMember[]
  /** 선행·후속 항목 클릭 시 그 작업으로 상세를 갈아끼운다. 미제공이면 항목은 클릭 불가 텍스트로 남는다. */
  onSelectItem?: (id: string) => void
  /**
   * 이 작업의 depends 중 프로젝트에서 해석되지 않은 external_ref.
   * claim 게이트는 이것을 미충족으로 보고 409 를 내므로 목록에서 빼면 화면이 위장한다.
   */
  unresolvedRefs?: string[]
  /** 변경 이력 시각의 시간대 — 서버가 내려준 프로젝트 calendar.timezone(계획 P8, A-4 리뷰 N7) */
  timeZone: string
  /** 프로젝트의 선행 기준(SP5b D21) — spec 선행 판정이 claim 게이트와 같은 기준이 되게 숙주가 넘긴다. 생략은 reached(현행) */
  predecessorGate?: PredecessorGate
  /** approved 주문이 있는 항목 id(SP5b D21 — claim 게이트의 승인 축). agents 모듈이 꺼진 프로젝트는 숙주가 주지 않는다(= false) */
  approvedItemIds?: readonly string[]
  viewerId?: string
}) {
  const router = useRouter()
  const { t } = useLocale()
  const allTeamCodes = useTeamCodes()
  const slotOf = useTeamSlot()
  const teamLabelOf = useTeamLabel()
  const rail = useRightRailOptional()
  const sidebarWidth = useShellSidebarWidth()
  const railMode = useRailMode(sidebarWidth, { sync: true })
  const [viewport, setViewport] = useState(() => typeof window === 'undefined' ? 1440 : window.innerWidth)
  useEffect(() => {
    const on = () => setViewport(window.innerWidth)
    window.addEventListener('resize', on)
    return () => window.removeEventListener('resize', on)
  }, [])
  const [logs, setLogs] = useState<ChangeLogEntry[] | null>(null)
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [confirmDel, setConfirmDel] = useState(false)
  const [addName, setAddName] = useState<string | null>(null) // null=닫힘
  const [subOpen, setSubOpen] = useState(false)               // SUB-ACT 추가 폼 열림
  const [subTeam, setSubTeam] = useState<TeamCode | null>(null)
  const [subKind, setSubKind] = useState<OwnerKind>('primary')
  const [delivEditing, setDelivEditing] = useState(false)   // 산출물 인라인 편집(전체 폼과 별개)
  const [delivDraft, setDelivDraft] = useState('')
  const [delivBusy, setDelivBusy] = useState(false)
  const [delivErr, setDelivErr] = useState<string | null>(null)
  const [dependencyOpen, setDependencyOpen] = useState(false)
  // 기본은 그래프 — 의존성은 선행·후행의 방향과 갈래가 본체라 목록으로는 그걸 못 보여준다.
  // 목록은 삭제 버튼이 붙는 편집용으로 남긴다. 세션 상태로만 둔다(저장 안 함).
  const [depView, setDepView] = useState<'list' | 'graph'>('graph')
  // 명세 챕터와 같은 접기. 기본은 펼침 — 접힘이 기본이면 시작 가능 배너까지 한 번 더 눌러야 보인다.
  const [depBodyOpen, setDepBodyOpen] = useState(true)
  const [predecessorId, setPredecessorId] = useState('')
  const [dependencyType, setDependencyType] = useState<DependencyType>('FS')
  const [lagDays, setLagDays] = useState('0')
  const [dependencyBusy, setDependencyBusy] = useState(false)
  const [dependencyErr, setDependencyErr] = useState<string | null>(null)
  type FieldForm = { name: string; start: string; end: string; deliverable: string }
  const formOf = (): FieldForm => ({ name: item.name, start: item.plannedStart ?? '', end: item.plannedEnd ?? '', deliverable: item.deliverable ?? '' })
  const [form, setForm] = useState<FieldForm>(formOf)
  // 저장 충돌(SPU1, 개정 §5.8) — formBase 는 폼이 서버 값과 맞춰진 때의 값(저장의 기대값). 편집 중에 서버 값이 바뀌어도 폼을 닫거나 덮지 않고,
  // 저장할 때 서버가 가려 준 충돌을 비교(ConflictResolver)로 보인다. delivBase 는 산출물 인라인 편집의 같은 것.
  const [formBase, setFormBase] = useState<FieldForm>(formOf)
  const [fieldConflict, setFieldConflict] = useState<Partial<FieldForm> | null>(null)
  const [delivBase, setDelivBase] = useState<string | null>(null)
  const [delivConflict, setDelivConflict] = useState<{ latest: string | null } | null>(null)
  const editingRef = useRef(false)
  editingRef.current = editing

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  // 다른 항목으로 바뀌면 편집 상태를 모두 접는다. 같은 항목의 값이 바뀐 것(내 저장·남의 저장·새로고침)으로는 접지 않는다 —
  // 접으면 치던 입력이 말없이 사라진다(SPU1 — 조용히 버리지 않는다).
  useEffect(() => {
    setEditing(false); setConfirmDel(false); setAddName(null); setErr(null)
    setSubOpen(false); setSubTeam(null); setSubKind('primary')
    setDelivEditing(false); setDelivErr(null)
    setFieldConflict(null); setDelivConflict(null)
    setDependencyOpen(false); setPredecessorId(''); setDependencyType('FS'); setLagDays('0'); setDependencyErr(null)
  }, [item.id])
  useEffect(() => {
    let alive = true
    setLogs(null)
    // 편집 중이 아니면 폼과 기대값을 서버 값에 맞춘다. 편집 중이면 둘 다 그대로 — 저장 때 서버가 어긋난 칸을 가린다
    if (!editingRef.current) {
      const next = { name: item.name, start: item.plannedStart ?? '', end: item.plannedEnd ?? '', deliverable: item.deliverable ?? '' }
      setForm(next); setFormBase(next)
    }
    getChangeLogs(item.id).then(r => { if (alive) setLogs(r) }).catch(() => { if (alive) setLogs([]) })
    return () => { alive = false }
  }, [item.id, item.name, item.plannedStart, item.plannedEnd, item.deliverable])

  const canChild = canAddChild(item.depth, maxDepth)
  // SUB-ACT 추가는 스스로 SUB-ACT 가 아니고, 자식이 없거나 자식 전원이 이미 SUB-ACT 일 때만
  // (addSubAct 서버 가드 ①②와 동치 — 기존 SUB-ACT 형제에 팀을 추가하는 경로는 리프가 아니어도 허용).
  const isAct = canSplit(item.isOwnerSplit, item.children.some(c => !c.isOwnerSplit))
  const subTeams = useMemo(() => availableSubActTeams(item.children, allTeamCodes), [item.children, allTeamCodes])
  const flipWarn = willDiscardActual(item.children.length, item.actualPct)
  const itemById = useMemo(() => new Map(allItems.map(candidate => [candidate.id, candidate])), [allItems])
  // spec 선행 판정 재료(SP5b D21) — claim 게이트와 같은 입력: 단계·승인 주문(숙주가 준 맵 — agents 꺼짐이면 없음 = false)·실적·dev_workflow
  const readinessById = useMemo(() => {
    const approved = new Set(approvedItemIds ?? [])
    return new Map(allItems.map(c => [c.id, { ...c, orderApproved: approved.has(c.id) }]))
  }, [allItems, approvedItemIds])
  const incomingDependencies = useMemo(
    () => dependencies.filter(dep => dep.successorId === item.id),
    [dependencies, item.id],
  )
  const outgoingDependencies = useMemo(
    () => dependencies.filter(dep => dep.predecessorId === item.id),
    [dependencies, item.id],
  )
  // 선행 충족 판정 — 이 작업을 지금 시작할 수 있는지와, 선행 각 건의 충족 여부.
  const readiness = useMemo(
    () => evaluateStartReadiness(
      { id: item.id, rolledActualPct: item.rolledActualPct, stage: item.stage ?? null },
      incomingDependencies,
      readinessById,
      unresolvedRefs,
      predecessorGate,
    ),
    [item.id, item.rolledActualPct, item.stage, incomingDependencies, readinessById, unresolvedRefs, predecessorGate],
  )
  const relationBadge = (dep: TaskDependency) => `${dep.type}${dep.lagDays > 0 ? ` +${dep.lagDays}` : ''}`
  const egoPredecessors = useMemo<EgoNode[]>(() => [
    ...incomingDependencies.map(dep => ({
      key: dep.id,
      item: itemById.get(dep.predecessorId) ?? null,
      state: readiness.byDependencyId.get(dep.id) ?? 'unknown',
      imported: dep.origin === 'spec',
      badge: relationBadge(dep),
    })),
    // 목록 뷰와 같은 재료를 쓴다 — 그래프에서 빠지면 그 뷰에서만 위장이 되살아난다.
    ...unresolvedRefs.map(ref => ({
      key: `unresolved:${ref}`,
      item: null,
      fallbackLabel: lastRefSegment(ref),
      state: 'unknown' as const,
      imported: true,
      badge: 'FS',
    })),
  ], [incomingDependencies, itemById, readiness, unresolvedRefs])
  const egoSuccessors = useMemo<EgoNode[]>(() => outgoingDependencies.map(dep => ({
    key: dep.id,
    item: itemById.get(dep.successorId) ?? null,
    state: null,
    imported: dep.origin === 'spec',
    badge: relationBadge(dep),
  })), [outgoingDependencies, itemById])
  const predecessorCandidates = useMemo(() => {
    // 이미 연결된 선행은 후보에서 뺀다 — 단 **실제 행(manual)만** 센다.
    // wbs.md 에서 합성된 선행까지 빼면 그 쌍에 FS/SS·lag 를 얹을 길이 사라진다(병합 전에는 되던 일).
    // 실제 행을 얹으면 병합 규칙상 그쪽이 이기므로 합성 행과 겹쳐 그려지지도 않는다.
    const existing = new Set(
      incomingDependencies.filter(dep => dep.origin === 'manual').map(dep => dep.predecessorId),
    )
    const nextById = new Map<string, string[]>()
    dependencies.forEach(dep => nextById.set(dep.predecessorId, [...(nextById.get(dep.predecessorId) ?? []), dep.successorId]))
    const wouldCycle = (candidateId: string) => {
      const seen = new Set<string>()
      const stack = [item.id]
      while (stack.length) {
        const id = stack.pop()!
        if (id === candidateId) return true
        if (seen.has(id)) continue
        seen.add(id)
        stack.push(...(nextById.get(id) ?? []))
      }
      return false
    }
    return allItems.filter(candidate =>
      candidate.id !== item.id && candidate.plannedStart && candidate.plannedEnd &&
      !existing.has(candidate.id) && !wouldCycle(candidate.id),
    )
  }, [allItems, dependencies, incomingDependencies, item.id])
  // 남은 팀이 하나뿐이면(유추가 아니라 유일 선택지) 폼을 열 때 자동 선택 — 클릭 한 번 절약.
  useEffect(() => {
    if (subOpen && !subTeam && subTeams.length === 1) setSubTeam(subTeams[0])
  }, [subOpen, subTeam, subTeams])

  /** dictFallback 이 있으면 액션 문구를 사전으로 바꿔 그린다(표 밖이면 그 키) — 표(actionErrors)의 문구를 돌려주는 액션만 넘긴다 */
  async function run(fn: () => Promise<{ ok: boolean; error?: string }>, after?: () => void, dictFallback?: DictKey) {
    setBusy(true); setErr(null)
    const res = await fn()
    setBusy(false)
    if (!res.ok) { setErr(dictFallback ? wbsToastText(t, res.error, dictFallback) : (res.error ?? t('wbs.errGeneric'))); return }
    after?.()
    router.refresh()
  }

  const openEdit = () => { const next = formOf(); setForm(next); setFormBase(next); setErr(null); setEditing(true) }
  // base: 비교에서 '내 값으로 저장'을 고른 재저장 — 사용자가 본 서버 값(최신)을 기대값으로 쓴다
  async function saveFields(base: FieldForm = formBase) {
    setBusy(true); setErr(null)
    const res = await updateWbsFields(item.id, {
      name: form.name,
      plannedStart: form.start || null,
      plannedEnd: form.end || null,
      deliverable: form.deliverable || null,
    }, { name: base.name, plannedStart: base.start || null, plannedEnd: base.end || null, deliverable: base.deliverable || null })
    setBusy(false)
    if (res.ok) { setEditing(false); router.refresh(); return }
    if (res.conflict && res.latest) {
      // 충돌 — 폼과 입력을 둔 채 어긋난 칸만 비교로 보인다
      const l = res.latest
      setFieldConflict({
        ...(l.name !== undefined ? { name: l.name } : {}), ...(l.plannedStart !== undefined ? { start: l.plannedStart ?? '' } : {}),
        ...(l.plannedEnd !== undefined ? { end: l.plannedEnd ?? '' } : {}), ...(l.deliverable !== undefined ? { deliverable: l.deliverable ?? '' } : {}),
      })
      return
    }
    setErr(res.error ?? t('wbs.errGeneric'))
  }
  const keepMineFields = () => {
    if (!fieldConflict) return
    const base = { ...formBase, ...fieldConflict }
    setFormBase(base); setFieldConflict(null)
    void saveFields(base)
  }
  const takeLatestFields = () => { setFieldConflict(null); setEditing(false); setErr(null); router.refresh() }

  const openDeliv = () => { setDelivDraft(item.deliverable ?? ''); setDelivBase(item.deliverable ?? null); setDelivErr(null); setDelivEditing(true) }
  async function saveDeliv(base: string | null = delivBase) {
    setDelivBusy(true); setDelivErr(null)
    const res = await updateDeliverable(item.id, delivDraft.trim() || null, base)
    setDelivBusy(false)
    if (res.ok) { setDelivEditing(false); router.refresh(); return }
    if (res.conflict && res.latest !== undefined) { setDelivConflict({ latest: res.latest }); return }
    setDelivErr(res.error ?? t('wbs.errGeneric'))
  }
  const keepMineDeliv = () => {
    if (!delivConflict) return
    const base = delivConflict.latest
    setDelivBase(base); setDelivConflict(null)
    void saveDeliv(base)
  }
  const takeLatestDeliv = () => { setDelivConflict(null); setDelivEditing(false); setDelivErr(null); router.refresh() }
  const FIELD_LABEL: Record<keyof FieldForm, DictKey> = { name: 'wbs.fieldName', start: 'wbs.colPlannedStart', end: 'wbs.colPlannedEnd', deliverable: 'wbs.colDeliverable' }

  const addChild = () => {
    if (!canChild || !addName?.trim()) return
    // addWbsItem 은 사전 표의 문구만 돌려준다(SP4 D52 — 받은 문구를 그대로 그리지 않는다)
    run(() => addWbsItem(projectId, item.id, addName.trim()), () => setAddName(null), 'wbs.toastAddFail')
  }
  const addSub = () => {
    if (!subTeam) return
    run(() => addSubAct(item.id, subTeam, subKind), () => { setSubOpen(false); setSubTeam(null); setSubKind('primary') })
  }
  // 지워지는 하위 수 — 확인 문구가 범위를 말한다(삭제는 되돌릴 수 없다: 하위·이력·첨부·의존성이 함께 지워진다)
  const descendantCount = (function count(n: ComputedItem): number { return n.children.reduce((s, c) => s + 1 + count(c), 0) })(item)
  const doDelete = () => { const name = item.name; run(() => deleteWbsItem(item.id), () => { onDeleted?.(name); onClose() }) }
  // 순서 이동은 내가 본 자리(부모·sort_order·맞바꿀 이웃)를 싣는다(SPU1, 개정 §5.8). 그새 남이 순서를 바꿨으면 서버가 옮기지 않는다 —
  // 비교할 '값'이 없는 조작이라 알리고 다시 읽는다(낡은 화면에서 한 번 더 누르면 엉뚱한 이웃과 바뀐다)
  async function move(dir: 'up' | 'down') {
    setBusy(true); setErr(null)
    const res = await moveWbsItem(item.id, dir, moveExpectation(item, allItems, dir))
    setBusy(false)
    if (!res.ok && !res.conflict) { setErr(res.error ?? t('wbs.errGeneric')); return }
    if (res.conflict) setErr(t('common.changedMeanwhile'))
    router.refresh()
  }

  async function addDependency() {
    const lag = Number(lagDays)
    if (!predecessorId || !Number.isInteger(lag) || lag < 0 || lag > 365) {
      setDependencyErr(t('wbs.dependencyInputError'))
      return
    }
    setDependencyBusy(true); setDependencyErr(null)
    const result = await addTaskDependency(projectId, predecessorId, item.id, dependencyType, lag)
    setDependencyBusy(false)
    if (!result.ok && !result.conflict) { setDependencyErr(result.error ?? t('wbs.errGeneric')); return }
    // 그새 다른 사람이 같은 연결을 이었다 — 실패가 아니다. 알리고 다시 읽어 그 연결을 보인다(SPU1)
    if (result.conflict) setDependencyErr(t('common.changedMeanwhile'))
    setDependencyOpen(false); setPredecessorId(''); setLagDays('0')
    router.refresh()
  }

  async function removeDependency(id: string) {
    setDependencyBusy(true); setDependencyErr(null)
    const result = await removeTaskDependency(id)
    setDependencyBusy(false)
    if (!result.ok && !result.conflict) { setDependencyErr(result.error ?? t('wbs.errGeneric')); return }
    // 이미 지워진 연결 — 알리고 다시 읽어 목록에서 걷는다(SPU1)
    if (result.conflict) setDependencyErr(t('common.changedMeanwhile'))
    router.refresh()
  }

  // ── 패널 폭 드래그 조절 — 범위 320~640, 병치는 본문 최소 폭을 우선 확보한다. ──
  // 초기 렌더는 SSR 과 동일한 기본값으로 그리고, 저장값은 마운트 후 적용(하이드레이션 파리티).
  const [panelWidth, setPanelWidth] = useState<number>(INSPECTOR_WIDTH.default)
  const panelWidthRef = useRef<number>(INSPECTOR_WIDTH.default)
  useEffect(() => {
    // localStorage 는 프라이빗 모드·일부 테스트 환경에서 없거나 던진다 — 실패는 기본 폭 유지.
    let saved: number | null = null
    try {
      const raw = window.localStorage?.getItem('wbs.detailPanelWidth')
      saved = raw == null ? null : Number(raw)
    } catch { /* 기본 폭 */ }
    const w = clampInspectorWidth(saved)
    panelWidthRef.current = w
    setPanelWidth(w)
  }, [])
  function startResize(e: React.PointerEvent<HTMLDivElement>) {
    e.preventDefault()
    const handle = e.currentTarget
    handle.setPointerCapture(e.pointerId)
    const prevUserSelect = document.body.style.userSelect
    document.body.style.userSelect = 'none' // 드래그 중 본문 텍스트 선택 방지
    const onMove = (ev: PointerEvent) => {
      const wanted = window.innerWidth - ev.clientX
      const w = rail && railMode === 'side' ? inspectorRailWidth(wanted, window.innerWidth, sidebarWidth) : clampInspectorWidth(wanted)
      panelWidthRef.current = w
      setPanelWidth(w)
    }
    const onUp = () => {
      document.body.style.userSelect = prevUserSelect
      handle.removeEventListener('pointermove', onMove)
      handle.removeEventListener('pointerup', onUp)
      handle.removeEventListener('pointercancel', onUp)
      try { window.localStorage?.setItem('wbs.detailPanelWidth', String(panelWidthRef.current)) } catch { /* 저장 실패는 무시 */ }
    }
    handle.addEventListener('pointermove', onMove)
    handle.addEventListener('pointerup', onUp)
    handle.addEventListener('pointercancel', onUp)
  }
  function resetWidth() {
    panelWidthRef.current = INSPECTOR_WIDTH.default
    setPanelWidth(INSPECTOR_WIDTH.default)
    try { window.localStorage?.removeItem('wbs.detailPanelWidth') } catch { /* 무시 */ }
  }

  const body = (
      <>
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={t('wbs.detailResize')}
          title={t('wbs.detailResize')}
          onPointerDown={startResize}
          onDoubleClick={resetWidth}
          className="absolute left-0 top-0 z-10 h-full w-1.5 cursor-col-resize bg-transparent transition-colors hover:bg-action/40 active:bg-action/60"
        />
        <header className="flex items-start justify-between gap-3 border-b border-border/80 px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <LevelBadge depth={item.depth} isOwnerSplit={item.isOwnerSplit} levelLabels={levelLabels} t={t} />
              {numbers.get(item.id) && <span data-wbs-detail-number className="text-meta font-semibold tabular-nums text-fg-muted">{numbers.get(item.id)}</span>}
            </div>
            {/* 긴 이름은 두 줄까지만 — 200자 이름이 머리를 여덟 줄로 늘려 본문을 가렸다(BUG-23). 전체 이름은 툴팁으로 */}
            <h2 data-wbs-detail-title title={item.name} className="mt-1.5 line-clamp-2 break-all text-[16px] font-bold leading-snug text-fg">{item.name}</h2>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {editable && !editing && (
              <button onClick={openEdit} aria-label={t('common.edit')} className="flex h-8 w-8 items-center justify-center rounded-(--radius-control) text-fg-muted transition hover:bg-surface-hover hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"><Pencil className="h-4 w-4" /></button>
            )}
            <button onClick={onClose} aria-label={t('common.close')} className="flex h-8 w-8 items-center justify-center rounded-(--radius-control) text-fg-muted transition hover:bg-surface-hover hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"><X className="h-4 w-4" /></button>
          </div>
        </header>

        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5">
          {editing ? (
            <section className="space-y-3">
              <label className="block"><span className="mb-1 block text-meta font-semibold text-fg-secondary">{t('wbs.fieldName')}</span>
                <input value={form.name} maxLength={WBS_NAME_MAX} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} className="app-input" /></label>
              {/* 두 날짜 칸은 패널 폭을 따라 나란히(auto-fit) — 폰(320)에서는 반 폭 칸이 날짜(터치 기기 16px 글자)를 달력 아이콘으로
                  가려 한 줄씩 쌓는다. 기본 400px 패널은 종전처럼 나란히다(2026-12-17 반응형 점검) */}
              <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,9.5rem),1fr))] gap-3">
                <label className="block"><span className="mb-1 block text-meta font-semibold text-fg-secondary">{t('wbs.colPlannedStart')}</span>
                  <input type="date" value={form.start} onChange={e => setForm(f => ({ ...f, start: e.target.value }))} className="app-input px-2 text-xs" /></label>
                <label className="block"><span className="mb-1 block text-meta font-semibold text-fg-secondary">{t('wbs.colPlannedEnd')}</span>
                  <input type="date" value={form.end} onChange={e => setForm(f => ({ ...f, end: e.target.value }))} className="app-input px-2 text-xs" /></label>
              </div>
              <label className="block"><span className="mb-1 block text-meta font-semibold text-fg-secondary">{t('wbs.colDeliverable')}</span>
                <input value={form.deliverable} onChange={e => setForm(f => ({ ...f, deliverable: e.target.value }))} className="app-input" placeholder={t('wbs.deliverablePlaceholder')} /></label>
              {err && <p className="text-xs font-medium text-danger">{err}</p>}
              <div className="flex gap-2">
                <button onClick={() => void saveFields()} disabled={busy} className="btn btn-primary flex-1">{busy ? t('wbs.saving') : t('common.save')}</button>
                <button onClick={() => { setEditing(false); setErr(null) }} className="btn btn-ghost">{t('common.cancel')}</button>
              </div>
            </section>
          ) : (
            <>
              <section className="grid grid-cols-3 gap-2">
                <Stat label={t('wbs.colPlannedPct')} value={`${formatPct1(item.plannedPct)}%`} />
                <Stat label={t('wbs.colActualPct')} value={`${formatPct1(item.rolledActualPct)}%`} />
                <Stat label={t('wbs.colAchievement')} value={item.achievement == null ? '—' : `${item.achievement}%`} />
              </section>
              {/* 개요 표(2026-08-28) — 아이콘 카드 4행이 세로로 44px 씩 먹던 것을 라벨·값 2열로.
                  상태도 같은 표에 넣는다: 라벨·값 쌍이라 성격이 같고, 떠 있던 한 줄이 사라진다. */}
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 border-y border-border/50 py-2.5">
                <DlRow label={t('wbs.colStatus')}>
                  <span className={`chip ${STATUS[item.status].chip}`}>
                    <span className={`h-1.5 w-1.5 rounded-full ${STATUS[item.status].dot}`} />
                    {t(`status.${item.status}` as DictKey)}
                  </span>
                </DlRow>
                <DlRow label={t('wbs.colOwners')}>
                  {item.owners.length ? <OwnerBadges owners={item.owners} /> : <span className="text-fg-muted">{t('wbs.unassigned')}</span>}
                </DlRow>
                <DlRow label={t('wbs.plannedSchedule')}>
                  {/* 날짜 하나는 끊지 않는다 — 좁은 패널에서 '2026-10-' 와 '18' 로 갈렸다. 줄은 ' ~ ' 에서 바뀐다(2026-12-17 반응형 점검) */}
                  <span data-wbs-detail-schedule className="tabular-nums">
                    <span className={`whitespace-nowrap ${shown?.startDerived ? 'italic text-fg-muted' : ''}`}>{fmtDate(shown ? shown.start : item.plannedStart)}</span>
                    {' ~ '}
                    <span className={`whitespace-nowrap ${shown?.endDerived ? 'italic text-fg-muted' : ''}`}>{fmtDate(shown ? shown.end : item.plannedEnd)}</span>
                  </span>
                  {(shown?.startDerived || shown?.endDerived) && <span data-wbs-detail-derived className="block text-meta text-fg-muted">{t('wbs.derivedSchedule')}</span>}
                  {outOfRange && <span data-wbs-detail-out-of-range className="block text-meta font-semibold text-warning">{t('wbs.outOfRangeCell')}</span>}
                </DlRow>
                <DlRow label={t('wbs.colWeight')}>
                  {item.weight == null && zeroShare
                    ? <span data-weight-zero-share className="font-semibold tabular-nums text-warning" title={t('wbs.weightZeroShareTitle')}>{t('wbs.weightZeroShare')}</span>
                    : <span className="tabular-nums">{item.weight == null ? t('wbs.weightEqualSiblings') : formatWeightPct(item.weight)}</span>}
                </DlRow>
                <DlRow label={t('wbs.colDeliverable')} span>
                  {delivEditing ? (
                    <div className="space-y-2 py-0.5">
                      <input autoFocus value={delivDraft} onChange={e => setDelivDraft(e.target.value)}
                        onKeyDown={e => { if (e.key === 'Enter') void saveDeliv(); if (e.key === 'Escape') { setDelivEditing(false); setDelivErr(null) } }}
                        className="app-input" placeholder={t('wbs.deliverablePlaceholder')} />
                      {delivErr && <p className="text-xs font-medium text-danger">{delivErr}</p>}
                      <div className="flex gap-2">
                        <button onClick={() => void saveDeliv()} disabled={delivBusy} className="btn btn-primary h-8 px-3 text-xs">{delivBusy ? t('wbs.saving') : t('common.save')}</button>
                        <button onClick={() => { setDelivEditing(false); setDelivErr(null) }} className="btn btn-ghost h-8 px-3 text-xs">{t('common.cancel')}</button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-start justify-between gap-2">
                      {item.deliverable ? <span className="min-w-0 break-words">{item.deliverable}</span> : <span className="text-fg-muted">{t('common.none')}</span>}
                      {/* 24px 누름 자리(-m-1 로 줄 높이는 그대로) — 14px 아이콘만 누를 수 있었다(2026-12-17 반응형 점검) */}
                      {canEditDeliverable && (
                        <button onClick={openDeliv} aria-label={t('common.edit')} className="-m-1 flex h-6 w-6 shrink-0 items-center justify-center rounded text-fg-muted transition hover:text-fg"><Pencil className="h-3.5 w-3.5" /></button>
                      )}
                    </div>
                  )}
                </DlRow>
              </dl>
            </>
          )}

          {/* 담당(로스터 축)·단계(§2.5) — 팀 단위 owners(위 Field)와 별개인 개인 배정.
              별도 오버레이가 아니라 이 패널의 섹션으로 둔다(리뷰 라운드 1 — 두 번째
              fixed dialog는 aria-modal 뒤에서 키보드·스크린리더로 도달 불가했다). */}
          {!editing && (
            <WbsAssigneeStagePanel itemId={item.id}
              agentContext={approvedItemIds && viewerId ? {
                projectId, viewerId, waiting: !!(readiness.unknownCount || readiness.waitingCount || unresolvedRefs?.length),
                finished: item.stage === 'xx' || (item.actualPct ?? 0) >= 100,
              } : undefined} members={members} editable={editable} hasChildren={item.children.length > 0} unresolvedRefs={unresolvedRefs} />
          )}

          {!editing && (
            <section className="rounded-xl border border-border bg-surface-subtle/40 p-3" aria-label={t('wbs.dependencies')}>
              {/* flex-wrap: 좁은 패널(폰 320)에서는 오른쪽 도구(목록·그래프·선행 추가)가 제목 아래로 내려간다 — 한 줄에 몰면
                  목록·그래프 단추가 한 글자 폭으로 눌렸다(2026-12-17 반응형 점검) */}
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
                <button
                  type="button"
                  onClick={() => setDepBodyOpen(open => !open)}
                  aria-expanded={depBodyOpen}
                  // min-h-6: 글자 한 줄 높이뿐이라 손가락으로 접고 펴기 어려웠다(2026-12-17 반응형 점검)
                  className="flex min-h-6 min-w-0 items-center gap-2 text-xs font-semibold text-fg-muted transition hover:text-fg"
                >
                  {depBodyOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                  <GitBranch className="h-3.5 w-3.5" /> <span className="whitespace-nowrap">{t('wbs.dependencies')}</span>
                </button>
                {depBodyOpen && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {schedule?.critical && (
                    <span className="whitespace-nowrap rounded-full border border-danger/35 bg-danger-weak px-2 py-0.5 text-meta font-bold text-danger">
                      {t('wbs.criticalPath')}
                    </span>
                  )}
                  <div className="flex overflow-hidden rounded-md border border-border" role="group" aria-label={t('wbs.dependencies')}>
                    {(['list', 'graph'] as const).map(mode => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setDepView(mode)}
                        aria-pressed={depView === mode}
                        className={`h-7 whitespace-nowrap px-2 text-meta transition ${
                          depView === mode ? 'bg-action-soft font-semibold text-action' : 'text-fg-secondary hover:text-fg'
                        }`}
                      >
                        {t(mode === 'list' ? 'wbs.depViewList' : 'wbs.depViewGraph')}
                      </button>
                    ))}
                  </div>
                  {editable && (
                    <button
                      type="button"
                      onClick={() => { setDependencyOpen(open => !open); setDependencyErr(null) }}
                      className="btn btn-ghost h-7 px-2 text-meta"
                      aria-expanded={dependencyOpen}
                    >
                      <Plus className="h-3 w-3" /> {t('wbs.addPredecessor')}
                    </button>
                  )}
                </div>
                )}
              </div>

              {depBodyOpen && (
              <>
              {schedule && (schedule.forecastStart !== schedule.plannedStart || schedule.forecastEnd !== schedule.plannedEnd) && (
                <div className="mt-2 rounded-lg border border-pending/25 bg-pending-weak px-2.5 py-2 text-meta text-pending" role="status">
                  <div className="flex items-center justify-between gap-2 font-semibold">
                    <span>{t('wbs.forecastSchedule')}</span>
                    {schedule.forecastConfidence === 'estimated' && <span>{t('wbs.forecastEstimated')}</span>}
                  </div>
                  <div className="mt-0.5 tabular-nums">
                    {fmtDate(schedule.forecastStart)} ~ {fmtDate(schedule.forecastEnd)}
                    {schedule.delayBusinessDays > 0 && ` · +${schedule.delayBusinessDays}${t('wbs.businessDaysUnit')}`}
                  </div>
                </div>
              )}

              {/* 시작 가능 여부 — 선행 FS/SS 충족 판정. unknown(선행 행 소실)은 접어 감추지 않고 그대로 드러낸다. */}
              {(incomingDependencies.length > 0 || unresolvedRefs.length > 0) && (
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                {readiness.started && (
                  <span className="rounded-full border border-progress/35 bg-progress-weak px-2 py-0.5 text-meta font-bold text-progress">
                    {t('wbs.alreadyStarted')}
                  </span>
                )}
                {readiness.unknownCount > 0 ? (
                  <span className="rounded-full border border-danger/35 bg-danger-weak px-2 py-0.5 text-meta font-bold text-danger" role="status">
                    {t('wbs.startUnknown').replace('{n}', String(readiness.unknownCount))}
                  </span>
                ) : readiness.waitingCount > 0 ? (
                  <span className="rounded-full border border-pending/35 bg-pending-weak px-2 py-0.5 text-meta font-bold text-pending" role="status">
                    {t('wbs.startBlocked').replace('{n}', String(readiness.waitingCount))}
                  </span>
                ) : (
                  <span className="rounded-full border border-success/35 bg-success-weak px-2 py-0.5 text-meta font-bold text-success" role="status">
                    {t('wbs.startReady')}
                  </span>
                )}
              </div>
              )}

              {depView === 'graph' ? (
                <div className="mt-2">
                  <DependencyEgoGraph
                    item={item}
                    numbers={numbers}
                    predecessors={egoPredecessors}
                    successors={egoSuccessors}
                    onOpen={onSelectItem}
                    critical={schedule?.critical ?? false}
                    t={t}
                  />
                  {egoPredecessors.length === 0 && egoSuccessors.length === 0 && (
                    <p className="mt-2 text-xs text-fg-muted">{t('wbs.noPredecessors')}</p>
                  )}
                </div>
              ) : (
              <div className="mt-2 space-y-2">
                <div>
                  <div className="mb-1 text-meta font-semibold text-fg-secondary">{t('wbs.predecessors')}</div>
                  {incomingDependencies.length === 0 && unresolvedRefs.length === 0 ? (
                    <p className="text-xs text-fg-muted">{t('wbs.noPredecessors')}</p>
                  ) : (
                    <ul className="space-y-1.5">
                      {incomingDependencies.map(dep => (
                        <DependencyRow
                          key={dep.id}
                          linked={itemById.get(dep.predecessorId) ?? null}
                          number={numbers.get(dep.predecessorId)}
                          badge={`${dep.type}${dep.lagDays > 0 ? ` +${dep.lagDays}` : ''}`}
                          badgeTitle={dep.type === 'FS' ? t('wbs.fsLong') : t('wbs.ssLong')}
                          state={readiness.byDependencyId.get(dep.id) ?? 'unknown'}
                          imported={dep.origin === 'spec'}
                          onOpen={onSelectItem}
                          onRemove={editable && dep.origin === 'manual' ? () => removeDependency(dep.id) : null}
                          removeDisabled={dependencyBusy}
                          t={t}
                        />
                      ))}
                      {/* 해석 못 한 depends — 가리킬 작업이 없어 이동도 삭제도 없다.
                          claim 이 409 를 내는 상태라 목록에서 빼면 '선행 없음 → 시작 가능'으로 위장한다. */}
                      {unresolvedRefs.map(ref => (
                        <DependencyRow
                          key={`unresolved:${ref}`}
                          linked={null}
                          missingLabel={lastRefSegment(ref)}
                          badge="FS"
                          badgeTitle={t('wbs.fsLong')}
                          state="unknown"
                          imported
                          onOpen={undefined}
                          onRemove={null}
                          removeDisabled={dependencyBusy}
                          t={t}
                        />
                      ))}
                    </ul>
                  )}
                </div>

                <div>
                  <div className="mb-1 text-meta font-semibold text-fg-secondary">{t('wbs.successors')}</div>
                  {outgoingDependencies.length === 0 ? (
                    <p className="text-xs text-fg-muted">{t('wbs.noSuccessors')}</p>
                  ) : (
                    <ul className="space-y-1.5">
                      {outgoingDependencies.map(dep => (
                        <DependencyRow
                          key={dep.id}
                          linked={itemById.get(dep.successorId) ?? null}
                          number={numbers.get(dep.successorId)}
                          badge={`${dep.type}${dep.lagDays > 0 ? ` +${dep.lagDays}` : ''}`}
                          badgeTitle={dep.type === 'FS' ? t('wbs.fsLong') : t('wbs.ssLong')}
                          state={null}
                          imported={dep.origin === 'spec'}
                          onOpen={onSelectItem}
                          onRemove={editable && dep.origin === 'manual' ? () => removeDependency(dep.id) : null}
                          removeDisabled={dependencyBusy}
                          t={t}
                        />
                      ))}
                    </ul>
                  )}
                </div>
              </div>
              )}

              {editable && dependencyOpen && (
                <div className="mt-2 space-y-2 rounded-lg border border-border bg-surface p-2.5">
                  {predecessorCandidates.length === 0 ? (
                    <p className="text-xs text-fg-muted">{t('wbs.noDependencyCandidates')}</p>
                  ) : (
                    <>
                      <label className="block">
                        <span className="mb-1 block text-meta font-semibold text-fg-secondary">{t('wbs.predecessorTask')}</span>
                        <select value={predecessorId} onChange={e => setPredecessorId(e.target.value)} className="app-input h-9 text-xs">
                          <option value="">{t('wbs.selectTask')}</option>
                          {predecessorCandidates.map(candidate => (
                            <option key={candidate.id} value={candidate.id}>{numbers.get(candidate.id) ? `${numbers.get(candidate.id)} · ` : ''}{candidate.name}</option>
                          ))}
                        </select>
                      </label>
                      <div className="grid grid-cols-[1fr_88px] gap-2">
                        <label className="block">
                          <span className="mb-1 block text-meta font-semibold text-fg-secondary">{t('wbs.relationType')}</span>
                          <select value={dependencyType} onChange={e => setDependencyType(e.target.value as DependencyType)} className="app-input h-9 text-xs">
                            <option value="FS">{t('wbs.fsLong')}</option>
                            <option value="SS">{t('wbs.ssLong')}</option>
                          </select>
                        </label>
                        <label className="block">
                          <span className="mb-1 block text-meta font-semibold text-fg-secondary">{t('wbs.lagDays')}</span>
                          <input type="number" min="0" max="365" step="1" value={lagDays} onChange={e => setLagDays(e.target.value)} className="app-input h-9 text-xs" />
                        </label>
                      </div>
                      <button type="button" onClick={addDependency} disabled={dependencyBusy || !predecessorId} className="btn btn-primary h-8 w-full text-xs">
                        {dependencyBusy ? t('wbs.saving') : t('wbs.connectTasks')}
                      </button>
                    </>
                  )}
                </div>
              )}
              {dependencyErr && <p className="mt-2 text-xs font-medium text-danger" role="alert">{dependencyErr}</p>}
              </>
              )}
            </section>
          )}

          {/* 관리자 구조 편집 */}
          {editable && !editing && (
            <section className="rounded-xl border border-border bg-surface-subtle/50 p-3">
              <div className="mb-2 text-meta font-semibold text-fg-muted">{t('wbs.structureEdit')}</div>
              <div className="flex flex-wrap gap-2">
                {canChild && (
                  <button onClick={() => setAddName(addName == null ? '' : null)} disabled={busy} className="btn btn-ghost h-8 px-2.5 text-xs">
                    <Plus className="h-3.5 w-3.5" /> {t('wbs.addChild')}
                  </button>
                )}
                {isAct && (
                  <button onClick={() => { setSubOpen(o => !o); setErr(null) }} disabled={busy} className="btn btn-ghost h-8 px-2.5 text-xs">
                    <GitBranchPlus className="h-3.5 w-3.5" /> {t('wbs.addSubAct')}
                  </button>
                )}
                <button onClick={() => void move('up')} disabled={busy} className="btn btn-ghost h-8 px-2.5 text-xs" aria-label={t('wbs.moveUp')}><ChevronUp className="h-3.5 w-3.5" /></button>
                <button onClick={() => void move('down')} disabled={busy} className="btn btn-ghost h-8 px-2.5 text-xs" aria-label={t('wbs.moveDown')}><ChevronDown className="h-3.5 w-3.5" /></button>
                <button onClick={() => setConfirmDel(true)} disabled={busy} className="btn btn-ghost h-8 px-2.5 text-xs text-danger hover:bg-danger-weak"><Trash2 className="h-3.5 w-3.5" /> {t('common.delete')}</button>
              </div>
              {addName != null && canChild && (
                <div className="mt-2 space-y-2">
                  {flipWarn && (
                    <p className="rounded-lg bg-pending-weak px-2.5 py-1.5 text-meta leading-snug text-pending">{t('wbs.addChildLeafWarn')}</p>
                  )}
                  <div className="flex gap-2">
                    <input autoFocus value={addName} maxLength={WBS_NAME_MAX} onChange={e => setAddName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') addChild() }} placeholder={`${levelLabels[item.depth + 1] ?? t('wbs.itemFallback')} ${t('wbs.namePlaceholderSuffix')}`} className="app-input h-8 text-xs" />
                    <button onClick={addChild} disabled={busy || !addName.trim()} className="btn btn-primary h-8 shrink-0 whitespace-nowrap px-3 text-xs">{t('common.add')}</button>
                  </div>
                </div>
              )}
              {isAct && subOpen && (
                <div className="mt-2 space-y-2.5 rounded-lg border border-border bg-surface px-3 py-2.5">
                  {subTeams.length === 0 ? (
                    <p className="text-xs text-fg-muted">{t('wbs.subActAllTeamsUsed')}</p>
                  ) : (
                    <>
                      {flipWarn && (
                        <p className="rounded-lg bg-pending-weak px-2.5 py-1.5 text-meta leading-snug text-pending">{t('wbs.subActLeafWarn')}</p>
                      )}
                      <div>
                        <div className="mb-1 text-meta font-semibold text-fg-secondary">{t('wbs.subActTeam')}</div>
                        <div className="flex flex-wrap gap-1.5">
                          {subTeams.map(tm => {
                            const on = subTeam === tm
                            return (
                              <button key={tm} onClick={() => setSubTeam(tm)}
                                title={teamLabelOf(tm)}
                                className={`inline-flex max-w-full items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold transition ${on ? 'border-action bg-action-soft text-action' : 'border-border text-fg-secondary hover:bg-surface-subtle'}`}>
                                <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${slotOf(tm).bar}`} /><span className="truncate">{teamLabelOf(tm)}</span>
                              </button>
                            )
                          })}
                        </div>
                      </div>
                      <div>
                        <div className="mb-1 text-meta font-semibold text-fg-secondary">{t('wbs.subActKind')}</div>
                        <div className="inline-flex rounded-lg border border-border p-0.5">
                          {(['primary', 'support'] as OwnerKind[]).map(k => (
                            <button key={k} onClick={() => setSubKind(k)}
                              className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${subKind === k ? 'bg-action text-action-fg' : 'text-fg-secondary hover:text-fg'}`}>
                              {k === 'primary' ? `● ${t('wbs.ownerPrimary')}` : `△ ${t('wbs.ownerSupport')}`}
                            </button>
                          ))}
                        </div>
                      </div>
                      <button onClick={addSub} disabled={busy || !subTeam} className="btn btn-primary h-8 w-full px-3 text-xs">{busy ? t('wbs.saving') : t('common.add')}</button>
                    </>
                  )}
                </div>
              )}
              {confirmDel && (
                <div className="mt-2 flex items-center gap-2 rounded-lg bg-danger-weak px-3 py-2 text-xs text-danger">
                  <span className="flex-1" data-wbs-delete-confirm>{descendantCount > 0 ? t('wbs.deleteConfirmChildren').replace('{n}', String(descendantCount)) : t('wbs.deleteConfirm')}</span>
                  <button onClick={doDelete} disabled={busy} className="btn h-7 bg-danger px-2.5 text-xs text-danger-fg">{t('common.delete')}</button>
                  <button onClick={() => setConfirmDel(false)} className="btn btn-ghost h-7 px-2.5 text-xs">{t('common.cancel')}</button>
                </div>
              )}
              {err && !editing && <p className="mt-2 text-xs font-medium text-danger">{err}</p>}
            </section>
          )}

          <CustomFieldValuesEditor rowId={item.id} values={item.custom} canEdit={editable || canEditDeliverable} />

          {/* 산출물 첨부 */}
          <AttachmentSection itemId={item.id} canAttach={canAttach} projectId={projectId} workspaceId={workspaceId} />

          {/* 회의록 원문 — 이 작업을 등록한 회의록 문단(연결이 없으면 그리지 않는다) */}
          <WbsMinuteSourceSection itemId={item.id} />

          {/* 변경 이력 */}
          <ChangeHistoryList logs={logs} timeZone={timeZone} extraAxisLabel={extraAxisLabel} />
        </div>
        <ConflictResolver
          open={!!fieldConflict}
          target={item.name}
          fields={fieldConflict ? (Object.keys(fieldConflict) as Array<keyof FieldForm>).map(k => ({ key: k, label: t(FIELD_LABEL[k]), mine: form[k], latest: fieldConflict[k] ?? '', base: formBase[k] })) : []}
          onKeepMine={keepMineFields} onTakeLatest={takeLatestFields} onContinue={() => setFieldConflict(null)} busy={busy}
        />
        <ConflictResolver
          open={!!delivConflict}
          target={item.name}
          fields={delivConflict ? [{ key: 'deliverable', label: t('wbs.colDeliverable'), mine: delivDraft.trim(), latest: delivConflict.latest ?? '', base: delivBase ?? '' }] : []}
          onKeepMine={keepMineDeliv} onTakeLatest={takeLatestDeliv} onContinue={() => setDelivConflict(null)} busy={delivBusy}
        />
      </>
  )
  const title = `${item.name} ${t('wbs.detailSuffix')}`
  if (rail) return (
    <RightRail occupant="inspector" title={title} onClose={onClose} sidebarWidth={sidebarWidth}
      width={railMode === 'side' ? inspectorRailWidth(panelWidth, viewport, sidebarWidth) : panelWidth} header={null}>
      <div className="relative flex h-full min-h-0 flex-col bg-surface">{body}</div>
    </RightRail>
  )
  return (
    <div className="fixed inset-0 z-(--z-overlay)" role="dialog" aria-modal="true" aria-label={title}>
      <div className="absolute inset-0 bg-fg/20" onClick={onClose} aria-hidden />
      <aside data-wbs-detail-panel style={{ width: panelWidth, maxWidth: '100vw' }} className="absolute right-0 top-0 flex h-full flex-col bg-surface shadow-(--shadow-xl)">{body}</aside>
    </div>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-border/80 bg-surface-subtle/60 px-3 py-2.5 text-center">
      <div className="text-meta font-semibold text-fg-muted">{label}</div>
      <div className="mt-0.5 text-[15px] font-bold tabular-nums text-fg">{value}</div>
    </div>
  )
}

/** 산출물 파일 첨부 — 목록(항목을 읽을 수 있으면 모두) + 다운로드(서버의 can_attach 판정) + 업로드/삭제(관리자 또는 담당팀).
 *  canAttach 는 업로드·삭제 어포던스에만 쓴다 — 읽기 전용 보기에서도 false 라 다운로드 가능 여부와 다르다. */
function AttachmentSection({ itemId, canAttach, projectId, workspaceId }: {
  itemId: string; canAttach: boolean; projectId: string; workspaceId: string | null
}) {
  const router = useRouter()
  const { t } = useLocale()
  // 'threw' = 호출 자체가 던졌다(네트워크 등). 문구는 렌더 때 사전에서 고른다 — t 를 로더 의존성에 넣으면 사전이 바뀔 때마다 다시 부른다.
  const [loaded, setLoaded] = useState<AttachmentList | 'threw' | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const load = useCallback(() => listAttachments(itemId).then(setLoaded).catch(e => {
    console.error('[AttachmentSection] 첨부 목록 호출 실패:', e)
    setLoaded('threw')
  }), [itemId])
  useEffect(() => { setLoaded(null); void load() }, [load])
  // 재시도는 읽어 둔 목록·알림을 걷지 않는다 — 걷으면 재시도 버튼이 사라져 키보드 포커스가 body 로 떨어지고,
  // 권한 unknown 재시도는 이미 보이던 목록까지 '불러오는 중'으로 가린다. 버튼은 남기고 aria-busy 로 도는 중을 알린다.
  const [retrying, setRetrying] = useState(false)
  const refocus = useRef(false)
  const headingRef = useRef<HTMLDivElement>(null)
  const retry = () => {
    if (retrying) return
    refocus.current = true
    setRetrying(true)
    void load().finally(() => setRetrying(false))
  }
  // 재시도가 성공해 알림(과 그 안의 버튼)이 사라졌으면 포커스를 섹션 머리로 옮긴다.
  useEffect(() => {
    if (retrying || !refocus.current) return
    refocus.current = false
    if (!document.activeElement || document.activeElement === document.body) headingRef.current?.focus()
  }, [retrying, loaded])
  const list: AttachmentList | null = loaded === 'threw' ? { ok: false, error: 'threw' } : loaded

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    // 저장 경로 scope — 서버(recordAttachment)가 항목 행의 프로젝트·워크스페이스로 다시 대조한다.
    if (!workspaceId) { setErr(t('wbs.attachNoWorkspace')); return }
    setBusy(true); setErr(null)
    try {
      const path = makeStoragePath({
        workspaceId, projectId, entity: 'deliverables', entityId: itemId, fileName: stampedFileName(file.name, Date.now()),
      })
      const { createBrowserClient } = await import('@/lib/supabase/client')
      const sb = createBrowserClient()
      const up = await sb.storage.from('deliverables').upload(path, file, { upsert: false })
      if (up.error) { setErr(t('wbs.uploadFail') + ': ' + up.error.message); return }
      const res = await recordAttachment(itemId, {
        fileName: file.name, filePath: path, size: file.size, mime: file.type || 'application/octet-stream',
      })
      if (!res.ok) {
        await sb.storage.from('deliverables').remove([path]) // 메타 기록 실패 시 객체 정리
        setErr(res.error ?? t('wbs.attachRecordFail')); return
      }
      load(); router.refresh()
    } catch {
      setErr(t('wbs.uploadError'))
    } finally { setBusy(false) }
  }

  // 내려받기는 클릭 때 60초 링크를 받는다(SP5 B3 과제7) — 목록에는 서명이 없다. 실패는 사전 문구로(액션 문구는 로그 몫).
  // 실패는 그 행에 표시한다(줄 단위 실패 문구 — 글자는 ink, 위험색은 아이콘).
  const [opening, setOpening] = useState<string | null>(null)
  const [linkFailed, setLinkFailed] = useState<string | null>(null)
  async function open(id: string) {
    setOpening(id); setErr(null); setLinkFailed(null)
    try {
      const res = await getAttachmentUrl(itemId, id)
      if (res.ok) window.open(res.url, '_blank', 'noopener,noreferrer')
      else { console.error('[AttachmentSection] 내려받기 링크 실패:', res.error); setLinkFailed(id) }
    } catch (e) {
      console.error('[AttachmentSection] 내려받기 링크 호출 실패:', e)
      setLinkFailed(id)
    } finally { setOpening(null) }
  }

  async function del(id: string) {
    setBusy(true); setErr(null)
    const res = await removeAttachment(id)
    setBusy(false)
    if (!res.ok) {
      // 삭제 도우미의 두 문구는 사전 문구로 — 액션 문구를 그대로 싣지 않는다.
      const key = removeErrorKey(res.error)
      setErr(key ? t(key) : (res.error ?? t('wbs.deleteFail')))
      return
    }
    load(); router.refresh()
  }

  return (
    <section>
      <div className="mb-2 flex items-center justify-between gap-2">
        <div ref={headingRef} tabIndex={-1} data-attach-heading className="flex items-center gap-2 text-xs font-semibold text-fg-muted"><Paperclip className="h-3.5 w-3.5" /> {t('wbs.attachments')}</div>
        {canAttach && (
          <label className="btn btn-ghost h-7 cursor-pointer px-2.5 text-xs">
            <Upload className="h-3.5 w-3.5" /> {busy ? t('wbs.processing') : t('wbs.addFile')}
            <input type="file" className="hidden" onChange={onFile} disabled={busy} />
          </label>
        )}
      </div>
      {err && <p className="mb-2 text-xs font-medium text-danger">{err}</p>}
      {list == null ? (
        <p className="text-sm text-fg-muted">{t('common.loading')}</p>
      ) : !list.ok ? (
        // 던졌든 ok:false 든 화면 문구는 사전의 한 문구 — 액션의 사유(list.error)를 그대로 싣지 않는다.
        <LoadErrorNotice message={t('wbs.attachLoadFail')} onRetry={retry} busy={retrying} />
      ) : list.rows.length === 0 ? (
        <p className="text-sm text-fg-muted">{canAttach ? t('wbs.noAttachmentsAdd') : t('wbs.noAttachments')}</p>
      ) : (
        <>
          {list.download === 'denied' && <p className="mb-2 text-xs text-fg-muted">{t('wbs.attachDownloadDenied')}</p>}
          {list.download === 'unknown' && (
            <div className="mb-2"><LoadErrorNotice message={t('wbs.attachDownloadUnknown')} onRetry={retry} busy={retrying} /></div>
          )}
          <ul className="space-y-1.5">
            {list.rows.map(a => (
              <li key={a.id} className="flex items-center gap-2 rounded-lg border border-border bg-surface-subtle/60 px-2.5 py-2">
                <FileText className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
                {list.download === 'allowed' ? (
                  <button type="button" onClick={() => void open(a.id)} disabled={opening === a.id}
                    className="min-w-0 flex-1 truncate text-left text-[13px] text-action hover:underline" title={a.fileName}>{a.fileName}</button>
                ) : (
                  <span className="min-w-0 flex-1 truncate text-[13px] text-fg" title={a.fileName}>{a.fileName}</span>
                )}
                {a.size != null && <span className="shrink-0 text-meta tabular-nums text-fg-muted">{fmtSize(a.size)}</span>}
                {linkFailed === a.id && <span role="alert" className="flex shrink-0 items-center gap-1 text-meta text-fg"><AlertTriangle aria-hidden className="h-3 w-3 shrink-0 text-danger" />{t('wbs.attachLinkFail')}</span>}
                {canAttach && <button onClick={() => del(a.id)} disabled={busy} aria-label={t('wbs.deleteAttachmentAria')} className="-m-1 flex h-6 w-6 shrink-0 items-center justify-center rounded text-fg-muted transition hover:text-danger"><Trash2 className="h-3.5 w-3.5" /></button>}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}

/** 개요 정의표의 한 행 — dt/dd 를 감싸는 div 는 dl 안에서 유효하다(HTML5). */
/**
 * 개요 한 칸 — 라벨 위, 값 아래.
 *
 * 종전에는 라벨·값을 한 줄에 좌우로 놓고 항목마다 한 행을 썼는데, 다섯 항목이 세로로
 * 쌓여 패널 위쪽을 크게 잡아먹었다. 라벨을 값 위로 올리면 한 칸의 폭이 절반 이하로 줄어
 * 두 칸씩 나란히 놓을 수 있다(다섯 행 → 세 행).
 *
 * `span`=true 는 두 칸을 다 쓴다 — 산출물처럼 길고 편집 입력이 열리는 항목용.
 */
function DlRow({ label, children, span = false }: { label: string; children: React.ReactNode; span?: boolean }) {
  return (
    <div className={`min-w-0 ${span ? 'col-span-2' : ''}`}>
      <dt className="text-meta font-semibold text-fg-muted">{label}</dt>
      <dd className="mt-0.5 min-w-0 text-[13px] text-fg">{children}</dd>
    </div>
  )
}

/** external_ref('<module>/<id>')의 마지막 마디 — 목록에 모듈 접두어까지 늘어놓지 않는다. */
function lastRefSegment(ref: string): string {
  const i = ref.lastIndexOf('/')
  return i >= 0 ? ref.slice(i + 1) : ref
}

/** 선행·후속 한 줄 — 이름(클릭 시 그 작업으로 상세 이동) · 진행 상태 · 관계 배지 · 삭제.
 *  이름만 버튼으로 두는 이유: 행 전체를 버튼으로 감싸면 삭제 버튼이 버튼 안에 중첩된다. */
function DependencyRow({
  linked, number, missingLabel, badge, badgeTitle, state, imported = false, onOpen, onRemove, removeDisabled, t,
}: {
  linked: ComputedItem | null
  /** 그 작업의 개요 번호(표의 번호 열과 같은 값 — 저장 code 가 아니다, BUG-05) */
  number?: string
  /** linked 가 없을 때 이름 자리에 쓸 문자열. 없으면 '알 수 없는 작업'. */
  missingLabel?: string
  badge: string
  badgeTitle: string
  /** 선행일 때만 충족 판정을 붙인다. 후속 행은 null. */
  state: PredecessorState | null
  /** wbs.md depends 에서 합성한 행인가. 정본이 파일이라 화면에서 지워도 다음 import 에 되살아난다. */
  imported?: boolean
  onOpen?: (id: string) => void
  onRemove: (() => void) | null
  removeDisabled: boolean
  t: (k: DictKey) => string
}) {
  const stateStyle: Record<PredecessorState, { label: DictKey; cls: string }> = {
    satisfied: { label: 'wbs.depSatisfied', cls: 'border-success/35 bg-success-weak text-success' },
    waiting: { label: 'wbs.depWaiting', cls: 'border-pending/35 bg-pending-weak text-pending' },
    unknown: { label: 'wbs.depUnknown', cls: 'border-danger/35 bg-danger-weak text-danger' },
  }
  const name = linked?.name ?? missingLabel ?? t('wbs.missingTask')
  const label = (
    <>
      {linked && number && <span className="mr-1 tabular-nums text-fg-muted">{number}</span>}
      {name}
    </>
  )
  return (
    <li className="rounded-lg border border-border bg-surface px-2.5 py-2 text-xs">
      <div className="flex items-center gap-2">
        {linked && onOpen ? (
          <button
            type="button"
            onClick={() => onOpen(linked.id)}
            className="min-w-0 flex-1 truncate text-left text-fg underline-offset-2 transition hover:text-action hover:underline"
            title={`${name} — ${t('wbs.openTaskDetail')}`}
          >
            {label}
          </button>
        ) : (
          <span className="min-w-0 flex-1 truncate text-fg" title={name}>{label}</span>
        )}
        <span className="shrink-0 rounded bg-surface-subtle px-1.5 py-0.5 font-bold text-fg-secondary" title={badgeTitle}>{badge}</span>
        {imported && (
          <span className="shrink-0 rounded bg-surface-subtle px-1.5 py-0.5 text-meta font-bold text-fg-muted" title={t('wbs.depImportedHint')}>
            {t('wbs.depImported')}
          </span>
        )}
        {onRemove && (
          <button type="button" onClick={onRemove} disabled={removeDisabled}
            aria-label={t('wbs.removeDependency')} className="-m-1 flex h-6 w-6 shrink-0 items-center justify-center rounded text-fg-muted transition hover:text-danger">
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      <div className="mt-1 flex items-center gap-1.5">
        {linked ? (
          <>
            <StatusChip status={linked.status} t={t} />
            <span className="tabular-nums text-meta text-fg-secondary">{formatPct1(linked.rolledActualPct)}%</span>
          </>
        ) : (
          <span className="text-meta text-danger">{t('wbs.depUnknown')}</span>
        )}
        {state && (
          <span className={`ml-auto rounded-full border px-2 py-0.5 text-meta font-bold ${stateStyle[state].cls}`}>
            {t(stateStyle[state].label)}
          </span>
        )}
      </div>
    </li>
  )
}
