import { after } from 'next/server'
import { redirect } from 'next/navigation'
import { loadWorkspaceScope } from '@/lib/authz/workspaceScope'
import { canViewUsage } from '@/lib/authz/usageAccess'
import { PageFrame } from '@/components/app/PageFrame'
import { PageHeader } from '@/components/app/PageHeader'
import { UsageScopeChip } from '@/components/usage/UsageScopeChip'
import { PeriodTabs } from '@/components/usage/PeriodTabs'
import { UsageTrendChart } from '@/components/usage/UsageTrendChart'
import { MenuRankingCard } from '@/components/usage/MenuRankingCard'
import { UsageUserTable } from '@/components/usage/UsageUserTable'
import styles from '@/components/usage/usage.module.css'
import { t } from '@/lib/i18n/dict'
import { formatStampIn } from '@/lib/i18n/format'
import {
  USAGE_RETAIN_DAYS, addDaysIso, fillDailySeries, mergeUserRows,
  parsePeriodDays, usageTimezone,
} from '@/lib/domain/usage'
import {
  getDailyActives, getMenuRanking, getUsageDirectory,
  getUsageSummary, getUserRollup, purgeOldUsageEvents,
} from '@/lib/data/usage'
import { todayIn } from '@/lib/domain/calendar'
import { requireModulePage } from '@/lib/modules/pageGate'
import { getWorkspaceConfig } from '@/lib/settings/workspaceConfig'
import { requireCalendar } from '@/lib/calendar/load'
import { wsHref } from '@/lib/workspace/paths'
import { ScreenOpsBridge } from '@/components/chat/ScreenOpsBridge'
import { usageSnapshot } from '@/lib/screen-ops/snapshots'

export const dynamic = 'force-dynamic' // 접속 지표는 항상 최신이어야 한다
/** 탭 제목 — 사전에서 꺼낸다('사용 현황') */
export async function generateMetadata() { return { title: t('nav.usage') } }   // 레이아웃 템플릿이 ' · {워크스페이스} | {제품}' 을 붙인다(V6)

export default async function UsagePage({ params, searchParams }: {
  params: Promise<{ slug: string }>; searchParams: Promise<{ days?: string }>
}) {
  const { slug } = await params
  const scope = await loadWorkspaceScope(slug)                                  // 첫 await — 비소속 404
  // 슈퍼유저 전용 — 판정은 canViewUsage 한 곳에서. 거부는 그 워크스페이스 홈(D7)
  if (!canViewUsage(scope.actor)) redirect(wsHref(scope.ws.slug))
  await requireModulePage({ workspaceId: scope.ws.id }, 'usage')

  const [{ days }, wsCfg] = await Promise.all([
    searchParams,
    getWorkspaceConfig(scope.ws.id).catch(() => null),
  ])
  const period = parsePeriodDays(days)
  let wsTimezone: string | null = null
  if (wsCfg) {
    try { wsTimezone = requireCalendar(wsCfg).timezone } catch {}
  }
  const timezone = usageTimezone(wsTimezone)
  const today = todayIn(timezone, new Date())
  const from = addDaysIso(today, -(period - 1))

  // 단일 왕복 — 직렬 2단째를 만들지 않는다(대시보드 관례).
  const [summary, daily, ranks, rollup, directory] = await Promise.all([
    getUsageSummary(from, today, today, timezone, scope.ws.id),
    getDailyActives(from, today, timezone, scope.ws.id),
    getMenuRanking(from, today, timezone, scope.ws.id),
    getUserRollup(from, today, timezone, scope.ws.id),
    getUsageDirectory(),
  ])

  const series = fillDailySeries(daily, from, today)
  const userRows = mergeUserRows(directory, rollup)
  const filter = { days: period }
  const usageBase = wsHref(scope.ws.slug, 'usage')

  const periodNote = t('pages.usage.periodNote')
    .replace('{days}', String(period))
    .replace('{tz}', timezone)
    .replace('{retain}', String(USAGE_RETAIN_DAYS))
  const statusLabel = summary.lastEventAt
    ? t('usage.status.lastEvent').replace('{at}', formatStampIn(summary.lastEventAt, timezone))
    : t('usage.status.noEvent')

  // 프로미스를 반환한다 — void 로 버리면 Next 가 waitUntil 로 추적하지 못해
  // 응답 직후 인스턴스가 얼면 DELETE 왕복이 끊긴다(리포의 다른 after() 9곳과 동일 형태).
  after(() => purgeOldUsageEvents())

  return (
    <PageFrame
      header={(
        <PageHeader
          title={t('nav.usage')}
          meta={(
            <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
              <UsageScopeChip workspaceName={scope.ws.name} />
              <span className="text-meta text-fg-secondary">{periodNote}</span>
              <span className="inline-flex items-center gap-1.5 text-meta text-fg-muted tabular-nums">
                <span
                  aria-hidden
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${summary.lastEventAt ? 'bg-success' : 'bg-pending'}`}
                />
                {statusLabel}
              </span>
            </div>
          )}
          primaryAction={<PeriodTabs base={usageBase} filter={filter} />}
        />
      )}
    >
      {/* 본문이 제 폭을 안다(usage.module.css) — 두 카드의 열 수가 뷰포트가 아니라 이 폭을 따른다 */}
      <div className={`${styles.body} space-y-5 pb-6`}>
        <ScreenOpsBridge {...usageSnapshot({
          periodDays: period,
          from,
          to: today,
          totalEvents: summary.totalEvents,
          activeUsers: summary.activeUsers,
          todayUsers: summary.todayUsers,
          ranks: ranks.map((r) => ({ menuKey: r.menuKey, events: r.events, users: r.activeUsers })),
        })} />
        <div className={styles.pair}>
          <UsageTrendChart series={series} />
          <MenuRankingCard ranks={ranks} />
        </div>
        <UsageUserTable rows={userRows} days={period} timeZone={timezone} />
      </div>
    </PageFrame>
  )
}
