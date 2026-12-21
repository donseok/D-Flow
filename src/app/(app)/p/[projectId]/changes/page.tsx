import { notFound, unstable_rethrow } from 'next/navigation'
import { t } from '@/lib/i18n/dict'
import { getActorForView } from '@/lib/authz'
import { getHiddenProjectIds } from '@/lib/authz/visibility'
import { requireModulePage } from '@/lib/modules/pageGate'
import { loadProjectConfigForPage } from '@/lib/settings/pageConfig'
import { pickCalendar } from '@/lib/settings/pick'
import { isHiddenProject, isProjectMember } from '@/lib/domain/authz'
import { listChangePosts } from '@/lib/data/changes'
import { getProjectRoster } from '@/lib/data/members'
import { ProjectPageShell } from '@/components/app/ProjectPageShell'
import { PageHeader } from '@/components/app/PageHeader'
import { LoadErrorNotice } from '@/components/ui/LoadErrorNotice'
import { ConfigLoadError } from '@/components/settings/ConfigLoadError'
import { ChangesView } from '@/components/changes/ChangesView'

export const dynamic = 'force-dynamic'

/** 탭 제목 — 화면 이름만 낸다(프로젝트 이름은 싣지 않는다 — 레이아웃의 존재 은닉과 같은 이유) */
export async function generateMetadata() { return { title: t('nav.changes') } }

/**
 * 변화관리(프로젝트별) — 프로젝트를 열람할 수 있는 사용자가 읽고, 프로젝트 멤버 이상(프로젝트·워크스페이스·플랫폼 관리자 포함)이 등록한다.
 * 수정·삭제는 작성자 본인만 가능하다(화면은 currentUserId 와 canWrite 로 어포던스만 결정, 서버 액션과 DB RPC 가 재판정).
 * 순서: 모듈 관문 → 권한·비공개 숨김 게이트(listChangePosts 가 작성자 이름을 service_role 로 읽으므로 페이지가 먼저 닫는다) →
 * 프로젝트 설정(워크스페이스 id·시간대) → 첫 쪽(+ 쓰기 자격이 있으면 메일 받을 사람을 고르는 명단).
 * 명단은 곁가지다 — 못 읽어도 목록·등록은 그리고, 폼의 수신자 칸이 사유를 띄운다(빈 선택 목록을 '0명'으로 보이지 않는다).
 */
export default async function ChangesPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params
  await requireModulePage({ projectId }, 'changes')
  let hiddenPrivate
  let actor
  try {
    ;[actor, hiddenPrivate] = await Promise.all([getActorForView(), getHiddenProjectIds()])
  } catch (e) {
    unstable_rethrow(e)
    console.error('[changes] 가시성 판정 실패:', e instanceof Error ? e.message : e)
    return (
      <ProjectPageShell hero={<PageHeader title={t('nav.changes')} />}>
        <div className="py-4"><LoadErrorNotice message={t('changes.loadFailed')} /></div>
      </ProjectPageShell>
    )
  }
  if (!actor) {
    return (
      <ProjectPageShell hero={<PageHeader title={t('nav.changes')} />}>
        <div className="py-4"><LoadErrorNotice message={t('changes.loadFailed')} /></div>
      </ProjectPageShell>
    )
  }
  if (isHiddenProject(actor, projectId, hiddenPrivate)) notFound()
  const pc = await loadProjectConfigForPage(projectId)
  if (!pc.ok) {
    return (
      <ProjectPageShell hero={<PageHeader title={t('nav.changes')} />}>
        <ConfigLoadError error={pc.error} />
      </ProjectPageShell>
    )
  }
  const cal = pickCalendar(pc.cfg)
  if (!cal.ok) {
    return (
      <ProjectPageShell hero={<PageHeader title={t('nav.changes')} />}>
        <ConfigLoadError error={cal.error} keyName={cal.key} kind={cal.kind} />
      </ProjectPageShell>
    )
  }
  const canWrite = isProjectMember(actor, projectId)
  const [initial, roster] = await Promise.all([
    listChangePosts(projectId, pc.cfg.workspaceId, { q: '', cursor: null }),
    canWrite ? getProjectRoster(projectId) : Promise.resolve(null),
  ])
  if (roster && !roster.ok) console.error(`[changes] 명단 조회 실패(project=${projectId}) — 메일 수신자 목록 없이 그리고 사유를 띄운다`)
  return (
    <ChangesView projectId={projectId} timeZone={cal.calendar.timezone}
      canWrite={canWrite} currentUserId={actor.userId} initial={initial}
      members={roster?.ok ? roster.rows : []} rosterFailed={roster !== null && !roster.ok} />
  )
}
