'use client'

import { useState } from 'react'
import { BarChart3, ChevronDown, ChevronUp } from 'lucide-react'
import { SectionCard } from '@/components/ui/SectionCard'
import { MiniEmpty } from '@/components/dashboard/bits'
import { menuLabel } from '@/lib/domain/usageMenu'
import { barPct, type MenuRank } from '@/lib/domain/usage'
import { useLocale } from '@/components/providers/LocaleProvider'
import { KO_LOCALE } from '@/lib/i18n/format'
import styles from './usage.module.css'

const INITIAL_LIMIT = 8

/**
 * 많이 쓰는 프로그램(메뉴) — 조회수 순. 막대는 1위 대비 비율.
 * 줄 모양은 목록 자신의 폭이 고른다(usage.module.css rankList) — 좁으면 막대가 둘째 줄로 내려간다.
 */
export function MenuRankingCard({ ranks }: { ranks: MenuRank[] }) {
  const { t } = useLocale()
  const [expanded, setExpanded] = useState(false)

  const max = ranks[0]?.events ?? 0
  const totalEvents = ranks.reduce((sum, r) => sum + r.events, 0)
  const hasOverflow = ranks.length > INITIAL_LIMIT
  const visibleRanks = expanded ? ranks : ranks.slice(0, INITIAL_LIMIT)

  const totalBadge = ranks.length > 0 ? (
    <span className="badge bg-surface-subtle tabular-nums text-fg-secondary">
      {t('usage.rank.totalViews').replace('{n}', totalEvents.toLocaleString(KO_LOCALE))}
    </span>
  ) : undefined

  return (
    <SectionCard title={t('usage.rank.title')} icon={BarChart3} actions={totalBadge} className="flex h-full flex-col">
      {ranks.length === 0 ? (
        <MiniEmpty text={t('usage.noDataYet')} />
      ) : (
        <div className="flex flex-1 flex-col">
          <ol className={`${styles.rankList} space-y-1`}>
            {visibleRanks.map((r, i) => {
              const isTop3 = i < 3
              const barTone = i === 0 ? 'bg-action' : isTop3 ? 'bg-action/80' : 'bg-action/45'
              return (
                <li
                  key={r.menuKey}
                  className={`${styles.rankRow} -mx-2 rounded-lg px-2 py-1.5 transition-colors duration-(--motion-fast) hover:bg-surface-hover`}
                >
                  <span
                    className={
                      isTop3
                        ? 'inline-flex h-5 w-5 items-center justify-center rounded-md bg-action-soft text-meta font-semibold tabular-nums text-action'
                        : 'inline-flex h-5 w-5 items-center justify-center text-meta tabular-nums text-fg-muted'
                    }
                  >
                    {i + 1}
                  </span>
                  <span className={`min-w-0 truncate text-xs ${isTop3 ? 'font-medium text-fg' : 'text-fg-secondary'}`}>
                    {menuLabel(r.menuKey, t)}
                  </span>
                  <span className={`${styles.rankBar} h-2 min-w-0 overflow-hidden rounded-full bg-surface-subtle`}>
                    <span
                      className={`block h-full rounded-full transition-[width] duration-(--motion-panel) ${barTone}`}
                      style={{ width: `${barPct(r.events, max)}%` }}
                    />
                  </span>
                  <span className="whitespace-nowrap text-right text-meta tabular-nums">
                    <span className="font-semibold text-fg">
                      {t('usage.rank.views').replace('{n}', r.events.toLocaleString(KO_LOCALE))}
                    </span>
                    <span className="text-fg-muted">
                      {' · '}
                      {t('usage.rank.users').replace('{n}', String(r.activeUsers))}
                    </span>
                  </span>
                </li>
              )
            })}
          </ol>

          {hasOverflow && (
            <div className="mt-3 border-t border-border/70 pt-2.5 text-center">
              <button
                type="button"
                onClick={() => setExpanded(v => !v)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-(--radius-control) px-2.5 py-1 text-meta font-medium text-fg-secondary transition-colors duration-(--motion-fast) hover:bg-surface-hover hover:text-fg"
              >
                {expanded ? (
                  <>
                    {t('usage.rank.collapse')}
                    <ChevronUp className="h-3.5 w-3.5" aria-hidden />
                  </>
                ) : (
                  <>
                    {t('usage.rank.showAll').replace('{n}', String(ranks.length))}
                    <ChevronDown className="h-3.5 w-3.5" aria-hidden />
                  </>
                )}
              </button>
            </div>
          )}
        </div>
      )}
    </SectionCard>
  )
}
