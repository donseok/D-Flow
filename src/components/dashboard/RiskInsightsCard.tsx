import Link from 'next/link'
import {
  AlertTriangle, ArrowRight, ClipboardCheck, GitBranch, ShieldAlert, ShieldCheck,
} from 'lucide-react'
import type { EvidenceRef, RiskSignalReport } from '@/lib/domain/riskSignals'
import type { DependencyInsights } from '@/lib/domain/dashboardInsights'
import { minuteSourceHref } from '@/lib/minutes/source'
import { SectionCard } from '@/components/ui/SectionCard'
import { fmtDate } from '@/components/wbs/shared'
import { t } from '@/lib/i18n/dict'

const MAX_EVIDENCE_CHIPS = 3

function evidenceHref(
  ev: EvidenceRef,
  projectId: string,
  minutesBase: string | null | undefined,
  minuteBodyHashById: ReadonlyMap<string, string> | undefined,
): string | null {
  if (ev.type === 'wbs_item' && ev.itemId) {
    return `/p/${projectId}/wbs?focus=${ev.itemId}`
  }
  if (
    ev.type === 'minute_block'
    && ev.minuteId
    && ev.blockIndex != null
    && ev.blockHash
    && minutesBase
  ) {
    const bodyHash = minuteBodyHashById?.get(ev.minuteId)
    if (bodyHash) {
      return minuteSourceHref(ev.minuteId, { blockIndex: ev.blockIndex, blockHash: ev.blockHash, bodyHash }, null, minutesBase)
    }
    return `${minutesBase}/${ev.minuteId}`
  }
  return null
}

/**
 * PMO · PM 위험 신호 + 선행 병목(CPM) + WBS 계획 데이터 품질 통합 카드.
 * 이상이 전혀 없으면 1줄짜리 조용한 정상 상태로 접혀 공간을 차지하지 않는다.
 */
export function RiskInsightsCard({
  report,
  depInsights,
  projectId,
  minutesBase = null,
  minuteBodyHashById,
}: {
  report: RiskSignalReport
  depInsights: DependencyInsights
  projectId: string
  minutesBase?: string | null
  minuteBodyHashById?: ReadonlyMap<string, string>
}) {
  const hasSignals = report.signals.length > 0
  const hasDepAlert = depInsights.bottlenecks.length > 0
    || depInsights.criticalDelayedCount > 0
    || depInsights.blockedCount > 0
    || depInsights.cycleCount > 0
  const hasHygieneIssue = !report.hygiene.clean

  if (!hasSignals && !hasDepAlert && !hasHygieneIssue) {
    return (
      <section data-risk-insights="clear" className="card flex items-center gap-2.5 px-5 py-3.5">
        <ShieldCheck className="h-4 w-4 shrink-0 text-success" aria-hidden />
        <span className="text-sm font-medium text-fg">{t('dash.insights.allClear')}</span>
      </section>
    )
  }

  const hasRed = report.overall === 'red' || depInsights.cycleCount > 0 || depInsights.criticalDelayedCount > 0
  const headerActions = (
    <div className="flex flex-wrap items-center gap-1.5">
      {hasSignals && (
        <span className={`chip tabular-nums ${hasRed ? 'bg-danger-weak text-danger' : 'bg-warning-weak text-warning'}`}>
          {t('dash.insights.signalCount').replace('{n}', String(report.signals.length))}
        </span>
      )}
      {depInsights.blockedCount > 0 && (
        <span className="chip bg-surface-subtle tabular-nums text-fg-secondary">
          {t('dash.insights.blocked').replace('{n}', String(depInsights.blockedCount))}
        </span>
      )}
    </div>
  )

  const hygieneItems = [
    { key: 'dash.hygiene.noOwner' as const, n: report.hygiene.noOwner },
    { key: 'dash.hygiene.noDates' as const, n: report.hygiene.noDates },
    { key: 'dash.hygiene.mixedWeight' as const, n: report.hygiene.mixedWeight },
  ].filter(item => item.n > 0)

  return (
    <SectionCard
      title={t('dash.insights.title')}
      icon={ShieldAlert}
      actions={headerActions}
    >
      <div data-risk-insights="active" className="space-y-4">
        {hasSignals && (
          <div className="space-y-2.5">
            <div className="text-meta font-semibold text-fg-muted">{t('dash.insights.signalsHeading')}</div>
            <ul className="divide-y divide-border rounded-(--radius-control) border border-border/80 bg-surface">
              {report.signals.map(sig => {
                const isRed = sig.severity === 'red'
                const shownEvidence = sig.evidence.slice(0, MAX_EVIDENCE_CHIPS)
                const moreCount = Math.max(0, sig.evidence.length - shownEvidence.length)
                return (
                  <li key={sig.id} className="flex flex-col gap-2 px-3.5 py-3">
                    <div className="flex flex-wrap items-start gap-2">
                      <span className={`chip mt-0.5 shrink-0 ${isRed ? 'bg-danger-weak text-danger' : 'bg-warning-weak text-warning'}`}>
                        {isRed ? t('dash.insights.severityRed') : t('dash.insights.severityAmber')}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-semibold text-fg">{sig.title}</div>
                        <p className="mt-0.5 text-xs text-fg-secondary">{sig.detail}</p>
                      </div>
                    </div>
                    {shownEvidence.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 pl-0 sm:pl-11">
                        {shownEvidence.map((ev, idx) => {
                          const href = evidenceHref(ev, projectId, minutesBase, minuteBodyHashById)
                          const key = `${sig.id}:ev:${idx}`
                          return href ? (
                            <Link
                              key={key}
                              href={href}
                              title={ev.label}
                              className="badge max-w-56 truncate border border-border bg-surface-subtle text-fg-secondary transition-colors duration-(--motion-fast) hover:border-action/40 hover:bg-action-soft hover:text-action"
                            >
                              {ev.label}
                            </Link>
                          ) : (
                            <span
                              key={key}
                              title={ev.label}
                              className="badge max-w-56 truncate border border-border bg-surface-subtle text-fg-secondary"
                            >
                              {ev.label}
                            </span>
                          )
                        })}
                        {moreCount > 0 && (
                          <span className="text-meta tabular-nums text-fg-muted">
                            {t('dash.insights.evidenceMore').replace('{n}', String(moreCount))}
                          </span>
                        )}
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          </div>
        )}

        {hasDepAlert && (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1.5 text-meta font-semibold text-fg-muted">
                <GitBranch className="h-3.5 w-3.5" aria-hidden />
                {t('dash.insights.depHeading')}
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-meta tabular-nums">
                {depInsights.criticalDelayedCount > 0 && (
                  <span className="badge bg-danger-weak text-danger">
                    {t('dash.insights.criticalDelayed').replace('{n}', String(depInsights.criticalDelayedCount))}
                  </span>
                )}
                {depInsights.cycleCount > 0 && (
                  <span className="badge bg-danger-weak text-danger">
                    {t('dash.insights.cycle').replace('{n}', String(depInsights.cycleCount))}
                  </span>
                )}
                {depInsights.projectForecastEnd && depInsights.projectDelayDays > 0 && (
                  <span className="badge bg-warning-weak text-warning">
                    {t('dash.insights.forecastEnd').replace('{d}', fmtDate(depInsights.projectForecastEnd))}
                  </span>
                )}
              </div>
            </div>

            {depInsights.bottlenecks.length > 0 && (
              <div className="divide-y divide-border rounded-(--radius-control) border border-border/80 bg-surface">
                {depInsights.bottlenecks.map(b => (
                  <Link
                    key={b.itemId}
                    href={`/p/${projectId}/wbs?focus=${b.itemId}`}
                    className="flex flex-wrap items-center gap-x-2.5 gap-y-1 px-3.5 py-2.5 transition-colors duration-(--motion-fast) hover:bg-surface-hover"
                  >
                    <AlertTriangle className={`h-3.5 w-3.5 shrink-0 ${b.critical || b.delayDays > 0 ? 'text-danger' : 'text-warning'}`} aria-hidden />
                    <span className="min-w-0 flex-1 basis-40 truncate text-sm font-medium text-fg">{b.name}</span>
                    <span className="ml-auto flex shrink-0 flex-wrap items-center gap-1.5 tabular-nums">
                      {b.critical && (
                        <span className="badge bg-danger-weak text-danger">{t('dash.insights.criticalBadge')}</span>
                      )}
                      <span className="badge bg-action-soft text-action">
                        {t('dash.insights.downstream').replace('{n}', String(b.downstreamCount))}
                      </span>
                      {b.delayDays > 0 && (
                        <span className="text-xs font-semibold text-danger">
                          {b.delayDays}{t('dash.overdueSuffix')}
                        </span>
                      )}
                      <span className="text-meta text-fg-muted">{b.actualPct}%</span>
                    </span>
                  </Link>
                ))}
              </div>
            )}
          </div>
        )}

        {hasHygieneIssue && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-(--radius-control) border border-border bg-surface-subtle/60 px-3.5 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 font-semibold text-fg-secondary">
                <ClipboardCheck className="h-3.5 w-3.5 text-fg-muted" aria-hidden />
                {t('dash.insights.hygieneLabel')}
              </span>
              {hygieneItems.map(item => (
                <span key={item.key} className="badge bg-surface tabular-nums text-fg-secondary">
                  {t(item.key)} {item.n}{t('dash.unitCount')}
                </span>
              ))}
            </div>
            <Link
              href={`/p/${projectId}/wbs`}
              className="inline-flex items-center gap-1 font-semibold text-action hover:underline"
            >
              {t('dash.hygiene.goWbs')}
              <ArrowRight className="h-3.5 w-3.5" aria-hidden />
            </Link>
          </div>
        )}
      </div>
    </SectionCard>
  )
}
