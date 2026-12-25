// 위험 줄 ↔ 이슈 상태 ↔ "직전 근무일 이후" 묶음(설계 2026-12-25 §4·§5)
import { describe, expect, it } from 'vitest'
import { buildRiskBoard, buildSince, TASKS_SHOWN, type BoardIssueSource, type LinkedIssueRow } from '@/lib/domain/portfolioActions'
import type { BoardBasis } from '@/lib/domain/portfolioBasis'
import type { PortfolioRow } from '@/lib/domain/portfolio'
import type { RiskLine, RiskTask } from '@/lib/domain/portfolioRisks'

const BASIS: BoardBasis = { judgeDay: '2026-08-17', sinceDay: '2026-08-17', sinceAt: '2026-08-16T15:00:00.000Z', nextDay: '2026-08-19', realToday: '2026-08-18', pinned: false }
const task = (over: Partial<RiskTask> = {}): RiskTask => ({ id: 't1', code: '1.1', name: '설계', plannedEnd: '2026-08-17', actualPct: 60, plannedPct: 100, overdueDays: 1, isNew: true, teams: [], assigneeMemberId: 'm1', ...over })
const line = (over: Partial<RiskLine> = {}): RiskLine => ({ key: 'overdue_accumulation', severity: 'amber', title: '기한 지난 작업 5건', detail: '가장 오래된 것 1일 지남', tasks: [task()], fresh: 1, ...over })
const row = (over: Partial<PortfolioRow> = {}) => ({ projectId: 'p1', name: 'P1', degraded: false, basis: BASIS, lines: [line()], change: null, ...over }) as PortfolioRow
const issue = (over: Partial<LinkedIssueRow> = {}): LinkedIssueRow => ({
  id: 'i1', projectId: 'p1', riskKey: 'overdue_accumulation', titleAt: '기한 지난 작업 3건', code: 'IS-1', title: '지연 만회', status: 'in_progress',
  dueDate: '2026-08-19', assigneeMemberIds: ['m1'], linkedAt: '2026-08-17T01:00:00Z', ...over,
})
const src = (over: Partial<BoardIssueSource> = {}): BoardIssueSource => ({ stateOf: () => 'on', snapshotsFailed: false, linked: [], names: new Map([['m1', '가나']]), ...over })

describe('buildRiskBoard — 줄마다 이슈 상태', () => {
  it('이슈가 없으면 미등록이고 등록 초안이 딸려 온다', () => {
    const b = buildRiskBoard([row()], src())
    expect(b.groups[0].lines[0]).toMatchObject({ state: 'none', issues: [], taskCount: 1, draft: { title: '기한 지난 작업 5건', dueDate: '2026-08-19', assigneeMemberIds: ['m1'] } })
    expect(b.counts).toEqual({ red: 0, amber: 1, unregistered: 1 })
  })
  it('열린 이슈가 있으면 상태·담당·기한과 등록 당시 제목을 보이고 등록 초안은 없다', () => {
    const l = buildRiskBoard([row()], src({ linked: [issue()] })).groups[0].lines[0]
    expect(l).toMatchObject({ state: 'open', draft: null })
    expect(l.issues[0]).toMatchObject({ code: 'IS-1', assignees: ['가나'], titleAt: '기한 지난 작업 3건', noAssignee: false, noDue: false, overdue: false })
  })
  it('제목이 그대로면 등록 당시 제목을 되풀이하지 않는다', () => {
    expect(buildRiskBoard([row()], src({ linked: [issue({ titleAt: '기한 지난 작업 5건' })] })).groups[0].lines[0].issues[0].titleAt).toBeNull()
  })
  it('담당 없음·기한 없음·기한 지남을 표시한다(오늘이 기한이면 지난 것이 아니다)', () => {
    const f = (o: Partial<LinkedIssueRow>) => buildRiskBoard([row()], src({ linked: [issue(o)] })).groups[0].lines[0].issues[0]
    expect(f({ assigneeMemberIds: [], dueDate: null })).toMatchObject({ noAssignee: true, noDue: true, overdue: false })
    expect(f({ dueDate: '2026-08-17' }).overdue).toBe(true)
    expect(f({ dueDate: '2026-08-18' }).overdue).toBe(false)
  })
  it('담당자 이름을 확인하지 못했으면 "담당 없음"이라고 하지 않는다', () => {
    expect(buildRiskBoard([row()], src({ linked: [issue()], names: new Map() })).groups[0].lines[0].issues[0]).toMatchObject({ assignees: [null], noAssignee: false })
  })
  it('해결했는데 위험이 남아 있으면 그렇게 알리고 다시 등록할 수 있다', () => {
    const b = buildRiskBoard([row()], src({ linked: [issue({ status: 'resolved' })] }))
    expect(b.groups[0].lines[0]).toMatchObject({ state: 'resolved' })
    expect(b.groups[0].lines[0].draft).not.toBeNull()
    expect(b.counts.unregistered).toBe(1)
  })
  it('열린 이슈가 있으면 해결된 옛 이슈는 숨긴다', () => {
    const l = buildRiskBoard([row()], src({ linked: [issue({ id: 'old', status: 'resolved' }), issue()] })).groups[0].lines[0]
    expect(l.issues.map((i) => i.id)).toEqual(['i1'])
  })
  it('이슈를 읽지 못했거나 모듈이 꺼졌으면 미등록으로 세지 않고 등록도 열지 않는다', () => {
    for (const s of ['unknown', 'off'] as const) {
      const b = buildRiskBoard([row()], src({ stateOf: () => s }))
      expect(b.groups[0].lines[0]).toMatchObject({ state: s, draft: null })
      expect(b.counts.unregistered).toBe(0)
    }
  })
  it('위험은 사라졌는데 이슈가 열려 있으면 남긴다 — 위험 줄이 없는 프로젝트도 나온다. 해결된 것은 남기지 않는다', () => {
    const b = buildRiskBoard([row({ lines: [] })], src({ linked: [issue(), issue({ id: 'r', status: 'resolved' })] }))
    expect(b.groups).toHaveLength(1)
    expect(b.groups[0].leftover.map((i) => i.id)).toEqual(['i1'])
  })
  it('뒤처진 작업으로 등록한 이슈는 다음 날 그 작업의 기한이 지나 줄의 종류가 바뀌어도 따라간다', () => {
    const l = buildRiskBoard([row()], src({ linked: [issue({ riskKey: 'behind', titleAt: '계획보다 뒤처진 작업 1건' })] })).groups[0]
    expect(l.lines[0]).toMatchObject({ key: 'overdue_accumulation', state: 'open', draft: null, issues: [{ titleAt: '계획보다 뒤처진 작업 1건' }] })
    expect(l.leftover).toEqual([])
  })
  it('자기 줄이 아직 있으면 옮기지 않고, 지연과 무관한 위험의 이슈도 옮기지 않는다', () => {
    const both = buildRiskBoard([row({ lines: [line(), line({ key: 'behind' })] })], src({ linked: [issue({ riskKey: 'behind' })] })).groups[0]
    expect(both.lines.map((l) => l.state)).toEqual(['none', 'open'])
    const other = buildRiskBoard([row()], src({ linked: [issue({ riskKey: 'schedule_slip' })] })).groups[0]
    expect(other.lines[0].state).toBe('none')
    expect(other.leftover).toHaveLength(1)
  })
  it('진척 기록을 읽지 못했으면 기록으로 판정하는 위험(delay_trend)의 이슈를 "사라졌다"고 하지 않는다', () => {
    const g = buildRiskBoard([row({ lines: [] })], src({ snapshotsFailed: true, linked: [issue({ riskKey: 'delay_trend' }), issue({ id: 'i2', riskKey: 'behind' })] })).groups[0]
    expect(g.unjudged.map((i) => i.id)).toEqual(['i1'])
    expect(g.leftover.map((i) => i.id)).toEqual(['i2'])
  })
  it('집계에 실패한 프로젝트는 위험이 사라졌다고 말하지 않는다', () => {
    const b = buildRiskBoard([row({ degraded: true, lines: [], basis: null })], src({ linked: [issue()] }))
    expect(b.groups[0]).toMatchObject({ leftover: [], unjudged: [{ id: 'i1' }] })
    expect(b.failed).toEqual(['P1'])
  })
  it('위험(빨강) 줄이 있는 프로젝트가 먼저, 위험도 이슈도 없는 프로젝트는 빠진다', () => {
    const b = buildRiskBoard([row({ projectId: 'none', lines: [] }), row({ projectId: 'amber' }), row({ projectId: 'red', lines: [line({ severity: 'red' })] })], src())
    expect(b.groups.map((g) => g.projectId)).toEqual(['red', 'amber'])
  })
  it('근거 작업은 앞의 몇 건만 싣고 전체 수를 따로 준다', () => {
    const many = Array.from({ length: TASKS_SHOWN + 5 }, (_, i) => task({ id: `t${i}` }))
    const l = buildRiskBoard([row({ lines: [line({ tasks: many })] })], src()).groups[0].lines[0]
    expect(l.tasks).toHaveLength(TASKS_SHOWN)
    expect(l.taskCount).toBe(TASKS_SHOWN + 5)
    expect(l.tasks[0].assignee).toBe('가나')
  })
})

describe('buildSince — 직전 근무일 이후', () => {
  const created = (over = {}) => ({ id: 'n1', projectId: 'p1', code: 'IS-9', title: '새 이슈', severity: 'high', status: 'open' as const, createdAt: '2026-08-17T00:00:00Z', ...over })
  it('새로 기한을 넘긴 작업만, 프로젝트 이름과 함께', () => {
    const s = buildSince([row({ lines: [line({ tasks: [task(), task({ id: 'old', isNew: false })] })] })], [])
    expect(s.overdue.map((o) => [o.projectName, o.task.id])).toEqual([['P1', 't1']])
  })
  it('새 이슈는 그 프로젝트의 직전 근무일 0시부터 — 최신이 먼저', () => {
    const s = buildSince([row()], [created({ id: 'before', createdAt: '2026-08-16T14:59:59Z' }), created(), created({ id: 'n2', createdAt: '2026-08-17T05:00:00+00:00' })])
    expect(s.issues!.map((i) => i.id)).toEqual(['n2', 'n1'])
  })
  it('새 이슈를 읽지 못했으면 null(0건으로 위장하지 않는다)', () => { expect(buildSince([row()], null).issues).toBeNull() })
  it('제목의 날짜는 모든 프로젝트의 직전 근무일이 같을 때만', () => {
    expect(buildSince([row(), row({ projectId: 'p2' })], []).day).toBe('2026-08-17')
    expect(buildSince([row(), row({ projectId: 'p2', basis: { ...BASIS, sinceDay: '2026-08-14' } })], []).day).toBeNull()
  })
  it('진척 변화 — 실적이 움직인 것 먼저, 견줄 기록이 없는 프로젝트는 따로 센다', () => {
    const c = (actualDelta: number) => ({ from: '2026-08-14', actualDelta, plannedDelta: 1 })
    const s = buildSince([row({ projectId: 'a', name: 'A', change: c(0) }), row({ projectId: 'b', name: 'B', change: c(3) }), row({ projectId: 'c', name: 'C' }), row({ projectId: 'd', degraded: true, basis: null })], [])
    expect(s.changes!.map((x) => x.projectName)).toEqual(['B', 'A'])
    expect(s.noBaseline).toEqual(['C'])
  })
  it('집계에 실패했거나 기준일을 고정해 빠진 프로젝트의 이름을 준다 — "없습니다"가 전부를 말하지 않게', () => {
    const s = buildSince([row({ degraded: true, basis: null, name: 'F' }), row({ projectId: 'p2', name: 'P', basis: { ...BASIS, pinned: true } }), row({ projectId: 'p3' })], [])
    expect(s).toMatchObject({ failed: ['F'], pinned: ['P'] })
  })
  it('진척 기록을 읽지 못했으면 null — "견줄 기록이 없다"고 하지 않는다', () => {
    expect(buildSince([row({ name: 'C' })], [], true)).toMatchObject({ changes: null, noBaseline: [] })
  })
})
