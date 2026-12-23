// 앱 셸 상태 통합 조회(D34, 스펙 §5.4.7) — ?ws=<wid>&project=<pid>(둘 다 ShellScope 에서). 이동당 GET 1회(R25) — GET 이라 서버 액션 큐와 경쟁하지 않는다.
// 응답 = { inbox, notifications, badges: { myWorkReview, projectApprovals, projectUnreadAnnouncements, projectAnnouncementNewest } }. 티커 필드는 없다(D28). 개인화라 no-store.
// 배지 실패는 0 이 아니라 null + 로그(3원칙 ①). 모듈이 꺼진 항목은 실패가 아니다(결재 배지 0 — §4.2 셸 행, 공지는 액션이 0).
// 범위 판정은 fail-closed(E10 — 남의 수를 흘리지 않는다): ws 는 uuid 이고 그 워크스페이스에 역할이 있을 때만(플랫폼 관리자 포함 — 그 워크스페이스를 보는
// 화면과 같은 축) 센다. project 는 uuid 이고 볼 수 있는 프로젝트(isHiddenProject 아님 — 프로젝트 화면과 같은 판정자라 명단 밖 비공개도 숨김, GG1)이며
// ws 를 같이 보냈으면 그 워크스페이스의 프로젝트일 때만 조회한다. 비공개 판정이 실패하면 프로젝트 배지·파생 알림은 null(로그) — 숨길 것을 못 숨기느니 세지 않는다.
// 비공개 판정은 권한 조회와 병렬이다(요청 캐시 — 직렬 왕복을 늘리지 않는다, project 가 있을 때만).
// 권한 조회가 실패하면(열화) 범위 배지는 모두 null 이고 인박스만 낸다. 안의 조회 함수들도 각자 세션·관문을 다시 지난다.
// 끊김 알림(2026-12-23): 응답 뒤(after)에 내 명단 프로젝트에서 신호가 30분 넘게 끊긴 에이전트 작업을 찾아 알림을 만든다 — 응답을 늦추지 않는다.
// 알림은 화면 안으로만 전달되므로 받을 사람이 화면을 열 때 만들면 된다(크론은 하루 한 번이다). 이번에 생긴 알림은 실시간 채널이 벨을 갱신하고,
// 채널이 없으면 다음 이동의 조회에 실린다. 범위는 명단(actor.memberIds)이다 — 받는 사람(담당자·점유자·프로젝트 관리자)이 모두 그 프로젝트 명단에 있다.
import { after, type NextRequest, NextResponse } from 'next/server'
import { getInboxFeed } from '@/app/actions/inbox'
import { getNotifications } from '@/app/actions/notifications'
import { getUnreadAnnouncementSummary } from '@/lib/announcements/unread'
import { getPendingApprovalCount } from '@/lib/data/agentApprovals'
import { sweepOfflineAlerts } from '@/lib/agent/offlineAlert'
import { projectsWithModule } from '@/lib/modules/gate'
import { countMyReview } from '@/lib/data/portal'
import { getActorViewState } from '@/lib/authz'
import { getHiddenProjectIds } from '@/lib/authz/visibility'
import { isHiddenProject, isWorkspaceMember, type Actor } from '@/lib/domain/authz'
import { UUID_RE } from '@/lib/domain/validate'
import { withRequestCache } from '@/lib/server/requestCache'

const nullOnFail = <T,>(label: string, p: Promise<T>): Promise<T | null> =>
  p.catch((e: unknown) => { console.error(`[shell] ${label} 실패:`, e instanceof Error ? e.message : e); return null })
const uuidOrNull = (v: string | null) => (v && UUID_RE.test(v) ? v.toLowerCase() : null)

async function actorOrNull(): Promise<Actor | null> {
  try { return (await getActorViewState()).actor } catch (e) {
    console.error('[shell] 권한 조회 실패 — 범위 배지 없이 응답한다:', e instanceof Error ? e.message : e)
    return null
  }
}

export function GET(req: NextRequest) {
  return withRequestCache(() => loadShellState(req))
}

async function loadShellState(req: NextRequest) {
  const q = req.nextUrl.searchParams
  const wsRaw = uuidOrNull(q.get('ws'))
  const projectRaw = uuidOrNull(q.get('project'))
  const [actor, hidden] = await Promise.all([
    actorOrNull(),
    projectRaw ? nullOnFail('비공개 판정', getHiddenProjectIds()) : Promise.resolve(null),
  ])
  const ws = actor && wsRaw && isWorkspaceMember(actor, wsRaw) ? wsRaw : null
  const project = actor && projectRaw && hidden && !isHiddenProject(actor, projectRaw, hidden) && (!wsRaw || actor.projectWorkspace.get(projectRaw) === wsRaw) ? projectRaw : null
  const [inbox, notifications, myWorkReview, projectApprovals, announcementSummary] = await Promise.all([
    getInboxFeed(),
    // 파생 알림은 실패해도 벨 전체를 죽이지 않는다(옛 HeaderChrome catch 시맨틱 — 클라이언트는 직전 값을 유지)
    project ? nullOnFail('파생 알림', getNotifications(project)) : Promise.resolve(null),
    ws && actor && !project ? nullOnFail('검토 대기 수', countMyReview(ws, actor)) : Promise.resolve(null),
    // 결재 배지는 액션이 아니라(열거 게이트 밖) 여기서 agents 판정 — 꺼진 프로젝트면 0(꺼짐은 실패가 아니다)
    project ? nullOnFail('결재 대기 수', projectsWithModule([project], 'agents').then((on) => (on.length ? getPendingApprovalCount(project) : 0))) : Promise.resolve(null),
    // 공지 배지 + 최신 안읽음 1건(화면 위 알림 줄) — 한 조회(셸 전용 lib — 위 비공개 판정을 지난 project 만). 달력·조회 실패를 null(모름 + 로그)로 돌려준다(A-4 리뷰 N9·A-5 리뷰 O5).
    // 그 밖의 예외는 nullOnFail 이 null 로. 수를 모르면 최신 건도 싣지 않는다(둘은 한 판정이다)
    project ? nullOnFail('공지 안읽음', getUnreadAnnouncementSummary(project)) : Promise.resolve(null),
  ])
  const rosterProjects = actor ? [...actor.memberIds.keys()] : []
  if (rosterProjects.length > 0) {
    after(() => sweepOfflineAlerts(rosterProjects).then(() => undefined, (e: unknown) => {
      console.error('[shell] 끊김 알림 훑기 실패:', e instanceof Error ? e.message : e)
    }))
  }
  const projectUnreadAnnouncements = announcementSummary ? announcementSummary.count : null
  const projectAnnouncementNewest = announcementSummary ? announcementSummary.newest : null
  return NextResponse.json(
    { inbox, notifications, badges: { myWorkReview, projectApprovals, projectUnreadAnnouncements, projectAnnouncementNewest } },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
