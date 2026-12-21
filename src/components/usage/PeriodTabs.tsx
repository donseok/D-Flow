import Link from 'next/link'
import { PERIOD_OPTIONS, usageHref } from '@/lib/domain/usage'
import { t } from '@/lib/i18n/dict'

/**
 * 기간 선택 — 서버 렌더 유지를 위해 상태가 아니라 링크다.
 * base 는 범위의 경로(/w/<slug>/usage).
 */
export function PeriodTabs({ base, filter }: { base: string; filter: { days: number; user?: string; menu?: string } }) {
  return (
    <div className="seg shrink-0">
      {PERIOD_OPTIONS.map(d => (
        <Link
          key={d}
          href={usageHref(base, filter, { days: d })}
          className={`seg-item ${filter.days === d ? 'seg-item-active' : ''}`}
          aria-current={filter.days === d ? 'page' : undefined}
        >
          {t('usage.period.days').replace('{n}', String(d))}
        </Link>
      ))}
    </div>
  )
}
