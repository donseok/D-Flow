import { t } from '@/lib/i18n/dict'
import { loadWorkspaceScope } from '@/lib/authz/workspaceScope'
import { requireModulePage } from '@/lib/modules/pageGate'
import { viewCalendar } from '@/lib/calendar/viewZone'
import { isWorkspaceAdmin } from '@/lib/domain/authz'
import { listChangePosts } from '@/lib/data/changes'
import { PageFrame } from '@/components/app/PageFrame'
import { PageHeader } from '@/components/app/PageHeader'
import { LoadErrorNotice } from '@/components/ui/LoadErrorNotice'
import { ConfigLoadError } from '@/components/settings/ConfigLoadError'
import { ChangesView } from '@/components/changes/ChangesView'

export const dynamic = 'force-dynamic'

/** 탭 제목 — 사전에서 꺼낸다('변화관리') */
export async function generateMetadata() { return { title: t('nav.changes') } }   // 레이아웃 템플릿이 ' · {워크스페이스} | {제품}' 을 붙인다(V6)

/**
 * 변화관리(워크스페이스 공통) — 구성원 모두 읽고, 워크스페이스 관리자·플랫폼 관리자가 등록·수정한다.
 * 순서: 소속(첫 await, 비소속 404) → 모듈 관문 → 권한 조회 열화면 로더를 부르지 않는다(작성자 이름은 service_role 로 읽는다 — fail-closed)
 * → 워크스페이스 달력(시각 표기의 시간대) → 첫 쪽.
 */
export default async function ChangesPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const scope = await loadWorkspaceScope(slug)                            // 첫 await — 비소속 404(E19)
  await requireModulePage({ workspaceId: scope.ws.id }, 'changes')      // 슬러그 워크스페이스로 판정(D26)
  if (scope.degraded || !scope.actor) {
    return (
      <PageFrame width="portal" header={<PageHeader title={t('nav.changes')} />}>
        <div className="py-4"><LoadErrorNotice message={t('changes.loadFailed')} /></div>
      </PageFrame>
    )
  }
  const vc = await viewCalendar(scope.ws.id)
  if (!vc.ok) return <ConfigLoadError error={vc.error} keyName={vc.key} kind="invalid" />
  const initial = await listChangePosts(scope.ws.id, { q: '', cursor: null })
  return (
    <ChangesView workspaceId={scope.ws.id} timeZone={vc.calendar.timezone}
      canWrite={isWorkspaceAdmin(scope.actor, scope.ws.id)} initial={initial} />
  )
}
