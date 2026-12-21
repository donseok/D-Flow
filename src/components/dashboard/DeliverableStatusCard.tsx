import Link from 'next/link'
import { AlertTriangle, ArrowRight, CheckCircle2, FileCheck2 } from 'lucide-react'
import type { DeliverableDashboardStatus, DeliverableMissingReason } from '@/lib/domain/dashboardInsights'
import { SectionCard } from '@/components/ui/SectionCard'
import { ProgressBar } from '@/components/ui/ProgressBar'
import { fmtDate } from '@/components/wbs/shared'
import { realDueDate } from '@/lib/domain/farDate'
import { Stat } from './bits'
import { t, type DictKey } from '@/lib/i18n/dict'

const REASON_META: Record<DeliverableMissingReason, { labelKey: DictKey; chip: string }> = {
  done_missing: { labelKey: 'dash.deliv.reasonDone', chip: 'bg-danger-weak text-danger' },
  overdue_missing: { labelKey: 'dash.deliv.reasonOverdue', chip: 'bg-danger-weak text-danger' },
  due_soon_missing: { labelKey: 'dash.deliv.reasonDueSoon', chip: 'bg-warning-weak text-warning' },
}

/**
 * 산출물 제출/누락 현황 — WBS 에 산출물이 지정된 리프 중 첨부 완료 비율과
 * 완료/지연/마감임박인데 첨부가 비어 있는 검수 대상 항목을 바로 보여준다.
 */
export function DeliverableStatusCard({
  status,
  projectId,
  failed = false,
}: {
  status: DeliverableDashboardStatus | null
  projectId: string
  failed?: boolean
}) {
  const wbsHref = `/p/${projectId}/wbs`
  const actions = (
    <div className="flex items-center gap-2">
      {status && status.total > 0 && (
        <span className={`chip tabular-nums ${status.missingDoneCount > 0 ? 'bg-danger-weak text-danger' : 'bg-action-soft text-action'}`}>
          {t('dash.deliv.ratio')
            .replace('{submitted}', String(status.submitted))
            .replace('{total}', String(status.total))}
        </span>
      )}
      <Link href={wbsHref} className="inline-flex min-h-6 items-center gap-1 text-xs font-semibold text-action hover:underline">
        {t('dash.deliv.open')}
        <ArrowRight className="h-3.5 w-3.5" aria-hidden />
      </Link>
    </div>
  )

  return (
    <SectionCard title={t('dash.deliv.title')} icon={FileCheck2} actions={actions} className="flex h-full flex-col">
      {failed || !status ? (
        <p role="status" className="flex items-center gap-2 text-xs text-fg-secondary">
          <AlertTriangle className="h-4 w-4 shrink-0 text-warning" aria-hidden />
          {t('dash.deliv.loadFailed')}
        </p>
      ) : (
        <div className="space-y-4">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-medium text-fg-secondary">{t('dash.deliv.statSubmitted')}</span>
              <span className="font-semibold tabular-nums text-fg">{status.submissionPct}%</span>
            </div>
            <ProgressBar
              value={status.submissionPct}
              tone={status.submissionPct >= 100 ? 'bg-success' : 'bg-action'}
              label={`${t('dash.deliv.title')} ${status.submissionPct}%`}
            />
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <Stat
              label={t('dash.deliv.statSubmitted')}
              value={`${status.submitted}${t('dash.unitCount')}`}
              tone={status.submitted > 0 ? 'text-success' : undefined}
            />
            <Stat
              label={t('dash.deliv.statDoneMissing')}
              value={`${status.missingDoneCount}${t('dash.unitCount')}`}
              tone={status.missingDoneCount > 0 ? 'text-danger' : undefined}
            />
            <Stat
              label={t('dash.deliv.statUrgentMissing')}
              value={`${status.missingUrgentCount}${t('dash.unitCount')}`}
              tone={status.missingUrgentCount > 0 ? 'text-warning' : undefined}
            />
          </div>

          {status.attentionList.length === 0 ? (
            <div className="flex items-center gap-2 rounded-(--radius-control) bg-success-weak/50 px-3 py-2 text-xs font-medium text-success">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />
              {t('dash.deliv.allGood')}
            </div>
          ) : (
            <div className="-my-1 divide-y divide-border">
              {status.attentionList.map(item => {
                const meta = REASON_META[item.reason]
                return (
                  <Link
                    key={item.itemId}
                    href={`/p/${projectId}/wbs?focus=${item.itemId}`}
                    className="flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-lg px-1 py-2 transition-colors duration-(--motion-fast) hover:bg-surface-subtle"
                  >
                    <div className="min-w-0 flex-1 basis-40">
                      <div className="truncate text-sm font-medium text-fg" title={item.deliverableName}>
                        {item.deliverableName}
                      </div>
                      <div className="truncate text-meta text-fg-muted" title={item.taskName}>
                        {item.taskName}
                      </div>
                    </div>
                    <span className="ml-auto flex shrink-0 items-center gap-2 tabular-nums">
                      <span className={`chip ${meta.chip}`}>{t(meta.labelKey)}</span>
                      {realDueDate(item.plannedEnd) && (
                        <span className="text-meta text-fg-muted">{fmtDate(item.plannedEnd)}</span>
                      )}
                    </span>
                  </Link>
                )
              })}
            </div>
          )}
        </div>
      )}
    </SectionCard>
  )
}
