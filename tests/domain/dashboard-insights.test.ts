import { describe, expect, it } from 'vitest'
import { computeTree } from '@/lib/domain/rollup'
import { phaseProgress, teamProgressDetails } from '@/lib/domain/dashboard'
import {
  buildDeliverableStatus, buildDependencyInsights, buildWeeklyDashboardStatus,
} from '@/lib/domain/dashboardInsights'
import { collectLeaves } from '@/lib/domain/tree'
import type { TaskDependency, WbsRow } from '@/lib/domain/types'
import type { WeeklyArea, WeeklySheetRow } from '@/lib/domain/weeklySheet'
import { calUtcSun } from '../helpers/calendarFixture'

const TODAY = '2026-09-20'

const row = (id: string, over: Partial<WbsRow> = {}): WbsRow => ({
  id,
  parentId: null,
  code: id,
  sortOrder: 1,
  name: id,
  biz: null,
  deliverable: null,
  plannedStart: '2026-09-01',
  plannedEnd: '2026-09-30',
  weight: null,
  actualPct: 0,
  owners: [],
  isOwnerSplit: false,
  ...over,
})

describe('teamProgressDetails & phaseProgress', () => {
  const rows: WbsRow[] = [
    row('p1', { name: '1단계 분석', sortOrder: 1, actualPct: null }),
    row('t1', { parentId: 'p1', name: '요구사항 정의', owners: [{ team: 'PMO', kind: 'primary' }], plannedStart: '2026-09-01', plannedEnd: '2026-09-15', actualPct: 60 }),
    row('t2', { parentId: 'p1', name: '프로세스 설계', owners: [{ team: 'PMO', kind: 'primary' }], plannedStart: '2026-09-01', plannedEnd: '2026-09-25', actualPct: 100 }),
    row('p2', { name: '2단계 개발', sortOrder: 2, actualPct: null }),
    row('t3', { parentId: 'p2', name: '백엔드 API', owners: [{ team: 'DEV', kind: 'primary' }], plannedStart: '2026-09-10', plannedEnd: '2026-09-24', actualPct: 20 }),
  ]
  const tree = computeTree(rows, TODAY, calUtcSun, { subActTeamOrder: new Map() })

  it('팀별 실적·계획·편차·지연/임박 건수를 계산한다', () => {
    const details = teamProgressDetails(collectLeaves(tree), ['PMO', 'DEV', 'QA'], TODAY, 7)
    const pmo = details.find(d => d.team === 'PMO')!
    const dev = details.find(d => d.team === 'DEV')!
    const qa = details.find(d => d.team === 'QA')!

    expect(pmo.count).toBe(2)
    expect(pmo.actualPct).toBe(80)
    expect(pmo.delayedCount).toBe(1) // t1 마감 경과 지연
    expect(pmo.variancePp).not.toBeNull()

    expect(dev.count).toBe(1)
    expect(dev.dueSoonCount).toBe(1) // t3 2026-09-24 (D-4)
    expect(dev.delayedCount).toBe(1)

    expect(qa.actualPct).toBeNull()
    expect(qa.variancePp).toBeNull()
  })

  it('1레벨 단계별 진척과 지연 건수를 계산한다', () => {
    const phases = phaseProgress(tree)
    expect(phases).toHaveLength(2)
    expect(phases[0].name).toBe('1단계 분석')
    expect(phases[0].leafCount).toBe(2)
    expect(phases[0].delayedCount).toBe(1)
    expect(phases[1].name).toBe('2단계 개발')
    expect(phases[1].leafCount).toBe(1)
  })
})

describe('buildDependencyInsights', () => {
  it('의존성이 없으면 hasDependencies=false 와 빈 병목을 반환한다', () => {
    const tree = computeTree([row('a')], TODAY, calUtcSun, { subActTeamOrder: new Map() })
    const res = buildDependencyInsights(tree, [], TODAY, calUtcSun)
    expect(res.hasDependencies).toBe(false)
    expect(res.bottlenecks).toEqual([])
  })

  it('지연된 선행 작업이 후행 작업 여럿을 막고 있으면 병목 상위에 올린다', () => {
    const tree = computeTree([
      row('pred', { name: 'DB 스키마 확정', plannedStart: '2026-09-01', plannedEnd: '2026-09-10', actualPct: 40 }),
      row('s1', { name: 'API 개발', plannedStart: '2026-09-11', plannedEnd: '2026-09-25', actualPct: 0 }),
      row('s2', { name: '배치 개발', plannedStart: '2026-09-11', plannedEnd: '2026-09-28', actualPct: 0 }),
    ], TODAY, calUtcSun, { subActTeamOrder: new Map() })
    const deps: TaskDependency[] = [
      { id: 'd1', projectId: 'p1', predecessorId: 'pred', successorId: 's1', type: 'FS', lagDays: 0, origin: 'manual' },
      { id: 'd2', projectId: 'p1', predecessorId: 'pred', successorId: 's2', type: 'FS', lagDays: 0, origin: 'manual' },
    ]

    const res = buildDependencyInsights(tree, deps, TODAY, calUtcSun)
    expect(res.hasDependencies).toBe(true)
    expect(res.bottlenecks).toHaveLength(1)
    expect(res.bottlenecks[0]).toMatchObject({
      itemId: 'pred',
      name: 'DB 스키마 확정',
      downstreamCount: 2,
      critical: true,
    })
    expect(res.criticalDelayedCount).toBeGreaterThanOrEqual(1)
    expect(res.projectDelayDays).toBeGreaterThan(0)
  })
})

describe('buildWeeklyDashboardStatus', () => {
  const areas: WeeklyArea[] = [
    { id: 'a1', code: 'PMO', name: 'PMO', sortOrder: 1, active: true, teams: [] },
    { id: 'a2', code: 'DEV', name: '개발', sortOrder: 2, active: true, teams: [] },
    { id: 'a3', code: 'OLD', name: '비활성', sortOrder: 3, active: false, teams: [] },
  ]

  it('활성 영역 기준 작성률·미작성 영역·금주 주요 이슈를 집계한다', () => {
    const rows: WeeklySheetRow[] = [
      { id: 'r1', reportId: 'rep1', areaId: 'a1', thisContent: '일정 점검 완료', thisIssue: '- 인터페이스 확정 지연\n- 추가 검토 필요', nextContent: '', nextIssue: '' },
    ]
    const status = buildWeeklyDashboardStatus({
      areas, rows, weekStart: '2026-09-14', weekLabel: '9월 3주차', weekRange: '9/14~9/18',
    })
    expect(status.hasDocument).toBe(true)
    expect(status.totalAreas).toBe(2)
    expect(status.filledAreas).toBe(1)
    expect(status.completionPct).toBe(50)
    expect(status.missingAreas).toEqual([{ id: 'a2', name: '개발' }])
    expect(status.issueHighlights).toEqual([{ areaId: 'a1', areaName: 'PMO', snippet: '인터페이스 확정 지연' }])
  })
})

describe('buildDeliverableStatus', () => {
  it('산출물이 지정된 작업의 첨부 완료·완료미첨부·지연미첨부·임박미첨부를 분류한다', () => {
    const tree = computeTree([
      row('d1', { name: '설계서 작성', deliverable: '아키텍처 설계서', plannedStart: '2026-09-01', plannedEnd: '2026-09-10', actualPct: 100 }),
      row('d2', { name: '테스트 계획', deliverable: '통합 테스트 계획서', plannedStart: '2026-09-01', plannedEnd: '2026-09-15', actualPct: 100 }),
      row('d3', { name: 'API 명세', deliverable: 'API 명세서', plannedStart: '2026-09-05', plannedEnd: '2026-09-23', actualPct: 90 }),
      row('d4', { name: '배치 명세', deliverable: '배치 명세서', plannedStart: '2026-09-01', plannedEnd: '2026-09-12', actualPct: 30 }),
      row('d5', { name: '산출물 없음', deliverable: null, plannedStart: '2026-09-01', plannedEnd: '2026-09-10', actualPct: 100 }),
    ], TODAY, calUtcSun, { subActTeamOrder: new Map() })

    const status = buildDeliverableStatus(tree, new Set(['d1']), TODAY, 7)
    expect(status.total).toBe(4)
    expect(status.submitted).toBe(1)
    expect(status.submissionPct).toBe(25)
    expect(status.missingDoneCount).toBe(1) // d2
    expect(status.missingUrgentCount).toBe(2) // d4(지연) + d3(D-3 임박)
    expect(status.attentionList.map(x => [x.itemId, x.reason])).toEqual([
      ['d2', 'done_missing'],
      ['d4', 'overdue_missing'],
      ['d3', 'due_soon_missing'],
    ])
  })
})
