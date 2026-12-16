import { TrendingUp } from 'lucide-react'
import { SectionCard } from '@/components/ui/SectionCard'
import { MiniEmpty } from '@/components/dashboard/bits'
import type { DailyActive } from '@/lib/domain/usage'
import { t} from '@/lib/i18n/dict'
import styles from './usage.module.css'

// 그림 안쪽 여백 — 축 글자는 그림 밖 HTML 이라 선과 점이 잘리지 않을 만큼만 둔다
const W = 640, H = 200, PL = 6, PR = 6, PT = 10, PB = 10

/** 일별 활성 사용자 추이 — 자체 SVG(의존성 0). 색은 토큰 클래스다.
 *  축 글자(최댓값·0·처음·끝 날짜)는 그림 밖 HTML(text-meta)이다 — viewBox 안 글자는 카드 폭에 비례해 줄어 폰에서 3~5px,
 *  노트북 두 열 카드에서도 6~7px 였다. 세로 위치는 그림 높이의 백분율이라 어느 폭에서도 눈금선에 맞는다(2026-12-17 반응형 점검) */
export function UsageTrendChart({ series }: { series: DailyActive[] }) {
  const max = Math.max(1, ...series.map(p => p.activeUsers))
  const hasAny = series.some(p => p.events > 0)
  const x = (i: number) => PL + (series.length <= 1 ? 0 : (i / (series.length - 1)) * (W - PL - PR))
  const y = (v: number) => PT + (1 - v / max) * (H - PT - PB)
  const points = series.map((p, i) => `${x(i).toFixed(1)},${y(p.activeUsers).toFixed(1)}`).join(' ')
  const at = (v: number) => `${((y(v) / H) * 100).toFixed(2)}%`

  return (
    <SectionCard title={t('usage.trend.title')} icon={TrendingUp}>
      {!hasAny ? (
        <MiniEmpty text={t('usage.noDataYet')} />
      ) : (
        <div className={styles.trend}>
          <div className={`${styles.trendY} text-right text-meta tabular-nums text-fg-muted`} aria-hidden>
            <span className="invisible">{max}</span>
            {[max, 0].map(g => <span key={g} data-tick style={{ top: at(g) }}>{g}</span>)}
          </div>
          <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label={t('usage.trend.aria')}>
            {[0, max].map(g => (
              <line key={g} x1={PL} x2={W - PR} y1={y(g)} y2={y(g)} className="stroke-border" strokeWidth={1} />
            ))}
            <polyline points={points} fill="none" className="stroke-action" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <div className={`${styles.trendX} text-meta tabular-nums text-fg-muted`} aria-hidden>
            <span>{series[0]?.d ?? ''}</span>
            <span>{series[series.length - 1]?.d ?? ''}</span>
          </div>
        </div>
      )}
    </SectionCard>
  )
}
