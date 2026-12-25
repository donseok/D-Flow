import { History } from 'lucide-react'
import { NavigationLink as Link } from '@/components/app/NavigationLink'
import { CountBadge } from '@/components/dashboard/bits'
import { SectionCard } from '@/components/ui/SectionCard'
import { IssueStatusPill } from '@/components/ui/StatusPill'
import { wbsItemHref } from '@/lib/ai/chat/deep-links'
import type { SinceBoard } from '@/lib/domain/portfolioActions'
import { t } from '@/lib/i18n/dict'
import { fill } from '@/lib/i18n/translate'
import { shortDate } from './dates'
import styles from './portfolio.module.css'

/** 한 묶음에 보이는 줄 수 — 넘치면 "외 N건"(전부는 아래 위험 묶음과 각 프로젝트에 있다) */
const SHOWN = 5
const signed = (n: number) => `${n > 0 ? '+' : ''}${n}`

function Column({ title, count, empty, rest, children }: { title: string; count?: number; empty: string | null; rest?: number; children?: React.ReactNode }) {
  return (
    <section className="min-w-0">
      <h4 className="flex items-center gap-1.5 text-xs font-semibold text-fg-secondary">
        {title}{count !== undefined && count > 0 && <CountBadge n={count} unit={t('pf.unit')} />}
      </h4>
      {empty !== null ? <p className="mt-2 text-xs text-fg-muted">{empty}</p> : <ul className="mt-1.5 divide-y divide-border/60">{children}</ul>}
      {!!rest && rest > 0 && <p className="mt-1.5 text-meta text-fg-muted">{fill(t('pf.more'), { n: rest })}</p>}
    </section>
  )
}
const row = 'block py-1.5 text-xs'
const link = 'break-words font-medium text-fg hover:text-action hover:underline'

/** 맨 위 묶음 — 직전 근무일이 시작된 뒤로 달라진 것. 읽지 못한 것과 0건을 다르게 적는다 */
export function PortfolioSince({ since }: { since: SinceBoard }) {
  const { overdue, issues, changes, noBaseline, failed, pinned } = since
  return (
    <SectionCard icon={History} title={since.day ? fill(t('pf.since.titleDay'), { date: shortDate(since.day) }) : t('pf.since.title')}>
      <div className={styles.since}>
        <Column title={t('pf.since.overdue')} count={overdue.length} empty={overdue.length ? null : t('pf.since.overdueNone')} rest={overdue.length - SHOWN}>
          {overdue.slice(0, SHOWN).map(({ projectId, projectName, task }) => (
            <li key={task.id} className={row}>
              <Link href={wbsItemHref(projectId, task.id)} className={link}>{task.code} {task.name}</Link>
              <div className="mt-0.5 text-meta text-fg-muted">{projectName} · {fill(t('pf.task.due'), { date: shortDate(task.plannedEnd) })} · {fill(t('pf.task.actual'), { n: task.actualPct })}</div>
            </li>
          ))}
        </Column>
        <Column title={t('pf.since.issues')} count={issues?.length} empty={issues === null ? t('pf.since.issuesFailed') : issues.length ? null : t('pf.since.issuesNone')} rest={(issues?.length ?? 0) - SHOWN}>
          {issues?.slice(0, SHOWN).map((i) => (
            <li key={i.id} className={row}>
              <Link href={`/p/${i.projectId}/issues?focus=${i.id}`} className={link}>{i.title}</Link>
              <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-meta text-fg-muted">{i.projectName} · {i.code}<IssueStatusPill category={i.status} /></div>
            </li>
          ))}
        </Column>
        <Column title={t('pf.since.progress')} empty={changes === null ? t('pf.since.progressFailed') : changes.length ? null : t('pf.since.progressNone')} rest={(changes?.length ?? 0) - SHOWN}>
          {changes?.slice(0, SHOWN).map(({ projectId, projectName, change }) => (
            <li key={projectId} className={row}>
              <Link href={`/p/${projectId}/dashboard`} className={link}>{projectName}</Link>
              <div className="mt-0.5 text-meta tabular-nums text-fg-muted">
                <span className={change.actualDelta > 0 ? 'font-semibold text-success' : change.actualDelta < 0 ? 'font-semibold text-danger' : ''}>{fill(t('pf.since.actualDelta'), { n: signed(change.actualDelta) })}</span>
                {change.plannedDelta !== null && <> · {fill(t('pf.since.plannedDelta'), { n: signed(change.plannedDelta) })}</>}
                {' '}({fill(t('pf.since.from'), { date: shortDate(change.from) })})
              </div>
            </li>
          ))}
        </Column>
      </div>
      {failed.length > 0 && <p className="mt-3 text-meta font-medium text-danger">{fill(t('pf.since.failed'), { names: failed.join(', ') })}</p>}
      {pinned.length > 0 && <p className="mt-3 text-meta text-fg-muted">{fill(t('pf.since.pinned'), { names: pinned.join(', ') })}</p>}
      {noBaseline.length > 0 && <p className="mt-3 text-meta text-fg-muted">{fill(t('pf.since.noBaseline'), { names: noBaseline.join(', ') })}</p>}
    </SectionCard>
  )
}
