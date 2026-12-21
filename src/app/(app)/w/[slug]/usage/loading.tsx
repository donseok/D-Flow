'use client'
import { useLocale } from '@/components/providers/LocaleProvider'
import styles from '@/components/usage/usage.module.css'

/** /usage 스켈레톤 — 실제 레이아웃(머리 → 2열 분석 카드 → 사용자 현황 표)을 모사한다. */
export default function Loading() {
  const { t } = useLocale()
  return (
    <div className={`${styles.body} space-y-5 pb-6`} role="status" aria-label={t('pages.loading.usage')}>
      <div className="flex flex-wrap items-center justify-between gap-3 py-3">
        <div className="space-y-2">
          <div className="h-7 w-28 animate-pulse rounded-lg bg-surface-subtle" />
          <div className="h-4 w-72 max-w-full animate-pulse rounded-md bg-surface-subtle" />
        </div>
        <div className="h-10 w-44 animate-pulse rounded-xl bg-surface-subtle" />
      </div>
      <div className={styles.pair}>
        <div className="card h-72 animate-pulse" />
        <div className="card h-72 animate-pulse" />
      </div>
      <div className="card h-96 animate-pulse" />
    </div>
  )
}
