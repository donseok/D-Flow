// 에이전트 허브 조회 — 서버 전용(service_role). 1차 4건 병렬 + 2차(감시자·살아 있는 주문의 완료 보고) 병렬.
// 실패는 throw 한다(에러 3원칙: 조회 실패를 데이터 없음으로 위장하지 않는다).
import { loadQueueApprovals } from '@/lib/agent/approvalState'
import type { Translate } from '@/lib/i18n/translate'
import { loadManualUnmet } from '@/lib/data/manualUnmet'
import { loadPredecessorGate, loadStageLabelsMap } from '@/lib/agent/predecessorGate'
import { adminFor } from '@/lib/supabase/adminFor'
import type { AdminClient } from '@/lib/minutes/externalApi'
import { WATCHER_TTL_MS } from '@/lib/domain/seatState'
import type { OrderRow, WatcherRow } from '@/lib/domain/seatmap'
import { DONE_WINDOW_MS } from '@/lib/data/agentSeatmap'
import { personOf } from '@/lib/data/memberSelect'
import { requireModule } from '@/lib/modules/gate'
import { fetchAllByKeyset, fetchInChunks, type PageResult } from '@/lib/data/paging'
import {
  assembleAgentHub, type AgentHub, type AgentHubRows, type HubItemRow, type HubMemberRow, type HubReportRow,
} from '@/lib/domain/agentHub'

export const HUB_ITEM_COLS = 'id, project_id, parent_id, code, name, sort_order, milestone, dev_workflow, tags, assignee_member_id, agent_prompt, actual_pct, stage, external_ref, depends'
const ORDER_COLS = 'id, project_id, wbs_item_id, status, claimed_by, claimed_by_user_id, claimed_at, created_at, updated_at, last_heartbeat_at, heartbeat_phase, heartbeat_agent, heartbeat_note'
const REPORT_COLS = 'id, work_order_id, percent, summary, links, evidence, agent, review_action, review_note, created_at'
const WATCHER_COLS = 'id, user_id, project_id, agent, host, slots, busy, until_label, last_seen_at'

function must<T>(what: string, r: { data: T | null; error: { message: string } | null }): T {
  if (r.error) throw new Error(`[agent-hub] ${what} 조회 실패: ${r.error.message}`)
  return (r.data ?? []) as T
}

/** 명단 행(people 임베드) → 허브 조립기가 쓰는 평평한 행. 이름·계정은 people 이 정본이고, active 는 명단 행·인물 모두 활성일 때만. */
function toHubMember(r: Record<string, unknown>): HubMemberRow {
  const pe = personOf(r)
  return { id: r.id as string, name: pe?.display_name ?? '', user_id: pe?.user_id ?? null, active: r.active === true && pe?.active === true }
}

export async function fetchAgentHubRows(admin: AdminClient, projectId: string, nowMs: number): Promise<AgentHubRows> {
  const doneSince = new Date(nowMs - DONE_WINDOW_MS).toISOString()
  const [items, orders, members, projects, agentsOn] = await Promise.all([
    // 항목은 끝까지 읽는다 — 한 번에 읽으면 응답 상한(1,000행)에서 조용히 잘려, 큰 프로젝트의 위임 표에서 행이 빠진다
    fetchAllByKeyset<HubItemRow>('[agent-hub] 항목', r => r.id, (after, limit) => {
      const q = admin.from('wbs_items').select(HUB_ITEM_COLS, { count: 'exact' }).eq('project_id', projectId)
      return (after ? q.gt('id', after.id) : q).order('id').limit(limit) as unknown as PromiseLike<PageResult<HubItemRow>>
    }),
    admin.from('agent_work_orders').select(ORDER_COLS).eq('project_id', projectId)
      .or(`status.in.(ready,claimed,reported),and(status.eq.approved,updated_at.gte.${doneSince})`)
      .order('created_at', { ascending: false }).limit(2000).then(r => must<OrderRow[]>('주문', r)),
    // 비활성 행도 싣는다 — 담당자 이름 표시는 계속돼야 한다. '나' 판정은 myMemberIdsOf 가 active 로 거른다.
    admin.from('project_members').select('id, active, people!inner(display_name, user_id, active)').eq('project_id', projectId)
      .then(r => must<Array<Record<string, unknown>>>('로스터', r).map(toHubMember)),
    admin.from('projects').select('id, name, workspace_id').eq('id', projectId)
      .then(r => must<Array<{ id: string; name: string; workspace_id: string }>>('프로젝트', r)),
    // 상태바의 사용 여부 = agents 모듈(유일한 원천, SP7) — 허브 페이지·액션은 이미 agents 관문으로 닫혔다. 판정 실패는 꺼짐(fail-closed)
    requireModule({ projectId }, 'agents', { client: admin }).then((r) => r.ok),
  ])
  const agentProject = { enabled: agentsOn }
  const project = projects[0] ?? null
  // 감시자는 이 프로젝트의 워크스페이스로 좁힌다 — 프로젝트 없는(project_id null) 감시자는 워크스페이스 단위라,
  // 필터가 없으면 다른 워크스페이스의 팀장이 이 허브에 떠 있는 것으로 보인다(SP2 §4.2). 워크스페이스를 알려면
  // 프로젝트 행이 필요해 2차로 간다. 프로젝트가 없으면 전역으로 넓히지 않고 조회하지 않는다.
  // 완료 보고는 주문 id 로만 거를 수 있어 2차로 간다(PostgREST 에 project_id 조인이 없다). 살아 있는 주문이 없으면 생략.
  // 주문 id 는 나눠 싣는다(fetchInChunks) — 살아 있는 주문이 수백 건이면 한 주소에 다 실은 조회를 게이트웨이가 거부해 위임 표 전체가 오류가 된다.
  const liveIds = orders.filter(o => o.status === 'ready' || o.status === 'claimed' || o.status === 'reported').map(o => o.id)
  const [watchers, reports] = await Promise.all([
    project
      ? admin.from('agent_watchers').select(WATCHER_COLS).eq('workspace_id', project.workspace_id)
        .gte('last_seen_at', new Date(nowMs - WATCHER_TTL_MS).toISOString()).then(r => must<WatcherRow[]>('감시자', r))
      : Promise.resolve([] as WatcherRow[]),
    fetchInChunks(liveIds, ids => admin.from('agent_work_reports').select(REPORT_COLS).in('work_order_id', ids).eq('kind', 'completion')
      .then(r => must<HubReportRow[]>('완료 보고', r))),
  ])
  // 선행 승인 여부 — 위임 항목의 depends 가 가리키는 항목 id 로 approved 주문을 1회(주문 조회는 7일 창이라 오래전 승인이 빠진다). 선행이 없으면 생략.
  const refs = new Set(items.filter(i => (i.tags ?? []).includes('agent')).flatMap(i => i.depends ?? []))
  const predIds = items.filter(i => i.external_ref !== null && refs.has(i.external_ref)).map(i => i.id)
  const approvedItemIds = (await fetchInChunks(predIds, ids => admin.from('agent_work_orders').select('wbs_item_id').in('wbs_item_id', ids).eq('status', 'approved')
    .then(r => must<Array<{ wbs_item_id: string }>>('선행 승인 주문', r)))).map(r => r.wbs_item_id)
  // 선행 기준(SP5b D21) — 착수 대기 사유가 claim 게이트와 같은 기준으로 말하게. 판독 실패는 throw(허브 오류 — 위장 금지)
  const [gate, labelsMap] = await Promise.all([loadPredecessorGate(admin, projectId), loadStageLabelsMap(admin, [projectId])])
  // 화면에서 그은 선의 미충족 선행(계약 v2.8) — 위임된 항목만. claim 게이트가 이 선도 막으므로 사유가 같은 말을 해야 한다. 판독 실패는 throw
  const manualUnmet = await loadManualUnmet(admin, {
    itemIds: items.filter(i => (i.tags ?? []).includes('agent')).map(i => i.id), gates: { [projectId]: gate },
  })
  // 결재 대기(reported) 항목의 대기 승인 단계(SP5b W1·S20) — 카드의 "n/m · 라벨"·expectedStep 과 승인 가능 셈 재료. 큐가 비면 읽지 않는다.
  // 판독 실패는 로그 + 빈 맵(단계 표시 없이 현행 셈 — 승인은 서버가 다시 판정한다)
  const reportedItemIds = [...new Set(orders.filter(o => o.status === 'reported' && o.wbs_item_id !== null).map(o => o.wbs_item_id as string))]
  const queueApprovals = Object.fromEntries(await loadQueueApprovals(admin, projectId, reportedItemIds))
  return { project: project && { id: project.id, name: project.name }, agentProject, items, orders, reports, watchers, members, approvedItemIds, gate, manualUnmet, queueApprovals, stageLabels: labelsMap.get(projectId) }
}

/** t — 착수 대기 사유의 사전 조회 함수(페이지·허브 액션이 넘긴다). 없으면 koTranslate */
export async function getAgentHub(projectId: string, viewer: { userId: string; isAdmin: boolean }, nowMs = Date.now(), t?: Translate): Promise<AgentHub> {
  // 호출부(페이지·허브 액션)가 requireProjectMember(projectId) 를 통과한 뒤다 — 조회는 전부 이 projectId 로 좁힌다.
  const { admin } = adminFor({ projectId })
  const rows = await fetchAgentHubRows(admin, projectId, nowMs)
  return assembleAgentHub(rows, nowMs, { userId: viewer.userId, isAdmin: viewer.isAdmin }, t)
}
