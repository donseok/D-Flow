import { NavigationLink as Link } from '@/components/app/NavigationLink'
import { Briefcase, Lock, ArrowRight, AlertTriangle } from 'lucide-react'
import type { PortfolioRow } from '@/lib/domain/portfolio'
import type { ProjectLifecycleStatus } from '@/lib/domain/project-status'
import type { Signal } from '@/lib/domain/dashboard'
import { SIGNAL_META } from '@/components/dashboard/signalStyle'
import { SectionCard } from '@/components/ui/SectionCard'
import { CountBadge, MiniEmpty } from '@/components/dashboard/bits'
import { fmtDate } from '@/components/wbs/shared'
import { t, type DictKey} from '@/lib/i18n/dict'

const SIGNAL_LABEL: Record<Signal, DictKey> = {
  green: 'pf.signal.green', amber: 'pf.signal.amber', red: 'pf.signal.red', neutral: 'pf.signal.neutral',
}
const STATUS_CHIP: Record<ProjectLifecycleStatus, { labelKey: DictKey; chip: string; dot: string }> = {
  ready: { labelKey: 'pf.status.ready', chip: 'bg-pending-weak text-pending', dot: 'bg-pending' },
  active: { labelKey: 'pf.status.active', chip: 'bg-action-soft text-action', dot: 'bg-action' },
  overdue: { labelKey: 'pf.status.overdue', chip: 'bg-danger-weak text-danger', dot: 'bg-danger' },
  done: { labelKey: 'pf.status.done', chip: 'bg-success-weak text-success', dot: 'bg-success' },
  unknown: { labelKey: 'pf.status.unknown', chip: 'bg-surface-subtle text-fg-secondary', dot: 'bg-fg-muted' },
}

const th = 'px-2 py-2 font-semibold'

export function PortfolioTable({ rows, leadersDegraded }: {
  rows: PortfolioRow[]; leadersDegraded: boolean;
}) {
  const tr = t
  if (rows.length === 0) {
    return (
      <SectionCard title={tr('pf.table.title')} icon={Briefcase}>
        <MiniEmpty text={tr('pf.empty')} />
      </SectionCard>
    )
  }
  return (
    <SectionCard title={tr('pf.table.title')} icon={Briefcase}
      actions={<CountBadge n={rows.length} unit={tr('pf.unit')} />}>
      <div className="overflow-x-auto" role="region" aria-label={tr('pf.table.title')} tabIndex={0}>
        <table className="data-table w-full min-w-[980px] text-left text-body">
          <thead>
            <tr>
              <th className={th}>{tr('pf.col.signal')}</th>
              <th className={th}>{tr('pf.col.project')}</th>
              <th className={th}>{tr('pf.col.progress')}</th>
              <th className={`${th} text-right`}>{tr('pf.col.variance')}</th>
              <th className={`${th} text-right`}>{tr('pf.col.spi')}</th>
              <th className={th}>{tr('pf.col.end')}</th>
              <th className={th} title={tr('pf.col.workloadTip')}>{tr('pf.col.workload')}</th>
              <th className={th}>{tr('pf.col.milestone')}</th>
              <th className={th}>{tr('pf.col.pm')}</th>
              <th className={th}>{tr('pf.col.status')}</th>
              <th className="px-2 py-2" aria-hidden />
            </tr>
          </thead>
          <tbody>
            {rows.map(row => {
              const s = STATUS_CHIP[row.lifecycle]
              const signal = row.exec?.overall.signal ?? 'neutral'
              const m = SIGNAL_META[signal]
              const Icon = m.icon
              const ms = row.exec?.milestone ?? null
              const sched = row.exec?.schedule ?? null
              return (
                <tr key={row.projectId} className="border-b border-border/60 transition hover:bg-surface-subtle/60">
                  <td className="px-2 py-2.5">
                    <div className="flex items-center gap-1.5 whitespace-nowrap">
                      <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-meta font-semibold ${m.chip}`}>
                        <Icon className="h-3.5 w-3.5" aria-hidden />{tr(SIGNAL_LABEL[signal])}
                      </span>
                      {row.riskCount > 0 && (
                        <span
                          title={row.riskTitles.join(' · ')}
                          className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-meta font-bold tabular-nums ${row.riskWorst === 'red' ? 'bg-danger-weak text-danger' : 'bg-pending-weak text-warning'}`}
                        >
                          <AlertTriangle className="h-3 w-3" aria-hidden />{row.riskCount}
                        </span>
                      )}
                      {row.hygiene && !row.hygiene.clean && (
                        <span
                          title={`${tr('pf.hygiene.noOwner')} ${row.hygiene.noOwner} · ${tr('pf.hygiene.noDates')} ${row.hygiene.noDates} · ${tr('pf.hygiene.mixedWeight')} ${row.hygiene.mixedWeight}`}
                          className="inline-flex items-center rounded-full bg-surface-subtle px-1.5 py-0.5 text-meta font-semibold text-fg-muted"
                        >
                          {tr('pf.hygiene.label')}
                        </span>
                      )}
                    </div>
                    {/* 신호의 이유 한 줄 — 색만 보이면 왜인지 알 수 없다. 전부는 위의 "위험과 조치"에 있다 */}
                    {(row.lines[0]?.title ?? row.note) && <div className="mt-1 max-w-[13rem] break-keep text-meta text-fg-secondary">{row.lines[0]?.title ?? row.note}</div>}
                  </td>
                  {/* 이름 칸에 하한(11rem — 안쪽 블록이 잡는다. 표 칸의 min-width 는 브라우저마다 다르다) — 다른 칸은 모두 한 줄 고정이라
                      표가 980px 보다 좁은 자리(노트북 이하·폰)에서는 이 칸만 줄어 이름이 두세 자씩 꺾였다. 표는 제 상자 안에서 가로로
                      스크롤하므로 조금 넓어져도 된다. 이름은 띄어쓰기에서 꺾는다(break-keep)(2026-12-17 반응형 점검) */}
                  <td className="max-w-[220px] px-2 py-2.5">
                    <div className="min-w-[11rem]">
                      {/* 터치 기기에서는 누름 자리를 32px 로 — 글자 줄(22px)만 눌렸다. 마우스 화면의 줄 높이는 그대로(2026-12-17 반응형 점검) */}
                      <Link href={`/p/${row.projectId}/dashboard`}
                        className="inline-flex items-center gap-1.5 font-semibold text-fg hover:text-action hover:underline pointer-coarse:min-h-8">
                        {row.isPrivate && <Lock className="h-3 w-3 shrink-0 text-fg-muted" aria-label={tr('pf.private')} />}
                        <span className="break-words break-keep">{row.name}</span>
                      </Link>
                      {row.baseDate && (
                        <div className="mt-0.5 text-meta text-fg-muted">{tr('pf.baseDate')} {fmtDate(row.baseDate)}</div>
                      )}
                    </div>
                  </td>
                  {row.degraded ? (
                    <td colSpan={6} className="px-2 py-2.5 text-meta text-danger">{tr('pf.degradedRow')}</td>
                  ) : !row.exec ? (
                    <>
                      <td className="px-2 py-2.5"><span className="text-fg-muted">—</span></td>
                      <td className="px-2 py-2.5 text-right"><span className="text-fg-muted">—</span></td>
                      <td className="px-2 py-2.5 text-right"><span className="text-fg-muted">—</span></td>
                      <td className="px-2 py-2.5"><span className="text-fg-muted">—</span></td>
                      <td className="px-2 py-2.5"><span className="text-fg-muted">—</span></td>
                      <td className="px-2 py-2.5"><span className="text-fg-muted">—</span></td>
                    </>
                  ) : (
                    <>
                      <td className="whitespace-nowrap px-2 py-2.5 tabular-nums">
                        <span className="font-semibold text-fg">{row.exec!.progress.actual}%</span>
                        <span className="text-fg-muted"> / {row.exec!.progress.planned}%</span>
                      </td>
                      <td className={`whitespace-nowrap px-2 py-2.5 text-right font-semibold tabular-nums ${row.exec!.progress.variance < 0 ? 'text-danger' : 'text-success'}`}>
                        {row.exec!.progress.variance > 0 ? '+' : ''}{row.exec!.progress.variance}%p
                        {row.trendDelta != null && row.trendDelta !== 0 && (
                          <span
                            title={tr('pf.trend.tooltip')}
                            className={`ml-1 text-meta font-semibold ${row.trendDelta < 0 ? 'text-danger' : 'text-success'}`}
                          >
                            {row.trendDelta < 0 ? '▼' : '▲'}{Math.abs(row.trendDelta)}
                          </span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-2 py-2.5 text-right tabular-nums text-fg">
                        {row.spi != null ? row.spi.toFixed(2) : (
                          <span
                            title={tr(
                              row.exec!.schedule.label === 'done' ? 'pf.spi.done'
                                : row.exec!.schedule.label === 'none' ? 'pf.spi.none'
                                  : 'pf.spi.early',
                            )}
                            className="text-fg-muted"
                          >—</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-2 py-2.5 tabular-nums">
                        {sched?.projectedEnd ? (
                          <>
                            <span className="text-fg">{fmtDate(sched.projectedEnd)}</span>
                            {sched.slipDays != null && (
                              <span className={`ml-1 text-meta font-semibold ${sched.slipDays > 0 ? 'text-danger' : 'text-success'}`}>
                                {sched.slipDays > 0 ? `+${sched.slipDays}` : sched.slipDays}d
                              </span>
                            )}
                          </>
                        ) : <span className="text-fg-muted">—</span>}
                      </td>
                      <td className="whitespace-nowrap px-2 py-2.5 tabular-nums">
                        <span className={row.counts!.overdue > 0 ? 'font-semibold text-danger' : 'text-fg-muted'}>{row.counts!.overdue}</span>
                        <span className="text-fg-muted"> · </span>
                        <span className={row.counts!.behind > 0 ? 'font-semibold text-warning' : 'text-fg-muted'}>{row.counts!.behind}</span>
                        <span className="text-fg-muted"> · </span>
                        <span className={row.counts!.dueSoon > 0 ? 'font-semibold text-fg' : 'text-fg-muted'}>{row.counts!.dueSoon}</span>
                      </td>
                      <td className="whitespace-nowrap px-2 py-2.5">
                        {ms?.name ? (
                          <div className="flex max-w-[180px] items-baseline gap-1">
                            <span className={`min-w-0 truncate ${ms.overdue ? 'text-danger' : 'text-fg'}`}>{ms.name}</span>
                            <span className={`shrink-0 text-meta font-semibold tabular-nums ${ms.overdue ? 'text-danger' : 'text-fg'}`}>
                              {ms.dday != null && (ms.dday >= 0 ? `D-${ms.dday}` : `D+${-ms.dday}`)}
                            </span>
                          </div>
                        ) : <span className="text-fg-muted">—</span>}
                      </td>
                    </>
                  )}
                  <td className="px-2 py-2.5 text-fg-secondary">
                    <div className="max-w-[140px] truncate">
                      {leadersDegraded ? tr('pf.leadersUnknown') : (row.leaders.join(', ') || '—')}
                    </div>
                  </td>
                  <td className="px-2 py-2.5">
                    <span className={`chip ${s.chip} whitespace-nowrap`}>
                      <span className={`h-1.5 w-1.5 rounded-full ${s.dot}`} />
                      {tr(s.labelKey)}
                    </span>
                  </td>
                  <td className="px-2 py-2.5">
                    {/* 누름 자리 32px — 아이콘(14px)만 눌렸다. 음수 세로 여백으로 줄 높이는 그대로 둔다(2026-12-17 반응형 점검) */}
                    <Link href={`/p/${row.projectId}/dashboard`} aria-label={tr('pf.row.dashboardLink').replace('{name}', () => row.name)}
                      className="-my-2 inline-flex h-8 w-8 items-center justify-center text-fg-muted transition hover:text-action">
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </SectionCard>
  )
}
