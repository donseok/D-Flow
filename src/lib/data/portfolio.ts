import { createServerClient } from '@/lib/supabase/server'
import { fetchAllByKeyset, type PageResult } from '@/lib/data/paging'
import { getComputedWbs } from '@/lib/data/wbs'
import { DEFAULT_MILESTONE_KEYWORDS } from '@/lib/settings/defs/project'
import { listProjectsWithState } from '@/app/actions/project'
import { addDaysCal } from '@/lib/domain/dashboard'
import { activeCodes } from '@/lib/domain/teams'
import { projectTeams } from '@/lib/teams/source'
import type { PortfolioProjectInput } from '@/lib/domain/portfolio'
import type { SnapshotPoint } from '@/lib/domain/trend'
import { getActor } from '@/lib/authz'
import { canViewPortfolio } from '@/lib/authz/portfolioAccess'
import { personOf } from '@/lib/data/memberSelect'
import { compareKoreanName } from '@/lib/domain/nameSort'
import { todayIn } from '@/lib/domain/calendar'
import { boardBasis, judgeItems } from '@/lib/domain/portfolioBasis'

/** 추세 화살표·지연 추세 신호에 충분한 스냅샷 창 — 전량 로드는 성능 예산 밖. */
const SNAPSHOT_WINDOW_DAYS = 60

/**
 * 포트폴리오 입력 일괄 로드 — 프로젝트 N개를 병렬로 읽는다(/projects 홈과 같은 패턴).
 * 개별 프로젝트 실패는 그 행만 degraded(items null)로 격리한다 — 한 프로젝트 장애로
 * 전사 화면을 죽이지 않되, 실패를 '데이터 없음'으로 위장하지 않는다(3원칙).
 * 호출 전제: canViewPortfolio 통과(그 워크스페이스의 관리자) — 워크스페이스 관리자는 그 워크스페이스의 비공개 프로젝트까지 모두 읽으므로
 * listProjectsWithState 가 빠뜨리는 프로젝트가 없다.
 * 계획%·상태는 판정일(직전 근무일)로 다시 계산해 넘긴다 — 오늘로 재면 아침마다 오늘 하루치만큼 모두 뒤처져 보인다(설계 2026-12-25 §3).
 * SP3b D21 — 슬러그 워크스페이스로 한정한다(다른 워크스페이스 프로젝트는 리더·스냅샷·WBS 조회에도 들어가지 않는다).
 * realToday = 화면 tz 의 실제 오늘 — 여러 프로젝트를 걸치므로 화면(그 워크스페이스의 tz)이 정해 넘긴다(SP5 계획 D-22d).
 */
export async function getPortfolioInputs(workspaceId: string, realToday: string): Promise<{
  inputs: PortfolioProjectInput[]
  leadersDegraded: boolean
  listDegraded: boolean
  /** 진척 기록을 읽지 못했다 — 화면이 "견줄 기록이 없다"로 말하지 않게 한다 */
  snapshotsDegraded: boolean
}> {
  // 페이지의 redirect 는 UX 일 뿐 — 실제 방어선은 이 재검사다(getUsageDirectory 선례).
  if (!canViewPortfolio(await getActor(), workspaceId)) {
    throw new Error('portfolio: 워크스페이스 관리자 전용 조회입니다.')
  }
  const { projects: all, degraded: listDegraded } = await listProjectsWithState()
  const projects = all.filter(p => (p as { workspace_id?: string }).workspace_id === workspaceId)
  const ids = projects.map(p => p.id)

  // PM(리더) = 명단의 프로젝트 관리자(access_role='admin', 활성 행·활성 인물 — 권한 축과 같다) — IN 한 방(getProjectsCompletion 선례).
  // 이름은 people 이 정본이라 임베드로 읽고, 정렬은 DB collation 대신 가나다순(compareKoreanName)으로 한다.
  // 표시 전용이라 실패해도 throw 하지 않지만, '리더 없음'으로 위장하지 않도록 플래그로 신호한다.
  // 리더·스냅샷·프로젝트별 WBS 는 서로 기다릴 이유가 없다 — 셋을 동시에 띄워 한 번에 기다린다(2026-10-12 UAT PRF-01: 줄 세워 읽어
  // 프로젝트 2건에 3초가 걸렸다). 결과를 합치는 일은 셋이 모두 끝난 뒤에 한다.
  const sb = await createServerClient()
  let leadersDegraded = false
  const leadersByProject = new Map<string, string[]>()
  const loadLeaders = async () => {
    if (!ids.length) return
    const { data, error } = await sb
      .from('project_members')
      .select('project_id, people!inner(display_name, active)')
      .eq('access_role', 'admin')
      .eq('active', true)
      .eq('people.active', true)
      .in('project_id', ids)
    if (error) {
      console.error('[portfolio] 리더 조회 실패:', error.message)
      leadersDegraded = true
    }
    for (const r of data ?? []) {
      const name = personOf(r)?.display_name
      if (!name) continue
      const arr = leadersByProject.get(r.project_id as string) ?? []
      arr.push(name)
      leadersByProject.set(r.project_id as string, arr)
    }
    for (const arr of leadersByProject.values()) arr.sort(compareKoreanName)
  }

  // 진척 스냅샷(최근 60일) — 프로젝트 IN, 끝까지 읽는다(A2-1 리뷰 정확성 P2). 프로젝트당 하루 1행이 쌓이므로 17개 × 60일이면 한 응답(max_rows
  // 1000)을 넘는다 — 잘리면 최근 날짜가 빠진 채 추세 화살표가 조용히 낡은 시점으로 계산된다. 키는 PK (project_id, snap_date) 복합 키셋
  // (getComputedWbs 의 item_owners 와 같은 꼴 — 계획 P15). 실패·잘림·읽는 사이 변경은 로그만: 추세 화살표·지연 추세 신호가 비표기될 뿐
  // 합성되지 않는다(getSnapshots 의 '조용한 거짓 차트 금지' 관례와 같은 결). 일부만 읽은 행은 쓰지 않는다.
  const snapshotsByProject = new Map<string, SnapshotPoint[]>()
  let snapshotsDegraded = false
  const loadSnapshots = async () => {
    if (!ids.length) return
    type SnapRow = { project_id: string; snap_date: string; actual_pct: unknown; planned_pct: unknown }
    const since = addDaysCal(realToday, -SNAPSHOT_WINDOW_DAYS)
    try {
      const rows = await fetchAllByKeyset<SnapRow>('[portfolio] 스냅샷', (r) => `${r.project_id}|${r.snap_date}`, (after, limit) => {
        const q = sb.from('wbs_progress_snapshots')
          .select('project_id, snap_date, actual_pct, planned_pct', { count: 'exact' })
          .gte('snap_date', since)
          .in('project_id', ids)
        return (after ? q.or(`project_id.gt.${after.project_id},and(project_id.eq.${after.project_id},snap_date.gt.${after.snap_date})`) : q)
          .order('project_id').order('snap_date').limit(limit) as unknown as PromiseLike<PageResult<SnapRow>>
      })
      // 프로젝트 안에서는 snap_date 오름차순으로 온다(키셋 정렬 = project_id, snap_date) — 추세 계산이 기대하는 순서
      for (const r of rows) {
        const arr = snapshotsByProject.get(r.project_id) ?? []
        arr.push({ date: r.snap_date, actual: Number(r.actual_pct), planned: Number(r.planned_pct) })
        snapshotsByProject.set(r.project_id, arr)
      }
    } catch (e) {
      snapshotsDegraded = true
      console.error('[portfolio] 스냅샷 조회 실패(추세 화살표 비표기):', e instanceof Error ? e.message : e)
    }
  }

  // 팀과 WBS 를 함께 격리한다(SP4 A2 P19) — 팀 읽기가 try 밖이면 한 프로젝트의 실패로 전사 화면이 멈춘다. 팀은 getComputedWbs 안의
  // 팀 읽기와 같은 요청 캐시 키(projectTeams(pid) — 클라이언트 인자 없음)라 왕복이 늘지 않는다.
  // 판정일 계산(달력에서 근무일을 찾지 못하면 던진다)도 같은 격리 안에 둔다.
  const now = new Date()
  const loadWbs = (p: (typeof projects)[number]) =>
    Promise.all([projectTeams(p.id), getComputedWbs(p.id)])
      .then(([teams, wbs]) => {
        const baseDate = (p as { base_date?: string | null }).base_date ?? null
        const basis = boardBasis({ baseDate, realToday: todayIn(wbs.calendar.timezone, now), calendar: wbs.calendar })
        return { teams: activeCodes(teams), today: wbs.today, items: judgeItems(wbs.items, basis.judgeDay, wbs.calendar), basis, milestoneKeywords: portfolioMilestoneKeywords() }
      })
      .catch((e: unknown) => {
        console.error(`[portfolio] 프로젝트 로드 실패 — 행을 degraded 로 표시: ${p.name}(${p.id})`, e)
        return { teams: [] as string[], today: realToday, items: null, basis: null, milestoneKeywords: [] as readonly string[] }
      })
  const [loaded] = await Promise.all([Promise.all(projects.map(loadWbs)), loadLeaders(), loadSnapshots()])

  const inputs = projects.map((p, i): PortfolioProjectInput => {
    const row = p as typeof p & { base_date?: string | null; is_private?: boolean }
    return {
      projectId: p.id, name: p.name,
      isPrivate: row.is_private === true,
      startDate: p.start_date ?? null, endDate: p.end_date ?? null,
      baseDate: row.base_date ?? null,
      leaders: leadersByProject.get(p.id) ?? [],
      snapshots: snapshotsByProject.get(p.id) ?? [],
      realToday,
      ...loaded[i],
    }
  })

  return { inputs, leadersDegraded, listDegraded, snapshotsDegraded }
}

/** §9 #16 기본값 — 워크스페이스 화면은 프로젝트별 설정을 읽지 않는다(개정 §2.1). 모든 프로젝트를 제품 기본 키워드로 판정한다.
 *  대안(프로젝트별 키워드·표시 제거)을 고르면 이 함수 하나가 바뀐다. */
export function portfolioMilestoneKeywords(): readonly string[] { return DEFAULT_MILESTONE_KEYWORDS }
