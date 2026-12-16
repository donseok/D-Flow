import { KpiCard } from '@/components/ui/KpiCard'
import type { PortfolioModel } from '@/lib/domain/portfolio'
import { t} from '@/lib/i18n/dict'
import styles from './portfolio.module.css'

/** 상단 KPI — 프로젝트 수·신호 분포·지연 종료·집계 실패. 집계는 buildPortfolio 가 끝냈다. 모양은 홈 요약과 같은 지표 카드(KpiCard)다.
 *  열 수(2·4)는 포트폴리오 본문의 폭, 신호 분포의 글자 크기·줄 수는 그 카드의 폭이 정한다(portfolio.module.css — 2026-12-17 반응형 점검) */
export function PortfolioKpis({ totals }: { totals: PortfolioModel['totals'] }) {
  const tr = t
  return (
    <div className={styles.kpis}>
      <KpiCard label={tr('pf.kpi.projects')} value={totals.count} />
      <div className="kpi-card">
        <div className="text-meta font-medium text-fg-secondary">{tr('pf.kpi.signals')}</div>
        {/* 넓은 카드는 큰 숫자 한 줄, 폰 두 열 카드는 한 단계 작은 숫자 한 줄, 그마저 안 들면 두 개씩 두 줄 */}
        <div className={`${styles.signals} mt-1.5 tabular-nums`}>
          <span className="text-danger"><span aria-hidden className="h-2 w-2 rounded-full bg-danger" />{totals.red}</span>
          <span className="text-warning"><span aria-hidden className="h-2 w-2 rounded-full bg-warning" />{totals.amber}</span>
          <span className="text-success"><span aria-hidden className="h-2 w-2 rounded-full bg-success" />{totals.green}</span>
          <span className="text-fg-muted"><span aria-hidden className="h-2 w-2 rounded-full bg-fg-muted" />{totals.neutral}</span>
        </div>
        <div className="mt-1.5 text-meta text-fg-muted">{tr('pf.kpi.signalsSub')}</div>
      </div>
      <KpiCard label={tr('pf.kpi.overdue')} value={totals.overdue} tone={totals.overdue > 0 ? 'danger' : undefined} />
      <KpiCard label={tr('pf.kpi.degraded')} value={totals.degraded}
        tone={totals.degraded > 0 ? 'danger' : undefined}
        sub={totals.degraded > 0 ? tr('pf.kpi.degradedSub') : undefined} />
    </div>
  )
}
