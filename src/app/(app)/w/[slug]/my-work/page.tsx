import Link from 'next/link'
import { loadWorkspaceScope } from '@/lib/authz/workspaceScope'
import { getMyWork, getPortalSummary } from '@/lib/data/portal'
import { MY_WORK_KINDS, type MyWorkKind } from '@/lib/portal/myWork'
import { wsHref } from '@/lib/workspace/paths'
import { PageFrame } from '@/components/app/PageFrame'
import { PageHeader } from '@/components/app/PageHeader'
import { KIND_LABEL_KEY, MyWorkList } from '@/components/portal/MyWorkList'
import { MyWorkTabNav, MyWorkInboxView, type MyWorkTabId } from '@/components/portal/MyWorkTabs'
import { StatusMessage } from '@/components/ui/StatusMessage'
import { buttonClass } from '@/components/ui/buttonStyles'
import { t } from '@/lib/i18n/dict'
import { koTranslate } from '@/lib/i18n/translate'
import { ScreenOpsBridge } from '@/components/chat/ScreenOpsBridge'
import { myWorkSnapshot } from '@/lib/screen-ops/snapshots'

/** 탭 제목 — 사전에서 꺼낸다('내 업무') */
export async function generateMetadata() { return { title: t('nav.myWork') } } // 레이아웃 템플릿이 ' · {워크스페이스} | {제품}' 을 붙인다(V6)
const isKind = (k: string): k is MyWorkKind => (MY_WORK_KINDS as readonly string[]).includes(k)

/**
 * 내 업무 완성 (개정 §5.9.1, D5-§3, SPU2)
 * - 3단 탭: 내 작업(?tab=work) · 검토 대기(?tab=review) · 알림함(?tab=inbox)
 * - 종류는 쉼표 목록(?kind=wbs,issue — '내 담당'), ?due=today 는 작업·이슈 가운데 기한이 그 프로젝트의 오늘인 것
 * - 50행 쪽 나눔, 알림함 패널 임베드 연동
 */
export default async function MyWorkPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>
  searchParams: Promise<{ kind?: string; cursor?: string; due?: string; tab?: string }>
}) {
  const { slug } = await params
  const scope = await loadWorkspaceScope(slug) // 첫 await — 비소속 404
  const q = await searchParams

  const tab: MyWorkTabId = q.tab === 'inbox' ? 'inbox' : q.tab === 'review' || q.kind === 'approval' ? 'review' : 'work'
  const kinds =
    tab === 'review'
      ? ['approval' as MyWorkKind]
      : [...new Set((typeof q.kind === 'string' ? q.kind.split(',') : []).map((k) => k.trim()).filter(isKind))]
  const kindKey = kinds.length && tab !== 'review' ? kinds.join(',') : null // 정규화한 거르기
  const due = tab === 'work' && (q.due === 'today' || q.due === 'overdue') ? q.due : null
  const dueToday = due === 'today'
  const cursor = typeof q.cursor === 'string' ? q.cursor : null

  const res =
    scope.actor && tab !== 'inbox'
      ? (await getMyWork(scope.ws.id, scope.actor, {
          kinds: kinds.length ? kinds : undefined,
          cursor,
          limit: 50,
          dueToday,
          ...(due === 'overdue' && { overdueOnly: true }),
        }))
      : null

  let reviewCount: number | undefined
  if (scope.actor && typeof getPortalSummary === 'function') {
    try {
      const summary = await getPortalSummary(scope.ws.id, scope.actor, { t: koTranslate })
      if (summary?.review?.ok) reviewCount = summary.review.count
    } catch {}
  }

  const filter = (kind: string | null, when: typeof due, label: string) => (
    <Link key={label} href={wsHref(scope.ws.slug, 'my-work', { kind, due: when })}
      aria-current={kindKey === kind && due === when ? 'page' : undefined}>
      {label}
    </Link>
  )

  return (
    <PageFrame width="portal"
      header={<PageHeader title={t('nav.myWork')} />}
      toolbar={
        <div className="space-y-1">
          <MyWorkTabNav slug={scope.ws.slug} currentTab={tab} reviewCount={reviewCount} />
          {tab === 'work' && (
            <nav aria-label={t('pages.myWork.kindNav')} className="portal-filters portal-work-filters">
              {filter(null, null, t('pages.myWork.chipAll'))}
              {filter('wbs,issue', null, t('pages.myWork.chipMine'))}
              {filter(null, 'today', t('pages.myWork.chipDueToday'))}
              {filter(null, 'overdue', t('portalUi.widget.dueOverdue'))}
              {MY_WORK_KINDS.filter((k) => k !== 'approval').map((k) => filter(k, null, t(KIND_LABEL_KEY[k])))}
            </nav>
          )}
        </div>
      }
    >
      <ScreenOpsBridge {...myWorkSnapshot({
        tab,
        reviewCount,
        rows: res?.ok ? res.rows : [],
      })} />
      {tab === 'inbox' ? (
        <MyWorkInboxView />
      ) : res?.ok ? (
        <div className="space-y-4 pb-8">
          <MyWorkList
            rows={res.rows}
            failedKinds={res.failedKinds}
            empty={
              tab === 'review'
                ? t('pages.myWork.emptyReview')
                : dueToday
                ? t('pages.myWork.emptyDueToday')
                : due === 'overdue' ? t('portalUi.overview.noLate') : t('pages.myWork.empty')
            }
          />
          {res.nextCursor && (
            <Link
              href={wsHref(scope.ws.slug, 'my-work', {
                tab: tab === 'review' ? 'review' : null,
                kind: kindKey,
                due,
                cursor: res.nextCursor,
              })}
              className={buttonClass('ghost')}
            >
              {t('pages.common.more')}
            </Link>
          )}
        </div>
      ) : (
        <StatusMessage
          kind="partial_error"
          blocking
          title={t('pages.myWork.loadFailed')}
          detail={t(res ? 'pages.common.refreshLater' : 'pages.myWork.noActorDetail')}
        />
      )}
    </PageFrame>
  )
}
