import { Suspense } from 'react'
import { issueAreasOf } from '@/lib/domain/issueAreas'
import { notFound } from 'next/navigation'
import { toCalendarInput } from '@/lib/calendar/load'
import { after } from 'next/server'
import { getComputedWbs } from '@/lib/data/wbs'
import { getSnapshots, recordProgressSnapshot } from '@/lib/data/snapshots'
import { getAnnouncements } from '@/lib/data/announcements'
import { getProjectMeetingData } from '@/lib/data/meetings'
import { getIssuesForDashboard } from '@/lib/data/issues'
import { getProjectMinuteSignals } from '@/lib/data/minutes'
import { getDashboardWeeklyRows, getProjectDeliverableItemIds } from '@/lib/data/dashboardExtras'
import { buildWeeklyDashboardStatus } from '@/lib/domain/dashboardInsights'
import { loadProjectConfigForPage } from '@/lib/settings/pageConfig'
import { todayIn, weekKeyOf } from '@/lib/domain/calendar'
import { weekLabelTexts } from '@/lib/report/week'
import { pick } from '@/lib/settings/pick'
import { dashboardThresholdsOf } from '@/lib/settings/dashboardThresholds'
import { listProjects } from '@/app/actions/project'
import { getSession } from '@/lib/auth'
import { getActorViewState } from '@/lib/authz'
import { getHiddenProjectIds } from '@/lib/authz/visibility'
import { isHiddenProject, isProjectAdmin, isProjectMember } from '@/lib/domain/authz'
import { createServerClient } from '@/lib/supabase/server'
import { t } from '@/lib/i18n/dict'
import { PageHeader } from '@/components/app/PageHeader'
import { DashboardView } from '@/components/dashboard/DashboardView'
import { WbsRealtimeRefresh } from '@/components/wbs/WbsRealtimeRefresh'
import { ProjectPageShell } from '@/components/app/ProjectPageShell'
import { ConfigLoadError } from '@/components/settings/ConfigLoadError'
import { ProjectSetupChecklist } from '@/components/settings/ProjectSetupChecklist'
import { loadProjectSetupSteps } from '@/lib/data/projectSetup'
import { requireModulePage } from '@/lib/modules/pageGate'
import { moduleSetFor } from '@/lib/modules/gate'
import { workspaceRefById } from '@/lib/workspace/resolve'
import { listMyWorkspaces } from '@/lib/workspace/list'
import { wsHref } from '@/lib/workspace/paths'

/** 탭 제목 — 화면 이름만 낸다(프로젝트 이름은 싣지 않는다 — 레이아웃의 존재 은닉과 같은 이유) */
export async function generateMetadata() { return { title: t('nav.dashboard') } }
export default async function Dashboard({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params
  await requireModulePage({ projectId }, 'dashboard')   // 스펙 §4.2 1행 — 꺼지면 notFound(), 로더보다 앞(R14)
  const [
    { items, dependencies = [], calendar, today },
    projects,
    annRes,
    snapRes,
    meetRes,
    issuesRes,
    sb,
    user,
    { actor: membership, degraded },
    pc,
    mods,
    wsRef,
    hidden,
    delivRes,
  ] = await Promise.all([
    getComputedWbs(projectId),
    listProjects(projectId),
    getAnnouncements(projectId),
    getSnapshots(projectId),
    getProjectMeetingData(projectId),
    // 이슈 현황 카드 — issues 단일 쿼리 슬라이스. 같은 배치에 얹어 직렬 왕복을 늘리지 않는다.
    getIssuesForDashboard(projectId),
    createServerClient(),
    // 회의 카드에서 '작성자 본인이면 수정' 판정에 쓰는 식별자 — 기존 배치에 얹어 직렬 왕복을 늘리지 않는다.
    getSession(),
    getActorViewState(),
    // 마일스톤 키워드 등 프로젝트 설정 — 봇 대시보드 도구도 같은 해석기를 쓴다. 실패는 기본값이 아니라 오류 상태(스펙 §3.5).
    loadProjectConfigForPage(projectId),
    // P20 — 교차 모듈 카드(이슈·공지·회의·주간업무). 판정 실패는 core 만 = 숨김(로그는 moduleSetFor). 꺼진 모듈의 로더도 위에서 그대로 부른다
    // (관문은 로더 안 — 호출을 조건부로 바꾸면 이 묶음의 병렬이 깨진다). 데이터는 카드에서만 버린다
    moduleSetFor({ projectId }),
    // D53 — 회의 카드의 '이 프로젝트 회의록' 슬러그. 레이아웃과 공유하는 listMyWorkspaces 요청 캐시에서 먼저 찾아 추가 DB 왕복을 없앤다.
    getActorViewState().then(async ({ actor }) => {
      const wid = actor?.projectWorkspace.get(projectId)
      if (!wid) return null
      const mine = await listMyWorkspaces().catch(() => null)
      const cached = mine?.ok ? mine.rows.find((r) => r.id === wid) : undefined
      if (cached) return { ok: true as const, ws: { id: cached.id, slug: cached.slug, name: cached.name } }
      return workspaceRefById(wid)
    }),
    // GG1 — 명단 밖 비공개 숨김(레이아웃과 같은 판정자, 요청 캐시라 레이아웃과 왕복을 나눈다). 실패는 던져 오류 경계로
    getHiddenProjectIds(),
    // 산출물 첨부 존재 항목 id — 산출물 지정 작업의 미첨부 탐지용
    getProjectDeliverableItemIds(projectId),
  ])
  // 존재 은닉을 페이지가 다시 판정한다 — 레이아웃과 페이지는 병렬로 렌더돼 레이아웃의 notFound 가 이 페이지를 멈추지
  // 않는다. 숨은 프로젝트에서는 뷰를 그리기 전에 끊고 스냅샷 기록도 걸지 않는다 — 존재 은닉·스냅샷 때문이다(뷰의 팀은
  // 세션 해석기 projectTeams 라 service_role 에 닿지 않는다 — SP4 B). 권한 조회 실패(degraded)는 레이아웃처럼 404 로 위장하지 않는다.
  // WBS 가 비어도 회의·이슈·공지는 그린다(팀은 WBS 가 있을 때만 읽는다 — DashboardView).
  // 이슈·공지·회의·진척 이력 조회 실패는 결과로 받아 뷰에 넘긴다 — 뷰가 '0건'·합성 추세선 대신 사유를 보인다.
  // GG1 — 명단 밖 비공개도 숨긴다. 열화에 비공개면 명단을 모르므로 404 로 위장하지 않고 던진다(뷰·스냅샷 전에)
  if (degraded && hidden.has(projectId)) throw new Error('권한 조회가 실패해 비공개 프로젝트의 명단을 판정하지 못했습니다')
  if (!degraded && isHiddenProject(membership, projectId, hidden)) notFound()
  // 보험 스냅샷 — 응답 전송 후 실행. 페이지의 after() 안에서는 cookies() 호출이 불가하므로
  // supabase 클라이언트를 미리 만들어 넘긴다(서버 액션 훅과 달리 이 경로만 client 인자 사용).
  // 방금 계산한 트리를 함께 넘긴다 — 안 넘기면 같은 요청에서 wbs_items 전량을
  // 다시 읽고 computeTree 를 한 번 더 돌린다. 실시간 재조회가 잦아지면 그 중복이 배수로 커진다.
  after(() => recordProgressSnapshot(projectId, sb, { roots: items, today, timeZone: calendar.timezone }))

  const project = projects.find(p => p.id === projectId)
  const projectName = project?.name ?? t('dash.heroProjectFallback')
  // 관리자 이상 — 회의 상세의 남의 회의 수정·취소와 AI 브리핑 생성이 같은 판정을 쓴다.
  const canManage = isProjectAdmin(membership, projectId)
  const hero = <PageHeader title={`${projectName}${t('dash.heroTitleSuffix')}`} />

  if (!pc.ok) return <ProjectPageShell hero={hero}><ConfigLoadError error={pc.error} /></ProjectPageShell>
  // 대시보드는 core.level_labels 를 판정에 쓰지 않는다 — 보고서 모달·단계별 진척 탭의 1레벨 이름(표시 전용)만 읽고, 손상이면 중립 문구로 그린다.
  // 키워드가 손상이면 마일스톤만 비우고 그 사실을 위에 보인다 — 다른 카드는 그린다.
  const levelLabels = pick(pc.cfg, 'core.level_labels')
  const keywords = pick(pc.cfg, 'core.milestone_keywords')
  // 회의 범주·이슈 심각도(어휘) — 손상이면 키워드처럼 위에 사유를 보이고 라벨 자리에 code(다른 카드는 그린다)
  const categories = pick(pc.cfg, 'meetings.categories')
  const severities = pick(pc.cfg, 'issues.severities')
  // 이슈 표시 상태 — 현황 카드의 범주 이름·색(표시 전용). 손상은 이슈 화면·설정 화면이 알린다 — 여기서는 제품 기본 이름으로 그린다
  const issueStatuses = pick(pc.cfg, 'workflow.issue_statuses')
  // 실제 오늘(회의·이슈·주간업무의 시계) = 프로젝트 tz 의 오늘 — getComputedWbs 가 이미 판독한 달력(손상이면 그 로더가 던졌다, 계획 D-22c)
  const realToday = todayIn(calendar.timezone, new Date())
  const weeklyEnabled = mods.has('weekly')
  const modules = {
    issues: mods.has('issues'),
    announcements: mods.has('announcements'),
    meetings: mods.has('meetings'),
    weekly: weeklyEnabled,
  }
  const minutesBase = mods.has('minutes') && wsRef?.ok ? wsHref(wsRef.ws.slug, 'minutes') : null
  const minutesHref = mods.has('minutes') && wsRef?.ok ? wsHref(wsRef.ws.slug, 'minutes', { project: projectId }) : null

  // 가시성 게이트 통과 뒤 활성 모듈의 보조 지표(금주 주간업무·회의록 인사이트)를 병렬 조회한다.
  const weekStart = weeklyEnabled ? weekKeyOf(calendar.weekStart, realToday) : null
  const [weeklyRes, minuteSignals] = await Promise.all([
    weekStart ? getDashboardWeeklyRows(projectId, weekStart) : Promise.resolve(null),
    mods.has('minutes') ? getProjectMinuteSignals(projectId, 16).catch(() => []) : Promise.resolve([]),
  ])

  let weeklyStatus: ReturnType<typeof buildWeeklyDashboardStatus> | null | undefined = undefined
  let weeklyFailed = false
  if (weeklyEnabled && weekStart && weeklyRes) {
    const wk = weekLabelTexts(calendar, weekStart)
    if (weeklyRes.ok) {
      weeklyStatus = buildWeeklyDashboardStatus({
        areas: pc.cfg.areas.weekly_section,
        rows: weeklyRes.rows,
        weekStart,
        weekLabel: wk.label,
        weekRange: wk.range,
      })
    } else {
      weeklyStatus = null
      weeklyFailed = true
    }
  }

  // 준비 체크리스트의 한 줄 배너(첫 사용 흐름) — 프로젝트 관리자에게만. 단계 상태는 설정 화면과 같은 로더·같은 판정이다(전제: 관리자 확인 뒤).
  // 작업 계획 항목 수는 방금 읽은 트리의 최상위 수로 넘긴다(1개 이상인지만 본다). 남은 단계가 없거나 사용자가 닫았으면 배너가 스스로 숨는다
  const setupSteps = canManage && membership ? loadProjectSetupSteps(pc.cfg, {
    project: project ? { name: project.name ?? null, startDate: project.start_date ?? null, endDate: project.end_date ?? null } : null,
    weeklyEnabled,
    wbsItems: items.length,
  }) : null

  return (
    <ProjectPageShell hero={hero}>
      {setupSteps && membership && (
        <Suspense fallback={null}>
          <SetupBanner projectId={projectId} userId={membership.userId} pending={setupSteps} />
        </Suspense>
      )}
      {!keywords.ok && <ConfigLoadError error={keywords.error} keyName={keywords.key} kind={keywords.kind}
        isAdmin={canManage} settingsHref={`/p/${projectId}/settings`} />}
      {!categories.ok && <ConfigLoadError error={categories.error} keyName={categories.key} kind={categories.kind}
        isAdmin={canManage} settingsHref={`/p/${projectId}/settings`} />}
      {!severities.ok && <ConfigLoadError error={severities.error} keyName={severities.key} kind={severities.kind}
        isAdmin={canManage} settingsHref={`/p/${projectId}/settings`} />}
      <DashboardView
        issueAreas={issueAreasOf(pc.cfg.areas.issue_area)}
        items={items}
        dependencies={dependencies}
        minuteSignals={mods.has('minutes') ? minuteSignals : []}
        projectId={projectId}
        projectName={projectName}
        projectDescription={project?.description}
        startDate={project?.start_date ?? null}
        endDate={project?.end_date ?? null}
        today={today}
        realToday={realToday}
        calendar={toCalendarInput(calendar)}
        snapshots={snapRes.ok ? snapRes.rows : []}
        historyFailed={!snapRes.ok}
        announcements={annRes.ok ? annRes.rows : null}
        meetings={meetRes.ok ? meetRes.meetings : null}
        meetingExceptions={meetRes.ok ? meetRes.exceptions : []}
        issues={issuesRes.ok ? issuesRes.rows : null}
        currentUserId={user?.id ?? null}
        canManage={canManage}
        canGenerateBrief={canManage}
        canExportReport={weeklyEnabled && isProjectMember(membership, projectId)}
        milestoneKeywords={keywords.ok ? keywords.value : []}
        topLevelLabel={levelLabels.ok ? levelLabels.value[0] ?? null : null}
        modules={modules}
        minutesHref={minutesHref}
        minutesBase={minutesBase}
        meetingCategories={categories.ok ? categories.value : []}
        issueSeverities={severities.ok ? severities.value : []}
        issueStatuses={issueStatuses.ok ? issueStatuses.value : undefined}
        thresholds={dashboardThresholdsOf(pc.cfg)}
        weeklyStatus={weeklyStatus}
        weeklyFailed={weeklyFailed}
        deliverableAttachedIds={delivRes.ok ? delivRes.itemIds : null}
      />
      {/* 진척률은 집계값이라 행 단위 패치가 정의되지 않는다 — 실시간 신호를 받아 재조회한다(0098). */}
      <WbsRealtimeRefresh projectId={projectId} />
    </ProjectPageShell>
  )
}

// 명단·초대 건수가 늦어도 대시보드 본문은 먼저 보낸다.
async function SetupBanner({ projectId, userId, pending }: {
  projectId: string
  userId: string
  pending: ReturnType<typeof loadProjectSetupSteps>
}) {
  const steps = await pending
  return steps && <ProjectSetupChecklist key={`${userId}:${projectId}`} variant="banner"
    projectId={projectId} userId={userId} steps={steps} />
}
