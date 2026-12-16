'use client'
import { useLocale } from '@/components/providers/LocaleProvider'
import styles from '@/components/usage/usage.module.css'
/** /usage 스켈레톤 — 실제 레이아웃(요약 4칸 → 2열 카드 → 표 2개)을 모사한다. 열 수는 본문과 같은 폭 규칙(usage.module.css)을 따라 화면이 와도 칸이 튀지 않는다 */
export default function Loading() {
  const { t } = useLocale()
  return (
    <div className={`${styles.body} space-y-6`} role="status" aria-label={t('pages.loading.usage')}>
      <div className="hero-card h-16 animate-pulse" />
      <div className={styles.kpis}>
        {[0, 1, 2, 3].map(i => <div key={i} className="kpi-card h-24 animate-pulse" />)}
      </div>
      <div className={styles.pair}>
        <div className="card h-64 animate-pulse" />
        <div className="card h-64 animate-pulse" />
      </div>
      <div className="card h-72 animate-pulse" />
    </div>
  )
}
