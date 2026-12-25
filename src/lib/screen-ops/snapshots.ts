/**
 * 서버 컴포넌트(RSC) 화면용 screen-ops 스냅샷 빌더.
 * 모든 한글 제목·열 라벨을 순수 .ts 모듈에 모아 .tsx 에 한글 리터럴이 들어가지 않게 한다.
 */
import type { BoardLine } from '@/lib/domain/portfolioActions'
import type { SnapshotTableSpec } from './adapters'

export interface ScreenOpsBridgeProps {
  screenId: string
  title: string
  view?: string | null
  stats?: Record<string, string | number | boolean | null>
  tables?: readonly SnapshotTableSpec[]
}

export function dashboardSnapshot(input: {
  projectId: string
  projectName: string
  today: string
  actualPct: number | null
  plannedPct: number | null
  variance: number | null
  spi: number | null
  milestones: readonly { id: string; label: string; date: string; status: string }[]
  openIssueCount: number | null
}): ScreenOpsBridgeProps {
  return {
    screenId: 'dashboard',
    title: `대시보드 · ${input.projectName}`,
    stats: {
      projectId: input.projectId,
      today: input.today,
      actualPct: input.actualPct,
      plannedPct: input.plannedPct,
      variance: input.variance,
      spi: input.spi,
      milestoneCount: input.milestones.length,
      openIssueCount: input.openIssueCount,
    },
    tables: [{
      id: 'milestones',
      title: '마일스톤 일정',
      columns: [
        { key: 'label', label: '마일스톤' },
        { key: 'date', label: '일자' },
        { key: 'status', label: '상태' },
      ],
      rows: input.milestones.slice(0, 40).map(m => ({
        id: m.id,
        label: m.label,
        date: m.date,
        status: m.status,
      })),
    }],
  }
}

const RISK_STATE: Record<BoardLine['state'], string> = { none: '등록된 이슈 없음', open: '조치 중', resolved: '이슈는 해결됐지만 위험이 남음', off: '이슈 기능 꺼짐', unknown: '이슈 확인 불가' }
/** 위험 줄의 조치 상태 한 줄 — 화면 요약과 AI 도우미가 같은 말을 쓴다 */
export function riskActionText(line: Pick<BoardLine, 'state' | 'issues'>): string {
  const flags = line.issues.map((i) => [i.code, i.noAssignee && '담당 없음', i.noDue ? '기한 없음' : `기한 ${i.dueDate}${i.overdue ? '(지남)' : ''}`].filter(Boolean).join(' '))
  return [RISK_STATE[line.state], ...flags].join(' · ')
}

export function portfolioSnapshot(input: {
  today: string
  totals: { count: number; red: number; amber: number; green: number; overdue: number }
  rows: readonly {
    projectId: string
    name: string
    lifecycle: string
    actualPct: number | null
    plannedPct: number | null
    spi: number | null
    riskCount: number
    overdue: number | null
    behind: number | null
  }[]
  risks: readonly { projectId: string; projectName: string; line: BoardLine }[]
  milestones: readonly { id: string; projectId: string; projectName: string; label: string; date: string; status: string }[]
}): ScreenOpsBridgeProps {
  return {
    screenId: 'portfolio',
    title: '포트폴리오',
    stats: {
      today: input.today,
      projectCount: input.totals.count,
      red: input.totals.red,
      amber: input.totals.amber,
      green: input.totals.green,
      overdue: input.totals.overdue,
      milestoneCount: input.milestones.length,
    },
    tables: [
      {
        id: 'portfolio_projects',
        title: '전 프로젝트 비교',
        columns: [
          { key: 'name', label: '프로젝트' },
          { key: 'lifecycle', label: '상태' },
          { key: 'actualPct', label: '실적%' },
          { key: 'plannedPct', label: '계획%' },
          { key: 'spi', label: 'SPI' },
          { key: 'riskCount', label: '위험 신호' },
          { key: 'overdue', label: '기한 지난 작업' },
          { key: 'behind', label: '계획보다 뒤처진 작업' },
        ],
        rows: input.rows.map(r => ({
          id: r.projectId,
          name: r.name,
          lifecycle: r.lifecycle,
          actualPct: r.actualPct,
          plannedPct: r.plannedPct,
          spi: r.spi,
          riskCount: r.riskCount,
          overdue: r.overdue,
          behind: r.behind,
          href: `/p/${r.projectId}/dashboard`,
        })),
      },
      {
        id: 'portfolio_risks',
        title: '위험과 조치',
        columns: [
          { key: 'projectName', label: '프로젝트' },
          { key: 'severity', label: '심각도' },
          { key: 'title', label: '위험' },
          { key: 'detail', label: '이유' },
          { key: 'action', label: '이슈' },
        ],
        rows: input.risks.slice(0, 50).map(({ projectId, projectName, line }) => ({
          id: `${projectId}:${line.key}`,
          projectName,
          severity: line.severity === 'red' ? '위험' : '주의',
          title: line.title,
          detail: line.detail,
          action: riskActionText(line),
          href: line.issues[0] ? `/p/${projectId}/issues?focus=${line.issues[0].id}` : `/p/${projectId}/dashboard`,
        })),
      },
      {
        id: 'portfolio_milestones',
        title: '포트폴리오 마일스톤',
        columns: [
          { key: 'projectName', label: '프로젝트' },
          { key: 'label', label: '마일스톤' },
          { key: 'date', label: '일자' },
          { key: 'status', label: '상태' },
        ],
        rows: input.milestones.slice(0, 50).map(m => ({
          id: `${m.projectId}:${m.id}`,
          projectName: m.projectName,
          label: m.label,
          date: m.date,
          status: m.status,
          href: `/p/${m.projectId}/dashboard`,
        })),
      },
    ],
  }
}

export function myWorkSnapshot(input: {
  tab: string
  reviewCount?: number
  rows: readonly {
    id: string
    kind: string
    title: string
    projectName: string
    status: string
    due: string | null
    overdueDays?: number | null
    href: string
  }[]
}): ScreenOpsBridgeProps {
  return {
    screenId: 'my_work',
    title: '내 업무',
    view: input.tab,
    stats: {
      rowCount: input.rows.length,
      reviewCount: input.reviewCount ?? null,
    },
    tables: [{
      id: 'my_work_rows',
      title: '내 업무 목록',
      columns: [
        { key: 'kind', label: '구분' },
        { key: 'title', label: '제목' },
        { key: 'projectName', label: '프로젝트' },
        { key: 'status', label: '상태' },
        { key: 'due', label: '기한' },
        { key: 'overdueDays', label: '지연일' },
      ],
      rows: input.rows.map(r => ({
        id: `${r.kind}:${r.id}`,
        kind: r.kind,
        title: r.title,
        projectName: r.projectName,
        status: r.status,
        due: r.due,
        overdueDays: r.overdueDays ?? null,
        href: r.href,
      })),
    }],
  }
}

export function usageSnapshot(input: {
  periodDays: number
  from: string
  to: string
  totalEvents: number
  activeUsers: number
  todayUsers: number
  ranks: readonly { menuKey: string; events: number; users: number }[]
}): ScreenOpsBridgeProps {
  return {
    screenId: 'usage',
    title: '사용 현황',
    stats: {
      periodDays: input.periodDays,
      from: input.from,
      to: input.to,
      totalEvents: input.totalEvents,
      activeUsers: input.activeUsers,
      todayUsers: input.todayUsers,
    },
    tables: [{
      id: 'usage_menus',
      title: '메뉴별 사용 순위',
      columns: [
        { key: 'menuKey', label: '메뉴' },
        { key: 'events', label: '방문 수' },
        { key: 'users', label: '사용자 수' },
      ],
      rows: input.ranks.slice(0, 20).map((r, i) => ({
        id: `${i}:${r.menuKey}`,
        menuKey: r.menuKey,
        events: r.events,
        users: r.users,
      })),
    }],
  }
}

export function wikiTopicSnapshot(input: {
  topicId: string
  title: string
  summary: string | null
  items: readonly { id: string; kind: string; statement: string; certainty: string }[]
}): ScreenOpsBridgeProps {
  return {
    screenId: 'wiki_topic',
    title: `위키 · ${input.title}`,
    stats: {
      topicId: input.topicId,
      itemCount: input.items.length,
      summary: input.summary ? input.summary.slice(0, 300) : null,
    },
    tables: [{
      id: 'wiki_items',
      title: '위키 항목',
      columns: [
        { key: 'kind', label: '유형' },
        { key: 'statement', label: '내용' },
        { key: 'certainty', label: '확실도' },
      ],
      rows: input.items.slice(0, 50).map(it => ({
        id: it.id,
        kind: it.kind,
        statement: it.statement.slice(0, 300),
        certainty: it.certainty,
      })),
    }],
  }
}

export function workspaceHomeSnapshot(input: {
  workspaceName: string
  workspaceSlug: string
  tab: string
  mine: number | null
  review: number | null
  dueToday: number | null
  overdue: number | null
  activeWidgets: readonly string[]
}): ScreenOpsBridgeProps {
  return {
    screenId: 'home',
    title: `포털 홈 · ${input.workspaceName}`,
    view: input.tab,
    stats: {
      workspaceName: input.workspaceName,
      workspaceSlug: input.workspaceSlug,
      mine: input.mine,
      review: input.review,
      dueToday: input.dueToday,
      overdue: input.overdue,
      widgetCount: input.activeWidgets.length,
    },
    tables: [{
      id: 'home_widgets',
      title: '표시 중인 포털 위젯',
      columns: [{ key: 'widgetId', label: '위젯' }],
      rows: input.activeWidgets.map(id => ({ id, widgetId: id })),
    }],
  }
}
