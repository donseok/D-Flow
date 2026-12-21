'use client'

import { useState } from 'react'
import Link from 'next/link'
import { AlertTriangle, CalendarClock } from 'lucide-react'
import type { ComputedItem } from '@/lib/domain/types'
import type { Team } from '@/lib/domain/teams'
import {
  DEFAULT_DASHBOARD_THRESHOLDS, delayAging, diffDaysCal, dueSoonLeaves, riskModel, varianceRanking,
  type DashboardThresholds,
} from '@/lib/domain/dashboard'
import { collectLeaves } from '@/lib/domain/tree'
import { teamLabelLookup } from '@/lib/domain/teamLabel'
import { SectionCard } from '@/components/ui/SectionCard'
import { fmtDate } from '@/components/wbs/shared'
import { realDueDate } from '@/lib/domain/farDate'
import { t, type DictKey } from '@/lib/i18n/dict'

type Kind = 'overdue' | 'dueSoon' | 'behind'
type Filter = 'all' | Kind
interface Row { item: ComputedItem; kind: Kind; overdue: number; dday: number; gap: number }

// 임박 배지 문구 — D-0은 '오늘 마감', 그 외 'D-N 임박'. (지연·뒤처짐은 각자 우측 텍스트를 따로 씀)
const ddayText = (n: number, tr: (k: DictKey) => string) => (n <= 0 ? tr('dash.issues.dueToday') : `D-${n}${tr('dash.issues.ddaySuffix')}`)

// 행 스타일 — 지연=빨강·임박/뒤처짐=주황 아이콘으로 구분한다. 행마다 테두리 상자를 두르지 않는다(카드 안의 카드 — 구분선으로 나눈다).
const ROW_META: Record<Kind, { icon: string }> = {
  overdue: { icon: 'text-danger' },
  dueSoon: { icon: 'text-warning' },
  behind: { icon: 'text-warning' },
}

const SINGLE_LIMIT = 10

/** 실행 가능한 리스크 목록 — 요약 타일의 숫자를 실제 WBS 작업으로 연결한다.
 *  상단에 기한 경과 에이징 분포(1~7 / 8~14 / 15일+)와 구분 필터를 얹어 PM/PL 이 바로 조치 대상을 좁힐 수 있게 한다. */
export function RiskWorklist({
  items,
  projectId,
  today,
  thresholds = DEFAULT_DASHBOARD_THRESHOLDS,
  teams,
}: {
  items: ComputedItem[]
  projectId: string
  today: string
  /** 그 프로젝트의 판정 기준(설정 dashboard.*) — 임박 창·지연 '위험' 건수. 없으면 제품 기본값 */
  thresholds?: DashboardThresholds
  /** 팀 이름 표시용(선택) — 미전달이면 코드 그대로 */
  teams?: readonly Team[]
}) {
  const [filter, setFilter] = useState<Filter>('all')
  const tr = t
  const leaves = collectLeaves(items)
  const risk = riskModel(items, today, thresholds)
  const aging = delayAging(leaves, today, SINGLE_LIMIT)
  const labelOf = teams ? teamLabelLookup(teams.filter(tm => tm.active)) : null

  const allOverdue: Row[] = aging.list.map(e => ({
    item: e.item, kind: 'overdue' as const, overdue: e.overdue, dday: 0, gap: e.gap,
  }))
  const allDueSoonList = dueSoonLeaves(leaves, today, thresholds.dueSoonDays)
  const allDueSoon: Row[] = allDueSoonList.slice(0, SINGLE_LIMIT).map(l => ({
    item: l, kind: 'dueSoon' as const, overdue: 0, dday: diffDaysCal(today, l.plannedEnd!), gap: 0,
  }))

  // 기본('전체') 목록은 기존 문법 그대로: 지연 4 + 임박 4 + 중복 제외 뒤처짐 4~5.
  const urgentAll = [...allOverdue.slice(0, 4), ...allDueSoon.slice(0, 4)]
  const urgentSeen = new Set(urgentAll.map(r => r.item.id))
  const allBehindRaw = varianceRanking(leaves, today, 20)
  const behindAll: Row[] = allBehindRaw
    .filter(v => !urgentSeen.has(v.item.id))
    .slice(0, urgentAll.length ? 4 : 5)
    .map(v => ({ item: v.item, kind: 'behind' as const, overdue: 0, dday: 0, gap: v.gapPp }))

  const allRows: Row[] = [...urgentAll, ...behindAll]
  const behindFiltered: Row[] = allBehindRaw
    .slice(0, SINGLE_LIMIT)
    .map(v => ({ item: v.item, kind: 'behind' as const, overdue: 0, dday: 0, gap: v.gapPp }))

  const visibleRows = filter === 'all'
    ? allRows
    : filter === 'overdue'
      ? allOverdue
      : filter === 'dueSoon'
        ? allDueSoon
        : behindFiltered

  const hasAny = allRows.length > 0
  const filterTabs: Array<{ key: Filter; label: string; count: number }> = [
    { key: 'all', label: tr('dash.risk.filterAll'), count: allRows.length },
    { key: 'overdue', label: tr('dash.risk.filterOverdue'), count: aging.total },
    { key: 'dueSoon', label: tr('dash.risk.filterDueSoon'), count: allDueSoonList.length },
    { key: 'behind', label: tr('dash.risk.filterBehind'), count: allBehindRaw.length },
  ]

  return (
    <SectionCard
      title={tr('dash.risk.title')}
      icon={AlertTriangle}
      actions={(
        <span className={`chip ${risk.delayed ? 'bg-danger-weak text-danger' : risk.dueSoon ? 'bg-warning-weak text-warning' : 'bg-surface-subtle text-fg-secondary'}`}>
          {tr('dash.risk.badge').replace('{delayed}', String(risk.delayed)).replace('{dueSoon}', String(risk.dueSoon))}
        </span>
      )}
    >
      {!hasAny ? (
        <p className="text-sm text-fg-secondary">{tr('dash.risk.empty')}</p>
      ) : (
        <div className="space-y-3">
          {aging.total > 0 && (
            <div className="flex flex-wrap items-center gap-2 rounded-(--radius-control) border border-border/80 bg-surface-subtle/50 px-3 py-2 text-meta">
              <span className="font-semibold text-fg-secondary">{tr('dash.risk.agingLabel')}</span>
              <span className="badge bg-surface tabular-nums text-fg-secondary">
                {tr('dash.aging.b1')} {aging.d1_7}{tr('dash.unitCount')}
              </span>
              <span className={`badge tabular-nums ${aging.d8_14 > 0 ? 'bg-warning-weak text-warning' : 'bg-surface text-fg-muted'}`}>
                {tr('dash.aging.b2')} {aging.d8_14}{tr('dash.unitCount')}
              </span>
              <span className={`badge tabular-nums ${aging.d15plus > 0 ? 'bg-danger-weak text-danger' : 'bg-surface text-fg-muted'}`}>
                {tr('dash.aging.b3')} {aging.d15plus}{tr('dash.unitCount')}
              </span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={tr('dash.risk.title')}>
            {filterTabs.map(tab => {
              const active = filter === tab.key
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setFilter(tab.key)}
                  aria-pressed={active}
                  className={`inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border px-2.5 text-meta transition-colors duration-(--motion-fast) ${
                    active
                      ? 'border-action/25 bg-action-soft font-semibold text-action'
                      : 'border-border bg-surface font-medium text-fg-secondary hover:bg-surface-hover hover:text-fg'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span className={`tabular-nums ${active ? 'text-action' : 'text-fg-muted'}`}>{tab.count}</span>
                </button>
              )
            })}
          </div>

          {visibleRows.length === 0 ? (
            <p className="py-3 text-sm text-fg-secondary">{tr('dash.risk.emptyFiltered')}</p>
          ) : (
            <div className="-my-1 divide-y divide-border">
              {visibleRows.map(({ item, kind, overdue, dday, gap }) => {
                const meta = ROW_META[kind]
                const detail = kind === 'overdue'
                  ? `${overdue}${tr('dash.overdueSuffix')}`
                  : kind === 'behind'
                    ? tr('dash.risk.behind').replace('{n}', String(Math.round(gap)))
                    : null
                const aria = kind === 'dueSoon'
                  ? tr('dash.risk.ariaDueSoon').replace('{dday}', ddayText(dday, tr)).replace('{name}', () => item.name)
                  : `${item.name}, ${detail}`
                const primaryOwner = item.owners.find(o => o.kind === 'primary') ?? item.owners[0]
                const ownerLabel = primaryOwner ? (labelOf ? labelOf(primaryOwner.team) : primaryOwner.team) : null
                return (
                  <Link
                    key={`${kind}:${item.id}`}
                    href={`/p/${projectId}/wbs?focus=${item.id}`}
                    aria-label={aria}
                    className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg px-1 py-2.5 transition-colors duration-(--motion-fast) hover:bg-surface-subtle"
                  >
                    <CalendarClock className={`h-4 w-4 shrink-0 ${meta.icon}`} />
                    <span className="min-w-0 flex-1 basis-40 truncate text-sm font-medium text-fg">{item.name}</span>
                    <span className="ml-auto flex max-w-full shrink-0 flex-wrap items-center justify-end gap-x-2.5 gap-y-1">
                      {ownerLabel && (
                        <span className="badge max-w-24 truncate bg-surface-subtle text-fg-secondary" title={ownerLabel}>
                          {ownerLabel}
                        </span>
                      )}
                      {kind === 'dueSoon'
                        ? <span className="chip shrink-0 whitespace-nowrap bg-warning/10 font-semibold text-warning">{ddayText(dday, tr)}</span>
                        : <span className="shrink-0 whitespace-nowrap text-xs text-fg-secondary">{detail}</span>}
                      {realDueDate(item.plannedEnd) && (
                        <span className="shrink-0 text-xs tabular-nums text-fg-muted">{fmtDate(item.plannedEnd)}</span>
                      )}
                    </span>
                  </Link>
                )
              })}
            </div>
          )}
        </div>
      )}
    </SectionCard>
  )
}
