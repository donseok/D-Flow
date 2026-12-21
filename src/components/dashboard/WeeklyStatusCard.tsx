import Link from 'next/link'
import { AlertTriangle, ArrowRight, CheckCircle2, NotebookPen } from 'lucide-react'
import type { WeeklyDashboardStatus } from '@/lib/domain/dashboardInsights'
import { SectionCard } from '@/components/ui/SectionCard'
import { ProgressBar } from '@/components/ui/ProgressBar'
import { MiniEmpty } from './bits'
import { t } from '@/lib/i18n/dict'

const MAX_MISSING_CHIPS = 6

/**
 * 금주 주간업무 작성 현황 — 영역별 작성률 · 미작성 영역 · 금주 주요 이슈·이벤트 요약.
 */
export function WeeklyStatusCard({
  status,
  projectId,
  failed = false,
}: {
  status: WeeklyDashboardStatus | null
  projectId: string
  failed?: boolean
}) {
  const weeklyHref = `/p/${projectId}/weekly`
  const actions = (
    <div className="flex items-center gap-2">
      {status && status.totalAreas > 0 && (
        <span className={`chip tabular-nums ${status.completionPct >= 100 ? 'bg-success-weak text-success' : 'bg-action-soft text-action'}`}>
          {t('dash.weekly.ratio')
            .replace('{filled}', String(status.filledAreas))
            .replace('{total}', String(status.totalAreas))}
        </span>
      )}
      <Link href={weeklyHref} className="inline-flex min-h-6 items-center gap-1 text-xs font-semibold text-action hover:underline">
        {t('dash.weekly.open')}
        <ArrowRight className="h-3.5 w-3.5" aria-hidden />
      </Link>
    </div>
  )

  return (
    <SectionCard title={t('dash.weekly.title')} icon={NotebookPen} actions={actions} className="flex h-full flex-col">
      {failed || !status ? (
        <p role="status" className="flex items-center gap-2 text-xs text-fg-secondary">
          <AlertTriangle className="h-4 w-4 shrink-0 text-warning" aria-hidden />
          {t('dash.weekly.loadFailed')}
        </p>
      ) : status.totalAreas === 0 ? (
        <MiniEmpty text={t('dash.weekly.noAreas')} />
      ) : (
        <div className="space-y-4">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-medium text-fg-secondary">
                {status.weekLabel} <span className="tabular-nums text-fg-muted">({status.weekRange})</span>
              </span>
              <span className="font-semibold tabular-nums text-fg">{status.completionPct}%</span>
            </div>
            <ProgressBar
              value={status.completionPct}
              tone={status.completionPct >= 100 ? 'bg-success' : 'bg-action'}
              label={`${t('dash.weekly.title')} ${status.completionPct}%`}
            />
          </div>

          {!status.hasDocument ? (
            <MiniEmpty text={t('dash.weekly.notStarted').replace('{label}', () => status.weekLabel)} />
          ) : (
            <>
              {status.missingAreas.length > 0 ? (
                <div className="space-y-1.5">
                  <div className="text-meta font-semibold text-fg-muted">{t('dash.weekly.missingLabel')}</div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {status.missingAreas.slice(0, MAX_MISSING_CHIPS).map(a => (
                      <span key={a.id} className="badge bg-warning-weak text-warning">{a.name}</span>
                    ))}
                    {status.missingAreas.length > MAX_MISSING_CHIPS && (
                      <span className="text-meta tabular-nums text-fg-muted">
                        +{status.missingAreas.length - MAX_MISSING_CHIPS}
                      </span>
                    )}
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-2 rounded-(--radius-control) bg-success-weak/50 px-3 py-2 text-xs font-medium text-success">
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />
                  {t('dash.weekly.allFilled')}
                </div>
              )}

              {status.issueHighlights.length > 0 && (
                <div className="space-y-1.5 border-t border-border/70 pt-3">
                  <div className="text-meta font-semibold text-fg-muted">{t('dash.weekly.issuesLabel')}</div>
                  <ul className="space-y-1.5">
                    {status.issueHighlights.map(item => (
                      <li key={item.areaId} className="flex items-start gap-2 text-xs">
                        <span className="badge mt-0.5 shrink-0 bg-surface-subtle text-fg-secondary">{item.areaName}</span>
                        <span className="min-w-0 flex-1 text-fg-secondary">{item.snippet}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </SectionCard>
  )
}
