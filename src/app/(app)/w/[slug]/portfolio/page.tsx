import { after } from 'next/server'
import { redirect } from 'next/navigation'
import { loadWorkspaceScope } from '@/lib/authz/workspaceScope'
import { canViewPortfolio } from '@/lib/authz/portfolioAccess'
import { createServerClient } from '@/lib/supabase/server'
import { recordProgressSnapshot } from '@/lib/data/snapshots'
import { loadPortfolioBoard } from '@/lib/data/portfolioBoard'
import { PageFrame } from '@/components/app/PageFrame'
import { PageHeader } from '@/components/app/PageHeader'
import { PortfolioKpis } from '@/components/portfolio/PortfolioKpis'
import { PortfolioRisks } from '@/components/portfolio/PortfolioRisks'
import { PortfolioSince } from '@/components/portfolio/PortfolioSince'
import { PortfolioTable } from '@/components/portfolio/PortfolioTable'
import { PortfolioMilestoneBoard } from '@/components/portfolio/PortfolioMilestoneBoard'
import styles from '@/components/portfolio/portfolio.module.css'
import { shortDate } from '@/components/portfolio/dates'
import { t } from '@/lib/i18n/dict'
import { fill } from '@/lib/i18n/translate'
import { todayIn } from '@/lib/domain/calendar'
import { viewTimezone } from '@/lib/calendar/viewZone'
import { ConfigLoadError } from '@/components/settings/ConfigLoadError'
import { requireModulePage } from '@/lib/modules/pageGate'
import { wsHref } from '@/lib/workspace/paths'
import { ScreenOpsBridge } from '@/components/chat/ScreenOpsBridge'
import { portfolioSnapshot } from '@/lib/screen-ops/snapshots'

export const dynamic = 'force-dynamic' // 워크스페이스 비교 화면은 항상 최신이어야 한다
/** 탭 제목 — 사전에서 꺼낸다('포트폴리오') */
export async function generateMetadata() { return { title: t('nav.portfolio') } }   // 레이아웃 템플릿이 ' · {워크스페이스} | {제품}' 을 붙인다(V6)

export default async function PortfolioPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const scope = await loadWorkspaceScope(slug)                                  // 첫 await — 비소속 404
  // 화면 권한(그 워크스페이스의 관리자 — canViewPortfolio 한 곳). 거부는 그 워크스페이스 홈(D7)
  if (!canViewPortfolio(scope.actor, scope.ws.id)) redirect(wsHref(scope.ws.slug))
  await requireModulePage({ workspaceId: scope.ws.id }, 'portfolio')

  // 실제 오늘의 tz = 이 워크스페이스의 달력(계획 D-22b·D-22d). 달력 손상이면 그 사유를 그린다
  const vz = await viewTimezone(scope.ws.id)
  if (!vz.ok) return <ConfigLoadError error={vz.error} keyName={vz.key} kind="invalid" />
  const realToday = todayIn(vz.timeZone, new Date())
  // 입력은 슬러그 워크스페이스의 프로젝트만(D21)
  const { model, board, since, judgeDay, issuesFailed, leadersDegraded, listDegraded } = await loadPortfolioBoard(scope.ws.id, realToday)

  // 포트폴리오 조회를 스냅샷 기회로 — 아무도 열지 않는 프로젝트의 이력 공백을 메운다.
  // after() 안에서는 cookies() 불가라 client 를 밖에서 만들어 넘긴다(recordProgressSnapshot 관례).
  const sb = await createServerClient()
  // 5개씩 순차 청크 — 전 프로젝트 동시 팬아웃은 커넥션 풀을 고갈시킬 수 있다
  // (작은 DB 사양에서 PostgREST 풀이 고갈된 이력).
  after(async () => {
    for (let i = 0; i < model.rows.length; i += 5) {
      await Promise.all(model.rows.slice(i, i + 5).map(x => recordProgressSnapshot(x.projectId, sb)))
    }
  })

  return (
    <PageFrame header={<PageHeader title={t('nav.portfolio')} />}>
      {/* 본문이 제 폭을 안다(portfolio.module.css) — 지표 카드의 열 수가 뷰포트가 아니라 이 폭을 따른다(2026-12-17 반응형 점검) */}
      <div className={`${styles.body} space-y-6 pb-6`}>
        <ScreenOpsBridge {...portfolioSnapshot({
          today: realToday,
          totals: model.totals,
          rows: model.rows.map((r) => ({
            projectId: r.projectId,
            name: r.name,
            lifecycle: r.lifecycle,
            actualPct: r.exec?.progress.actual ?? null,
            plannedPct: r.exec?.progress.planned ?? null,
            spi: r.spi,
            riskCount: r.riskCount,
            overdue: r.counts?.overdue ?? null,
            behind: r.counts?.behind ?? null,
          })),
          risks: board.groups.flatMap((g) => g.lines.map((l) => ({ projectId: g.projectId, projectName: g.projectName, line: l }))),
          milestones: model.milestones.map((m) => ({
            id: m.id,
            projectId: m.projectId,
            projectName: m.projectName,
            label: m.name,
            date: m.date,
            status: m.status,
          })),
        })} />
        {listDegraded && (
          <div className="rounded-xl border border-danger/40 bg-danger-weak px-4 py-3 text-xs font-medium text-danger">
            {t('pf.listDegraded')}
          </div>
        )}
        {model.rows.length > 0 && (
          <p className="text-xs text-fg-secondary">{judgeDay ? fill(t('pf.basis'), { date: shortDate(judgeDay) }) : t('pf.basisMixed')}{since.pinned.length > 0 && ` ${fill(t('pf.basisPinned'), { names: since.pinned.join(', ') })}`}</p>
        )}
        {model.rows.length > 0 && <PortfolioSince since={since} />}
        <PortfolioKpis totals={model.totals} />
        {model.rows.length > 0 && <PortfolioRisks board={board} workspaceId={scope.ws.id} issuesFailed={issuesFailed} />}
        <PortfolioTable rows={model.rows} leadersDegraded={leadersDegraded} />
        {/* 통합 축의 오늘 마커는 실제 오늘 — 행별 마일스톤 상태(dday)는 각 프로젝트 today 로 이미 판정됨 */}
        <PortfolioMilestoneBoard rows={model.rows} milestones={model.milestones} today={realToday} />
      </div>
    </PageFrame>
  )
}
