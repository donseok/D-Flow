'use server'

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
  if (order.error) return { ok: false, error: t('agents.journal.failed') }
  if (!order.data) return { ok: false, error: t('common.err.denied') }

  const limit = 20
  const reports = await sb.from('agent_work_reports').select('id, created_at, kind, percent, summary, evidence, links')
    .eq('work_order_id', orderId)
    .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(limit + 1)
  if (reports.error) return { ok: false, error: t('agents.journal.failed') }
  const entries = reports.data.slice(0, limit).map(({ evidence, links, ...row }) => ({
    ...row, artifacts: officeEvidence(evidence, links),
  }))
  return { ok: true, entries, hasMore: reports.data.length > limit }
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
