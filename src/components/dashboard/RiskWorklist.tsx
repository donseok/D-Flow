import Link from 'next/link'
import { AlertTriangle, CalendarClock } from 'lucide-react'
import type { ComputedItem } from '@/lib/domain/types'
import { DEFAULT_DASHBOARD_THRESHOLDS, delayAging, diffDaysCal, dueSoonLeaves, riskModel, varianceRanking, type DashboardThresholds } from '@/lib/domain/dashboard'
import { collectLeaves } from '@/lib/domain/tree'
import { SectionCard } from '@/components/ui/SectionCard'
import { fmtDate } from '@/components/wbs/shared'
import { realDueDate } from '@/lib/domain/farDate'
import { t, type DictKey} from '@/lib/i18n/dict'

type Kind = 'overdue' | 'dueSoon' | 'behind'
interface Row { item: ComputedItem; kind: Kind; overdue: number; dday: number; gap: number }

// 임박 배지 문구 — D-0은 '오늘 마감', 그 외 'D-N 임박'. (지연·뒤처짐은 각자 우측 텍스트를 따로 씀)
const ddayText = (n: number, tr: (k: DictKey) => string) => (n <= 0 ? tr('dash.issues.dueToday') : `D-${n}${tr('dash.issues.ddaySuffix')}`)

// 행 스타일 — 지연=빨강·임박/뒤처짐=주황 아이콘으로 구분한다. 행마다 테두리 상자를 두르지 않는다(카드 안의 카드 — 구분선으로 나눈다).
const ROW_META: Record<Kind, { icon: string }> = {
  overdue: { icon: 'text-danger' },
  dueSoon: { icon: 'text-warning' },
  behind: { icon: 'text-warning' },
}

/** 실행 가능한 리스크 목록 — 요약 타일의 숫자를 실제 WBS 작업으로 연결한다.
 *  기한 경과(지연)·임박 창 안의 마감(임박 — 설정 dashboard.due_soon_days, 기본 7일)·계획 미달(뒤처짐)을 항상 함께 쌓아 보여준다.
 *  배지의 지연 카운트(riskModel)는 status==='delayed' 기준이라 기한 경과분만으로는 설명되지 않는다 —
 *  나머지는 뒤처짐 행이 받아내므로, 뒤처짐을 조건부로 숨기면 배지 숫자가 목록에서 사라진다. */
export function RiskWorklist({ items, projectId, today, thresholds = DEFAULT_DASHBOARD_THRESHOLDS }: {
  items: ComputedItem[]; projectId: string; today: string;
  /** 그 프로젝트의 판정 기준(설정 dashboard.*) — 임박 창·지연 '위험' 건수. 없으면 제품 기본값 */
  thresholds?: DashboardThresholds
}) {
  const tr = t
  const leaves = collectLeaves(items)
  const risk = riskModel(items, today, thresholds)

  const overdue: Row[] = delayAging(leaves, today, 4).list
    .map(e => ({ item: e.item, kind: 'overdue' as const, overdue: e.overdue, dday: 0, gap: e.gap }))
  const dueSoon: Row[] = dueSoonLeaves(leaves, today, thresholds.dueSoonDays).slice(0, 4)
    .map(l => ({ item: l, kind: 'dueSoon' as const, overdue: 0, dday: diffDaysCal(today, l.plannedEnd!), gap: 0 }))

  // 지연·임박은 마감일 기준 상호배타(과거 vs 오늘·미래). 뒤처짐은 임박과 겹칠 수 있어 id로 제외한다.
  const urgent = [...overdue, ...dueSoon]
  const seen = new Set(urgent.map(r => r.item.id))
  const behind: Row[] = varianceRanking(leaves, today, 12)
    .filter(v => !seen.has(v.item.id))
    .slice(0, urgent.length ? 4 : 5)
    .map(v => ({ item: v.item, kind: 'behind' as const, overdue: 0, dday: 0, gap: v.gapPp }))

  const rows: Row[] = [...urgent, ...behind]

  return (
    <SectionCard title={tr('dash.risk.title')} icon={AlertTriangle}
      actions={<span className={`chip ${risk.delayed ? 'bg-danger-weak text-danger' : risk.dueSoon ? 'bg-warning-weak text-warning' : 'bg-surface-subtle text-fg-secondary'}`}>{tr('dash.risk.badge').replace('{delayed}', String(risk.delayed)).replace('{dueSoon}', String(risk.dueSoon))}</span>}>
      {rows.length === 0 ? <p className="text-sm text-fg-secondary">{tr('dash.risk.empty')}</p> : (
        <div className="-my-1 divide-y divide-border">
          {rows.map(({ item, kind, overdue, dday, gap }) => {
            const meta = ROW_META[kind]
            const detail = kind === 'overdue' ? `${overdue}${tr('dash.overdueSuffix')}` : kind === 'behind' ? tr('dash.risk.behind').replace('{n}', String(Math.round(gap))) : null
            const aria = kind === 'dueSoon' ? tr('dash.risk.ariaDueSoon').replace('{dday}', ddayText(dday, tr)).replace('{name}', () => item.name) : `${item.name}, ${detail}`
            // 좁은 카드에서는 사유·날짜 묶음이 제목 아래 줄 오른쪽으로 내려간다 — 한 줄에 두면 고정 폭 둘이 제목을 몇 글자로 밀었다
            // (제목은 10rem 아래로 줄지 않는다. 2026-12-17 반응형 점검)
            return (
              <Link key={item.id} href={`/p/${projectId}/wbs?focus=${item.id}`} aria-label={aria}
                className={`flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg px-1 py-2.5 hover:bg-surface-subtle`}>
                <CalendarClock className={`h-4 w-4 shrink-0 ${meta.icon}`} />
                <span className="min-w-0 flex-1 basis-40 truncate text-sm font-medium text-fg">{item.name}</span>
                <span className="ml-auto flex max-w-full shrink-0 flex-wrap items-center justify-end gap-x-3 gap-y-1">
                  {kind === 'dueSoon'
                    ? <span className="chip shrink-0 whitespace-nowrap bg-warning/10 font-semibold text-warning">{ddayText(dday, tr)}</span>
                    : <span className="shrink-0 whitespace-nowrap text-xs text-fg-secondary">{detail}</span>}
                  {realDueDate(item.plannedEnd) && <span className="shrink-0 text-xs text-fg-muted">{fmtDate(item.plannedEnd)}</span>}
                </span>
              </Link>
            )
          })}
        </div>
      )}
    </SectionCard>
  )
}
