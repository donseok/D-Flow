import type { ReactNode } from 'react'
import { NavigationLink as Link } from '@/components/app/NavigationLink'
import type { ProjectRow, UpcomingRow } from '@/lib/data/portal'
import type { PortalSummary } from '@/lib/portal/summary'
import { t } from '@/lib/i18n/dict'
import { wsHref } from '@/lib/workspace/paths'
import { SummaryCount } from './PortalSummary'
import { ProjectProgress } from './ProjectRowsTable'
import { ProjectStatusChip } from './ProjectStatusChip'

export interface OverviewOptions { summary: PortalSummary; filter?: 'today' | 'overdue' }

export function AssignedWork({ slug, options, children }: { slug: string; options: OverviewOptions; children: ReactNode }) {
  const { filter, summary } = options
  const more = filter === 'today' ? t('portalUi.overview.todayMore') : filter === 'overdue' ? t('portalUi.overview.lateMore') : t('portalUi.overview.assigned')
  return (
    <section data-widget="my_work" aria-labelledby="widget-my_work">
      <div className="portal-heading">
        <h2 id="widget-my_work">
          <Link data-summary="mine" href={wsHref(slug, 'my-work', { kind: 'wbs,issue' })} title={summary.mine.ok ? undefined : summary.mine.reason}>
            {t('portalUi.summary.mine')} <SummaryCount cell={summary.mine} />
          </Link>
        </h2>
        <nav className="portal-filters" aria-label={t('portalUi.widget.workTabsAria')}>
          <Link href={wsHref(slug)} aria-current={!filter ? 'page' : undefined}>{t('portalUi.widget.tabAll')}</Link>
          <Link href={wsHref(slug, '', { due: 'overdue' })} aria-current={filter === 'overdue' ? 'page' : undefined}>
            {t('portalUi.widget.dueOverdue')} <SummaryCount cell={summary.overdue} />
          </Link>
          <Link data-summary="dueToday" href={wsHref(slug, '', { due: 'today' })} aria-current={filter === 'today' ? 'page' : undefined}>
            {t('portalUi.summary.dueToday')} <SummaryCount cell={summary.dueToday} />
          </Link>
        </nav>
      </div>
      {children}
      <div className="flex justify-end">
        <Link className="portal-link" href={wsHref(slug, 'my-work', filter ? { due: filter } : { kind: 'wbs,issue' })}>{more}</Link>
      </div>
    </section>
  )
}

export function TodayMeetings({ rows }: { rows: UpcomingRow[] }) {
  return <ul className="portal-agenda">{rows.map((m) => (
    <li key={m.id}><Link href={m.href}>
      <time dateTime={m.date}>{m.startTime?.slice(0, 5) ?? t('portalUi.widget.allDay')}</time>
      <span><strong>{m.title}</strong><small>{m.projectName}</small></span>
    </Link></li>
  ))}</ul>
}

export function ProjectCounts({ counts, slug }: { counts: { active: number; overdue: number }; slug: string }) {
  return <nav className="portal-project-counts" aria-label={t('portalUi.projects.statusAria')}>
      <Link href={wsHref(slug, 'projects', { status: 'active' })}>{t('portalUi.projects.statusActive')} {counts.active}</Link>
      <Link className={counts.overdue ? 'text-danger' : undefined} href={wsHref(slug, 'projects', { status: 'overdue' })}>{t('portalUi.overview.lateProjects')} {counts.overdue}</Link>
    </nav>
}

/** 줄의 좁은 모양(두 줄)은 이 목록 자신의 폭이 고른다(portal.css `@container plist`) — 홈 구성의 '반 폭' 미리보기처럼 홈은 넓어도 칸이 좁은 자리가 있다 */
export function ProjectOverview({ rows }: { rows: ProjectRow[] }) {
  return <div className="portal-project-list">
    <div className="project-line portal-fields" aria-hidden>
      <span>{t('portalUi.overview.projectName')}</span><span>{t('portalUi.projects.colStatus')}</span>
      <span>{t('portalUi.overview.completed')}</span><span>{t('portalUi.overview.nextDue')}</span>
    </div>
    <ul>{rows.map((p) => <li key={p.id}>
      <Link href={`/p/${p.id}/dashboard`} className="project-line">
        <strong>{p.name}<span className="sr-only"> {p.statusReason}</span></strong>
        <ProjectStatusChip status={p.status} />
        <ProjectProgress row={p} />
        <span>{p.nextDue ? <><span className="sr-only next-due-label">{t('portalUi.projects.nextDuePrefix')}</span>{p.nextDue}</> : t('portalUi.widget.noNextDue')}</span>
      </Link>
    </li>)}</ul>
  </div>
}
