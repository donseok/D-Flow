import Link from 'next/link'
import type { PortalSummary as Summary, SummaryCell } from '@/lib/portal/summary'
import { wsHref } from '@/lib/workspace/paths'
import { t } from '@/lib/i18n/dict'

/** 일부 원천의 실패를 0건과 구분한다. */
export function SummaryCount({ cell }: { cell: SummaryCell }) {
  return cell.ok ? <b>{cell.count}</b> : <span title={cell.reason}>—<span className="sr-only">{cell.reason}</span></span>
}

/** 개인 구성에서는 업무 위젯 자체가 없을 수도 있으므로 요약 링크를 별도로 유지한다. */
export function PortalSummary({ slug, summary, showReview }: { slug: string; summary: Summary; showReview: boolean }) {
  return (
    <nav aria-label={t('portalUi.summary.aria')} className="portal-filters mb-4">
      <Link data-summary="mine" href={wsHref(slug, 'my-work', { kind: 'wbs,issue' })}>
        {t('portalUi.summary.mine')} <SummaryCount cell={summary.mine} />
      </Link>
      <Link data-summary="dueToday" href={wsHref(slug, 'my-work', { due: 'today' })}>
        {t('portalUi.summary.dueToday')} <SummaryCount cell={summary.dueToday} />
      </Link>
      {showReview && <Link data-summary="review" href={wsHref(slug, 'my-work', { tab: 'review' })}>
        {t('portalUi.summary.review')} <SummaryCount cell={summary.review} />
      </Link>}
    </nav>
  )
}
