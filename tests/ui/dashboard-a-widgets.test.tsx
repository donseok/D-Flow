import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { computeTree } from '@/lib/domain/rollup'
import { detectRiskSignals } from '@/lib/domain/riskSignals'
import {
  buildDeliverableStatus, buildDependencyInsights, buildWeeklyDashboardStatus,
} from '@/lib/domain/dashboardInsights'
import type { TaskDependency, WbsRow } from '@/lib/domain/types'
import { RiskInsightsCard } from '@/components/dashboard/RiskInsightsCard'
import { WeeklyStatusCard } from '@/components/dashboard/WeeklyStatusCard'
import { DeliverableStatusCard } from '@/components/dashboard/DeliverableStatusCard'
import { RiskWorklist } from '@/components/dashboard/RiskWorklist'
import { TeamProgress } from '@/components/dashboard/TeamProgress'
import { calUtcSun } from '../helpers/calendarFixture'
import { teamRows } from '../helpers/teams-source-mock'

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

describe('RiskInsightsCard', () => {
  it('위험 신호·병목·위생 이상이 없으면 1줄 정상 스트립으로 렌더한다', () => {
    const items = computeTree([
      row('ok', { name: '정상 작업', owners: [{ team: 'PMO', kind: 'primary' }], plannedStart: '2026-09-01', plannedEnd: '2026-09-30', actualPct: 100 }),
    ], TODAY, calUtcSun, { subActTeamOrder: new Map() })
    const report = detectRiskSignals({
      items, today: TODAY, realToday: TODAY, snapshots: [], startDate: null, endDate: null, minuteSignals: [], teams: ['PMO'],
    })
    const depInsights = buildDependencyInsights(items, [], TODAY, calUtcSun)

    const html = renderToStaticMarkup(
      <RiskInsightsCard report={report} depInsights={depInsights} projectId="p1" />,
    )
    expect(html).toContain('data-risk-insights="clear"')
    expect(html).toContain('감지된 위험 신호·선행 병목·계획 데이터 이상이 없습니다.')
  })

  it('위험 신호·선행 병목·계획 데이터 점검 항목을 링크와 함께 표시한다', () => {
    const items = computeTree([
      row('pred', { name: '선행 설계', owners: [], plannedStart: '2026-09-01', plannedEnd: '2026-09-02', actualPct: 20 }),
      row('succ', { name: '후행 개발', owners: [{ team: 'DEV', kind: 'primary' }], plannedStart: '2026-09-03', plannedEnd: '2026-09-25', actualPct: 0 }),
    ], TODAY, calUtcSun, { subActTeamOrder: new Map() })
    const deps: TaskDependency[] = [
      { id: 'd1', projectId: 'p1', predecessorId: 'pred', successorId: 'succ', type: 'FS', lagDays: 0, origin: 'manual' },
    ]
    const report = detectRiskSignals({
      items, today: TODAY, realToday: TODAY, snapshots: [], startDate: null, endDate: null, minuteSignals: [], teams: ['DEV'],
    })
    const depInsights = buildDependencyInsights(items, deps, TODAY, calUtcSun)

    const html = renderToStaticMarkup(
      <RiskInsightsCard report={report} depInsights={depInsights} projectId="p1" />,
    )
    expect(html).toContain('data-risk-insights="active"')
    expect(html).toContain('예정일 경과 작업 누적')
    expect(html).toContain('후행 1건 대기')
    expect(html).toContain('담당팀 누락 1건')
    expect(html).toContain('/p/p1/wbs?focus=pred')
  })
})

describe('TeamProgress — 탭·편차·지연 배지', () => {
  it('단계별 전환 탭과 계획 대비 편차·지연 건수를 표시한다', () => {
    const items = computeTree([
      row('p1', { name: '1단계', actualPct: null }),
      row('t1', { parentId: 'p1', name: '요구 정의', owners: [{ team: 'PMO', kind: 'primary' }], plannedStart: '2026-09-01', plannedEnd: '2026-09-10', actualPct: 40 }),
    ], TODAY, calUtcSun, { subActTeamOrder: new Map() })

    const html = renderToStaticMarkup(
      <TeamProgress items={items} teams={teamRows(['PMO'])} projectId="p1" today={TODAY} topLevelLabel="단계" />,
    )
    expect(html).toContain('팀별')
    expect(html).toContain('단계별')
    expect(html).toContain('지연 1')
    expect(html).toContain('%p')
  })
})

describe('RiskWorklist — 기한 경과 에이징 분포 및 필터', () => {
  it('기한 경과 작업이 있으면 1~7 / 8~14 / 15일 이상 버킷과 필터 탭을 표시한다', () => {
    const items = computeTree([
      row('old', { name: '장기 지연', owners: [{ team: 'PMO', kind: 'primary' }], plannedStart: '2026-08-01', plannedEnd: '2026-09-01', actualPct: 10 }),
    ], TODAY, calUtcSun, { subActTeamOrder: new Map() })

    const html = renderToStaticMarkup(
      <RiskWorklist items={items} projectId="p1" today={TODAY} teams={teamRows(['PMO'])} />,
    )
    expect(html).toContain('기한 경과 분포')
    expect(html).toContain('15일 이상 1건')
    expect(html).toContain('기한 경과')
    expect(html).toContain('마감 임박')
    expect(html).toContain('계획 미달')
  })
})

describe('WeeklyStatusCard & DeliverableStatusCard', () => {
  it('주간업무 작성률·미작성 영역·금주 이슈를 렌더한다', () => {
    const status = buildWeeklyDashboardStatus({
      areas: [
        { id: 'a1', code: 'PMO', name: 'PMO', sortOrder: 1, active: true, teams: [] },
        { id: 'a2', code: 'DEV', name: '개발', sortOrder: 2, active: true, teams: [] },
      ],
      rows: [
        { id: 'r1', reportId: 'rep', areaId: 'a1', thisContent: '완료', thisIssue: '외부 연동 지연', nextContent: '', nextIssue: '' },
      ],
      weekStart: '2026-09-14',
      weekLabel: '9월 3주차',
      weekRange: '9/14~9/18',
    })
    const html = renderToStaticMarkup(<WeeklyStatusCard status={status} projectId="p1" />)
    expect(html).toContain('1 / 2 영역')
    expect(html).toContain('9월 3주차')
    expect(html).toContain('개발')
    expect(html).toContain('외부 연동 지연')
    expect(html).toContain('/p/p1/weekly')
  })

  it('산출물 미첨부 검수 대상을 WBS 딥링크로 렌더한다', () => {
    const items = computeTree([
      row('d1', { name: '설계서 작성', deliverable: '시스템 설계서', plannedStart: '2026-09-01', plannedEnd: '2026-09-10', actualPct: 100 }),
    ], TODAY, calUtcSun, { subActTeamOrder: new Map() })
    const status = buildDeliverableStatus(items, new Set(), TODAY, 7)

    const html = renderToStaticMarkup(<DeliverableStatusCard status={status} projectId="p1" />)
    expect(html).toContain('0 / 1건')
    expect(html).toContain('시스템 설계서')
    expect(html).toContain('완료 · 미첨부')
    expect(html).toContain('/p/p1/wbs?focus=d1')
  })
})
