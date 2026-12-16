import { AlertTriangle, TrendingUp } from 'lucide-react'
import type { TrendModel, TrendPoint } from '@/lib/domain/trend'
import { diffDaysCal } from '@/lib/domain/dashboard'
import { SectionCard } from '@/components/ui/SectionCard'
import { fmtDate } from '@/components/wbs/shared'
import { t} from '@/lib/i18n/dict'
import { MiniEmpty } from './bits'
import styles from './dashboard.module.css'

const W = 640, H = 240, PL = 34, PR = 12, PT = 12, PB = 26

/** S-Curve — 계획 누적곡선(점선) vs 실적선(실선, 도메인이 항상 2점 이상 보장) + 오늘 마커. 자체 SVG(의존성 0).
 *  historyFailed = 진척 이력 조회 실패. 그때 model.actualSeries 는 이력 0건으로 합성된 선이라 그리지 않고 사유를 보인다. */
export async function TrendChart({ model, today, historyFailed = false }: {
  model: TrendModel; today: string; historyFailed?: boolean
}) {
  const tr = t

  if (model.empty) {
    return (
      <SectionCard title={tr('dash.trend.title')} icon={TrendingUp}>
        <MiniEmpty text={tr('dash.trend.empty')} />
      </SectionCard>
    )
  }

  const total = Math.max(1, diffDaysCal(model.axisStart, model.axisEnd))
  const x = (d: string) => PL + (Math.min(total, Math.max(0, diffDaysCal(model.axisStart, d))) / total) * (W - PL - PR)
  const y = (pct: number) => PT + (1 - pct / 100) * (H - PT - PB)
  const pts = (s: TrendPoint[]) => s.map(p => `${x(p.date).toFixed(1)},${y(p.pct).toFixed(1)}`).join(' ')
  const todayIn = today >= model.axisStart && today <= model.axisEnd
  const actualSeries = historyFailed ? [] : model.actualSeries
  const lastActual = actualSeries[actualSeries.length - 1]

  const legend = (
    <div className="flex items-center gap-3 text-meta text-fg-muted">
      <span className="inline-flex items-center gap-1"><span className="h-1.5 w-4 rounded-full bg-action" />{tr('dash.actualLabel')}</span>
      <span className="inline-flex items-center gap-1"><span className="h-0 w-4 border-t-2 border-dashed border-fg-secondary" />{tr('dash.plannedLabel')}</span>
    </div>
  )

  return (
    <SectionCard title={tr('dash.trend.title')} icon={TrendingUp} actions={legend}>
      {/* 좁은 카드에서는 그림 안 글자를 키운다(dashboard.module.css sCurve — 휴대폰에서 눈금이 3~4px 로 줄던 것, 2026-12-17 반응형 점검) */}
      <div className={`${styles.chartBox} space-y-3`}>
        <svg viewBox={`0 0 ${W} ${H}`} className={`${styles.sCurve} h-auto w-full`} role="img" aria-label={tr('dash.trend.title')}>
          {[0, 25, 50, 75, 100].map(g => (
            <g key={g}>
              <line x1={PL} x2={W - PR} y1={y(g)} y2={y(g)} className="stroke-border" strokeWidth={1} />
              <text x={PL - 6} y={y(g) + 3} textAnchor="end" fontSize={9} className="fill-fg-muted">{g}</text>
            </g>
          ))}
          {todayIn && (
            <line x1={x(today)} x2={x(today)} y1={PT} y2={H - PB} className="stroke-danger" strokeWidth={1} strokeDasharray="2 3" />
          )}
          <polyline points={pts(model.plannedSeries)} fill="none" className="stroke-fg-secondary" strokeWidth={1.5} strokeDasharray="4 4" />
          {actualSeries.length > 1 && (
            <polyline points={pts(actualSeries)} fill="none" className="stroke-action" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />
          )}
          {lastActual && <circle cx={x(lastActual.date)} cy={y(lastActual.pct)} r={4} className="fill-action" />}
          <text x={PL} y={H - 8} fontSize={9} className="fill-fg-muted">{fmtDate(model.axisStart)}</text>
          <text x={W - PR} y={H - 8} textAnchor="end" fontSize={9} className="fill-fg-muted">{fmtDate(model.axisEnd)}</text>
        </svg>
        {historyFailed
          ? <p role="alert" className="flex items-center gap-1.5 text-meta text-fg"><AlertTriangle aria-hidden className="h-3 w-3 shrink-0 text-danger" />{tr('dash.trend.historyFailed')}</p>
          : !model.hasHistory && <div className="text-meta text-fg-muted">{tr('dash.trend.noHistory')}</div>}
        {/* 계획 곡선이 100% 에 닿지 않는 이유(BUG-34) — 일정 없는 작업은 계획%가 0 인 채 분모에 든다. 계산은 그대로 두고 알린다 */}
        {model.unscheduledLeaves > 0 && (
          <div data-trend-unscheduled className="text-meta text-fg-muted">{tr('dash.trend.unscheduled').replace('{n}', String(model.unscheduledLeaves))}</div>
        )}
      </div>
    </SectionCard>
  )
}
