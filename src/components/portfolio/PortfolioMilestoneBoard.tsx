import { NavigationLink as Link } from '@/components/app/NavigationLink'
import { Flag } from 'lucide-react'
import type { PortfolioMilestone, PortfolioRow } from '@/lib/domain/portfolio'
import { diffDaysCal, addDaysCal, type MilestoneStatus } from '@/lib/domain/dashboard'
import { SectionCard } from '@/components/ui/SectionCard'
import { CountBadge, MiniEmpty } from '@/components/dashboard/bits'
import { fmtDate } from '@/components/wbs/shared'
import { projectColorClass } from '@/lib/domain/projectColors'
import { t} from '@/lib/i18n/dict'
import { portfolioMonthTicks } from '@/lib/domain/portfolioTimeline'

const MS_TONE: Record<MilestoneStatus, string> = { done: 'fill-success', overdue: 'fill-danger', upcoming: 'fill-action' }
const W = 960, PL = 10, PR = 10, ROW_H = 26, BASE = 13
/** 머리 라벨의 위치 — 눈금 가운데에 맞추되 축 양 끝(6% 안쪽)에서는 라벨의 시작·끝을 눈금에 맞춘다. 가운데 맞춤 그대로면 오늘·마지막 달
 *  라벨이 칸 밖으로 30px 가까이 나가 카드에 가로 스크롤이 생기고 끝이 잘렸다(2026-12-17 반응형 점검) */
const labelAt = (pct: number) => ({ left: `${pct}%`, transform: `translateX(${pct < 6 ? '0' : pct > 94 ? '-100%' : '-50%'})` })

/** 전 프로젝트 마일스톤을 공통 시간축 위에 프로젝트당 1행으로. 상세 라벨은 dot 툴팁. */
export function PortfolioMilestoneBoard({ rows, milestones, today }: {
  rows: PortfolioRow[]; milestones: PortfolioMilestone[]; today: string;
}) {
  const tr = t
  const byProject = new Map<string, PortfolioMilestone[]>()
  for (const ms of milestones) {
    const arr = byProject.get(ms.projectId) ?? []
    arr.push(ms)
    byProject.set(ms.projectId, arr)
  }
  // 행 순서는 비교 테이블과 동일(rows 정렬 유지) — 마일스톤 있는 프로젝트만
  const board = rows.filter(r => (byProject.get(r.projectId)?.length ?? 0) > 0)

  if (board.length === 0) {
    return (
      <SectionCard title={tr('pf.ms.title')} icon={Flag}>
        <MiniEmpty text={tr('pf.ms.empty')} />
      </SectionCard>
    )
  }

  // 공통 축: 프로젝트 기간 ∪ 마일스톤 날짜의 최소~최대
  const dates = [
    ...board.flatMap(r => [r.startDate, r.endDate].filter((d): d is string => d != null)),
    ...milestones.map(m => m.date),
  ].sort()
  let axisStart = dates[0]
  let axisEnd = dates[dates.length - 1]
  if (axisStart >= axisEnd) { axisStart = addDaysCal(axisStart, -14); axisEnd = addDaysCal(axisEnd, 14) }
  const total = diffDaysCal(axisStart, axisEnd)
  const x = (d: string) => PL + (Math.min(total, Math.max(0, diffDaysCal(axisStart, d))) / total) * (W - PL - PR)
  const todayIn = today >= axisStart && today <= axisEnd
  const ticks = portfolioMonthTicks(axisStart, axisEnd)
  const projectIds = board.map(r => r.projectId)

  return (
    <SectionCard title={tr('pf.ms.title')} icon={Flag}
      actions={<CountBadge n={milestones.length} unit={tr('pf.unit')} />}>
      <div className="overflow-x-auto">
        <div className="min-w-[720px]">
          {/* 헤더: 월 눈금 + 오늘 */}
          <div className="grid grid-cols-[160px_minmax(0,1fr)] items-center gap-2">
            <div />
            <div className="relative h-12 text-meta tabular-nums text-fg-secondary" aria-hidden>
              {ticks.map(d => <span key={d} className="absolute top-1 whitespace-nowrap" style={labelAt(x(d) / W * 100)}>
                {d.slice(0, 7).replace('-', '.')}
              </span>)}
              {todayIn && (
                <span className="absolute bottom-1 whitespace-nowrap font-semibold text-danger" style={labelAt(x(today) / W * 100)}>
                  {fmtDate(today)}
                </span>
              )}
            </div>
          </div>
          {board.map(row => (
            <div key={row.projectId} className="grid grid-cols-[160px_minmax(0,1fr)] items-center gap-2 border-t border-border/60">
              <Link href={`/p/${row.projectId}/dashboard`}
                className="flex min-w-0 items-center gap-1.5 py-1 text-xs font-medium text-fg hover:text-action">
                <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${projectColorClass(projectIds, row.projectId)}`} />
                <span className="truncate">{row.name}</span>
              </Link>
              <svg viewBox={`0 0 ${W} ${ROW_H}`} className="h-auto w-full" role="img"
                aria-label={`${row.name} ${tr('pf.ms.title')}`}>
                <line x1={PL} x2={W - PR} y1={BASE} y2={BASE} className="stroke-border" strokeWidth={1.5} />
                {row.startDate && <line x1={x(row.startDate)} x2={x(row.startDate)} y1={BASE - 5} y2={BASE + 5} className="stroke-border-input" strokeWidth={1.5} />}
                {row.endDate && <line x1={x(row.endDate)} x2={x(row.endDate)} y1={BASE - 5} y2={BASE + 5} className="stroke-border-input" strokeWidth={1.5} />}
                {todayIn && <line x1={x(today)} x2={x(today)} y1={2} y2={ROW_H - 2} className="stroke-danger" strokeWidth={1} strokeDasharray="2 3" />}
                {(byProject.get(row.projectId) ?? []).map(p => (
                  <circle key={p.id} cx={x(p.date)} cy={BASE} r={4.5} className={MS_TONE[p.status]}>
                    <title>{`${p.name} · ${fmtDate(p.date)}${p.status === 'upcoming' ? ` · D-${p.dday}` : ''}`}</title>
                  </circle>
                ))}
              </svg>
            </div>
          ))}
        </div>
      </div>
    </SectionCard>
  )
}
