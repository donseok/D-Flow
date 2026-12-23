'use server'

import { HANDOFF_ORDER_COLUMNS, orderIgnoredByHandoff } from '@/lib/domain/agentWork'
import { officeEvidence, type OfficeEvidence } from '@/lib/domain/officeEvidence'
import { createServerClient } from '@/lib/supabase/server'
import { getActorForView, requireProjectMember } from '@/lib/authz'
import { serverTranslator } from '@/lib/i18n/server'
import { canViewAgents } from '@/lib/authz/agentsAccess'
import { isProjectMember } from '@/lib/domain/authz'
import { requireModule } from '@/lib/modules/gate'
import { getSeatmap, type SeatmapOptions } from '@/lib/data/agentSeatmap'
import { SEATMAP_SCOPES, type Seatmap, type SeatmapScope } from '@/lib/domain/seatmap'
import { weekTasks, type WeekReportRow, type WeekTask } from '@/lib/domain/officeWeek'
import { weekKeyOf, weekPeriodOf, zonedMidnightUtc } from '@/lib/domain/calendar'
import { addDaysIso } from '@/lib/domain/dates'
import { getProjectConfig } from '@/lib/settings/projectConfig'
import { requireCalendar } from '@/lib/calendar/load'
import { myMemberIds } from '@/lib/agent/assignee'
import { isValidIsoDate, UUID_RE } from '@/lib/domain/validate'

/**
 * 좌석표 재조회(30초 폴링). 페이지와 같은 게이트를 다시 검사한다 — 액션은 URL 로도 불릴 수 있다.
 * projectId 가 있으면 프로젝트 스튜디오(/p/[id]/agents/office): 형식 검증 → 멤버 검증 → 그 층 하나만(멤버면 그 워크스페이스에 역할이 있다).
 * 없으면 전체 좌석표(/w/[slug]/agents): 인자 workspaceId 에 역할(canViewAgents) → 그 워크스페이스 층만(D21·D26).
 */
export async function refreshSeatmap(scope: SeatmapScope = 'mine', projectId?: string, workspaceId?: string): Promise<{ ok: true; seatmap: Seatmap } | { ok: false; error: string }> {
  const t = await serverTranslator()
  const actor = await getActorForView()
  if (!actor) return { ok: false, error: t('common.err.denied') }
  if (!SEATMAP_SCOPES.includes(scope)) return { ok: false, error: t('srv.agentSeatmap.scopeValueNotValid') } // 액션 인자는 클라이언트 입력이다
  const opts: SeatmapOptions = {}
  if (projectId !== undefined) {
    if (typeof projectId !== 'string' || !UUID_RE.test(projectId)) return { ok: false, error: t('srv.agentSeatmap.projectValueNotValid') }
    if (!isProjectMember(actor, projectId)) return { ok: false, error: t('common.err.denied') }
    opts.projectId = projectId
  } else {
    // 전체 좌석표 — 인자 워크스페이스(D26). 소속·역할이 없으면 존재를 드러내지 않고 같은 문구. 플랫폼 관리자는 canViewAgents 가 어떤
    // 값이든 통과시켜 형식 밖 값이 설정 조회(22P02)까지 가 로그에 실리므로 형식을 먼저 본다(U2a-4 리뷰 T5). 그 밖의 사람은 소속 맵 조회에서 끝난다
    if (typeof workspaceId !== 'string' || (actor.isSuperuser && !UUID_RE.test(workspaceId)) || !canViewAgents(actor, workspaceId)) {
      return { ok: false, error: t('common.err.denied') }
    }
    opts.workspaceId = workspaceId
  }
  // 프로젝트 층이면 그 프로젝트, 전체 좌석표면 인자 워크스페이스. 층 행은 getSeatmap 이 다시 거른다(seatmapFloorIds).
  // 권한 판정(가드)을 지난 뒤에 둔다 — 남의 프로젝트·워크스페이스·형식이 틀린 id 는 설정을 읽기 전에 기존 문구로 끝난다
  const mod = opts.projectId ? await requireModule({ projectId: opts.projectId }, 'agents') : await requireModule({ workspaceId: opts.workspaceId! }, 'agents')
  if (!mod.ok) return { ok: false, error: mod.error }
  try {
    return { ok: true, seatmap: await getSeatmap(actor, Date.now(), scope, { ...opts, t: await serverTranslator() }) }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    console.error('[seatmap] 재조회 실패:', msg)
    return { ok: false, error: t('srv.agentSeatmap.couldNotReloadSeatMap') }
  }
}

export type JournalEntry = {
  id: string
  created_at: string
  kind: 'progress' | 'completion'
  percent: number
  summary: string
  artifacts: OfficeEvidence
}

/** 같은 WBS 항목에도 이전 주문이 있다. 좌석이 가리킨 주문의 실제 보고만 읽는다. */
export async function getOfficeJournal(projectId: string, orderId: string): Promise<
  { ok: true; entries: JournalEntry[]; hasMore: boolean } | { ok: false; error: string }
> {
  const t = await serverTranslator()
  if (typeof projectId !== 'string' || !UUID_RE.test(projectId)) return { ok: false, error: t('err.invalidRequest') }
  const g = await requireProjectMember(projectId)
  if (!g.ok) return { ok: false, error: g.error }
  const mod = await requireModule({ projectId }, 'agents')
  if (!mod.ok) return { ok: false, error: mod.error }
  if (typeof orderId !== 'string' || !UUID_RE.test(orderId)) return { ok: false, error: t('err.invalidRequest') }

  const sb = await createServerClient()
  const order = await sb.from('agent_work_orders').select('id')
    .eq('project_id', projectId).eq('id', orderId).maybeSingle()
  if (order.error) {
    console.error('[getOfficeJournal] 주문 확인 실패:', order.error.message)
    return { ok: false, error: t('agents.journal.failed') }
  }
  if (!order.data) return { ok: false, error: t('common.err.denied') }

  const limit = 20
  const reports = await sb.from('agent_work_reports').select('id, created_at, kind, percent, summary, evidence, links')
    .eq('work_order_id', orderId)
    .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(limit + 1)
  if (reports.error) {
    console.error('[getOfficeJournal] 보고 조회 실패:', reports.error.message)
    return { ok: false, error: t('agents.journal.failed') }
  }
  const entries = reports.data.slice(0, limit).map(({ evidence, links, ...row }) => ({
    ...row, artifacts: officeEvidence(evidence, links),
  }))
  return { ok: true, entries, hasMore: reports.data.length > limit }
}

export type OfficeHandoffCard = {
  ref: string
  itemId: string
  code: string
  name: string
  orderId: string
  reportId: string
  reportedAt: string
  summary: string
  artifacts: OfficeEvidence
}

/**
 * 후속 작업의 선행 인수인계 카드 조회(3B) — 같은 프로젝트의 중복 제거된 depends 만 대상.
 * 최신 주문이 approved 이고 검토 승인(review_action='approve')된 완료 보고 요약만 반환해
 * 재발행·재작업·취소·타 프로젝트 자료 혼입을 막는다.
 */
export async function getOfficeHandoffs(projectId: string, orderId: string): Promise<
  { ok: true; items: OfficeHandoffCard[]; totalDepends: number } | { ok: false; error: string }
> {
  const t = await serverTranslator()
  if (typeof projectId !== 'string' || !UUID_RE.test(projectId)) return { ok: false, error: t('err.invalidRequest') }
  const g = await requireProjectMember(projectId)
  if (!g.ok) return { ok: false, error: g.error }
  const mod = await requireModule({ projectId }, 'agents')
  if (!mod.ok) return { ok: false, error: mod.error }
  if (typeof orderId !== 'string' || !UUID_RE.test(orderId)) return { ok: false, error: t('err.invalidRequest') }

  const sb = await createServerClient()
  const order = await sb.from('agent_work_orders').select('id, wbs_item_id')
    .eq('project_id', projectId).eq('id', orderId).maybeSingle()
  if (order.error) {
    console.error('[getOfficeHandoffs] 주문 확인 실패:', order.error.message)
    return { ok: false, error: t('agents.handoff.failed') }
  }
  if (!order.data) return { ok: false, error: t('common.err.denied') }
  if (!order.data.wbs_item_id) return { ok: true, items: [], totalDepends: 0 }

  const item = await sb.from('wbs_items').select('depends')
    .eq('project_id', projectId).eq('id', order.data.wbs_item_id).maybeSingle()
  if (item.error) {
    console.error('[getOfficeHandoffs] 선행 참조 조회 실패:', item.error.message)
    return { ok: false, error: t('agents.handoff.failed') }
  }
  const refs = [...new Set(((item.data?.depends as string[] | null) ?? []).map(s => s.trim()).filter(Boolean))]
  if (!refs.length) return { ok: true, items: [], totalDepends: 0 }

  const preds = await sb.from('wbs_items').select('id, code, name, external_ref, stage, actual_pct')
    .eq('project_id', projectId).in('external_ref', refs)
  if (preds.error) {
    console.error('[getOfficeHandoffs] 선행 항목 조회 실패:', preds.error.message)
    return { ok: false, error: t('agents.handoff.failed') }
  }
  const predRows = (preds.data ?? []) as Array<{
    id: string; code: string; name: string; external_ref: string; stage: string | null; actual_pct: number | string | null
  }>
  if (!predRows.length) return { ok: true, items: [], totalDepends: refs.length }

  const predByRef = new Map(predRows.map(p => [p.external_ref, p]))
  const predOrders = await sb.from('agent_work_orders').select(HANDOFF_ORDER_COLUMNS)
    .eq('project_id', projectId).in('wbs_item_id', predRows.map(p => p.id))
    .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1, { referencedTable: 'agent_work_reports' })
  if (predOrders.error) {
    console.error('[getOfficeHandoffs] 선행 주문 조회 실패:', predOrders.error.message)
    return { ok: false, error: t('agents.handoff.failed') }
  }
  // 항목별 최신 주문 1건만 보고 approved 인 경우만 허용(재발행·재작업·취소는 과거 카드를 쓰지 않는다).
  // 끝난 작업에 남은 착수 대기·취소 주문 가운데 아무도 손대지 않은 것만 지나친다 — 결과를 바꾼 적이 없다(PC 가 받는 인수인계와 같은 규칙).
  const predById = new Map(predRows.map(p => [p.id, p]))
  const latestOrderByItem = new Map<string, { id: string; status: string }>()
  for (const row of (predOrders.data ?? []) as Array<{
    id: string; wbs_item_id: string | null; status: string; last_heartbeat_at: string | null; agent_work_reports: Array<{ id: string }> | null
  }>) {
    if (!row.wbs_item_id || latestOrderByItem.has(row.wbs_item_id)) continue
    if (orderIgnoredByHandoff(row, predById.get(row.wbs_item_id))) continue
    latestOrderByItem.set(row.wbs_item_id, { id: row.id, status: row.status })
  }
  const approvedOrderIds = [...latestOrderByItem.values()].filter(o => o.status === 'approved').map(o => o.id)
  if (!approvedOrderIds.length) return { ok: true, items: [], totalDepends: refs.length }

  const reports = await sb.from('agent_work_reports')
    .select('id, work_order_id, created_at, summary, evidence, links, review_action')
    .in('work_order_id', approvedOrderIds).eq('kind', 'completion')
    .order('created_at', { ascending: false }).order('id', { ascending: false })
  if (reports.error) {
    console.error('[getOfficeHandoffs] 선행 완료 보고 조회 실패:', reports.error.message)
    return { ok: false, error: t('agents.handoff.failed') }
  }
  const latestReportByOrder = new Map<string, {
    id: string; created_at: string; summary: string; evidence: unknown; links: unknown; review_action: string | null
  }>()
  for (const r of (reports.data ?? []) as Array<{
    id: string; work_order_id: string; created_at: string; summary: string; evidence: unknown; links: unknown; review_action: string | null
  }>) {
    if (!latestReportByOrder.has(r.work_order_id)) latestReportByOrder.set(r.work_order_id, r)
  }

  const items: OfficeHandoffCard[] = []
  for (const ref of refs) {
    const pred = predByRef.get(ref)
    if (!pred) continue
    const latestOrder = latestOrderByItem.get(pred.id)
    if (!latestOrder || latestOrder.status !== 'approved') continue
    const rep = latestReportByOrder.get(latestOrder.id)
    if (!rep || rep.review_action !== 'approve' || !rep.summary?.trim()) continue
    items.push({
      ref, itemId: pred.id, code: pred.code, name: pred.name,
      orderId: latestOrder.id, reportId: rep.id, reportedAt: rep.created_at,
      summary: rep.summary.trim(), artifacts: officeEvidence(rep.evidence, rep.links),
    })
  }
  return { ok: true, items, totalDepends: refs.length }
}

/** 기존 시트를 읽거나 쓰지 않는다. 프로젝트의 주차 규칙으로 에이전트 보고만 읽어 초안 재료를 반환한다. */
export async function getOfficeWeek(projectId: string, date: string, scope: SeatmapScope): Promise<
  { ok: true; start: string; end: string; tasks: WeekTask[]; truncated: boolean } | { ok: false; error: string }
> {
  const t = await serverTranslator()
  if (typeof projectId !== 'string' || !UUID_RE.test(projectId)) return { ok: false, error: t('err.invalidRequest') }
  const g = await requireProjectMember(projectId)
  if (!g.ok) return { ok: false, error: g.error }
  const mod = await requireModule({ projectId }, 'agents')
  if (!mod.ok) return { ok: false, error: mod.error }
  if (typeof date !== 'string' || !isValidIsoDate(date) || !SEATMAP_SCOPES.includes(scope)) return { ok: false, error: t('err.invalidRequest') }
  try {
    const cal = requireCalendar(await getProjectConfig(projectId))
    const { start, endExclusive } = weekPeriodOf(cal.weekStart, weekKeyOf(cal.weekStart, date))
    const sb = await createServerClient()
    const userId = g.actor.userId
    const mine = scope === 'mine' ? { userId, memberIds: new Set(await myMemberIds(sb, { projectId, userId })) } : undefined
    const limit = 500
    const { data, error } = await sb.from('agent_work_reports')
      .select('summary, kind, percent, review_action, agent_work_orders!inner(status, claimed_by_user_id, wbs_items!inner(id, code, name, assignee_member_id))')
      .eq('agent_work_orders.project_id', projectId).eq('agent_work_orders.wbs_items.project_id', projectId)
      .neq('agent_work_orders.status', 'cancelled')
      .gte('created_at', zonedMidnightUtc(start, cal.timezone).toISOString())
      .lt('created_at', zonedMidnightUtc(endExclusive, cal.timezone).toISOString())
      .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(limit + 1)
    if (error) throw error
    return {
      ok: true, start, end: addDaysIso(endExclusive, -1), truncated: data.length > limit,
      tasks: weekTasks(data.slice(0, limit) as unknown as WeekReportRow[], mine),
    }
  } catch (e) {
    console.error('[getOfficeWeek] 주간 업무 보고 조회 실패', e)
    return { ok: false, error: t('agents.week.fail') }
  }
}
