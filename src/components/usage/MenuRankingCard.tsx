import { BarChart3 } from 'lucide-react'
import { SectionCard } from '@/components/ui/SectionCard'
import { MiniEmpty } from '@/components/dashboard/bits'
import { menuLabel } from '@/lib/domain/usageMenu'
import { barPct, type MenuRank } from '@/lib/domain/usage'
import { t} from '@/lib/i18n/dict'
import { KO_LOCALE } from '@/lib/i18n/format'
import styles from './usage.module.css'

/** 많이 쓰는 프로그램(메뉴) — 조회수 순. 막대는 1위 대비 비율.
 *  줄 모양은 목록 자신의 폭이 고른다(usage.module.css rankList) — 좁으면 막대가 둘째 줄로 내려간다(2026-12-17 반응형 점검) */
export function MenuRankingCard({ ranks }: { ranks: MenuRank[] }) {
  const translate = t
  const max = ranks[0]?.events ?? 0

  return (
    <SectionCard title={t('usage.rank.title')} icon={BarChart3}>
      {ranks.length === 0 ? (
        <MiniEmpty text={t('usage.noDataYet')} />
      ) : (
        <ol className={`${styles.rankList} space-y-2`}>
          {ranks.map((r, i) => (
            <li key={r.menuKey} className={styles.rankRow}>
              <span className="text-right text-meta tabular-nums text-fg-muted">{i + 1}</span>
              <span className="min-w-0 truncate text-xs text-fg">{menuLabel(r.menuKey, translate)}</span>
              <span className={`${styles.rankBar} h-2 min-w-0 rounded-full bg-surface-subtle`}>
                <span className="block h-2 rounded-full bg-action" style={{ width: `${barPct(r.events, max)}%` }} />
              </span>
              <span className="whitespace-nowrap text-right text-meta tabular-nums text-fg-secondary">
                {t('usage.rank.counts').replace('{events}', r.events.toLocaleString(KO_LOCALE)).replace('{users}', String(r.activeUsers))}
              </span>
            </li>
          ))}
        </ol>
      )}
    </SectionCard>
  )
}
