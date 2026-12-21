'use client'

import { useId, useState, type PointerEvent } from 'react'
import { TrendingUp } from 'lucide-react'
import { SectionCard } from '@/components/ui/SectionCard'
import { MiniEmpty } from '@/components/dashboard/bits'
import { round1 } from '@/lib/domain/format'
import type { DailyActive } from '@/lib/domain/usage'
import { useLocale } from '@/components/providers/LocaleProvider'
import { KO_LOCALE } from '@/lib/i18n/format'
import styles from './usage.module.css'

// 그림 안쪽 여백 — 축 글자는 그림 밖 HTML 이라 선과 점이 잘리지 않을 만큼만 둔다
const W = 640
const H = 212
const PL = 8
const PR = 8
const PT = 14
const PB = 12

interface Pt {
  x: number
  y: number
}

/** Fritsch-Carlson 단조 3차 곡선 — 0 아래나 꼭짓점 위로 넘치지 않고 매끄럽게 잇는다. */
function monotonePath(pts: Pt[]): string {
  const n = pts.length
  if (n === 0) return ''
  if (n === 1) return `M ${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`
  if (n === 2) {
    return `M ${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)} L ${pts[1].x.toFixed(1)},${pts[1].y.toFixed(1)}`
  }

  const dx: number[] = []
  const m: number[] = []
  for (let i = 0; i < n - 1; i++) {
    const d = pts[i + 1].x - pts[i].x
    dx.push(d)
    m.push(d === 0 ? 0 : (pts[i + 1].y - pts[i].y) / d)
  }

  const tangents = new Array<number>(n).fill(0)
  tangents[0] = m[0]
  tangents[n - 1] = m[n - 2]
  for (let i = 1; i < n - 1; i++) {
    if (m[i - 1] * m[i] <= 0) {
      tangents[i] = 0
    } else {
      const w1 = 2 * dx[i] + dx[i - 1]
      const w2 = dx[i] + 2 * dx[i - 1]
      tangents[i] = (w1 + w2) / (w1 / m[i - 1] + w2 / m[i])
    }
  }

  let path = `M ${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`
  for (let i = 0; i < n - 1; i++) {
    const seg = dx[i] / 3
    const cx1 = pts[i].x + seg
    const cy1 = pts[i].y + tangents[i] * seg
    const cx2 = pts[i + 1].x - seg
    const cy2 = pts[i + 1].y - tangents[i + 1] * seg
    path += ` C ${cx1.toFixed(1)},${cy1.toFixed(1)} ${cx2.toFixed(1)},${cy2.toFixed(1)} ${pts[i + 1].x.toFixed(1)},${pts[i + 1].y.toFixed(1)}`
  }
  return path
}

/**
 * 일별 활성 사용자 추이 — 자체 SVG(의존성 0). 색은 토큰 클래스·CSS 변수다.
 * 축 글자는 그림 밖 HTML(text-meta, 12px)이라 어느 폭에서도 줄어들지 않는다.
 */
export function UsageTrendChart({ series }: { series: DailyActive[] }) {
  const { t } = useLocale()
  const gradId = useId()
  const [activeIdx, setActiveIdx] = useState<number | null>(null)

  const hasAny = series.some(p => p.events > 0 || p.activeUsers > 0)
  const peak = series.reduce((acc, p) => Math.max(acc, p.activeUsers), 0)
  const max = Math.max(1, peak)
  const avg = series.length > 0
    ? round1(series.reduce((sum, p) => sum + p.activeUsers, 0) / series.length)
    : 0

  const x = (i: number) => PL + (series.length <= 1 ? (W - PL - PR) / 2 : (i / (series.length - 1)) * (W - PL - PR))
  const y = (v: number) => PT + (1 - v / max) * (H - PT - PB)
  const baselineY = y(0)

  const pts: Pt[] = series.map((p, i) => ({ x: x(i), y: y(p.activeUsers) }))
  const linePath = monotonePath(pts)
  const areaPath = pts.length > 1
    ? `${linePath} L ${pts[pts.length - 1].x.toFixed(1)},${baselineY.toFixed(1)} L ${pts[0].x.toFixed(1)},${baselineY.toFixed(1)} Z`
    : ''

  const midTick = max >= 2 ? Math.round(max / 2) : null
  const yTicks = midTick !== null && midTick !== max && midTick !== 0 ? [max, midTick, 0] : [max, 0]
  const atPct = (v: number) => `${((y(v) / H) * 100).toFixed(2)}%`

  const midIdx = series.length >= 7 ? Math.floor((series.length - 1) / 2) : null
  const activePoint = activeIdx !== null ? series[activeIdx] : null
  const activeCoord = activeIdx !== null ? pts[activeIdx] : null
  const activeLeftPct = activeCoord ? (activeCoord.x / W) * 100 : 0
  const showAllDots = series.length <= 14

  function handlePointerMove(e: PointerEvent<HTMLDivElement>) {
    if (series.length === 0) return
    const rect = e.currentTarget.getBoundingClientRect()
    if (rect.width <= 0) return
    const relX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
    const svgX = relX * W
    const ratio = series.length <= 1 ? 0 : Math.max(0, Math.min(1, (svgX - PL) / (W - PL - PR)))
    setActiveIdx(Math.round(ratio * (series.length - 1)))
  }

  const headerStats = hasAny ? (
    <div className="flex flex-wrap items-center gap-2 text-meta tabular-nums text-fg-secondary">
      <span className="badge bg-surface-subtle text-fg-secondary">
        {t('usage.trend.avg').replace('{n}', avg.toLocaleString(KO_LOCALE))}
      </span>
      <span className="badge bg-action-soft text-action">
        {t('usage.trend.peak').replace('{n}', peak.toLocaleString(KO_LOCALE))}
      </span>
    </div>
  ) : undefined

  return (
    <SectionCard title={t('usage.trend.title')} icon={TrendingUp} actions={headerStats} className="flex h-full flex-col">
      {!hasAny ? (
        <MiniEmpty text={t('usage.noDataYet')} />
      ) : (
        <div className={styles.trend}>
          <div className={`${styles.trendY} text-right text-meta tabular-nums text-fg-muted`} aria-hidden>
            <span className="invisible">{max}</span>
            {yTicks.map(g => (
              <span key={g} data-tick style={{ top: atPct(g) }}>{g}</span>
            ))}
          </div>

          <div
            className={`${styles.trendPlot} cursor-crosshair select-none`}
            onPointerMove={handlePointerMove}
            onPointerLeave={() => setActiveIdx(null)}
          >
            <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label={t('usage.trend.aria')}>
              <defs>
                <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--color-action)" stopOpacity={0.18} />
                  <stop offset="100%" stopColor="var(--color-action)" stopOpacity={0.01} />
                </linearGradient>
              </defs>

              {yTicks.map(g => (
                <line
                  key={g}
                  x1={PL}
                  x2={W - PR}
                  y1={y(g)}
                  y2={y(g)}
                  className={g === 0 ? 'stroke-border' : 'stroke-border/75'}
                  strokeWidth={1}
                  strokeDasharray={g === 0 ? undefined : '3 4'}
                />
              ))}

              {areaPath && <path d={areaPath} fill={`url(#${gradId})`} />}
              {linePath && (
                <path
                  d={linePath}
                  fill="none"
                  className="stroke-action"
                  strokeWidth={2.25}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )}

              {showAllDots && pts.map((pt, i) => (
                <circle
                  key={series[i].d}
                  cx={pt.x}
                  cy={pt.y}
                  r={activeIdx === i ? 4 : 2.75}
                  className="fill-surface stroke-action"
                  strokeWidth={2}
                />
              ))}

              {!showAllDots && pts.length > 0 && activeIdx === null && (
                <circle
                  cx={pts[pts.length - 1].x}
                  cy={pts[pts.length - 1].y}
                  r={3.25}
                  className="fill-surface stroke-action"
                  strokeWidth={2}
                />
              )}

              {activeCoord && (
                <g>
                  <line
                    x1={activeCoord.x}
                    x2={activeCoord.x}
                    y1={PT}
                    y2={baselineY}
                    className="stroke-action/45"
                    strokeWidth={1}
                    strokeDasharray="3 3"
                  />
                  <circle cx={activeCoord.x} cy={activeCoord.y} r={8} className="fill-action/15" />
                  <circle cx={activeCoord.x} cy={activeCoord.y} r={4} className="fill-surface stroke-action" strokeWidth={2.25} />
                </g>
              )}
            </svg>

            {activePoint && activeCoord && (
              <div
                className="pointer-events-none absolute top-1.5 z-10 rounded-(--radius-control) border border-border bg-surface px-2.5 py-1.5 shadow-(--shadow-popover)"
                style={
                  activeLeftPct > 55
                    ? { right: `${Math.max(2, 100 - activeLeftPct + 2.5)}%` }
                    : { left: `${Math.max(2, activeLeftPct + 2.5)}%` }
                }
              >
                <div className="text-meta font-semibold tabular-nums text-fg">{activePoint.d}</div>
                <div className="mt-0.5 flex items-center gap-2 whitespace-nowrap text-meta tabular-nums text-fg-secondary">
                  <span className="font-semibold text-action">
                    {t('usage.trend.tooltipUsers').replace('{n}', activePoint.activeUsers.toLocaleString(KO_LOCALE))}
                  </span>
                  <span className="text-fg-muted">·</span>
                  <span>
                    {t('usage.trend.tooltipViews').replace('{n}', activePoint.events.toLocaleString(KO_LOCALE))}
                  </span>
                </div>
              </div>
            )}
          </div>

          <div className={`${styles.trendX} text-meta tabular-nums text-fg-muted`} aria-hidden>
            <span>{series[0]?.d ?? ''}</span>
            {midIdx !== null && <span>{series[midIdx]?.d.slice(5) ?? ''}</span>}
            <span>{series[series.length - 1]?.d ?? ''}</span>
          </div>
        </div>
      )}
    </SectionCard>
  )
}
