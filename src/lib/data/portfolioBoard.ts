import { createServerClient } from '@/lib/supabase/server'
import { getPortfolioInputs } from '@/lib/data/portfolio'
import { fetchAllByKeyset, fetchInChunks, type PageResult } from '@/lib/data/paging'
import { personOf } from '@/lib/data/memberSelect'
import { effectiveModulesMany } from '@/lib/modules/effectiveMany'
import { buildPortfolio, type PortfolioModel, type PortfolioRow } from '@/lib/domain/portfolio'
import {
  buildRiskBoard, buildSince, TASKS_SHOWN,
  type IssueSourceState, type LinkedIssueRow, type NewIssueRow, type RiskBoard, type SinceBoard,
} from '@/lib/domain/portfolioActions'
import type { IssueStatus } from '@/lib/domain/issues'

/** 해결한 이슈를 위험 줄에 보이는 기간 — 이보다 오래전에 해결한 것은 같은 종류의 새 위험과 무관하다고 본다 */
const RESOLVED_SHOWN_DAYS = 14
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e))
type Db = Awaited<ReturnType<typeof createServerClient>>

export interface PortfolioBoard {
  model: PortfolioModel
  board: RiskBoard
  since: SinceBoard
  /** 모든 프로젝트의 판정일이 같을 때 그 날짜. 다르면(기준일 고정·달력 차이) null */
  judgeDay: string | null
  /** 등록된 이슈를 읽지 못한 프로젝트가 있다 */
  issuesFailed: boolean
  leadersDegraded: boolean
  listDegraded: boolean
}

/**
 * 아침 현황판 한 벌 — 화면과 AI 도우미가 같이 쓴다. 권한 재검사는 getPortfolioInputs 가 한다(그 전에는 아무것도 읽지 않는다).
 * 이슈·이름은 세션 클라이언트로 읽는다(RLS 가 한 번 더 거른다). 각 조회의 실패는 그 자리만 "확인할 수 없음"으로 둔다.
 */
export async function loadPortfolioBoard(workspaceId: string, realToday: string): Promise<PortfolioBoard> {
  const { inputs, leadersDegraded, listDegraded, snapshotsDegraded } = await getPortfolioInputs(workspaceId, realToday)
  const model = buildPortfolio(inputs)
  const sb = await createServerClient()

  const ids = model.rows.map((r) => r.projectId)
  const states = await issueStates(sb, workspaceId, ids)
  const on = ids.filter((id) => states.get(id) === 'on')
  const [linked, created] = await Promise.all([loadLinked(sb, on), loadCreated(sb, on, model.rows)])
  if (linked === null) for (const id of on) states.set(id, 'unknown')
  const stateOf = (id: string): IssueSourceState => states.get(id) ?? 'unknown'
  const unknown = ids.some((id) => stateOf(id) === 'unknown')

  const names = await loadNames(sb, [
    ...(linked ?? []).flatMap((i) => i.assigneeMemberIds),
    ...model.rows.flatMap((r) => r.lines.flatMap((l) => l.tasks.slice(0, TASKS_SHOWN).flatMap((t) => t.assigneeMemberId ?? []))),
  ])
  const judgeDays = new Set(model.rows.flatMap((r) => r.basis?.judgeDay ?? []))
  return {
    model,
    board: buildRiskBoard(model.rows, { stateOf, snapshotsFailed: snapshotsDegraded, linked: linked ?? [], names }),
    since: buildSince(model.rows, ids.some((id) => states.get(id) === 'unknown' && !on.includes(id)) ? null : created, snapshotsDegraded),
    judgeDay: judgeDays.size === 1 ? [...judgeDays][0] : null,
    issuesFailed: unknown, leadersDegraded, listDegraded,
  }
}

async function issueStates(sb: Db, workspaceId: string, ids: string[]): Promise<Map<string, IssueSourceState>> {
  if (!ids.length) return new Map()
  try {
    const { sets } = await effectiveModulesMany(workspaceId, ids, { client: sb })
    // 판정하지 못한 프로젝트는 sets 에 없다 — 꺼짐으로 읽지 않는다
    return new Map(ids.map((id) => { const set = sets.get(id); return [id, !set ? 'unknown' : set.has('issues') ? 'on' : 'off'] }))
  } catch (e) {
    console.error('[portfolio] 이슈 모듈 판정 실패 — 이슈 상태를 확인 불가로 둔다:', errMsg(e))
    return new Map(ids.map((id) => [id, 'unknown']))
  }
}

async function loadLinked(sb: Db, ids: string[]): Promise<LinkedIssueRow[] | null> {
  type Row = { id: string; project_id: string; risk_key: string; title_snapshot: string; created_at: string
    issues: { id: string; code: string; title: string; status: IssueStatus; due_date: string | null; issue_assignees: { member_id: string }[] } }
  const since = new Date(Date.now() - RESOLVED_SHOWN_DAYS * 86_400_000).toISOString()
  try {
    const rows = await fetchInChunks(ids, (chunk) => fetchAllByKeyset<Row>('[portfolio] 위험 이슈', (r) => r.id, (after, limit) => {
      const q = sb.from('issue_risk_links')
        .select('id, project_id, risk_key, title_snapshot, created_at, issues!inner(id, code, title, status, due_date, issue_assignees(member_id))', { count: 'exact' })
        .in('project_id', chunk).or(`status.neq.resolved,resolved_at.gte.${since}`, { referencedTable: 'issues' })
      return (after ? q.gt('id', after.id) : q).order('id').limit(limit) as unknown as PromiseLike<PageResult<Row>>
    }))
    return rows.map((r) => ({
      id: r.issues.id, projectId: r.project_id, riskKey: r.risk_key, titleAt: r.title_snapshot, code: r.issues.code, title: r.issues.title,
      status: r.issues.status, dueDate: r.issues.due_date, assigneeMemberIds: r.issues.issue_assignees.map((a) => a.member_id), linkedAt: r.created_at,
    }))
  } catch (e) {
    console.error('[portfolio] 등록된 이슈 조회 실패 — 이슈 상태를 확인 불가로 둔다:', errMsg(e))
    return null
  }
}

/** 가장 이른 "직전 근무일 0시" 뒤에 만든 이슈 — 프로젝트마다의 경계는 buildSince 가 다시 가른다 */
async function loadCreated(sb: Db, ids: string[], rows: readonly PortfolioRow[]): Promise<NewIssueRow[] | null> {
  const from = rows.flatMap((r) => (r.basis && ids.includes(r.projectId) ? [r.basis.sinceAt] : [])).sort()[0]
  if (from === undefined) return []
  type Row = { id: string; project_id: string; code: string; title: string; severity: string; status: IssueStatus; created_at: string }
  try {
    const got = await fetchInChunks(ids, (chunk) => fetchAllByKeyset<Row>('[portfolio] 새 이슈', (r) => r.id, (after, limit) => {
      const q = sb.from('issues').select('id, project_id, code, title, severity, status, created_at', { count: 'exact' }).in('project_id', chunk).gte('created_at', from)
      return (after ? q.gt('id', after.id) : q).order('id').limit(limit) as unknown as PromiseLike<PageResult<Row>>
    }))
    return got.map((r) => ({ id: r.id, projectId: r.project_id, code: r.code, title: r.title, severity: r.severity, status: r.status, createdAt: r.created_at }))
  } catch (e) {
    console.error('[portfolio] 새 이슈 조회 실패:', errMsg(e))
    return null
  }
}

/** 화면에 나오는 담당자의 이름만. 실패하면 빈 표 — 화면이 "이름 확인 불가"로 적는다 */
async function loadNames(sb: Db, memberIds: string[]): Promise<Map<string, string>> {
  try {
    const rows = await fetchInChunks([...new Set(memberIds)], async (chunk) => {
      const { data, error } = await sb.from('project_members').select('id, people!inner(display_name)').in('id', chunk)
      if (error) throw new Error(error.message)
      return data ?? []
    })
    return new Map(rows.flatMap((r) => { const name = personOf(r)?.display_name; return name ? [[r.id as string, name] as const] : [] }))
  } catch (e) {
    console.error('[portfolio] 담당자 이름 조회 실패:', errMsg(e))
    return new Map()
  }
}
