import { describe, it, expect } from 'vitest'
import type { ComputedItem } from '@/lib/domain/types'
import { buildPortfolio, type PortfolioProjectInput } from '@/lib/domain/portfolio'
import { canViewPortfolio } from '@/lib/authz/portfolioAccess'
import type { BoardBasis } from '@/lib/domain/portfolioBasis'
import { makeActor, makeAdminActor, makeSuperuser, WS } from '../fixtures/actor'

const leaf = (over: Partial<ComputedItem>): ComputedItem => ({
  id: Math.random().toString(36).slice(2), parentId: 'p', code: 'x', sortOrder: 0,
  name: '작업', biz: null, deliverable: null, plannedStart: null, plannedEnd: null, weight: null, actualPct: null,
  owners: [], isOwnerSplit: false, plannedPct: 0, rolledActualPct: 0, achievement: null, status: 'in_progress', children: [], depth: 0, ...over,
})

// 오늘 2026-08-18(화) — 직전 근무일은 08-17(월)
const BASIS: BoardBasis = { judgeDay: '2026-08-17', sinceDay: '2026-08-17', sinceAt: '2026-08-16T15:00:00.000Z', nextDay: '2026-08-19', realToday: '2026-08-18', pinned: false }

const mkInput = (over: Partial<PortfolioProjectInput>): PortfolioProjectInput => ({
  projectId: 'p1', name: '프로젝트', isPrivate: false,
  startDate: '2026-01-01', endDate: '2026-12-31', baseDate: null, today: '2026-08-18',
  items: [leaf({ plannedPct: 50, rolledActualPct: 50 })], milestoneKeywords: ['보고회'], leaders: [],
  snapshots: [], teams: [], realToday: '2026-08-18', basis: BASIS, ...over,
})

describe('canViewPortfolio', () => {
  const wsAdmin = makeActor({ workspaceRoles: new Map([[WS, 'admin']]) })
  it('플랫폼 관리자와 그 워크스페이스의 관리자만 true', () => {
    expect(canViewPortfolio(makeSuperuser(), WS)).toBe(true)
    expect(canViewPortfolio(wsAdmin, WS)).toBe(true)
  })
  it('다른 워크스페이스의 관리자·일반 멤버·판정 불가(null)는 false', () => {
    expect(canViewPortfolio(wsAdmin, 'other-ws')).toBe(false)
    expect(canViewPortfolio(makeActor({ userId: 'u' }), WS)).toBe(false)
    expect(canViewPortfolio(null, WS)).toBe(false)
  })
  it('프로젝트 관리자라는 이유로 열리지 않는다 — 다른 프로젝트까지 모은 화면이다', () => {
    expect(canViewPortfolio(makeAdminActor('p1'), WS)).toBe(false)
  })
})

describe('buildPortfolio — 행 산출', () => {
  it('items null(조회 실패) → degraded 행: lifecycle unknown, exec null', () => {
    const m = buildPortfolio([mkInput({ items: null })])
    expect(m.rows[0].degraded).toBe(true)
    expect(m.rows[0].lifecycle).toBe('unknown')
    expect(m.rows[0].exec).toBeNull()
    expect(m.totals.degraded).toBe(1)
  })
  it('정상 행 — exec 신호·진척이 정본 함수 결과 그대로 실린다', () => {
    // planned 50 vs actual 50 → 편차 0 → progress green
    const m = buildPortfolio([mkInput({})])
    expect(m.rows[0].degraded).toBe(false)
    expect(m.rows[0].exec!.progress.variance).toBe(0)
    expect(m.rows[0].exec!.progress.signal).toBe('green')
  })
  it('SPI — schedule.label onTrack 이면 actual/planned 소수 2자리, 조기 가드(early)면 null', () => {
    const onTrack = buildPortfolio([mkInput({ items: [leaf({ plannedPct: 50, rolledActualPct: 45 })] })])
    expect(onTrack.rows[0].spi).toBe(0.9)
    const early = buildPortfolio([mkInput({ items: [leaf({ plannedPct: 3, rolledActualPct: 1 })] })])
    expect(early.rows[0].spi).toBeNull()
  })
  it('생애 상태 — 종료일 경과 + 전 리프 done → done, 미완 리프 있으면 overdue', () => {
    const done = buildPortfolio([mkInput({
      endDate: '2026-06-30', items: [leaf({ status: 'done', rolledActualPct: 100, plannedPct: 100 })],
    })])
    expect(done.rows[0].lifecycle).toBe('done')
    const overdue = buildPortfolio([mkInput({
      endDate: '2026-06-30', items: [leaf({ status: 'in_progress', rolledActualPct: 90, plannedPct: 100 })],
    })])
    expect(overdue.rows[0].lifecycle).toBe('overdue')
  })
})

describe('buildPortfolio — WBS 0건(noWbs)', () => {
  it('items 빈 배열 → noWbs true·exec null, totals.neutral 에 포함되고 green 에는 안 잡힌다', () => {
    const m = buildPortfolio([mkInput({ items: [] })])
    expect(m.rows[0].noWbs).toBe(true)
    expect(m.rows[0].degraded).toBe(false)
    expect(m.rows[0].exec).toBeNull()
    expect(m.totals.neutral).toBe(1)
    expect(m.totals.green).toBe(0)
  })
  it('noWbs 행은 degraded 와 달리 최상단이 아니라 neutral 순위로 정렬된다', () => {
    const green = mkInput({ projectId: 'g', startDate: null, endDate: null, items: [leaf({ plannedPct: 50, rolledActualPct: 50 })] })
    const noWbs = mkInput({ projectId: 'n', startDate: null, endDate: null, items: [] })
    const degraded = mkInput({ projectId: 'd', items: null })
    const m = buildPortfolio([green, noWbs, degraded])
    // degraded 는 lifecycle unknown(그룹 0)이라 항상 최상단. noWbs 는 green 과 같은 ready 그룹(날짜 없음)에서
    // neutral 랭크(green 보다 뒤)로 정렬된다.
    expect(m.rows.map(r => r.projectId)).toEqual(['d', 'g', 'n'])
  })
  it('기간 경과 + WBS 0건 → lifecycle 은 done(날짜 기준 유지, projectLifecycleStatus)', () => {
    const m = buildPortfolio([mkInput({ endDate: '2026-06-30', items: [] })])
    expect(m.rows[0].lifecycle).toBe('done')
    expect(m.rows[0].noWbs).toBe(true)
  })
})

describe('buildPortfolio — 정렬', () => {
  // 신호 정렬 픽스처는 날짜 null → scheduleModel 이 neutral 이 되어 overall 신호를
  // progress 신호만으로 통제한다(날짜가 있으면 장기 프로젝트에서 편차 -5도 SPI slip>14 로
  // schedule red 가 되어 amber 픽스처가 amber 가 아니게 된다 — 프리플라이트 Ruling 1).
  // 셋 다 lifecycle 'ready'(날짜 없음) 동일 그룹이므로 신호 순서만 검증된다.
  const red = mkInput({ projectId: 'r', name: 'RED', startDate: null, endDate: null, items: [leaf({ plannedPct: 65, rolledActualPct: 50 })] })
  const amber = mkInput({ projectId: 'a', name: 'AMBER', startDate: null, endDate: null, items: [leaf({ plannedPct: 55, rolledActualPct: 50 })] })
  const green = mkInput({ projectId: 'g', name: 'GREEN', startDate: null, endDate: null, items: [leaf({ plannedPct: 50, rolledActualPct: 50 })] })
  it('신호 심각도 순: red → amber → green', () => {
    const m = buildPortfolio([green, red, amber])
    expect(m.rows.map(r => r.projectId)).toEqual(['r', 'a', 'g'])
  })
  it('degraded(확인 불가)는 실패를 묻지 않도록 최상단', () => {
    // degraded 는 lifecycle unknown(그룹 0) + rank -1 — ready 그룹의 green 보다 앞선다
    const m = buildPortfolio([green, mkInput({ projectId: 'd', items: null })])
    expect(m.rows[0].projectId).toBe('d')
  })
  it('생애 그룹 — active 가 앞, ready 는 다음, done 은 맨 뒤', () => {
    // activeGreen: 기간 내 + 편차 0 + SPI 1(slip 0) → 전 신호 green, lifecycle active
    const activeGreen = mkInput({ projectId: 'g', items: [leaf({ plannedPct: 50, rolledActualPct: 50 })] })
    const ready = mkInput({ projectId: 'rd', startDate: '2026-10-01', endDate: '2026-12-31', items: [leaf({})] })
    const doneP = mkInput({
      projectId: 'dn', endDate: '2026-06-30',
      items: [leaf({ status: 'done', rolledActualPct: 100, plannedPct: 100 })],
    })
    const m = buildPortfolio([doneP, ready, activeGreen])
    expect(m.rows.map(r => r.projectId)).toEqual(['g', 'rd', 'dn'])
  })
  it('동신호 동그룹은 편차 오름차순(더 나쁜 게 먼저)', () => {
    const worse = mkInput({ projectId: 'w', startDate: null, endDate: null, items: [leaf({ plannedPct: 58, rolledActualPct: 50 })] })  // -8, amber
    const better = mkInput({ projectId: 'b', startDate: null, endDate: null, items: [leaf({ plannedPct: 54, rolledActualPct: 50 })] }) // -4, amber
    const m = buildPortfolio([better, worse])
    expect(m.rows.map(r => r.projectId)).toEqual(['w', 'b'])
  })
})

describe('buildPortfolio — totals·milestones', () => {
  it('totals — 신호 분포는 정상 행만, overdue 는 lifecycle 기준', () => {
    const m = buildPortfolio([
      mkInput({ projectId: 'g', items: [leaf({ plannedPct: 50, rolledActualPct: 50 })] }),
      mkInput({ projectId: 'o', endDate: '2026-06-30', items: [leaf({ rolledActualPct: 50, plannedPct: 100 })] }),
      mkInput({ projectId: 'd', items: null }),
    ])
    expect(m.totals.count).toBe(3)
    expect(m.totals.degraded).toBe(1)
    expect(m.totals.overdue).toBe(1)
    expect(m.totals.red + m.totals.amber + m.totals.green + m.totals.neutral).toBe(2) // 정상 행 2건만
  })
  it('milestones — 프로젝트명 부착 + 날짜 오름차순 통합', () => {
    const m = buildPortfolio([
      mkInput({ projectId: 'p1', name: 'P1', items: [leaf({ name: '최종 보고회', plannedEnd: '2026-10-01' })], milestoneKeywords: ['보고회'] }),
      mkInput({ projectId: 'p2', name: 'P2', items: [leaf({ name: '착수 보고회', plannedEnd: '2026-09-01' })], milestoneKeywords: ['보고회'] }),
    ])
    expect(m.milestones.map(x => x.projectName)).toEqual(['P2', 'P1'])
  })
  it('키워드 빈 배열 + 일반 리프 → 마일스톤 0건이 정답', () => {
    const m = buildPortfolio([mkInput({ milestoneKeywords: [], items: [leaf({ name: '일반작업', plannedEnd: '2026-09-01' })] })])
    expect(m.milestones).toHaveLength(0)
  })
})

describe('buildPortfolio — v1.1 확장(추세·위험 신호·위생)', () => {
  it('trendDelta — 7일 이상 전 최신 스냅샷 대비 편차 변화(round1)', () => {
    // 현재 편차 -5 (45/50) · 판정일(08-17)의 7일 전 08-10 스냅샷 편차 -2 (48/50) → delta -3 (악화)
    const m = buildPortfolio([mkInput({
      items: [leaf({ plannedPct: 50, rolledActualPct: 45 })],
      snapshots: [
        { date: '2026-08-01', actual: 47, planned: 48 },
        { date: '2026-08-10', actual: 48, planned: 50 },
        { date: '2026-08-11', actual: 40, planned: 50 }, // 판정일 기준 6일 전 — 제외
        { date: '2026-08-15', actual: 44, planned: 49 }, // 7일 미만 — 비교 표본에서 제외
      ],
    })])
    expect(m.rows[0].trendDelta).toBe(-3)
  })
  it('trendDelta — 7일 이상 전 표본이 없으면 null(합성 금지)', () => {
    const m = buildPortfolio([mkInput({ snapshots: [{ date: '2026-08-15', actual: 40, planned: 50 }] })])
    expect(m.rows[0].trendDelta).toBeNull()
  })
  it('trendDelta — base_date 고정 프로젝트는 프레임 불일치라 null(왜곡 방지)', () => {
    const m = buildPortfolio([mkInput({
      baseDate: '2026-07-31',
      basis: { ...BASIS, judgeDay: '2026-07-31', pinned: true },
      snapshots: [{ date: '2026-07-01', actual: 48, planned: 50 }],
    })])
    expect(m.rows[0].trendDelta).toBeNull()
  })
  it('위험 신호 — 예정일 경과 누적 발화 시 count·worst·titles 전달', () => {
    // plannedEnd 17일 경과 미완료 → overdue_accumulation(d15plus≥1 → red)
    const m = buildPortfolio([mkInput({
      items: [leaf({ status: 'delayed', plannedEnd: '2026-08-01', plannedPct: 60, rolledActualPct: 10 })],
    })])
    expect(m.rows[0].riskCount).toBeGreaterThanOrEqual(1)
    expect(m.rows[0].riskWorst).toBe('red')
    expect(m.rows[0].riskTitles.length).toBe(m.rows[0].riskCount)
  })
  it('위생 — 날짜 없는 리프가 있으면 hygiene.clean false·noDates 카운트', () => {
    const m = buildPortfolio([mkInput({ items: [leaf({ plannedStart: null, plannedEnd: null })] })])
    expect(m.rows[0].hygiene!.clean).toBe(false)
    expect(m.rows[0].hygiene!.noDates).toBe(1)
  })
  it('degraded·noWbs 행 — 확장 필드는 null/0 (지표 위장 금지)', () => {
    const m = buildPortfolio([mkInput({ items: null }), mkInput({ projectId: 'p2', items: [] })])
    for (const r of m.rows) {
      expect(r.trendDelta).toBeNull()
      expect(r.riskCount).toBe(0)
      expect(r.riskWorst).toBeNull()
      expect(r.hygiene).toBeNull()
    }
  })
})

describe('buildPortfolio — 아침 현황판(직전 근무일 이후·위험 줄)', () => {
  const late = leaf({ id: 'late', status: 'delayed', plannedEnd: '2026-08-17', plannedPct: 100, rolledActualPct: 60 })
  it('기한 지남·뒤처짐·임박을 나눠 세고, 위험 줄이 count·worst·titles 의 근거다', () => {
    const m = buildPortfolio([mkInput({ items: [late, leaf({ status: 'delayed', plannedEnd: '2026-08-20', plannedPct: 50, rolledActualPct: 40 })] })])
    const r = m.rows[0]
    expect(r.counts).toEqual({ overdue: 1, behind: 1, dueSoon: 1 })
    expect(r.lines.map(l => l.key)).toEqual(expect.arrayContaining(['overdue_accumulation', 'behind']))
    expect(r.riskCount).toBe(r.lines.length)
    expect(r.riskTitles).toEqual(r.lines.map(l => l.title))
    expect(r.lines.find(l => l.key === 'overdue_accumulation')!.fresh).toBe(1)
  })
  it('진척 변화 — 직전 근무일보다 앞선 마지막 기록과 견준다(그날·오늘 기록은 쓰지 않는다)', () => {
    const m = buildPortfolio([mkInput({
      items: [leaf({ plannedPct: 50, rolledActualPct: 45.5 })],
      snapshots: [{ date: '2026-08-13', actual: 40, planned: 44 }, { date: '2026-08-14', actual: 42.2, planned: 46 },
        { date: '2026-08-17', actual: 45.5, planned: 50 }, { date: '2026-08-18', actual: 45.5, planned: 52 }],
    })])
    expect(m.rows[0].change).toEqual({ from: '2026-08-14', actualDelta: 3.3, plannedDelta: 4 })
  })
  it('진척 변화 — 견줄 기록이 없으면 null(0 으로 위장하지 않는다)', () => {
    expect(buildPortfolio([mkInput({ snapshots: [{ date: '2026-08-17', actual: 1, planned: 1 }] })]).rows[0].change).toBeNull()
  })
  it('기준일 고정 — 실적 변화만 내고, 계획 변화와 새로 넘긴 작업은 내지 않는다', () => {
    const m = buildPortfolio([mkInput({
      baseDate: '2026-08-18', basis: { ...BASIS, judgeDay: '2026-08-18', pinned: true }, items: [late],
      snapshots: [{ date: '2026-08-14', actual: 50, planned: 46 }],
    })])
    expect(m.rows[0].change).toEqual({ from: '2026-08-14', actualDelta: 10, plannedDelta: null })
    expect(m.rows[0].lines.find(l => l.key === 'overdue_accumulation')!.fresh).toBe(0)
  })
  it('SPI 연속 하락은 판정일까지의 기록만 본다 — 오늘 아침 기록이 만든 하락은 위험이 아니다', () => {
    const items = [leaf({ plannedPct: 50, rolledActualPct: 44 })]
    const flat = [{ date: '2026-08-13', actual: 44, planned: 48 }, { date: '2026-08-14', actual: 44, planned: 48 }, { date: '2026-08-17', actual: 44, planned: 50 }]
    const m = buildPortfolio([mkInput({ items, snapshots: [...flat, { date: '2026-08-18', actual: 44, planned: 52 }] })])
    expect(m.rows[0].lines.map(l => l.key)).not.toContain('delay_trend')
  })
  it('노랑의 이유가 가까운 마일스톤뿐이면 줄 없이 note 로 적는다', () => {
    const m = buildPortfolio([mkInput({ items: [leaf({ name: '중간 보고회', status: 'not_started', plannedEnd: '2026-08-25' })] })])
    expect(m.rows[0]).toMatchObject({ lines: [], note: '마일스톤 D-7 · 중간 보고회' })
  })
  it('집계 실패·WBS 없는 행은 줄·건수·변화가 비어 있다', () => {
    for (const r of buildPortfolio([mkInput({ items: null, basis: null }), mkInput({ projectId: 'p2', items: [] })]).rows) {
      expect(r).toMatchObject({ lines: [], counts: null, change: null, note: null })
    }
  })
})
