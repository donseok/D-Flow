/**
 * 아침 현황판의 조치 — 위험 줄에 등록된 이슈를 잇고, "직전 근무일 이후" 묶음을 만든다(설계 2026-12-25 §4·§5). 순수 함수다.
 * 읽지 못한 것(unknown·null)과 없는 것(none·[])을 끝까지 구분한다 — 읽지 못한 이슈를 "미등록"으로 보이면 같은 이슈가 두 번 만들어진다.
 */
import type { IssueStatus } from './issues'
import type { PortfolioRow, ProgressChange } from './portfolio'
import { riskIssueDraft, type RiskTask } from './portfolioRisks'
import type { RiskSeverity } from './riskSignals'

/** 화면에 싣는 근거 작업 수의 상한 — 전체 수는 taskCount 로 따로 준다 */
export const TASKS_SHOWN = 30

/** 그 프로젝트의 이슈를 읽었는가 — on(읽음) · off(이슈 모듈이 꺼짐) · unknown(읽지 못함) */
export type IssueSourceState = 'on' | 'off' | 'unknown'

export interface LinkedIssueRow {
  id: string
  projectId: string
  riskKey: string
  /** 등록할 때의 위험 제목 */
  titleAt: string
  code: string
  title: string
  status: IssueStatus
  dueDate: string | null
  assigneeMemberIds: string[]
  linkedAt: string
}
export interface BoardIssueSource {
  stateOf: (projectId: string) => IssueSourceState
  linked: readonly LinkedIssueRow[]
  /** 진척 기록을 읽지 못했는가 — 기록으로만 판정하는 위험(delay_trend)은 있는지 없는지 모른다 */
  snapshotsFailed: boolean
  /** 명단 행 id → 이름. 없는 id 는 이름을 확인할 수 없는 것이다 */
  names: ReadonlyMap<string, string>
}
export interface NewIssueRow {
  id: string; projectId: string; code: string; title: string; severity: string; status: IssueStatus; createdAt: string
}

export interface BoardIssue {
  id: string
  code: string
  title: string
  status: IssueStatus
  dueDate: string | null
  /** 이름을 확인하지 못한 담당자는 null */
  assignees: (string | null)[]
  /** 등록할 때의 위험 제목 — 지금 제목과 같으면 null */
  titleAt: string | null
  noAssignee: boolean
  noDue: boolean
  overdue: boolean
}
export interface BoardTask extends RiskTask { assignee: string | null }
export type RiskIssueDraft = ReturnType<typeof riskIssueDraft>
export interface BoardLine {
  key: string
  severity: RiskSeverity
  title: string
  detail: string
  fresh: number
  tasks: BoardTask[]
  taskCount: number
  /** none 미등록 · open 조치 중 · resolved 해결했는데 위험이 남음 · off 이슈 모듈 꺼짐 · unknown 읽지 못함 */
  state: 'none' | 'open' | 'resolved' | 'off' | 'unknown'
  issues: BoardIssue[]
  /** 등록 폼의 초깃값 — 등록할 수 있을 때만 */
  draft: RiskIssueDraft | null
}
export interface RiskGroup {
  projectId: string
  projectName: string
  lines: BoardLine[]
  /** 위험 줄은 없는데 아직 열려 있는 이슈 */
  leftover: BoardIssue[]
  /** 위험이 남았는지 판정하지 못한 열린 이슈(집계 실패·진척 기록 읽기 실패) — "사라졌다"고 하지 않는다 */
  unjudged: BoardIssue[]
}
export interface RiskBoard {
  groups: RiskGroup[]
  counts: { red: number; amber: number; unregistered: number }
  /** 집계에 실패해 위험을 모르는 프로젝트 이름 */
  failed: string[]
}

/** 같은 지연이 날마다 모습을 바꾸는 줄들 — 뒤처진 작업은 기한이 지나면 "기한 지난 작업"이 된다. 자기 줄이 없어진 열린 이슈는 이 가운데 남은 첫 줄에 잇는다 */
const DELAY_KEYS: readonly string[] = ['overdue_accumulation', 'behind', 'top_phase']

export function buildRiskBoard(rows: readonly PortfolioRow[], src: BoardIssueSource): RiskBoard {
  const counts = { red: 0, amber: 0, unregistered: 0 }
  const groups: RiskGroup[] = []
  for (const row of rows) {
    const today = row.basis?.realToday ?? null
    const linked = src.linked.filter((i) => i.projectId === row.projectId)
    const view = (i: LinkedIssueRow, titleNow: string | null): BoardIssue => ({
      id: i.id, code: i.code, title: i.title, status: i.status, dueDate: i.dueDate,
      assignees: i.assigneeMemberIds.map((m) => src.names.get(m) ?? null),
      titleAt: i.titleAt === titleNow ? null : i.titleAt,
      noAssignee: i.assigneeMemberIds.length === 0, noDue: i.dueDate === null,
      overdue: i.status !== 'resolved' && i.dueDate !== null && today !== null && i.dueDate < today,
    })
    const present = new Set(row.lines.map((l) => l.key))
    const heir = DELAY_KEYS.find((k) => present.has(k))
    const lineOf = (i: LinkedIssueRow) => (!present.has(i.riskKey) && i.status !== 'resolved' && DELAY_KEYS.includes(i.riskKey) ? heir : undefined) ?? i.riskKey
    const lines = row.lines.map((l): BoardLine => {
      const mine = linked.filter((i) => lineOf(i) === l.key).sort((a, b) => (a.linkedAt < b.linkedAt ? 1 : -1))
      const open = mine.filter((i) => i.status !== 'resolved')
      const source = src.stateOf(row.projectId)
      const state = source !== 'on' ? source : open.length ? 'open' : mine.length ? 'resolved' : 'none'
      const canRegister = state === 'none' || state === 'resolved'
      counts[l.severity]++
      if (canRegister) counts.unregistered++
      return {
        key: l.key, severity: l.severity, title: l.title, detail: l.detail, fresh: l.fresh,
        tasks: l.tasks.slice(0, TASKS_SHOWN).map((t) => ({ ...t, assignee: t.assigneeMemberId ? src.names.get(t.assigneeMemberId) ?? null : null })),
        taskCount: l.tasks.length, state,
        issues: source !== 'on' ? [] : (open.length ? open : mine.slice(0, 1)).map((i) => view(i, l.title)),
        draft: canRegister && row.basis ? riskIssueDraft(l, row.basis) : null,
      }
    })
    const rest = linked.filter((i) => i.status !== 'resolved' && !present.has(lineOf(i)))
    const unknown = (i: LinkedIssueRow) => row.degraded || (src.snapshotsFailed && i.riskKey === 'delay_trend')
    const leftover = rest.filter((i) => !unknown(i)).map((i) => view(i, null)), unjudged = rest.filter(unknown).map((i) => view(i, null))
    if (lines.length || rest.length) groups.push({ projectId: row.projectId, projectName: row.name, lines, leftover, unjudged })
  }
  const rank = (g: RiskGroup) => (g.lines.some((l) => l.severity === 'red') ? 0 : g.lines.length ? 1 : 2)
  return { groups: groups.sort((a, b) => rank(a) - rank(b)), counts, failed: rows.filter((r) => r.degraded).map((r) => r.name) }
}

export interface SinceBoard {
  /** 모든 프로젝트의 직전 근무일이 같을 때 그 날짜(제목에 쓴다). 다르면 null */
  day: string | null
  overdue: { projectId: string; projectName: string; task: RiskTask }[]
  /** null = 새 이슈를 읽지 못한 프로젝트가 있다 */
  issues: (NewIssueRow & { projectName: string })[] | null
  /** null = 진척 기록을 읽지 못했다 */
  changes: { projectId: string; projectName: string; change: ProgressChange }[] | null
  /** 견줄 진척 기록이 없는 프로젝트 이름 */
  noBaseline: string[]
  /** 집계에 실패해 이 묶음에서 빠진 프로젝트 이름 */
  failed: string[]
  /** 기준일을 고정해 새로 기한을 넘긴 작업을 내지 않는 프로젝트 이름 */
  pinned: string[]
}

export function buildSince(rows: readonly PortfolioRow[], created: readonly NewIssueRow[] | null, snapshotsFailed = false): SinceBoard {
  const live = rows.filter((r) => r.basis !== null)
  const days = new Set(live.map((r) => r.basis!.sinceDay))
  const byId = new Map(live.map((r) => [r.projectId, r]))
  return {
    day: days.size === 1 ? [...days][0] : null,
    overdue: live.flatMap((r) => (r.lines.find((l) => l.key === 'overdue_accumulation')?.tasks ?? [])
      .filter((t) => t.isNew).map((task) => ({ projectId: r.projectId, projectName: r.name, task }))),
    issues: created === null ? null : created
      .flatMap((i) => { const r = byId.get(i.projectId); return r && Date.parse(i.createdAt) >= Date.parse(r.basis!.sinceAt) ? [{ ...i, projectName: r.name }] : [] })
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)),
    changes: snapshotsFailed ? null : live.flatMap((r) => (r.change ? [{ projectId: r.projectId, projectName: r.name, change: r.change }] : []))
      .sort((a, b) => Math.abs(b.change.actualDelta) - Math.abs(a.change.actualDelta)),
    noBaseline: snapshotsFailed ? [] : live.filter((r) => !r.change && !r.noWbs).map((r) => r.name),
    failed: rows.filter((r) => r.degraded).map((r) => r.name),
    pinned: live.filter((r) => r.basis!.pinned).map((r) => r.name),
  }
}
