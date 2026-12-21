import type { ComputedItem, TeamCode } from './types'
import { round1 } from './format'
import { collectLeaves } from './tree'
import { overallProgress } from './rollup'

export type Signal = 'green' | 'amber' | 'red' | 'neutral'

/* ── 캘린더 일수(UTC, DST 무관) — DashboardView 로컬 헬퍼와 동일 관례 ── */
const DAY = 86_400_000
const ms = (s: string) => Date.parse(`${s}T00:00:00Z`)
export const diffDaysCal = (a: string, b: string) => Math.round((ms(b) - ms(a)) / DAY)
export const addDaysCal = (s: string, n: number) =>
  new Date(ms(s) + n * DAY).toISOString().slice(0, 10)

/** 진척 신호 — 편차(실적−계획, %p) 기준. 경계는 green/amber가 소유. */
export function progressSignal(variance: number): Signal {
  if (variance >= -2) return 'green'
  if (variance >= -10) return 'amber'
  return 'red'
}

export interface ScheduleModel {
  totalDays: number; elapsed: number; remaining: number; elapsedPct: number
  projectedEnd: string | null; slipDays: number | null
  signal: Signal; label: 'onTrack' | 'early' | 'done' | 'none'
}

const clampN = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))

export function scheduleModel(input: {
  startDate: string | null; endDate: string | null; today: string
  overallActual: number; overallPlanned: number
}): ScheduleModel {
  const { startDate: s, endDate: e, today, overallActual, overallPlanned } = input
  if (!s || !e) {
    return { totalDays: 0, elapsed: 0, remaining: 0, elapsedPct: 0, projectedEnd: null, slipDays: null, signal: 'neutral', label: 'none' }
  }
  const totalDays = Math.max(1, diffDaysCal(s, e) + 1)
  const elapsed = clampN(diffDaysCal(s, today) + 1, 0, totalDays)
  const remaining = totalDays - elapsed
  const elapsedPct = Math.round((elapsed / totalDays) * 100)
  const base = { totalDays, elapsed, remaining, elapsedPct }

  // 완료 예외 — 종료일 경과여도 done이면 정상
  if (overallActual >= 100) return { ...base, projectedEnd: null, slipDays: null, signal: 'green', label: 'done' }
  // 조기 가드 — SPI 불안정 구간은 정직하게 회색(초록 아님)
  const earlyFloor = Math.max(14, Math.round(totalDays * 0.15))
  if (overallPlanned < SPI_MIN_PLANNED_PCT || elapsed < earlyFloor) {
    return { ...base, projectedEnd: null, slipDays: null, signal: 'neutral', label: 'early' }
  }
  const spi = overallActual / overallPlanned            // planned ≥ 5 → 안전
  const projectedDuration = Math.min(totalDays / spi, totalDays * 3) // clamp: 최대 3×
  const slipDays = Math.round(projectedDuration - totalDays)
  const projectedEnd = addDaysCal(s, Math.round(projectedDuration) - 1)
  const overdueUnfinished = today > e                   // done 가드 통과 = 미완료
  const signal: Signal = slipDays > 14 || overdueUnfinished ? 'red' : slipDays > 3 ? 'amber' : 'green'
  return { ...base, projectedEnd, slipDays, signal, label: 'onTrack' }
}

export interface MilestoneModel {
  name: string | null; date: string | null; dday: number | null; overdue: boolean; signal: Signal
}

/** keywords 는 소문자로 받는다(ProjectConfig.milestoneKeywords — 로더 data/projectConfig 가 정규화). 이름에 부분문자열(대소문자 무시) 매칭. */
function isMilestoneLeaf(l: ComputedItem, keywords: readonly string[]): boolean {
  const name = l.name.toLowerCase()
  const kw = keywords.some(k => name.includes(k))
  const singleDay =
    l.plannedStart != null && l.plannedStart === l.plannedEnd && !!(l.deliverable && l.deliverable.trim())
  return kw || singleDay
}
const byEndThenOrder = (a: ComputedItem, b: ComputedItem) =>
  a.plannedEnd! < b.plannedEnd! ? -1 : a.plannedEnd! > b.plannedEnd! ? 1 : a.sortOrder - b.sortOrder

export function detectMilestones(items: ComputedItem[], today: string, keywords: readonly string[]): MilestoneModel {
  const cands = collectLeaves(items).filter(
    l => isMilestoneLeaf(l, keywords) && l.plannedEnd != null && l.status !== 'done',
  )
  const overdue = cands.filter(l => l.plannedEnd! < today).sort(byEndThenOrder)
  if (overdue.length > 0) {
    const od = overdue[0]
    return { name: od.name, date: od.plannedEnd, dday: diffDaysCal(today, od.plannedEnd!), overdue: true, signal: 'red' }
  }
  const next = cands.filter(l => l.plannedEnd! >= today).sort(byEndThenOrder)[0]
  if (!next) return { name: null, date: null, dday: null, overdue: false, signal: 'neutral' }
  const dday = diffDaysCal(today, next.plannedEnd!)
  return { name: next.name, date: next.plannedEnd, dday, overdue: false, signal: dday >= 15 ? 'green' : 'amber' }
}

export const delayedLeaves = (leaves: ComputedItem[]): ComputedItem[] =>
  leaves.filter(l => l.status === 'delayed')

/**
 * 대시보드 판정 기준(프로젝트 설정 dashboard.* — 2026-10-10). 기본값은 설정이 생기기 전의 코드 상수와 같다(동작 변화 0).
 * - dueSoonDays: '마감 임박' 창 — 오늘(D-0)부터 D-N 까지(설정 dashboard.due_soon_days). 작업·이슈가 같은 값을 쓴다.
 * - delayedRedCount: 지연 작업이 이 건수 이상이면 '위험'(설정 dashboard.delayed_red_count). 그 미만 1건 이상은 '주의'.
 * 프로젝트를 가로지르는 화면(포트폴리오)은 프로젝트 설정을 읽지 않는다(개정 §2.1) — 인자를 넘기지 않아 이 기본값으로 판정한다.
 */
export interface DashboardThresholds { dueSoonDays: number; delayedRedCount: number }
export const DEFAULT_DUE_SOON_DAYS = 7
export const DUE_SOON_DAYS_MAX = 60
export const DELAYED_RED_COUNT_MAX = 999

/** 미완료 & 오늘 이후 days 일(기본 7) 내 마감 — DashboardView 인라인 정의와 동일(단일 출처). */
export function dueSoonLeaves(leaves: ComputedItem[], today: string, days: number = DEFAULT_DUE_SOON_DAYS): ComputedItem[] {
  return leaves
    .filter(l => l.status !== 'done' && l.plannedEnd != null && l.plannedEnd >= today && diffDaysCal(today, l.plannedEnd) <= days)
    .sort((a, b) => (a.plannedEnd! < b.plannedEnd! ? -1 : a.plannedEnd! > b.plannedEnd! ? 1 : 0))
}

/** SPI·편차를 내는 계획의 바닥(%) — 그 밑은 분모가 너무 작아 수가 흔들린다(조기 가드). 추세(trend.ts)의 SPI·일정 모델·아래 편차가 같은 값을 쓴다 */
export const SPI_MIN_PLANNED_PCT = 5

/**
 * 화면에 보일 현재 편차(실적 − 계획, %p) — 계획이 SPI 를 내는 바닥(5%)에 못 미치면 null(화면은 '—').
 * SPI(실적÷계획)를 낼 수 없는 때에 편차만 '+15.0%p' 로 보이면 한 카드 안에서 말이 갈린다(사용자 테스트 BUG-34): 견줄 계획이 없으면
 * 앞섬·뒤처짐을 말할 수 없다. 처음에는 계획 0 만 막았는데, SPI 는 계획 5% 미만에서도 '—' 라 0 초과 5 미만 구간에서 같은 어긋남이 남았다 —
 * SPI 와 같은 바닥으로 맞춘다. 신호·보고서가 쓰는 편차 계산(buildExecSummary)은 바꾸지 않는다.
 */
export function varianceOrNull(actual: number, planned: number): number | null {
  return planned >= SPI_MIN_PLANNED_PCT ? round1(actual - planned) : null
}

/* ── 신호 경계 단일 출처 — SpiPanel(게이지 색)·riskSignals(위험 신호 엔진)가 이 값을 임포트한다.
 * 이전엔 각자 리터럴/미러 상수로 들고 있어, 경계를 조정하면 화면 색과 위험 신호가 서로 다른
 * 기준으로 갈라질 수 있었다. 값 변경은 여기 한 곳에서만 한다(값 자체는 종전과 동일). */
export const SPI_DONE_FLOOR = 0.98   // SPI ≥ 0.98 → 정상(done 색)
export const SPI_WARN_FLOOR = 0.9    // 0.9 ≤ SPI < 0.98 → 주의(warn), 미만은 지연(delayed)
export const DELAYED_RED_COUNT = 4   // 지연 리프 4건 이상 → red (riskModel·위험 신호 공유) — 설정 dashboard.delayed_red_count 의 기본값
export const DEFAULT_DASHBOARD_THRESHOLDS: DashboardThresholds = Object.freeze({ dueSoonDays: DEFAULT_DUE_SOON_DAYS, delayedRedCount: DELAYED_RED_COUNT })

/** atRisk — 지연 ∪ 마감임박을 작업 id 로 중복 없이 센 건수. 지연(상태)과 임박(마감일)은 서로 배타가 아니다: 계획보다 뒤처졌지만 마감이 아직 안 지난 작업은 둘 다에 든다. */
export interface RiskModel { delayed: number; dueSoon: number; atRisk: number; topWeightDelayed: boolean; signal: Signal }

const escalate = (s: Signal): Signal => (s === 'green' ? 'amber' : s === 'amber' ? 'red' : s)

/** 최상위 유효가중 루트 Phase가 지연인가. 전부 null이면 비교 불가 → false. */
function topWeightPhaseDelayed(roots: ComputedItem[]): boolean {
  if (roots.length === 0 || roots.every(r => r.weight == null)) return false
  const eff = (r: ComputedItem) => r.weight ?? 0
  const top = [...roots].sort((a, b) => eff(b) - eff(a) || a.sortOrder - b.sortOrder)[0]
  return top.status === 'delayed'
}

export function riskModel(roots: ComputedItem[], today: string, th: DashboardThresholds = DEFAULT_DASHBOARD_THRESHOLDS): RiskModel {
  const leaves = collectLeaves(roots)
  const delayedList = delayedLeaves(leaves)
  const dueSoonList = dueSoonLeaves(leaves, today, th.dueSoonDays)
  const delayed = delayedList.length
  const dueSoon = dueSoonList.length
  const atRisk = new Set([...delayedList, ...dueSoonList].map(l => l.id)).size
  const topWeightDelayed = topWeightPhaseDelayed(roots)
  let signal: Signal = delayed >= th.delayedRedCount ? 'red' : delayed >= 1 ? 'amber' : 'green'
  if (topWeightDelayed) signal = escalate(signal)
  return { delayed, dueSoon, atRisk, topWeightDelayed, signal }
}

const RANK: Record<Signal, number> = { neutral: -1, green: 0, amber: 1, red: 2 }

/** 하위 신호 worst-of. neutral은 판정에서 제외(모두 neutral이면 green). */
export function overallSignal(signals: Signal[]): Signal {
  return signals
    .filter(s => s !== 'neutral')
    .reduce<Signal>((worst, s) => (RANK[s] > RANK[worst] ? s : worst), 'green')
}

export interface ExecSummary {
  overall: { signal: Signal }
  progress: { actual: number; planned: number; variance: number; signal: Signal }
  schedule: ScheduleModel
  risk: RiskModel
  milestone: MilestoneModel
}

export function buildExecSummary(
  items: ComputedItem[],
  opts: { startDate: string | null; endDate: string | null; today: string },
  milestoneKeywords: readonly string[],
  thresholds: DashboardThresholds = DEFAULT_DASHBOARD_THRESHOLDS,
): ExecSummary {
  const { actual, planned } = overallProgress(items)
  // round1 없이 빼면 FP 노이즈(예: 6.3-8.3 = -2.000000000000001)가 progressSignal의
  // -2/-10 경계를 넘어 표시(-2.0%p)와 신호가 어긋난다.
  const variance = round1(actual - planned)
  const progress = { actual, planned, variance, signal: progressSignal(variance) }
  const schedule = scheduleModel({
    startDate: opts.startDate, endDate: opts.endDate, today: opts.today,
    overallActual: actual, overallPlanned: planned,
  })
  const risk = riskModel(items, opts.today, thresholds)
  const milestone = detectMilestones(items, opts.today, milestoneKeywords)
  const overall = { signal: overallSignal([progress.signal, schedule.signal, risk.signal, milestone.signal]) }
  return { overall, progress, schedule, risk, milestone }
}

/* ═══════════════ 본문 재구성(2026-07-09) 신규 모델 ═══════════════ */

/* ── 팀별 진척 — 대시보드 카드와 주간 보고서 모달(By owner)이 공유하는 단일 정의 ── */
export interface TeamProgressEntry { team: TeamCode; count: number; pct: number | null }

/** 팀이 담당(primary·support 모두)인 leaf들의 rolledActual 단순 평균(정수). 무배정 팀은 pct null.
 *  teams(표시 대상)는 호출처가 팀 마스터에서 주입한다(progress_visible 활성 팀 — 진척 제외 팀 규칙). */
export function teamProgress(leaves: ComputedItem[], teams: readonly TeamCode[]): TeamProgressEntry[] {
  const avg = (ns: number[]) => Math.round(ns.reduce((a, b) => a + b, 0) / ns.length)
  return teams.map(team => {
    const assigned = leaves.filter(l => l.owners.some(o => o.team === team))
    return { team, count: assigned.length, pct: assigned.length ? avg(assigned.map(l => l.rolledActualPct)) : null }
  })
}

/** 팀별 진척 상세 — 팀별 실적·계획·편차(±%p)·지연/마감임박 건수. */
export interface TeamProgressDetail {
  team: TeamCode
  count: number
  actualPct: number | null
  plannedPct: number | null
  variancePp: number | null
  delayedCount: number
  dueSoonCount: number
}

export function teamProgressDetails(
  leaves: ComputedItem[],
  teams: readonly TeamCode[],
  today?: string,
  dueSoonDays: number = DEFAULT_DUE_SOON_DAYS,
): TeamProgressDetail[] {
  const avg = (ns: number[]) => Math.round(ns.reduce((a, b) => a + b, 0) / ns.length)
  const avg1 = (ns: number[]) => round1(ns.reduce((a, b) => a + b, 0) / ns.length)
  return teams.map(team => {
    const assigned = leaves.filter(l => l.owners.some(o => o.team === team))
    if (assigned.length === 0) {
      return { team, count: 0, actualPct: null, plannedPct: null, variancePp: null, delayedCount: 0, dueSoonCount: 0 }
    }
    const actualRaw = avg1(assigned.map(l => l.rolledActualPct ?? 0))
    const plannedRaw = avg1(assigned.map(l => l.plannedPct ?? 0))
    return {
      team,
      count: assigned.length,
      actualPct: avg(assigned.map(l => l.rolledActualPct ?? 0)),
      plannedPct: Math.round(plannedRaw),
      variancePp: varianceOrNull(actualRaw, plannedRaw),
      delayedCount: assigned.filter(l => l.status === 'delayed').length,
      dueSoonCount: today ? dueSoonLeaves(assigned, today, dueSoonDays).length : 0,
    }
  })
}

/** 1레벨 단계(Phase)별 진척 — 최상위 항목의 계획 vs 실적·편차·지연 건수. */
export interface PhaseProgressEntry {
  id: string
  code: string
  name: string
  leafCount: number
  weight: number | null
  actualPct: number
  plannedPct: number
  variancePp: number | null
  status: ComputedItem['status']
  delayedCount: number
}

export function phaseProgress(roots: ComputedItem[]): PhaseProgressEntry[] {
  return roots.map(root => {
    const leaves = collectLeaves([root])
    const actualRaw = round1(root.rolledActualPct ?? 0)
    const plannedRaw = round1(root.plannedPct ?? 0)
    return {
      id: root.id,
      code: root.code,
      name: root.name,
      leafCount: leaves.length,
      weight: root.weight,
      actualPct: Math.round(actualRaw),
      plannedPct: Math.round(plannedRaw),
      variancePp: varianceOrNull(actualRaw, plannedRaw),
      status: root.status,
      delayedCount: leaves.filter(l => l.status === 'delayed').length,
    }
  })
}

/* ── 편차 랭킹 — 뒤처졌지만 아직 마감 전(따라잡기 후보). 기한 경과분은 delayAging 전담.
 *    statusOf 상 actual<planned ⟺ delayed 이므로 분리 기준은 상태가 아니라 마감 경과 여부다. ── */
export interface VarianceEntry { item: ComputedItem; gapPp: number }

export function varianceRanking(leaves: ComputedItem[], today: string, limit = 8): VarianceEntry[] {
  return leaves
    .filter(l => l.status !== 'done' && (l.plannedEnd == null || l.plannedEnd >= today))
    .map(l => ({ item: l, gapPp: l.plannedPct - l.rolledActualPct }))
    .filter(e => e.gapPp > 0)
    .sort((a, b) => b.gapPp - a.gapPp || a.item.sortOrder - b.item.sortOrder)
    .slice(0, limit)
}

/* ── 마일스톤 타임라인 — 완료 포함 전체 여정(detectMilestones는 '다음 1개' 전용으로 유지) ── */
export type MilestoneStatus = 'done' | 'overdue' | 'upcoming'
export interface MilestonePoint {
  id: string; name: string; date: string; status: MilestoneStatus; dday: number
  /** 출처 — 생략/'wbs' = WBS 리프, 'announcement' = 공지(milestone_date). 타임라인이 마커 모양을 가른다. */
  kind?: 'wbs' | 'announcement'
}

export function milestoneTimeline(items: ComputedItem[], today: string, keywords: readonly string[]): MilestonePoint[] {
  return collectLeaves(items)
    .filter(l => isMilestoneLeaf(l, keywords) && l.plannedEnd != null)
    .map(l => ({
      id: l.id, name: l.name, date: l.plannedEnd!,
      status: (l.status === 'done' ? 'done' : l.plannedEnd! < today ? 'overdue' : 'upcoming') as MilestoneStatus,
      dday: diffDaysCal(today, l.plannedEnd!),
    }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
}

/* ── 지연 에이징 — 기한(plannedEnd) 경과 미완료 작업. 경과일은 항상 ≥ 1. ── */
export interface AgingEntry { item: ComputedItem; overdue: number; gap: number }
export interface AgingModel { d1_7: number; d8_14: number; d15plus: number; total: number; list: AgingEntry[] }

export function delayAging(leaves: ComputedItem[], today: string, limit = 8): AgingModel {
  const entries = leaves
    .filter(l => l.status !== 'done' && l.plannedEnd != null && l.plannedEnd < today)
    .map(l => ({ item: l, overdue: diffDaysCal(l.plannedEnd!, today), gap: Math.max(0, l.plannedPct - l.rolledActualPct) }))
    .sort((a, b) => b.overdue - a.overdue || b.gap - a.gap)
  return {
    d1_7: entries.filter(e => e.overdue <= 7).length,
    d8_14: entries.filter(e => e.overdue >= 8 && e.overdue <= 14).length,
    d15plus: entries.filter(e => e.overdue >= 15).length,
    total: entries.length,
    list: entries.slice(0, limit),
  }
}

/* ── 데이터 위생 — 계획 데이터 품질(계획 데이터 거버넌스) ── */
export interface HygieneModel { noOwner: number; noDates: number; mixedWeight: number; clean: boolean }

/** mixedWeight: 형제 그룹에서 weight 가 일부만 null 이면 카운트. 롤업 규칙은 하나다(rollup.ts effectiveWeights — 섞인 그룹의 미지정은 남은 몫을 나눠 받는다) — 이 경고는 '가중치 미지정 N개'(rollup.unsetWeightCount) 표시의 근거다. */
export function dataHygiene(items: ComputedItem[]): HygieneModel {
  const leaves = collectLeaves(items)
  const noOwner = leaves.filter(l => l.owners.length === 0).length
  const noDates = leaves.filter(l => l.plannedStart == null && l.plannedEnd == null).length
  let mixedWeight = 0
  const checkGroup = (group: ComputedItem[]) => {
    if (group.length >= 2 && group.some(g => g.weight == null) && group.some(g => g.weight != null)) mixedWeight++
  }
  checkGroup(items)
  const walk = (ns: ComputedItem[]) =>
    ns.forEach(n => { if (n.children.length) { checkGroup(n.children); walk(n.children) } })
  walk(items)
  return { noOwner, noDates, mixedWeight, clean: noOwner === 0 && noDates === 0 && mixedWeight === 0 }
}
