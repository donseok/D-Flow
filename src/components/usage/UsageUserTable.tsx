'use client'

import { useEffect, useMemo, useState } from 'react'
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Search, Users, X } from 'lucide-react'
import { SectionCard } from '@/components/ui/SectionCard'
import { MiniEmpty } from '@/components/dashboard/bits'
import type { UsageUserRow } from '@/lib/domain/usage'
import { WORKSPACE_ROLE_LABEL_KEY } from '@/lib/domain/authz'
import { compareKoreanName } from '@/lib/domain/nameSort'
import { useLocale } from '@/components/providers/LocaleProvider'
import { KO_LOCALE, formatDayIn } from '@/lib/i18n/format'

function fmtDate(iso: string | null, timeZone: string): string {
  return formatDayIn(iso, timeZone)
}

const USER_PAGE_SIZE = 15

type ActivityFilter = 'all' | 'active' | 'inactive'
type SortKey = 'name' | 'createdAt' | 'lastSignInAt' | 'lastActivityAt' | 'events' | 'activeDays'
type SortDir = 'asc' | 'desc'

function compareNullableIso(a: string | null, b: string | null, dir: SortDir): number {
  if (!a && !b) return 0
  if (!a) return 1
  if (!b) return -1
  return dir === 'asc' ? a.localeCompare(b) : b.localeCompare(a)
}

function compareRows(a: UsageUserRow, b: UsageUserRow, key: SortKey, dir: SortDir): number {
  const sign = dir === 'asc' ? 1 : -1
  let diff = 0
  switch (key) {
    case 'name':
      diff = compareKoreanName(a.name, b.name) * sign
      break
    case 'events':
      diff = (a.events - b.events) * sign
      break
    case 'activeDays':
      diff = (a.activeDays - b.activeDays) * sign
      break
    case 'createdAt':
      diff = compareNullableIso(a.createdAt, b.createdAt, dir)
      break
    case 'lastSignInAt':
      diff = compareNullableIso(a.lastSignInAt, b.lastSignInAt, dir)
      break
    case 'lastActivityAt':
      diff = compareNullableIso(a.lastActivityAt, b.lastActivityAt, dir)
      break
  }
  return diff || compareKoreanName(a.name, b.name)
}

function SortIcon({ active, dir }: { active: boolean; dir: SortDir }) {
  if (!active) return <ArrowUpDown className="h-3.5 w-3.5 shrink-0 text-fg-muted/60" aria-hidden />
  return dir === 'asc'
    ? <ArrowUp className="h-3.5 w-3.5 shrink-0 text-action" aria-hidden />
    : <ArrowDown className="h-3.5 w-3.5 shrink-0 text-action" aria-hidden />
}

/**
 * 사용자 현황 — 계정 기준이라 활동이 0인 휴면 계정도 표시된다.
 * last_sign_in_at 은 수집 시작 이전까지 소급되므로 배포 첫날부터 채워진다.
 */
export function UsageUserTable({ rows, days, timeZone }: { rows: UsageUserRow[]; days: number; timeZone: string }) {
  const { t } = useLocale()
  const [activityFilter, setActivityFilter] = useState<ActivityFilter>('all')
  const [query, setQuery] = useState('')
  const [sortKey, setSortKey] = useState<SortKey>('events')
  const [sortDir, setSortDir] = useState<SortDir>('desc')
  const [page, setPage] = useState(1)

  const activeCount = useMemo(() => rows.filter(r => r.events > 0).length, [rows])
  const inactiveCount = rows.length - activeCount

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = rows.filter(r => {
      if (activityFilter === 'active' && r.events <= 0) return false
      if (activityFilter === 'inactive' && r.events > 0) return false
      if (!q) return true
      return (
        r.name.toLowerCase().includes(q)
        || r.email.toLowerCase().includes(q)
        || (r.teamLabel?.toLowerCase().includes(q) ?? false)
        || (r.teamCode?.toLowerCase().includes(q) ?? false)
      )
    })
    return [...list].sort((a, b) => compareRows(a, b, sortKey, sortDir))
  }, [rows, activityFilter, query, sortKey, sortDir])

  const pageCount = Math.max(1, Math.ceil(filteredRows.length / USER_PAGE_SIZE))
  const currentPage = Math.min(page, pageCount)
  const pageStart = (currentPage - 1) * USER_PAGE_SIZE
  const visibleRows = filteredRows.slice(pageStart, pageStart + USER_PAGE_SIZE)

  useEffect(() => {
    setPage(current => Math.min(current, pageCount))
  }, [pageCount])

  function handleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir(d => (d === 'asc' ? 'desc' : 'asc'))
    } else {
      setSortKey(key)
      setSortDir(key === 'name' ? 'asc' : 'desc')
    }
    setPage(1)
  }

  function ariaSort(key: SortKey): 'ascending' | 'descending' | 'none' {
    if (sortKey !== key) return 'none'
    return sortDir === 'asc' ? 'ascending' : 'descending'
  }

  const filterItems: Array<{ key: ActivityFilter; label: string; count: number }> = [
    { key: 'all', label: t('usage.users.filterAll'), count: rows.length },
    { key: 'active', label: t('usage.users.filterActive'), count: activeCount },
    { key: 'inactive', label: t('usage.users.filterInactive'), count: inactiveCount },
  ]

  const headerBadge = (
    <span className="badge bg-action-soft tabular-nums text-action">
      {t('usage.users.activeRatio')
        .replace('{active}', String(activeCount))
        .replace('{total}', String(rows.length))}
    </span>
  )

  return (
    <SectionCard title={t('usage.users.title')} icon={Users} actions={headerBadge}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t('usage.users.title')}>
          {filterItems.map(item => {
            const active = activityFilter === item.key
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => {
                  setActivityFilter(item.key)
                  setPage(1)
                }}
                aria-pressed={active}
                className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-xs transition-colors duration-(--motion-fast) ${
                  active
                    ? 'border-action/25 bg-action-soft font-semibold text-action'
                    : 'border-border bg-surface font-medium text-fg-secondary hover:bg-surface-hover hover:text-fg'
                }`}
              >
                <span>{item.label}</span>
                <span className={`tabular-nums ${active ? 'text-action' : 'text-fg-muted'}`}>
                  {item.count}
                </span>
              </button>
            )
          })}
        </div>

        <div className="relative w-full sm:w-64">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-muted"
            aria-hidden
          />
          <input
            type="search"
            value={query}
            onChange={e => {
              setQuery(e.target.value)
              setPage(1)
            }}
            placeholder={t('usage.users.searchPlaceholder')}
            aria-label={t('usage.users.searchPlaceholder')}
            className="app-input h-8 pl-8 pr-7 text-xs"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('')
                setPage(1)
              }}
              aria-label={t('usage.users.searchClear')}
              className="absolute right-1.5 top-1/2 inline-flex h-5 w-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-fg-muted transition-colors hover:bg-surface-hover hover:text-fg"
            >
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          )}
        </div>
      </div>

      {filteredRows.length === 0 ? (
        <MiniEmpty text={t('usage.users.emptyFiltered')} />
      ) : (
        <div className="overflow-x-auto rounded-(--radius-control) border border-border/80">
          <table className="data-table w-full min-w-[880px] text-sm">
            <thead>
              <tr>
                <th className="py-2.5 pr-3 text-left" aria-sort={ariaSort('name')}>
                  <button
                    type="button"
                    onClick={() => handleSort('name')}
                    className="inline-flex cursor-pointer items-center gap-1 transition-colors hover:text-action"
                  >
                    {t('usage.users.colName')}
                    <SortIcon active={sortKey === 'name'} dir={sortDir} />
                  </button>
                </th>
                <th className="py-2.5 pr-3 text-left">{t('usage.users.colEmail')}</th>
                <th className="py-2.5 pr-3 text-left">{t('usage.users.colTeam')}</th>
                <th className="py-2.5 pr-3 text-left">{t('usage.users.colRole')}</th>
                <th className="py-2.5 pr-3 text-left" aria-sort={ariaSort('createdAt')}>
                  <button
                    type="button"
                    onClick={() => handleSort('createdAt')}
                    className="inline-flex cursor-pointer items-center gap-1 transition-colors hover:text-action"
                  >
                    {t('usage.users.colJoined')}
                    <SortIcon active={sortKey === 'createdAt'} dir={sortDir} />
                  </button>
                </th>
                <th className="py-2.5 pr-3 text-left" aria-sort={ariaSort('lastSignInAt')}>
                  <button
                    type="button"
                    onClick={() => handleSort('lastSignInAt')}
                    className="inline-flex cursor-pointer items-center gap-1 transition-colors hover:text-action"
                  >
                    {t('usage.users.colLastSignIn')}
                    <SortIcon active={sortKey === 'lastSignInAt'} dir={sortDir} />
                  </button>
                </th>
                <th className="py-2.5 pr-3 text-left" aria-sort={ariaSort('lastActivityAt')}>
                  <button
                    type="button"
                    onClick={() => handleSort('lastActivityAt')}
                    className="inline-flex cursor-pointer items-center gap-1 transition-colors hover:text-action"
                  >
                    {t('usage.users.colLastActivity')}
                    <SortIcon active={sortKey === 'lastActivityAt'} dir={sortDir} />
                  </button>
                </th>
                <th className="py-2.5 pr-3 text-right" aria-sort={ariaSort('events')}>
                  <button
                    type="button"
                    onClick={() => handleSort('events')}
                    className="ml-auto inline-flex cursor-pointer items-center gap-1 transition-colors hover:text-action"
                  >
                    {t('usage.users.colViews').replace('{n}', String(days))}
                    <SortIcon active={sortKey === 'events'} dir={sortDir} />
                  </button>
                </th>
                <th className="py-2.5 pr-3 text-right" aria-sort={ariaSort('activeDays')}>
                  <button
                    type="button"
                    onClick={() => handleSort('activeDays')}
                    className="ml-auto inline-flex cursor-pointer items-center gap-1 transition-colors hover:text-action"
                  >
                    {t('usage.users.colVisitDays')}
                    <SortIcon active={sortKey === 'activeDays'} dir={sortDir} />
                  </button>
                </th>
              </tr>
            </thead>
            <tbody>
              {visibleRows.map(r => {
                const isActive = r.events > 0
                const joined = fmtDate(r.createdAt, timeZone)
                const lastSignIn = fmtDate(r.lastSignInAt, timeZone)
                const lastActivity = fmtDate(r.lastActivityAt, timeZone)
                return (
                  <tr
                    key={r.id}
                    className="border-b border-border/60 transition-colors duration-(--motion-fast) last:border-b-0 hover:bg-surface-hover"
                  >
                    <td className={`py-2 pr-3 font-medium ${isActive ? 'text-fg' : 'text-fg-secondary'}`}>{r.name}</td>
                    <td className="py-2 pr-3 text-fg-secondary">{r.email}</td>
                    <td className="py-2 pr-3 text-fg-secondary">{r.teamLabel ?? r.teamCode ?? '—'}</td>
                    <td className="py-2 pr-3 text-fg-secondary">{r.role ? t(WORKSPACE_ROLE_LABEL_KEY[r.role]) : '—'}</td>
                    <td className={`py-2 pr-3 tabular-nums ${joined === '—' ? 'text-fg-muted' : 'text-fg-secondary'}`}>{joined}</td>
                    <td className={`py-2 pr-3 tabular-nums ${lastSignIn === '—' ? 'text-fg-muted' : 'text-fg-secondary'}`}>{lastSignIn}</td>
                    <td className={`py-2 pr-3 tabular-nums ${lastActivity === '—' ? 'text-fg-muted' : 'text-fg-secondary'}`}>{lastActivity}</td>
                    <td className={`py-2 pr-3 text-right tabular-nums ${isActive ? 'font-semibold text-fg' : 'text-fg-muted'}`}>
                      {r.events.toLocaleString(KO_LOCALE)}
                    </td>
                    <td className={`py-2 pr-3 text-right tabular-nums ${r.activeDays > 0 ? 'font-medium text-fg' : 'text-fg-muted'}`}>
                      {r.activeDays}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {filteredRows.length > USER_PAGE_SIZE && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 pt-2 text-xs text-fg-secondary">
          <span className="tabular-nums">
            {t('usage.users.range')
              .replace('{from}', String(pageStart + 1))
              .replace('{to}', String(Math.min(pageStart + USER_PAGE_SIZE, filteredRows.length)))
              .replace('{total}', String(filteredRows.length))}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setPage(currentPage - 1)}
              disabled={currentPage === 1}
              className="btn btn-ghost btn-sm inline-flex items-center gap-1 disabled:cursor-not-allowed disabled:opacity-40"
              aria-label={t('usage.users.prevAria')}
            >
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden />
              {t('usage.prev')}
            </button>
            <span className="px-1.5 tabular-nums">{currentPage} / {pageCount}</span>
            <button
              type="button"
              onClick={() => setPage(currentPage + 1)}
              disabled={currentPage === pageCount}
              className="btn btn-ghost btn-sm inline-flex items-center gap-1 disabled:cursor-not-allowed disabled:opacity-40"
              aria-label={t('usage.users.nextAria')}
            >
              {t('usage.next')}
              <ChevronRight className="h-3.5 w-3.5" aria-hidden />
            </button>
          </div>
        </div>
      )}
    </SectionCard>
  )
}
