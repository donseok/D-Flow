/**
 * 아침 현황판의 위험 줄 — 설계 docs/superpowers/specs/2026-12-25-morning-board-design.md §3.
 * 빨강·노랑에는 반드시 보이는 이유가 있어야 한다: 종합 신호의 네 축(진척·일정·지연·마일스톤, buildExecSummary)과 위험 신호(detectRiskSignals)를
 * 한 줄씩의 이유로 옮긴다. 임계값은 여기서 새로 정하지 않는다 — 심각도는 두 계산이 낸 값을 그대로 쓴다.
 * items 는 판정일로 계산한 트리(judgeItems), today 는 실제 오늘(기한 비교용)이다.
 */
import { milestoneTimeline, delayAging, dueSoonLeaves, type ExecSummary, type Signal } from './dashboard'
import { round1 } from './format'
import type { BoardBasis } from './portfolioBasis'
import type { RiskSeverity, RiskSignal } from './riskSignals'
import { collectLeaves } from './tree'
import type { ComputedItem } from './types'

/** 줄의 열쇠 — 등록한 이슈를 다음 날 같은 줄에 잇는다. 팀 과부하만 팀 코드를 붙인다 */
export const RISK_KEY_RE = /^(?:overdue_accumulation|behind|top_phase|progress_gap|schedule_slip|milestone_overdue|delay_trend|owner_overload:[^\s:].{0,99})$/

export interface RiskTask {
  id: string
  code: string
  name: string
  plannedEnd: string | null
  actualPct: number
  plannedPct: number
  /** 기한이 지난 날수(1 이상). 지나지 않았으면 null */
  overdueDays: number | null
  /** 직전 근무일 이후 기한을 넘겼는가 */
  isNew: boolean
  teams: string[]
  assigneeMemberId: string | null
}

export interface RiskLine {
  key: string
  severity: RiskSeverity
  title: string
  detail: string
  /** 근거 작업(전부) — 프로젝트 전체 지표의 줄은 빈 목록이다 */
  tasks: RiskTask[]
  /** 직전 근무일 이후 새로 기한을 넘긴 작업 수(기한 지난 줄에서만 0 보다 크다) */
  fresh: number
}

export interface BoardCounts { overdue: number; behind: number; dueSoon: number }

const isOverdue = (l: ComputedItem, today: string) => l.status !== 'done' && l.plannedEnd != null && l.plannedEnd < today
/** 판정일에 계획보다 늦고 기한은 아직 안 지난 작업 — 뒤처진 폭이 큰 것부터 */
const behindLeaves = (leaves: ComputedItem[], today: string) => leaves
  .filter((l) => l.status === 'delayed' && !isOverdue(l, today))
  .sort((a, b) => (b.plannedPct - b.rolledActualPct) - (a.plannedPct - a.rolledActualPct) || a.sortOrder - b.sortOrder)

export function boardCounts(leaves: ComputedItem[], today: string): BoardCounts {
  return {
    overdue: leaves.filter((l) => isOverdue(l, today)).length,
    behind: behindLeaves(leaves, today).length,
    dueSoon: dueSoonLeaves(leaves, today).length,
  }
}

const worst = (...s: (Signal | undefined)[]): RiskSeverity => (s.includes('red') ? 'red' : 'amber')
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000)

export function buildRiskLines(input: {
  items: ComputedItem[]
  today: string
  endDate: string | null
  exec: ExecSummary
  signals: readonly RiskSignal[]
  milestoneKeywords: readonly string[]
  /** 이 날부터 기한을 넘긴 작업이 "새로"다. 기준일을 고정한 프로젝트는 null */
  newSince: string | null
}): RiskLine[] {
  const { items, today, exec, signals, newSince } = input
  const leaves = collectLeaves(items)
  const byId = new Map(leaves.map((l) => [l.id, l]))
  const task = (l: ComputedItem): RiskTask => ({
    id: l.id, code: l.code, name: l.name, plannedEnd: l.plannedEnd, actualPct: l.rolledActualPct, plannedPct: l.plannedPct,
    overdueDays: isOverdue(l, today) ? daysBetween(l.plannedEnd!, today) : null,
    isNew: newSince !== null && isOverdue(l, today) && l.plannedEnd! >= newSince,
    teams: l.owners.map((o) => o.team), assigneeMemberId: l.assigneeMemberId ?? null,
  })
  const lines: RiskLine[] = []
  const add = (key: string, severity: RiskSeverity, title: string, detail: string, tasks: RiskTask[] = []) =>
    lines.push({ key, severity, title, detail, tasks, fresh: key === 'overdue_accumulation' ? tasks.filter((t) => t.isNew).length : 0 })
  const signalOf = (kind: RiskSignal['kind']) => signals.find((s) => s.kind === kind)

  // 지연 축(exec.risk) — 기한 지난 줄이 있으면 그 줄이, 없으면 뒤처진 줄이, 둘 다 없으면(가중 큰 단계만 늦은 경우) 단계 줄이 심각도를 진다
  const risk = exec.risk.signal
  const phase = exec.risk.topWeightDelayed ? ' · 가장 비중이 큰 단계가 늦음' : ''
  const aging = delayAging(leaves, today, Number.POSITIVE_INFINITY)
  if (aging.total > 0) {
    const tasks = aging.list.map((e) => task(e.item))
    add('overdue_accumulation', worst(signalOf('overdue_accumulation')?.severity, risk), `기한 지난 작업 ${aging.total}건`,
      `가장 오래된 것 ${aging.list[0].overdue}일 지남${aging.d15plus > 0 ? ` · 15일 넘은 작업 ${aging.d15plus}건` : ''}${phase}`, tasks)
  }
  const behind = behindLeaves(leaves, today)
  if (behind.length > 0) {
    const soon = dueSoonLeaves(behind, today).length
    const gap = Math.max(...behind.map((l) => round1(l.plannedPct - l.rolledActualPct)))
    add('behind', aging.total > 0 ? worst(signalOf('deadline_stall')?.severity) : worst(risk, signalOf('deadline_stall')?.severity),
      `계획보다 뒤처진 작업 ${behind.length}건`,
      `최대 ${gap}%p 뒤처짐${soon > 0 ? ` · 7일 안에 기한 ${soon}건` : ''}${aging.total > 0 ? '' : phase}`, behind.map(task))
  }
  if (aging.total === 0 && behind.length === 0 && (risk === 'red' || risk === 'amber')) {
    add('top_phase', risk, '가장 비중이 큰 단계가 지연', '작업별로는 늦은 것이 없지만 단계 전체의 실적이 계획보다 낮음')
  }

  const p = exec.progress
  if (p.signal === 'red' || p.signal === 'amber') {
    add('progress_gap', p.signal, `전체 진척이 계획보다 ${Math.abs(p.variance)}%p 뒤처짐`, `실적 ${p.actual}% · 계획 ${p.planned}%`)
  }
  const s = exec.schedule
  if (s.signal === 'red' || s.signal === 'amber') {
    const forecast = `지금 속도면 ${s.projectedEnd} 종료 · 계획 ${input.endDate}`
    if (input.endDate !== null && today > input.endDate) add('schedule_slip', s.signal, `종료일이 ${daysBetween(input.endDate, today)}일 지났는데 끝나지 않음`, `계획 종료 ${input.endDate}`)
    else add('schedule_slip', s.signal, `예상 종료가 ${s.slipDays}일 늦음`, forecast)
  }
  if (exec.milestone.overdue) {
    const late = milestoneTimeline(items, today, input.milestoneKeywords).filter((m) => m.status === 'overdue')
    add('milestone_overdue', 'red', `기한 지난 마일스톤 ${late.length}건`, `${late[0].name} · 기한 ${late[0].date}`, late.map((m) => task(byId.get(m.id)!)))
  }
  for (const sig of signals) {
    if (sig.kind !== 'delay_trend' && sig.kind !== 'owner_overload') continue
    // 신호의 evidence 는 8건에서 끊긴다 — 과부하의 근거는 그 팀의 끝나지 않은 작업 전부를 같은 순서(늦은 것 먼저)로 다시 모은다
    const mine = sig.kind === 'owner_overload' ? leaves.filter((l) => l.status !== 'done' && l.owners.some((o) => o.team === sig.metrics.team)) : []
    add(sig.id, sig.severity, sig.title, sig.detail, [...mine.filter((l) => l.status === 'delayed'), ...mine.filter((l) => l.status !== 'delayed')].map(task))
  }
  const rank = (l: RiskLine) => (l.severity === 'red' ? 0 : 1)
  return lines.sort((a, b) => rank(a) - rank(b))   // 안정 정렬 — 같은 심각도는 위에서 넣은 순서
}

/** 15일 안에 다가온 마일스톤 — 노랑의 이유지만 위험은 아니라서 줄이 아니라 신호 아래 한 줄로 적는다 */
export function milestoneNote(exec: ExecSummary): string | null {
  const m = exec.milestone
  return m.signal === 'amber' && m.name !== null ? `마일스톤 D-${m.dday} · ${m.name}` : null
}

const DRAFT_TASKS = 30

/** 이슈 등록 폼의 초깃값 — 담당은 근거 작업이 모두 한 사람 것일 때만 채운다(고르는 것은 사람이다) */
export function riskIssueDraft(line: RiskLine, basis: BoardBasis): { title: string; body: string; severity: string; dueDate: string; assigneeMemberIds: string[] } {
  const shown = line.tasks.slice(0, DRAFT_TASKS)
  const list = shown.map((t) => `- ${t.code} ${t.name} — 기한 ${t.plannedEnd ?? '없음'}${t.overdueDays ? ` (${t.overdueDays}일 지남)` : ''}, 실적 ${t.actualPct}%${t.overdueDays ? '' : ` · 계획 ${t.plannedPct}%`}`)
  if (line.tasks.length > shown.length) list.push(`- 외 ${line.tasks.length - shown.length}건`)
  const owners = new Set(line.tasks.map((t) => t.assigneeMemberId))
  const only = owners.size === 1 ? [...owners][0] : null
  return {
    title: line.title,
    body: [`${line.detail}`, `(포트폴리오 현황판에서 등록 — ${basis.judgeDay}까지의 계획으로 판정)`, ...(list.length ? ['', ...list] : [])].join('\n'),
    severity: line.severity === 'red' ? 'high' : 'medium',
    dueDate: basis.nextDay,
    assigneeMemberIds: only ? [only] : [],
  }
}
