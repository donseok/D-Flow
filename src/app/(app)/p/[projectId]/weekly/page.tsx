import { listProjects } from '@/app/actions/project'
import { getSession } from '@/lib/auth'
import { getActorForView } from '@/lib/authz'
import { isProjectAdmin, isProjectMember } from '@/lib/domain/authz'
import { displayNameFrom } from '@/lib/domain/display-name'
import { visibleRows } from '@/lib/domain/weeklySheet'
import { normalizeWeekParam, sheetWeekMeta, weekDisplayLabel } from '@/lib/report/week'
import { nextWeekKey, prevWeekKey, todayIn, type WorkCalendar } from '@/lib/domain/calendar'
import { requireCalendar } from '@/lib/calendar/load'
import { ConfigKeyError } from '@/lib/settings/errors'
import { getWeeklySheet, hasCarryOverSource } from '@/lib/data/weeklySheet'
import { loadProjectConfigForPage } from '@/lib/settings/pageConfig'
import { t } from '@/lib/i18n/dict'
import { ProjectPageShell } from '@/components/app/ProjectPageShell'
import { PageHeader } from '@/components/app/PageHeader'
import { ConfigLoadError } from '@/components/settings/ConfigLoadError'
import { WeeklySheetView } from '@/components/weekly/WeeklySheetView'
import { CustomFieldsProvider } from '@/components/fields/CustomFieldValuesEditor'
import { pick } from '@/lib/settings/pick'
import { requireModulePage } from '@/lib/modules/pageGate'

/** 탭 제목 — 화면 이름만 낸다(프로젝트 이름은 싣지 않는다 — 레이아웃의 존재 은닉과 같은 이유) */
export async function generateMetadata() { return { title: t('nav.weekly') } }
export default async function WeeklyPage({
  params, searchParams,
}: {
  params: Promise<{ projectId: string }>
  searchParams: Promise<{ week?: string }>
}) {
  const { projectId } = await params
  await requireModulePage({ projectId }, 'weekly')   // 스펙 §4.2 1행 — 꺼지면 notFound(), 로더보다 앞(R14)
  const { week } = await searchParams
  // 주 키는 프로젝트 규칙이 정한다(SP5 D4·P9) — 설정을 먼저 읽고 키를 정한 뒤 시트를 읽는다(조회 한 단계가 직렬이 된다 — 과제 31b 가 잰다)
  const [projects, user, actor, pc] = await Promise.all([
    listProjects(projectId),
    getSession(),
    // 어포던스 게이팅용 — 조회 실패는 null(조회 전용)로 열화한다. 쓰기는 서버 액션 가드가 다시 판정.
    getActorForView(),
    // 행 라벨·순서·빈 시트 안내·주 규칙은 프로젝트 설정이 정한다 — 조회 실패를 '영역 없음'(빈 시트)으로 위장하지 않는다
    loadProjectConfigForPage(projectId),
  ])
  const projectName = projects.find(p => p.id === projectId)?.name ?? ''
  // 프레즌스 신원 — 표시명 규칙은 헤더와 동일(full_name → name → 이메일 아이디)
  const me = user ? { id: user.id, name: displayNameFrom(user.user_metadata, user.email) ?? t('pages.common.userFallback') } : null
  // 이 화면은 구글시트 복제 룩이 주인공 — 머리는 제목 한 줄만 둔다(공용 PageHeader).
  // 제목은 두 줄까지 — 긴 프로젝트 이름이 폰(320)에서 네 줄로 늘어 채움형 화면의 시트 높이를 3분의 1 넘게 가져갔다. 전체 이름은
  // 글(낭독)과 툴팁에 그대로 있다. 넓은 화면은 두 줄 안이라 모양이 같다(2026-12-17 반응형 점검)
  const titleText = `${projectName} ${t('nav.weekly')}`
  const hero = <PageHeader title={<span className="line-clamp-2" title={titleText}>{titleText}</span>} />
  if (!pc.ok) return <ProjectPageShell hero={hero}><ConfigLoadError error={pc.error} /></ProjectPageShell>
  let cal: WorkCalendar
  try { cal = requireCalendar(pc.cfg) } catch (e) {
    // 달력 키 손상 — 기본 규칙(일요일)으로 다른 주를 열지 않는다([RF4])
    if (e instanceof ConfigKeyError) {
      return <ProjectPageShell hero={hero}><ConfigLoadError error={e.message} keyName={e.key} kind="invalid" /></ProjectPageShell>
    }
    throw e
  }
  const weekStart = normalizeWeekParam(cal.weekStart, week, todayIn(cal.timezone, new Date()))
  const wk = sheetWeekMeta(cal, weekStart)
  const [sheet, hasCarry] = await Promise.all([
    getWeeklySheet(projectId, weekStart),   // 읽기만 한다(W16)
    // 판정 전용 경량 조회 — 셀 내용(최대 44셀×20,000자)을 실어오지 않는다(2026-08-18 성능 감사).
    hasCarryOverSource(projectId, weekStart),
  ])
  const areas = pc.cfg.areas.weekly_section
  // 이 주차가 프로젝트 기간과 겹치지 않는지 — 빈 시트 안내에서 만들기 전에 알린다(막지는 않는다: 착수 전 준비·종료 뒤 정리 주차가 있다)(2026-10-12 UAT WK-07)
  const period = projects.find(p => p.id === projectId)
  const nextKey = nextWeekKey(cal.weekStart, weekStart)
  const weekOutsideProject = !!period && ((!!period.end_date && weekStart > period.end_date) || (!!period.start_date && nextKey <= period.start_date))
  const customFields = pick(pc.cfg, 'fields.weekly_row')
  const columns = pick(pc.cfg, 'weekly.columns')
  if (!columns.ok) return <ProjectPageShell hero={hero}><ConfigLoadError error={columns.error} keyName={columns.key} kind={columns.kind} /></ProjectPageShell>

  return (
    <ProjectPageShell hero={hero} variant="fill">
      <CustomFieldsProvider
        projectId={projectId}
        entity="weekly_row"
        defs={customFields.ok ? customFields.value : null}
        canAdmin={isProjectAdmin(actor, projectId)}
      >
        <WeeklySheetView
          key={`${projectId}:${weekStart}:${JSON.stringify(columns.value)}`}
          columns={columns.value}
          projectId={projectId}
          weekStart={weekStart}
          prevWeek={prevWeekKey(cal.weekStart, weekStart)}
          nextWeek={nextWeekKey(cal.weekStart, weekStart)}
          // 주차 이동 줄·빈 시트 안내의 라벨은 사전 문구다. weekTitle 은 문서 기본 제목의 재료(저장 값과 비교 — 제품 고정)라 한국어 그대로
          weekLabel={weekDisplayLabel(cal, weekStart)}
          weekTitle={wk.label}
          thisRange={wk.thisRange}
          nextRange={wk.nextRange}
          projectName={projectName}
          report={sheet ? { id: sheet.report.id, title: sheet.report.title } : null}
          areas={areas}
          // 표시 집합은 여기서 한 번 정한다(D32 — 활성 영역의 행 → 내용 있는 비활성 영역의 행). 같은 화면 안에서는 빼지 않는다.
          initialRows={sheet ? visibleRows(sheet.rows, areas) : []}
          hasCarrySource={hasCarry}
          me={me}
          canEditCells={isProjectMember(actor, projectId)}
          canCreateRound={isProjectAdmin(actor, projectId)}
          outOfProjectPeriod={weekOutsideProject}
        />
      </CustomFieldsProvider>
    </ProjectPageShell>
  )
}
