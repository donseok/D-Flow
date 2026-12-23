// 좌석표 조회 — 서버 전용(service_role). 프로젝트 필터는 항상 seatmapProjectIds 로 건다.
// 실패는 throw 한다(에러 3원칙: 조회 실패를 데이터 없음으로 위장하지 않는다).
// 단 agents 모듈 판정 실패(설정 조회·손상)는 그 프로젝트의 층을 뺀다 — 로그는 [requireModule](스펙 §3 modules.* fail-closed, P13).
import { loadManualUnmet } from '@/lib/data/manualUnmet'
import { fetchInChunks, IN_CHUNK } from '@/lib/data/paging'
import { loadPredecessorGates, loadStageLabelsMap } from '@/lib/agent/predecessorGate'
import type { Translate } from '@/lib/i18n/translate'
import { loadQueueApprovals } from '@/lib/agent/approvalState'
import { createAdminClient } from '@/lib/supabase/admin'
import { personOf } from '@/lib/data/memberSelect'
import type { AdminClient } from '@/lib/minutes/externalApi'
import { isProjectAdmin, type Actor } from '@/lib/domain/authz'
import { seatmapProjectIds } from '@/lib/authz/agentsAccess'
import { projectsWithModule } from '@/lib/modules/gate'
import { WATCHER_TTL_MS } from '@/lib/domain/seatState'
import {
  assembleSeatmap, type ItemRow, type MemberRow, type OrderRow, type PredecessorRow, type ProjectRow, type ReportRow, type ReviewRow, type Seatmap, type SeatmapRows, type SeatmapScope, type SeatmapViewer, type WatcherRow,
} from '@/lib/domain/seatmap'

/** DONE(approved) 은 최근 7일 것만 층에 접어 둔다. */
export const DONE_WINDOW_MS = 7 * 24 * 3600_000
/** 보고 말풍선 재료의 창 — 하루 넘은 보고는 말풍선으로 띄울 일이 없다. */
const REPORT_WINDOW_MS = 24 * 3600_000
/** 보고 말풍선 재료의 상한 — 최신순으로 이만큼만 읽는다. */
const REPORT_LIMIT = 500
/** 최신순 — 시각은 값으로 견준다(문자열로 견주면 소수 초 자릿수가 다른 값의 순서가 뒤집힌다). 같은 시각은 받은 순서를 지킨다. */
const newestFirst = (a: ReportRow, b: ReportRow) => Date.parse(b.created_at) - Date.parse(a.created_at)

const ORDER_COLS = 'id, project_id, wbs_item_id, status, claimed_by, claimed_by_user_id, claimed_at, created_at, updated_at, last_heartbeat_at, heartbeat_phase, heartbeat_agent, heartbeat_note, heartbeat_model, resume_requested_at, resume_requested_host'
const ITEM_COLS = 'id, project_id, code, name, parent_id, actual_pct, stage, assignee_member_id, tags, depends, model'

function must<T>(what: string, r: { data: T | null; error: { message: string } | null }): T {
  if (r.error) throw new Error(`[seatmap] ${what} 조회 실패: ${r.error.message}`)
  return (r.data ?? []) as T
}

/** 조상 사슬을 뿌리까지 올라가며 모은다(최대 12단 — 순환·이상 데이터 방어).
 *  구역 라벨은 부모 1단만 쓰지만 서브트리 관리자 판정은 strict 조상 전체를 봐야 한다(스튜디오 v7 결재). */
async function fetchAncestors(admin: AdminClient, seedIds: string[]): Promise<ItemRow[]> {
  const out = new Map<string, ItemRow>()
  let frontier = seedIds
  for (let depth = 0; depth < 12 && frontier.length > 0; depth++) {
    const rows = await fetchInChunks(frontier, ids => admin.from('wbs_items').select(ITEM_COLS).in('id', ids).then(r => must<ItemRow[]>('조상 항목', r)))
    for (const r of rows) out.set(r.id, r)
    frontier = [...new Set(rows.map(r => r.parent_id).filter((x): x is string => x !== null && !out.has(x)))]
  }
  return [...out.values()]
}

/** projectIds — 층 프로젝트 목록(seatmapFloorIds → 모듈 거르기). 늘 목록이다 — 전 워크스페이스(null) 갈래는 없다(D21, 컨트롤러 W9).
 *  주문 조회에만 걸면 나머지는 주문의 프로젝트로 따라 좁혀진다 */
export async function fetchSeatmapRows(admin: AdminClient, projectIds: readonly string[], nowMs: number): Promise<SeatmapRows> {
  const empty: SeatmapRows = { orders: [], items: [], parents: [], reviews: [], watchers: [], projects: [], members: [], predecessors: [] }
  if (projectIds.length === 0) return empty

  const doneSince = new Date(nowMs - DONE_WINDOW_MS).toISOString()
  const q = admin.from('agent_work_orders').select(ORDER_COLS)
    .or(`status.in.(ready,claimed,reported),and(status.eq.approved,updated_at.gte.${doneSince})`)
    .in('project_id', [...projectIds])
  const orders = must<OrderRow[]>('주문', await q.order('created_at', { ascending: false }).limit(2000))
  if (orders.length === 0) return empty

  const itemIds = [...new Set(orders.map(o => o.wbs_item_id).filter((x): x is string => !!x))]
  const orderIds = orders.map(o => o.id)
  const projIds = [...new Set(orders.map(o => o.project_id))]

  // 층 프로젝트 행은 항목과 함께 먼저 읽는다 — 감시자를 그 워크스페이스로 좁히려면 workspace_id 가 필요하다.
  // 항목·주문 id 목록은 나눠 싣는다(fetchInChunks) — 층에 주문이 수백 건이면 한 주소에 다 실은 조회를 게이트웨이가 거부해 좌석표 전체가 오류가 된다.
  const [items, floorProjects] = await Promise.all([
    fetchInChunks(itemIds, ids => admin.from('wbs_items').select(ITEM_COLS).in('id', ids).then(r => must<ItemRow[]>('항목', r))),
    admin.from('projects').select('id, name, workspace_id').in('id', projIds)
      .then(r => must<Array<ProjectRow & { workspace_id: string }>>('프로젝트', r)),
  ])
  const projects: ProjectRow[] = floorProjects.map(p => ({ id: p.id, name: p.name }))
  // 감시자는 층 프로젝트들의 워크스페이스로 좁힌다 — 프로젝트 없는(project_id null) 감시자는 워크스페이스 단위라,
  // 필터가 없으면 다른 워크스페이스의 팀장이 모든 층에 떠 보인다(SP2 §4.2). 워크스페이스를 모르면 조회하지 않는다.
  const floorWorkspaceIds = [...new Set(floorProjects.map(p => p.workspace_id))]
  const parentIds = [...new Set(items.map(i => i.parent_id).filter((x): x is string => !!x))]
  // 보고 말풍선 — 점유·보고 중 주문의 최근 하루치만. 말풍선은 주문마다 마지막 한 줄이면 된다.
  const liveIds = orders.filter(o => o.status === 'claimed' || o.status === 'reported').map(o => o.id)
  const [parents, reviews, watchers, members, reports] = await Promise.all([
    parentIds.length ? fetchAncestors(admin, parentIds) : Promise.resolve([] as ItemRow[]),
    fetchInChunks(orderIds, ids => admin.from('agent_work_reports').select('id, work_order_id, review_action, review_note, summary, created_at')
      .in('work_order_id', ids).eq('kind', 'completion').then(r => must<ReviewRow[]>('완료 보고', r))),
    floorWorkspaceIds.length
      ? admin.from('agent_watchers').select('id, user_id, project_id, agent, host, slots, busy, until_label, last_seen_at')
        .in('workspace_id', floorWorkspaceIds)
        .gte('last_seen_at', new Date(nowMs - WATCHER_TTL_MS).toISOString()).then(r => must<WatcherRow[]>('감시자', r))
      : Promise.resolve([] as WatcherRow[]),
    // 로스터는 담당자 이름·PAT 계정 매칭 재료(착수 대기 사유 §2). 층 프로젝트 범위로만.
    admin.from('project_members').select('id, project_id, people!inner(display_name, user_id)').in('project_id', projIds)
      .then(r => must<Array<Record<string, unknown>>>('로스터', r).map(toSeatMember)),
    // 묶음마다 최신순 500건까지 온다 — 합친 뒤 다시 최신순으로 세워 500건만 남긴다(한 번에 읽던 때와 같은 상한)
    fetchInChunks(liveIds, ids => admin.from('agent_work_reports').select('work_order_id, kind, summary, created_at')
      .in('work_order_id', ids).gte('created_at', new Date(nowMs - REPORT_WINDOW_MS).toISOString())
      .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(REPORT_LIMIT).then(r => must<ReportRow[]>('최근 보고', r)))
      .then(rows => (liveIds.length > IN_CHUNK ? rows.sort(newestFirst).slice(0, REPORT_LIMIT) : rows)),
  ])
  // 선행 항목 — ready 주문 항목의 depends 만 모아 프로젝트 안 external_ref 로 1회, 그 id 의 approved 주문 1회. ref 가 없으면 0회.
  // 승인 주문은 위 주문 조회(7일 창)에 없을 수 있어 따로 본다 — 오래전 승인된 선행을 미충족으로 말하면 화면이 거짓말한다.
  const readyItemIds = new Set(orders.filter(o => o.status === 'ready').map(o => o.wbs_item_id))
  const refs = [...new Set(items.filter(i => readyItemIds.has(i.id)).flatMap(i => i.depends ?? []))]
  let predecessors: PredecessorRow[] = []
  if (refs.length) {
    const found = await fetchInChunks(refs, part => admin.from('wbs_items').select('id, project_id, external_ref, code, name, stage, actual_pct, dev_workflow')
      .in('project_id', projIds).in('external_ref', part).then(r => must<Array<Omit<PredecessorRow, 'order_approved'>>>('선행 항목', r)))
    const approved = await fetchInChunks(found.map(p => p.id), ids => admin.from('agent_work_orders').select('wbs_item_id')
      .in('wbs_item_id', ids).eq('status', 'approved').then(r => must<Array<{ wbs_item_id: string }>>('선행 승인 주문', r)))
    const ok = new Set(approved.map(a => a.wbs_item_id))
    predecessors = found.map(p => ({ ...p, order_approved: ok.has(p.id) }))
  }
  // 선행 기준(SP5b D21) — 선행 대기를 판정할 ready 좌석이 있는 프로젝트만. 판독 실패는 throw(좌석표 오류 — 위장 금지)
  const gateProjects = [...new Set(orders.filter(o => o.status === 'ready').map(o => o.project_id))]
  // 화면에서 그은 선(계약 v2.8)은 depends 가 없는 항목에도 걸리므로, ready 좌석이 있으면 기준을 읽는다 — claim 게이트와 같은 기준으로 말하게
  const [gates, stageLabels] = gateProjects.length
    ? await Promise.all([loadPredecessorGates(admin, gateProjects), loadStageLabelsMap(admin, gateProjects)]).then(([g, l]) => [Object.fromEntries(g), Object.fromEntries(l)] as const)
    : [{}, {}] as const
  // 화면 선의 미충족 선행 — ready 주문 항목만. 판독 실패는 throw(좌석표 오류 — 위장 금지)
  const manualUnmet = await loadManualUnmet(admin, { itemIds: [...readyItemIds].filter((x): x is string => !!x), gates })
  // 결재 대기 항목의 대기 승인 단계(SP5b S20) — 좌석의 승인 버튼이 서버 판정과 같게. 판독 실패는 로그 + 현행 셈(loadQueueApprovals 의 계약)
  const reportedByProject = new Map<string, string[]>()
  for (const o of orders) if (o.status === 'reported' && o.wbs_item_id) reportedByProject.set(o.project_id, [...(reportedByProject.get(o.project_id) ?? []), o.wbs_item_id])
  const stepApprovals = Object.fromEntries((await Promise.all([...reportedByProject].map(([pid, ids]) => loadQueueApprovals(admin, pid, ids))))
    .flatMap((m) => [...m]))
  return { orders, items, parents, reviews, watchers, projects, members, predecessors, manualUnmet, reports, gates, stageLabels, stepApprovals }
}

/** 명단 행(people 임베드) → 층 조립기가 쓰는 평평한 행. 이름·계정은 people 이 정본이다. */
function toSeatMember(r: Record<string, unknown>): MemberRow {
  const pe = personOf(r)
  return { id: r.id as string, project_id: r.project_id as string, user_id: pe?.user_id ?? null, name: pe?.display_name ?? '' }
}

/**
 * 내 로스터 행 id — 층 프로젝트(늘 목록 — 전체 갈래 없음)의 활성 명단 행 중 people.user_id 가 나이고 인물이 활성인 행.
 * scope=assigned(src/lib/agent/assignee.ts myMemberIds)와 같은 축 — 결재 어포던스가 서버 가드와 어긋나지 않게. 실패는 throw.
 */
export async function fetchMyMemberIds(
  admin: AdminClient, who: { userId: string }, projectIds: readonly string[],
): Promise<string[]> {
  if (projectIds.length === 0) return []
  const q = admin.from('project_members').select('id, people!inner(user_id, active)')
    .eq('people.user_id', who.userId).eq('active', true).eq('people.active', true)
    .in('project_id', [...projectIds])
  return must<Array<{ id: string }>>('로스터', await q).map(m => m.id)
}

/** t — 착수 대기 사유·주의 띠 사유의 사전 조회 함수(페이지·좌석표 액션이 넘긴다). 없으면 koTranslate */
export interface SeatmapOptions { projectId?: string; workspaceId?: string; t?: Translate }

/**
 * 층 목록 — 그 워크스페이스의 접근 가능 프로젝트(seatmapProjectIds). projectId 가 있으면 그 프로젝트의 워크스페이스 범위와 교집합.
 * 워크스페이스도 프로젝트도 없으면 [] — 전 워크스페이스로 넓히지 않는다(fail-closed, D21).
 * 범위 밖이면 [] 라 조회가 일어나지 않는다. 페이지 게이트를 통과했어도 여기서 다시 좁힌다(fail-closed).
 */
export function seatmapFloorIds(actor: Actor, opts: SeatmapOptions): string[] {
  const wid = opts.projectId ? actor.projectWorkspace.get(opts.projectId) : opts.workspaceId
  if (!wid) return []
  const ids = seatmapProjectIds(actor, wid)
  if (opts.projectId === undefined) return ids
  return ids.includes(opts.projectId) ? [opts.projectId] : []
}

export async function getSeatmap(actor: Actor, nowMs = Date.now(), scope: SeatmapScope = 'mine', opts: SeatmapOptions = {}): Promise<Seatmap> {
  const admin = createAdminClient()
  // agents 모듈이 꺼진 프로젝트의 층은 싣지 않는다(스펙 §4.2 — 목록형 응답은 행을 뺀다). 층 목록이 있으면 조회 전에 좁힌다.
  const floor = seatmapFloorIds(actor, opts)
  const projectIds = await projectsWithModule(floor, 'agents', { client: admin })
  const rows = await fetchSeatmapRows(admin, projectIds, nowMs)
  // 결재 어포던스 재료는 범위와 무관하게 싣는다 — 전체 보기에서도 버튼 노출은 서버 가드와 같은 축이어야 한다.
  // 로스터 조회가 던지면 그대로 올린다(조회 실패를 권한 없음으로 위장하지 않는다).
  const memberIds = new Set(await fetchMyMemberIds(admin, { userId: actor.userId }, projectIds))
  const viewer: SeatmapViewer = {
    userId: actor.userId,
    memberIds,
    adminProjectIds: new Set(rows.projects.filter(p => isProjectAdmin(actor, p.id)).map(p => p.id)),
  }
  if (scope === 'all') return assembleSeatmap(rows, nowMs, { viewer, t: opts.t })
  return assembleSeatmap(rows, nowMs, { mine: { userId: actor.userId, memberIds }, viewer, t: opts.t })
}

export interface ProjectOffice { projectName: string | null; seatmap: Seatmap }

/** 프로젝트 스튜디오 — 이름 + 이 프로젝트 층 하나. 프로젝트가 없으면 projectName null(페이지가 notFound 로 보낸다). */
export async function getProjectOffice(actor: Actor, projectId: string, nowMs = Date.now(), scope: SeatmapScope = 'mine', t?: Translate): Promise<ProjectOffice> {
  const admin = createAdminClient()
  const [project, seatmap] = await Promise.all([
    admin.from('projects').select('id, name').eq('id', projectId).maybeSingle().then(r => {
      if (r.error) throw new Error(`[seatmap] 프로젝트 조회 실패: ${r.error.message}`)
      return r.data as { id: string; name: string } | null
    }),
    getSeatmap(actor, nowMs, scope, { projectId, t }),
  ])
  return { projectName: project?.name ?? null, seatmap }
}
