/**
 * 프로젝트 개요 A안 확장 도메인 모델 — 순수 함수(I/O 0).
 * ① 선행 병목·크리티컬 패스 요약(dependencySchedule 재사용)
 * ② 주간업무 작성 현황·이슈 하이라이트
 * ③ 산출물 제출/누락 현황
 */
import type { ComputedItem, TaskDependency } from './types'
import type { DayCal } from './progress'
import type { WeeklyArea, WeeklySheetRow } from './weeklySheet'
import { computeDependencySchedule } from './dependencySchedule'
import { collectLeaves } from './tree'
import { DEFAULT_DUE_SOON_DAYS, diffDaysCal } from './dashboard'

/* ── ① 선행 병목 & 크리티컬 패스 요약 ── */

export interface DependencyBottleneck {
  itemId: string
  name: string
  /** 이 선행 작업이 미완료/지연 상태여서 직접 영향을 받는 미완료 후행 작업 수 */
  downstreamCount: number
  delayDays: number
  critical: boolean
  plannedEnd: string | null
  actualPct: number
}

export interface DependencyInsights {
  hasDependencies: boolean
  projectForecastEnd: string | null
  projectDelayDays: number
  criticalDelayedCount: number
  blockedCount: number
  cycleCount: number
  bottlenecks: DependencyBottleneck[]
}

const EMPTY_DEP_INSIGHTS: DependencyInsights = {
  hasDependencies: false,
  projectForecastEnd: null,
  projectDelayDays: 0,
  criticalDelayedCount: 0,
  blockedCount: 0,
  cycleCount: 0,
  bottlenecks: [],
}

function flattenAll(roots: readonly ComputedItem[]): ComputedItem[] {
  const out: ComputedItem[] = []
  const walk = (nodes: readonly ComputedItem[]) => {
    for (const n of nodes) {
      out.push(n)
      if (n.children.length > 0) walk(n.children)
    }
  }
  walk(roots)
  return out
}

/**
 * 의존성 스케줄(CPM)에서 PM/PL이 바로 챙길 선행 병목·크리티컬 지연을 추린다.
 * 의존성이 없으면 계산하지 않는다.
 */
export function buildDependencyInsights(
  items: readonly ComputedItem[],
  dependencies: readonly TaskDependency[],
  today: string,
  cal: DayCal,
  limit = 4,
): DependencyInsights {
  if (items.length === 0 || dependencies.length === 0) return EMPTY_DEP_INSIGHTS

  const all = flattenAll(items)
  const byId = new Map(all.map(item => [item.id, item]))
  const schedule = computeDependencySchedule(
    all.map(item => ({
      id: item.id,
      plannedStart: item.plannedStart,
      plannedEnd: item.plannedEnd,
      actualPct: item.rolledActualPct,
    })),
    [...dependencies],
    today,
    cal,
  )

  // 미완료 선행 작업별로 직접 막고 있는 미완료 후행 작업 집합을 센다.
  const downstreamByPred = new Map<string, Set<string>>()
  for (const dep of dependencies) {
    const pred = byId.get(dep.predecessorId)
    const succ = byId.get(dep.successorId)
    if (!pred || !succ) continue
    if (succ.status === 'done') continue
    const predSatisfied = dep.type === 'SS' ? pred.rolledActualPct > 0 : pred.rolledActualPct >= 100
    if (predSatisfied) continue
    const set = downstreamByPred.get(pred.id) ?? new Set<string>()
    set.add(succ.id)
    downstreamByPred.set(pred.id, set)
  }

  let criticalDelayedCount = 0
  for (const id of schedule.criticalTaskIds) {
    const item = byId.get(id)
    const sched = schedule.byId.get(id)
    if (!item || !sched || item.status === 'done') continue
    if (sched.delayDays > 0 || sched.overdue || item.status === 'delayed') {
      criticalDelayedCount++
    }
  }

  const bottlenecks: DependencyBottleneck[] = []
  for (const [predId, downSet] of downstreamByPred) {
    const item = byId.get(predId)
    if (!item || item.status === 'done') continue
    const sched = schedule.byId.get(predId)
    const delayDays = sched?.delayDays ?? 0
    const critical = schedule.criticalTaskIds.has(predId)
    const atRisk = critical || delayDays > 0 || item.status === 'delayed' || Boolean(sched?.overdue)
    if (!atRisk && downSet.size < 2) continue
    bottlenecks.push({
      itemId: item.id,
      name: item.name,
      downstreamCount: downSet.size,
      delayDays,
      critical,
      plannedEnd: item.plannedEnd,
      actualPct: Math.round(item.rolledActualPct),
    })
  }

  bottlenecks.sort((a, b) =>
    Number(b.critical) - Number(a.critical)
    || b.delayDays - a.delayDays
    || b.downstreamCount - a.downstreamCount
    || a.name.localeCompare(b.name, 'ko'),
  )

  return {
    hasDependencies: true,
    projectForecastEnd: schedule.projectForecastEnd,
    projectDelayDays: schedule.projectDelayDays,
    criticalDelayedCount,
    blockedCount: schedule.blockedTaskIds.size,
    cycleCount: schedule.cycleTaskIds.size,
    bottlenecks: bottlenecks.slice(0, limit),
  }
}

/* ── ② 주간업무 작성 현황 ── */

export interface WeeklyIssueHighlight {
  areaId: string
  areaName: string
  snippet: string
}

export interface WeeklyDashboardStatus {
  weekStart: string
  weekLabel: string
  weekRange: string
  hasDocument: boolean
  totalAreas: number
  filledAreas: number
  completionPct: number
  missingAreas: { id: string; name: string }[]
  issueHighlights: WeeklyIssueHighlight[]
}

function isRowFilled(row: WeeklySheetRow | undefined): boolean {
  if (!row) return false
  return Boolean(
    row.thisContent.trim()
    || row.nextContent.trim()
    || row.thisIssue.trim()
    || row.nextIssue.trim(),
  )
}

function firstMeaningfulLine(text: string, maxLen = 88): string {
  const line = text
    .split(/\r?\n/)
    .map(s => s.replace(/^[-*•·\d.)\s]+/, '').trim())
    .find(Boolean) ?? ''
  if (line.length <= maxLen) return line
  return `${line.slice(0, maxLen - 1).trimEnd()}…`
}

export function buildWeeklyDashboardStatus(input: {
  areas: readonly WeeklyArea[]
  rows: readonly WeeklySheetRow[] | null
  weekStart: string
  weekLabel: string
  weekRange: string
}): WeeklyDashboardStatus {
  const activeAreas = input.areas.filter(a => a.active)
  const hasDocument = input.rows !== null
  const rowByArea = new Map((input.rows ?? []).map(r => [r.areaId, r]))

  let filledAreas = 0
  const missingAreas: { id: string; name: string }[] = []
  const issueHighlights: WeeklyIssueHighlight[] = []

  for (const area of activeAreas) {
    const row = rowByArea.get(area.id)
    if (isRowFilled(row)) {
      filledAreas++
      const issueText = row?.thisIssue.trim() || row?.nextIssue.trim() || ''
      if (issueText && issueHighlights.length < 3) {
        const snippet = firstMeaningfulLine(issueText)
        if (snippet) issueHighlights.push({ areaId: area.id, areaName: area.name, snippet })
      }
    } else {
      missingAreas.push({ id: area.id, name: area.name })
    }
  }

  const totalAreas = activeAreas.length
  const completionPct = totalAreas > 0 ? Math.round((filledAreas / totalAreas) * 100) : 0

  return {
    weekStart: input.weekStart,
    weekLabel: input.weekLabel,
    weekRange: input.weekRange,
    hasDocument,
    totalAreas,
    filledAreas,
    completionPct,
    missingAreas,
    issueHighlights,
  }
}

/* ── ③ 산출물 제출/누락 현황 ── */

export type DeliverableMissingReason = 'done_missing' | 'overdue_missing' | 'due_soon_missing'

export interface DeliverableAttentionItem {
  itemId: string
  taskName: string
  deliverableName: string
  reason: DeliverableMissingReason
  plannedEnd: string | null
  dday: number | null
}

export interface DeliverableDashboardStatus {
  total: number
  submitted: number
  submissionPct: number
  missingDoneCount: number
  missingUrgentCount: number
  attentionList: DeliverableAttentionItem[]
}

const REASON_ORDER: Record<DeliverableMissingReason, number> = {
  done_missing: 0,
  overdue_missing: 1,
  due_soon_missing: 2,
}

export function buildDeliverableStatus(
  items: readonly ComputedItem[],
  attachedItemIds: ReadonlySet<string>,
  today: string,
  dueSoonDays: number = DEFAULT_DUE_SOON_DAYS,
  limit = 5,
): DeliverableDashboardStatus {
  const deliverableLeaves = collectLeaves([...items]).filter(
    l => Boolean(l.deliverable && l.deliverable.trim().length > 0),
  )

  let submitted = 0
  let missingDoneCount = 0
  let missingUrgentCount = 0
  const attention: DeliverableAttentionItem[] = []

  for (const l of deliverableLeaves) {
    if (attachedItemIds.has(l.id)) {
      submitted++
      continue
    }

    const dday = l.plannedEnd ? diffDaysCal(today, l.plannedEnd) : null
    if (l.status === 'done') {
      missingDoneCount++
      attention.push({
        itemId: l.id,
        taskName: l.name,
        deliverableName: l.deliverable!.trim(),
        reason: 'done_missing',
        plannedEnd: l.plannedEnd,
        dday,
      })
    } else if (l.status === 'delayed' || (dday !== null && dday < 0)) {
      missingUrgentCount++
      attention.push({
        itemId: l.id,
        taskName: l.name,
        deliverableName: l.deliverable!.trim(),
        reason: 'overdue_missing',
        plannedEnd: l.plannedEnd,
        dday,
      })
    } else if (dday !== null && dday >= 0 && dday <= dueSoonDays) {
      missingUrgentCount++
      attention.push({
        itemId: l.id,
        taskName: l.name,
        deliverableName: l.deliverable!.trim(),
        reason: 'due_soon_missing',
        plannedEnd: l.plannedEnd,
        dday,
      })
    }
  }

  attention.sort((a, b) =>
    REASON_ORDER[a.reason] - REASON_ORDER[b.reason]
    || (a.plannedEnd ?? '9999-99-99').localeCompare(b.plannedEnd ?? '9999-99-99')
    || a.taskName.localeCompare(b.taskName, 'ko'),
  )

  const total = deliverableLeaves.length
  return {
    total,
    submitted,
    submissionPct: total > 0 ? Math.round((submitted / total) * 100) : 0,
    missingDoneCount,
    missingUrgentCount,
    attentionList: attention.slice(0, limit),
  }
}
