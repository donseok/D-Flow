'use client'
import { useLocale } from '@/components/providers/LocaleProvider'
import { Skeleton, CardSkeleton } from '@/components/ui/Skeleton'
import styles from '@/components/portfolio/portfolio.module.css'

export default function Loading() {
  const { t } = useLocale()
  return (
    <div className={`${styles.body} space-y-6 pb-10`} role="status" aria-label={t('pages.loading.portfolio')}>
      {/* 페이지 머리(PageHeader) */}
      <Skeleton className="h-14 w-full rounded-2xl" />
      {/* KPI 4타일 — 열 수는 본문과 같은 폭 규칙(portfolio.module.css) */}
      <div className={styles.kpis}>
        {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-20 rounded-xl" />)}
      </div>
      {/* 비교 테이블 카드 */}
      <CardSkeleton lines={6} />
      {/* 마일스톤 타임라인 카드 */}
      <CardSkeleton lines={4} />
    </div>
  )
}
