import { after } from 'next/server'
import { redirect } from 'next/navigation'
import { loadWorkspaceScope } from '@/lib/authz/workspaceScope'
import { canViewUsage } from '@/lib/authz/usageAccess'
import { PageFrame } from '@/components/app/PageFrame'
import { PageHeader } from '@/components/app/PageHeader'
import { UsageScopeChip } from '@/components/usage/UsageScopeChip'
import { PeriodTabs } from '@/components/usage/PeriodTabs'
import { UsageSummary } from '@/components/usage/UsageSummary'
import { UsageTrendChart } from '@/components/usage/UsageTrendChart'
import { MenuRankingCard } from '@/components/usage/MenuRankingCard'
import { UsageUserTable } from '@/components/usage/UsageUserTable'
import { UsageEventLog } from '@/components/usage/UsageEventLog'
import styles from '@/components/usage/usage.module.css'
import { t } from '@/lib/i18n/dict'
import {
  SESSION_GAP_MINUTES, USAGE_RETAIN_DAYS, addDaysIso, fillDailySeries, mergeUserRows,
  parsePeriodDays, pickAllowed, usageTimezone,
} from '@/lib/domain/usage'
import { USAGE_MENUS } from '@/lib/domain/usageMenu'
import {
  getDailyActives, getMenuRanking, getRecentUsageEvents, getUsageDirectory,
  getUsageSessions, getUsageSummary, getUserRollup, purgeOldUsageEvents,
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

/** 접속 로그 표시 상한. 넘치면 화면이 그 사실을 밝힌다. */
const EVENT_LIMIT = 200

export default async function UsagePage({ params, searchParams }: {
  params: Promise<{ slug: string }>; searchParams: Promise<{ days?: string; user?: string; menu?: string }>
}) {
  const { slug } = await params
  const scope = await loadWorkspaceScope(slug)                                  // 첫 await — 비소속 404
  // 슈퍼유저 전용 — 판정은 canViewUsage 한 곳에서. 거부는 그 워크스페이스 홈(D7)
  if (!canViewUsage(scope.actor)) redirect(wsHref(scope.ws.slug))
  await requireModulePage({ workspaceId: scope.ws.id }, 'usage')

  const [{ days, user, menu }, wsCfg] = await Promise.all([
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
  // 메뉴 필터는 여기서 검증 가능하지만 사용자 필터는 계정 목록을 받아야 한다(아래 2단계).
  const menuFilter = pickAllowed(menu, USAGE_MENUS.map(x => x.key))

  // 단일 왕복 — 직렬 2단째를 만들지 않는다(대시보드 관례).
  const [summary, daily, ranks, rollup, directory, sessions] = await Promise.all([
    getUsageSummary(from, today, today, timezone, scope.ws.id),
    getDailyActives(from, today, timezone, scope.ws.id),
    getMenuRanking(from, today, timezone, scope.ws.id),
    getUserRollup(from, today, timezone, scope.ws.id),
    getUsageDirectory(),
    getUsageSessions(from, today, SESSION_GAP_MINUTES, timezone, scope.ws.id),
  ])

  // 사용자 필터는 실재하는 계정 id 만 허용한다 — 검증 없이 넘기면 존재하지 않는 id 로
  // 영원히 빈 표가 나오고 그게 '기록 없음'과 구별되지 않는다.
  const userFilter = pickAllowed(user, directory.map(a => a.id))
  const events = await getRecentUsageEvents({
    from, to: today, limit: EVENT_LIMIT, userId: userFilter, menuKey: menuFilter, timezone, workspaceId: scope.ws.id,
  })

  const series = fillDailySeries(daily, from, today)
  const userRows = mergeUserRows(directory, rollup)
  const names = new Map(directory.map(a => [a.id, a.name]))
  const filter = { days: period, user: userFilter, menu: menuFilter }
  const usageBase = wsHref(scope.ws.slug, 'usage')

  // 프로미스를 반환한다 — void 로 버리면 Next 가 waitUntil 로 추적하지 못해
  // 응답 직후 인스턴스가 얼면 DELETE 왕복이 끊긴다(리포의 다른 after() 9곳과 동일 형태).
  after(() => purgeOldUsageEvents())

  return (
    <PageFrame header={<PageHeader title={t('nav.usage')} />}>
      {/* 본문이 제 폭을 안다(usage.module.css) — 지표·두 카드의 열 수가 뷰포트가 아니라 이 폭을 따른다(2026-12-17 반응형 점검) */}
      <div className={`${styles.body} space-y-6 pb-6`}>
        <ScreenOpsBridge {...usageSnapshot({
          periodDays: period,
          from,
          to: today,
          totalEvents: summary.totalEvents,
          activeUsers: summary.activeUsers,
          todayUsers: summary.todayUsers,
          ranks: ranks.map((r) => ({ menuKey: r.menuKey, events: r.events, users: r.activeUsers })),
        })} />
        <UsageScopeChip workspaceName={scope.ws.name} />
        {/* 안내 글과 기간 전환 — 자리가 모자라면 전환이 다음 줄로 간다. 한 줄에 묶어 두면 폰에서 안내 글이 75~145px 기둥으로 눌렸다 */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <p className="min-w-0 flex-1 basis-56 text-xs text-fg-secondary">
            {t('pages.usage.periodNote').replace('{days}', String(period)).replace('{tz}', timezone).replace('{retain}', String(USAGE_RETAIN_DAYS))}
          </p>
          <PeriodTabs base={usageBase} filter={filter} />
        </div>
        <UsageSummary summary={summary} days={period} sessions={sessions} timeZone={timezone} />
        <div className={styles.pair}>
          <UsageTrendChart series={series} />
          <MenuRankingCard ranks={ranks} />
        </div>
        <UsageUserTable rows={userRows} days={period} timeZone={timezone} />
        <UsageEventLog base={usageBase} events={events} names={names} limit={EVENT_LIMIT}
          menus={ranks.map(r => r.menuKey)} filter={filter} timeZone={timezone} />
      </div>
    </PageFrame>
  )
}
