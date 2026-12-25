import 'server-only'
import { createServerClient } from '@/lib/supabase/server'
import { getActor, requireProjectMember } from '@/lib/authz'
import { createSupabaseAccessScopeResolver } from '@/lib/authz/accessScope'
import { canViewUsage } from '@/lib/authz/usageAccess'
import { getHiddenProjectIds } from '@/lib/authz/visibility'
import { moduleSetFor } from '@/lib/modules/gate'
import { createDefaultChatToolRegistry } from '@/lib/ai/chat/default-registry'
import { gateChatTools } from '@/lib/ai/chat/tool-modules'
import type { ToolExecutionContext } from '@/lib/ai/tools/types'
import { hasEmbeddings } from '@/lib/ai/provider'
import { embedTexts } from '@/lib/ai/embeddings'
import { passesSimilarity } from '@/lib/ai/similarity'
import { extractSearchKeywords } from '@/lib/ai/intent'
import { healMissingMinuteEmbeddings } from '@/lib/ai/minutes-ingest'
import { ilikeOrPattern } from '@/lib/domain/minutes'
import { todayIn, DEFAULT_TIMEZONE } from '@/lib/domain/calendar'
import { addDaysIso } from '@/lib/domain/dates'
import { viewTimezone } from '@/lib/calendar/viewZone'
import {
  getMyWork,
  getPortalSummary,
  getProjectRows,
  getRecentDocuments,
  getReviewRows,
  getUpcomingMeetings,
  getWorkspaceAnnouncements,
} from '@/lib/data/portal'
import { loadPortfolioBoard } from '@/lib/data/portfolioBoard'
import { riskActionText } from '@/lib/screen-ops/snapshots'
import { getIssues, getMinuteLinkedIssues } from '@/lib/data/issues'
import { getMinuteLinkedWbsItems } from '@/lib/data/wbsLinks'
import { getAgentHub } from '@/lib/data/agentHub'
import { getMenuRanking, getUsageSummary } from '@/lib/data/usage'
import { MINUTES_PERMALINK_BASE } from '@/lib/minutes/permalink'
import { wsHref } from '@/lib/workspace/paths'
import { workspaceRefById } from '@/lib/workspace/resolve'
import { projectTeams, visibleTeams } from '@/lib/teams/source'
import { teamViewOfScope, isProjectAdmin } from '@/lib/domain/authz'
import type { MyWorkKind } from '@/lib/portal/myWork'

export const PORTAL_ACTIONS = [
  'overview',
  'projects',
  'portfolio',
  'my_work',
  'dashboard',
  'wbs',
  'issues',
  'kanban',
  'weekly',
  'meetings',
  'minutes_search',
  'minute_detail',
  'wiki',
  'announcements',
  'attendance',
  'members',
  'agents',
  'usage',
  'settings',
] as const

export type PortalAction = (typeof PORTAL_ACTIONS)[number]

export interface PortalQueryInput {
  userId: string
  workspaceId: string | null
  projectId: string | null
  action: PortalAction
  params: Record<string, unknown>
}

export interface PortalQueryResponse {
  ok: boolean
  action: PortalAction
  data?: unknown
  error?: string
}

const MINUTE_BODY_CAP = 6_000
const ISSUE_BODY_CAP = 1_200

function str(v: unknown, max = 200): string | undefined {
  if (typeof v !== 'string') return undefined
  const s = v.trim()
  return s ? s.slice(0, max) : undefined
}

function num(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === 'number' ? v : Number(v)
  if (!Number.isFinite(n)) return fallback
  return Math.max(min, Math.min(max, Math.floor(n)))
}

function bool(v: unknown): boolean | undefined {
  return typeof v === 'boolean' ? v : undefined
}

async function resolveWorkspaceId(
  sb: Awaited<ReturnType<typeof createServerClient>>,
  inputWorkspaceId: string | null,
  projectId: string | null,
  allowedWorkspaceIds: readonly string[],
): Promise<string | null> {
  if (inputWorkspaceId) return inputWorkspaceId
  if (projectId) {
    const { data } = await sb.from('projects').select('workspace_id').eq('id', projectId).maybeSingle()
    const wid = (data as { workspace_id?: string } | null)?.workspace_id ?? null
    if (wid) return wid
  }
  return allowedWorkspaceIds.length === 1 ? allowedWorkspaceIds[0] : null
}

function pickProjectId(
  params: Record<string, unknown>,
  fallbackProjectId: string | null,
  allowedProjectIds: readonly string[],
): { ok: true; projectId: string | null } | { ok: false; error: string } {
  const reqPid = str(params.projectId, 64) ?? fallbackProjectId
  if (!reqPid) return { ok: true, projectId: null }
  if (!allowedProjectIds.includes(reqPid)) {
    return { ok: false, error: '요청한 프로젝트에 접근할 수 없습니다.' }
  }
  return { ok: true, projectId: reqPid }
}

/**
 * 포털 전체 19개 도메인의 읽기 전용 통합 조회기.
 * 모든 경로가 세션 RLS(createServerClient), 비공개 프로젝트 숨김(getHiddenProjectIds),
 * 그리고 도메인별 모듈 관문(moduleSetFor)을 fail-closed 로 통과한다.
 */
export async function executePortalQuery(input: PortalQueryInput): Promise<PortalQueryResponse> {
  const sb = await createServerClient()
  const [actor, scopeRes] = await Promise.all([
    getActor(),
    createSupabaseAccessScopeResolver(sb).resolve(input.userId),
  ])
  if (!actor || !scopeRes.ok) {
    return { ok: false, action: input.action, error: '권한 정보를 확인하지 못했습니다.' }
  }

  const { allowedProjectIds, workspaceIds, isSuperuser, capabilities } = scopeRes.scope
  const workspaceId = await resolveWorkspaceId(sb, input.workspaceId, input.projectId, workspaceIds)
  const picked = pickProjectId(input.params, input.projectId, allowedProjectIds)
  if (!picked.ok) return { ok: false, action: input.action, error: picked.error }
  const projectId = picked.projectId

  const now = new Date()
  const tzRes = workspaceId ? await viewTimezone(workspaceId) : null
  const timezone = tzRes?.ok ? tzRes.timeZone : DEFAULT_TIMEZONE
  const today = todayIn(timezone, now)

  const runRegistryTool = async (
    toolName: string,
    args: Record<string, unknown>,
    targetProjectId: string | null,
  ): Promise<PortalQueryResponse> => {
    const baseRegistry = createDefaultChatToolRegistry(sb)
    const gated = await gateChatTools(baseRegistry, {
      projectId: targetProjectId,
      allowedProjectIds,
      workspaceIds,
      capabilities,
    })
    const tool = gated.registry.get(toolName)
    if (!tool) {
      return { ok: false, action: input.action, error: `이 범위에서는 ${input.action} 모듈이 꺼져 있거나 권한이 없습니다.` }
    }
    const ctx: ToolExecutionContext = {
      userId: input.userId,
      capabilities: gated.capabilities,
      allowedProjectIds,
      workspaceIds,
      isSuperuser,
      pageContext: null,
      now: now.toISOString(),
      timezone,
    }
    const out = await tool.execute(args, ctx)
    if (!out.ok) {
      return { ok: false, action: input.action, error: out.error.message }
    }
    return { ok: true, action: input.action, data: out.result }
  }

  switch (input.action) {
    case 'overview': {
      if (!workspaceId) return { ok: false, action: 'overview', error: '워크스페이스 범위를 확인할 수 없습니다.' }
      const [summary, projects, recentDocs, mods] = await Promise.all([
        getPortalSummary(workspaceId, actor, { client: sb, now }),
        getProjectRows(workspaceId, actor, { client: sb, now, limit: 30 }),
        getRecentDocuments(workspaceId, actor, { client: sb, now, limit: 8 }),
        moduleSetFor({ workspaceId }),
      ])
      return {
        ok: true,
        action: 'overview',
        data: {
          today,
          timezone,
          workspaceId,
          enabledModules: [...mods],
          summary,
          projects: projects.ok
            ? projects.rows.map(p => ({
                id: p.id,
                name: p.name,
                status: p.status,
                progressPct: p.progress && p.progress.total > 0 ? Math.round((p.progress.done / p.progress.total) * 100) : null,
                doneTasks: p.progress?.done ?? null,
                totalTasks: p.progress?.total ?? null,
                delayedCount: p.overdueOpen ?? null,
                startDate: p.startDate,
                endDate: p.endDate,
                favorite: p.isFavorite,
                href: `/p/${p.id}/dashboard`,
              }))
            : [],
          recentDocuments: recentDocs.ok ? recentDocs.rows : [],
        },
      }
    }

    case 'projects': {
      if (!workspaceId) return { ok: false, action: 'projects', error: '워크스페이스 범위를 확인할 수 없습니다.' }
      const q = str(input.params.query ?? input.params.q, 100)
      const ongoingOnly = bool(input.params.ongoingOnly)
      const favoritesOnly = bool(input.params.favoritesOnly)
      const limit = num(input.params.limit, 1, 50, 30)
      const res = await getProjectRows(workspaceId, actor, { client: sb, now, q, ongoingOnly, favoritesOnly, limit })
      if (!res.ok) return { ok: false, action: 'projects', error: res.error }
      return {
        ok: true,
        action: 'projects',
        data: {
          total: res.rows.length,
          counts: res.counts ?? null,
          projects: res.rows.map(p => ({
            id: p.id,
            name: p.name,
            status: p.status,
            statusReason: p.statusReason,
            progressPct: p.progress && p.progress.total > 0 ? Math.round((p.progress.done / p.progress.total) * 100) : null,
            doneTasks: p.progress?.done ?? null,
            totalTasks: p.progress?.total ?? null,
            delayedCount: p.overdueOpen ?? null,
            nextDue: p.nextDue,
            startDate: p.startDate,
            endDate: p.endDate,
            favorite: p.isFavorite,
            href: `/p/${p.id}/dashboard`,
          })),
        },
      }
    }

    case 'portfolio': {
      if (!workspaceId) return { ok: false, action: 'portfolio', error: '워크스페이스 범위를 확인할 수 없습니다.' }
      const mods = await moduleSetFor({ workspaceId })
      if (!mods.has('portfolio')) {
        return { ok: false, action: 'portfolio', error: '포트폴리오 모듈이 꺼져 있습니다.' }
      }
      const { model, board, since, judgeDay } = await loadPortfolioBoard(workspaceId, today)
      return {
        ok: true,
        action: 'portfolio',
        data: {
          today,
          judgedThrough: judgeDay,
          totals: model.totals,
          risks: board.groups.flatMap(g => g.lines.map(l => ({ project: g.projectName, projectId: g.projectId, severity: l.severity, title: l.title, detail: l.detail, newlyOverdue: l.fresh, action: riskActionText(l) }))).slice(0, 60),
          // 집계에 실패한 프로젝트는 아래 목록에 없다 — 빈 목록을 '없음'으로 답하지 않게 이름을 준다
          failedProjects: board.failed,
          pinnedBaseDateProjects: since.pinned,
          sinceLastWorkday: {
            from: since.day,
            newlyOverdueTasks: since.overdue.slice(0, 20).map(o => ({ project: o.projectName, code: o.task.code, name: o.task.name, due: o.task.plannedEnd, actualPct: o.task.actualPct })),
            newIssues: since.issues === null ? '확인할 수 없음' : since.issues.slice(0, 20).map(i => ({ project: i.projectName, code: i.code, title: i.title, severity: i.severity })),
            progress: since.changes === null ? '확인할 수 없음' : since.changes.slice(0, 40).map(c => ({ project: c.projectName, ...c.change })),
          },
          projects: model.rows.map(r => ({
            projectId: r.projectId,
            name: r.name,
            lifecycle: r.lifecycle,
            actualPct: r.exec?.progress.actual ?? null,
            plannedPct: r.exec?.progress.planned ?? null,
            variance: r.exec?.progress.variance ?? null,
            signal: r.exec?.overall.signal ?? null,
            spi: r.spi,
            riskCount: r.riskCount,
            riskWorst: r.riskWorst,
            overdueTasks: r.counts?.overdue ?? null,
            behindTasks: r.counts?.behind ?? null,
            dueSoonTasks: r.counts?.dueSoon ?? null,
            leaders: r.leaders,
            startDate: r.startDate,
            endDate: r.endDate,
            href: `/p/${r.projectId}/dashboard`,
          })),
          milestones: model.milestones.slice(0, 40),
        },
      }
    }

    case 'my_work': {
      if (!workspaceId) return { ok: false, action: 'my_work', error: '워크스페이스 범위를 확인할 수 없습니다.' }
      const rawKinds = Array.isArray(input.params.kinds) ? input.params.kinds : null
      const allowedKinds: MyWorkKind[] = ['wbs', 'issue', 'approval', 'meeting']
      const kinds = rawKinds
        ? rawKinds.filter((k): k is MyWorkKind => typeof k === 'string' && allowedKinds.includes(k as MyWorkKind))
        : undefined
      const dueToday = bool(input.params.dueToday)
      const overdueOnly = bool(input.params.overdueOnly)
      const limit = num(input.params.limit, 1, 50, 25)
      const [work, reviews, summary] = await Promise.all([
        getMyWork(workspaceId, actor, { client: sb, now, kinds: kinds?.length ? kinds : undefined, dueToday, overdueOnly, limit }),
        getReviewRows(workspaceId, actor, { client: sb, now, limit: 20 }),
        getPortalSummary(workspaceId, actor, { client: sb, now }),
      ])
      if (!work.ok) return { ok: false, action: 'my_work', error: work.error }
      return {
        ok: true,
        action: 'my_work',
        data: {
          today,
          summary,
          items: work.rows,
          failedKinds: work.failedKinds,
          reviews: reviews.ok ? reviews.rows : [],
        },
      }
    }

    case 'dashboard': {
      if (!projectId) return { ok: false, action: 'dashboard', error: '조회할 프로젝트(projectId)를 지정하세요.' }
      const dash = await runRegistryTool('get_project_dashboard', { projectId }, projectId)
      if (!dash.ok) return dash
      const mods = await moduleSetFor({ projectId })
      let issueSummary: Record<string, number> | null = null
      if (mods.has('issues')) {
        const list = await getIssues(projectId)
        issueSummary = {
          total: list.length,
          open: list.filter(i => i.status === 'open').length,
          inProgress: list.filter(i => i.status === 'in_progress').length,
          done: list.filter(i => i.status === 'resolved').length,
          highSeverityOpen: list.filter(i => (i.status === 'open' || i.status === 'in_progress') && (i.severity === 'critical' || i.severity === 'high')).length,
        }
      }
      return { ok: true, action: 'dashboard', data: { ...(dash.data as object), issueSummary } }
    }

    case 'wbs': {
      if (!projectId) return { ok: false, action: 'wbs', error: '조회할 프로젝트(projectId)를 지정하세요.' }
      const mode = str(input.params.mode, 30) ?? 'find'
      const itemId = str(input.params.itemId, 64)
      if (mode === 'detail' && itemId) {
        return runRegistryTool('get_wbs_item_detail', { projectId, itemId }, projectId)
      }
      if (mode === 'leaves') {
        // 고른 작업(itemId 또는 query)의 모든 최하위 작업 — 화면의 접힌 줄과 무관하게 서버 스냅샷 전체
        const leavesQuery = str(input.params.query, 200)
        return runRegistryTool('list_wbs_leaves', {
          projectId, ...(itemId ? { itemId } : {}), ...(leavesQuery ? { query: leavesQuery } : {}),
        }, projectId)
      }
      if (mode === 'dependencies') {
        return runRegistryTool('get_wbs_dependencies', { projectId, ...(itemId ? { itemId } : {}) }, projectId)
      }
      if (mode === 'changelog') {
        return runRegistryTool('get_wbs_change_log', { projectId, ...(itemId ? { itemId } : {}), limit: num(input.params.limit, 1, 50, 20) }, projectId)
      }
      if (mode === 'attachments') {
        return runRegistryTool('list_wbs_attachments', { projectId, ...(itemId ? { itemId } : {}) }, projectId)
      }
      return runRegistryTool('find_wbs_items', {
        projectId,
        ...(str(input.params.query, 200) ? { query: str(input.params.query, 200) } : {}),
        ...(str(input.params.team, 30) ? { team: str(input.params.team, 30) } : {}),
        ...(str(input.params.status, 30) ? { status: str(input.params.status, 30) } : {}),
        ...(bool(input.params.delayedOnly) !== undefined ? { delayedOnly: bool(input.params.delayedOnly) } : {}),
        ...(bool(input.params.milestonesOnly) !== undefined ? { milestonesOnly: bool(input.params.milestonesOnly) } : {}),
        ...(str(input.params.from, 10) ? { from: str(input.params.from, 10) } : {}),
        ...(str(input.params.to, 10) ? { to: str(input.params.to, 10) } : {}),
        limit: num(input.params.limit, 1, 50, 30),
      }, projectId)
    }

    case 'issues': {
      if (!projectId) return { ok: false, action: 'issues', error: '이슈를 조회할 프로젝트(projectId)를 지정하세요.' }
      const mods = await moduleSetFor({ projectId })
      if (!mods.has('issues')) {
        return { ok: false, action: 'issues', error: '이 프로젝트는 이슈 모듈이 꺼져 있습니다.' }
      }
      const issueId = str(input.params.issueId, 64)
      const list = await getIssues(projectId)

      if (issueId) {
        const found = list.find(i => i.id === issueId || i.code?.toLowerCase() === issueId.toLowerCase() || String(i.issueNo) === issueId)
        if (!found) return { ok: true, action: 'issues', data: { found: false } }
        const { data: updates } = await sb
          .from('issue_updates')
          .select('id, body, author_name, created_at')
          .eq('issue_id', found.id)
          .order('created_at', { ascending: false })
          .limit(15)
        return {
          ok: true,
          action: 'issues',
          data: {
            found: true,
            issue: {
              id: found.id,
              code: found.code,
              issueNo: found.issueNo,
              title: found.title,
              body: (found.body ?? '').slice(0, ISSUE_BODY_CAP),
              status: found.status,
              statusCode: found.statusCode,
              severity: found.severity,
              dueDate: found.dueDate,
              startDate: found.startDate,
              ownerDepartment: found.ownerDepartment,
              relatedSystems: found.relatedSystems,
              resolutionNote: found.resolutionNote,
              createdByName: found.createdByName,
              createdAt: found.createdAt,
              minuteSources: found.minuteSources,
              href: `/p/${projectId}/issues`,
            },
            updates: updates ?? [],
          },
        }
      }

      const status = str(input.params.status, 30)
      const severity = str(input.params.severity, 30)
      const query = str(input.params.query, 100)?.toLowerCase()
      const overdueOnly = bool(input.params.overdueOnly)
      const limit = num(input.params.limit, 1, 50, 30)

      const filtered = list.filter(i => {
        if (status && status !== 'all') {
          if (status === 'active') {
            if (i.status === 'resolved') return false
          } else if (i.status !== status && i.statusCode !== status) {
            return false
          }
        }
        if (severity && severity !== 'all' && i.severity !== severity) return false
        if (overdueOnly) {
          if (!i.dueDate || i.dueDate >= today || i.status === 'resolved') return false
        }
        if (query) {
          const hay = `${i.code ?? ''} ${i.title} ${i.body ?? ''} ${i.ownerDepartment ?? ''} ${i.createdByName ?? ''}`.toLowerCase()
          if (!hay.includes(query)) return false
        }
        return true
      })

      const counts = {
        total: list.length,
        open: list.filter(i => i.status === 'open').length,
        inProgress: list.filter(i => i.status === 'in_progress').length,
        resolved: list.filter(i => i.status === 'resolved').length,
        onHold: list.filter(i => i.status === 'on_hold').length,
        overdue: list.filter(i => i.dueDate && i.dueDate < today && i.status !== 'resolved').length,
      }

      return {
        ok: true,
        action: 'issues',
        data: {
          today,
          counts,
          matched: filtered.length,
          truncated: filtered.length > limit,
          issues: filtered.slice(0, limit).map(i => ({
            id: i.id,
            code: i.code,
            issueNo: i.issueNo,
            title: i.title,
            status: i.status,
            severity: i.severity,
            dueDate: i.dueDate,
            ownerDepartment: i.ownerDepartment,
            createdByName: i.createdByName,
            attachmentCount: i.attachmentCount ?? 0,
            href: `/p/${projectId}/issues`,
          })),
        },
      }
    }

    case 'kanban': {
      if (!projectId) return { ok: false, action: 'kanban', error: '칸반을 조회할 프로젝트(projectId)를 지정하세요.' }
      return runRegistryTool('get_kanban_view', {
        projectId,
        ...(str(input.params.team, 30) ? { team: str(input.params.team, 30) } : {}),
        limit: num(input.params.limit, 1, 50, 30),
      }, projectId)
    }

    case 'weekly': {
      if (!projectId) return { ok: false, action: 'weekly', error: '주간보고를 조회할 프로젝트(projectId)를 지정하세요.' }
      const baseWeek = str(input.params.baseWeek, 10)
      const compareWeek = str(input.params.compareWeek, 10)
      if (baseWeek && compareWeek) {
        return runRegistryTool('compare_weekly_sheets', { projectId, baseWeek, compareWeek }, projectId)
      }
      return runRegistryTool('get_weekly_sheet', {
        projectId,
        ...(str(input.params.weekStart, 10) ? { weekStart: str(input.params.weekStart, 10) } : {}),
        ...(str(input.params.team, 30) ? { team: str(input.params.team, 30) } : {}),
      }, projectId)
    }

    case 'meetings': {
      const meetingId = str(input.params.meetingId, 64)
      if (meetingId && projectId) {
        return runRegistryTool('get_meeting_detail', { projectId, meetingId }, projectId)
      }
      if (input.params.mineOnly === true || !projectId) {
        if (!workspaceId) return { ok: false, action: 'meetings', error: '워크스페이스 범위를 확인할 수 없습니다.' }
        const mods = await moduleSetFor({ workspaceId })
        if (!mods.has('meetings')) return { ok: false, action: 'meetings', error: '회의 모듈이 꺼져 있습니다.' }
        const days = num(input.params.days, 1, 60, 14)
        const limit = num(input.params.limit, 1, 40, 20)
        const res = await getUpcomingMeetings(workspaceId, actor, {
          client: sb,
          now,
          days,
          todayOnly: bool(input.params.todayOnly),
          limit,
        })
        if (!res.ok) return { ok: false, action: 'meetings', error: res.error }
        return { ok: true, action: 'meetings', data: { today, meetings: res.rows, partial: res.partial } }
      }
      return runRegistryTool('list_meetings', {
        projectId,
        ...(str(input.params.from, 10) ? { from: str(input.params.from, 10) } : {}),
        ...(str(input.params.to, 10) ? { to: str(input.params.to, 10) } : {}),
        limit: num(input.params.limit, 1, 40, 20),
      }, projectId)
    }

    case 'minutes_search': {
      if (!workspaceId) return { ok: false, action: 'minutes_search', error: '워크스페이스 범위를 확인할 수 없습니다.' }
      const mods = await moduleSetFor({ workspaceId })
      if (!mods.has('minutes')) {
        return { ok: false, action: 'minutes_search', error: '이 워크스페이스는 회의록 모듈이 꺼져 있습니다.' }
      }
      const query = str(input.params.query ?? input.params.q, 300)
      const team = str(input.params.team, 30) ?? null
      const from = str(input.params.from, 10) ?? null
      const to = str(input.params.to, 10) ?? null
      const filterProjectId = str(input.params.projectId, 64) ?? null
      const limit = num(input.params.limit, 1, 20, 10)

      const hidden = await getHiddenProjectIds()
      const visible = (pid: unknown) => pid == null || (typeof pid === 'string' && !hidden.has(pid))
      if (filterProjectId && hidden.has(filterProjectId)) {
        return { ok: true, action: 'minutes_search', data: { query: query ?? '', matches: [], keywordMatches: [] } }
      }

      // 1) 하이브리드 벡터 검색 (임베딩 키가 설정돼 있고 질의어가 있는 경우)
      const wsRef = await workspaceRefById(workspaceId).catch(() => null)
      const minuteBase = wsRef?.ok ? wsHref(wsRef.ws.slug, 'minutes') : MINUTES_PERMALINK_BASE
      const vectorMatches: {
        minuteId: string
        title: string
        minuteDate: string
        teamCode: string
        excerpt: string
        similarity: number
        href: string
      }[] = []
      if (query && hasEmbeddings()) {
        await healMissingMinuteEmbeddings()
        const vecs = await embedTexts([query], 'RETRIEVAL_QUERY')
        if (vecs?.[0]?.length) {
          const { data, error } = await sb.rpc('match_minute_documents', {
            query_embedding: vecs[0],
            match_count: 24,
            p_workspace_id: workspaceId,
            p_exclude_project_ids: [...hidden],
            p_team: team,
            p_date_from: from,
            p_date_to: to,
            p_folder_ids: null,
          })
          if (!error && Array.isArray(data)) {
            const passed = (data as Record<string, unknown>[])
              .filter(m => passesSimilarity(Number(m.similarity ?? 0)))
            if (passed.length) {
              const ids = [...new Set(passed.map(m => String(m.minute_id)))]
              const own = await sb.from('minutes').select('id, project_id').in('id', ids).eq('workspace_id', workspaceId).is('archived_at', null)
              const keep = new Set(
                own.error
                  ? []
                  : ((own.data ?? []) as { id: string; project_id: string | null }[])
                      .filter(r => visible(r.project_id) && (!filterProjectId || r.project_id === filterProjectId))
                      .map(r => r.id),
              )
              for (const m of passed) {
                const mid = String(m.minute_id)
                if (!keep.has(mid)) continue
                vectorMatches.push({
                  minuteId: mid,
                  title: String(m.title ?? ''),
                  minuteDate: String(m.minute_date ?? ''),
                  teamCode: String(m.team_code ?? ''),
                  excerpt: String(m.content ?? '').slice(0, 600),
                  similarity: Number(Number(m.similarity ?? 0).toFixed(3)),
                  href: `${minuteBase}/${mid}`,
                })
                if (vectorMatches.length >= limit) break
              }
            }
          }
        }
      }

      // 2) 키워드 정확 일치 또는 최근 회의록 목록
      let qBuilder = sb
        .from('minutes')
        .select('id, minute_date, team_code, title, project_id, updated_at')
        .eq('workspace_id', workspaceId)
        .is('archived_at', null)
        .order('minute_date', { ascending: false })
        .limit(limit * 2)
      if (team) qBuilder = qBuilder.eq('team_code', team)
      if (from) qBuilder = qBuilder.gte('minute_date', from)
      if (to) qBuilder = qBuilder.lte('minute_date', to)
      if (filterProjectId) qBuilder = qBuilder.eq('project_id', filterProjectId)
      if (query) {
        const keywords = extractSearchKeywords(query)
        const term = keywords[0] ?? query
        const pat = ilikeOrPattern(term)
        qBuilder = qBuilder.or(`title.ilike.${pat},body_md.ilike.${pat}`)
      }
      const { data: kwData } = await qBuilder
      const keywordMatches = ((kwData ?? []) as {
        id: string
        minute_date: string
        team_code: string | null
        title: string
        project_id: string | null
        updated_at: string | null
      }[])
        .filter(r => visible(r.project_id))
        .slice(0, limit)
        .map(r => ({
          minuteId: r.id,
          title: r.title,
          minuteDate: r.minute_date,
          teamCode: r.team_code ?? '',
          projectId: r.project_id,
          updatedAt: r.updated_at,
          href: `${minuteBase}/${r.id}`,
        }))

      return {
        ok: true,
        action: 'minutes_search',
        data: {
          query: query ?? '',
          vectorMatches,
          keywordMatches,
        },
      }
    }

    case 'minute_detail': {
      const minuteId = str(input.params.minuteId, 64)
      if (!minuteId) return { ok: false, action: 'minute_detail', error: '조회할 회의록 ID(minuteId)를 지정하세요.' }
      const { data: row, error } = await sb
        .from('minutes')
        .select('id, workspace_id, project_id, minute_date, team_code, title, body_md, updated_at')
        .eq('id', minuteId)
        .is('archived_at', null)
        .maybeSingle()
      if (error || !row) return { ok: true, action: 'minute_detail', data: { found: false } }
      const m = row as {
        id: string
        workspace_id: string
        project_id: string | null
        minute_date: string
        team_code: string | null
        title: string
        body_md: string
        updated_at: string | null
      }
      if (workspaceId && m.workspace_id !== workspaceId) {
        return { ok: true, action: 'minute_detail', data: { found: false } }
      }
      const hidden = await getHiddenProjectIds()
      if (m.project_id && hidden.has(m.project_id)) {
        return { ok: true, action: 'minute_detail', data: { found: false } }
      }
      const mods = await moduleSetFor({ workspaceId: m.workspace_id })
      if (!mods.has('minutes')) {
        return { ok: false, action: 'minute_detail', error: '이 워크스페이스는 회의록 모듈이 꺼져 있습니다.' }
      }
      const [insightsRes, filesRes, linkedIssues, linkedWbs] = await Promise.all([
        sb.from('minute_insights').select('kind, label, block_index').eq('minute_id', minuteId).order('block_index').limit(25),
        sb.from('minute_files').select('file_name, size, mime, created_at').eq('minute_id', minuteId).order('created_at', { ascending: false }).limit(20),
        getMinuteLinkedIssues(minuteId),
        getMinuteLinkedWbsItems(minuteId),
      ])
      const bodyMd = m.body_md ?? ''
      const wsRef = await workspaceRefById(m.workspace_id).catch(() => null)
      const minuteBase = wsRef?.ok ? wsHref(wsRef.ws.slug, 'minutes') : MINUTES_PERMALINK_BASE
      return {
        ok: true,
        action: 'minute_detail',
        data: {
          found: true,
          minute: {
            id: m.id,
            title: m.title,
            minuteDate: m.minute_date,
            teamCode: m.team_code ?? '',
            projectId: m.project_id,
            updatedAt: m.updated_at,
            href: `${minuteBase}/${m.id}`,
            bodyMd: bodyMd.slice(0, MINUTE_BODY_CAP),
            bodyTruncated: bodyMd.length > MINUTE_BODY_CAP,
          },
          insights: insightsRes.data ?? [],
          files: filesRes.data ?? [],
          linkedIssues,
          linkedWbs: linkedWbs.ok ? linkedWbs.rows : [],
        },
      }
    }

    case 'wiki': {
      if (!projectId) return { ok: false, action: 'wiki', error: '위키를 조회할 프로젝트(projectId)를 지정하세요.' }
      const topicId = str(input.params.topicId, 64)
      if (topicId) return runRegistryTool('get_wiki_topic', { projectId, topicId }, projectId)
      return runRegistryTool('search_wiki', {
        projectId,
        ...(str(input.params.query, 200) ? { query: str(input.params.query, 200) } : {}),
        limit: num(input.params.limit, 1, 30, 15),
      }, projectId)
    }

    case 'announcements': {
      if (!projectId) {
        if (!workspaceId) return { ok: false, action: 'announcements', error: '워크스페이스 범위를 확인할 수 없습니다.' }
        const res = await getWorkspaceAnnouncements(workspaceId, actor, { client: sb, now, limit: num(input.params.limit, 1, 30, 15) })
        if (!res.ok) return { ok: false, action: 'announcements', error: res.error }
        return { ok: true, action: 'announcements', data: { announcements: res.rows, partial: res.partial } }
      }
      const query = str(input.params.query, 200)
      if (query) return runRegistryTool('search_announcements', { projectId, query, limit: num(input.params.limit, 1, 30, 15) }, projectId)
      return runRegistryTool('list_announcements', { projectId, limit: num(input.params.limit, 1, 30, 15) }, projectId)
    }

    case 'attendance': {
      if (!projectId) return { ok: false, action: 'attendance', error: '근태를 조회할 프로젝트(projectId)를 지정하세요.' }
      return runRegistryTool('get_attendance', {
        projectId,
        ...(str(input.params.date, 10) ? { date: str(input.params.date, 10) } : {}),
        ...(str(input.params.from, 10) ? { from: str(input.params.from, 10) } : {}),
        ...(str(input.params.to, 10) ? { to: str(input.params.to, 10) } : {}),
        ...(str(input.params.team, 30) ? { team: str(input.params.team, 30) } : {}),
        ...(str(input.params.type, 30) ? { type: str(input.params.type, 30) } : {}),
      }, projectId)
    }

    case 'members': {
      if (!projectId) return { ok: false, action: 'members', error: '멤버를 조회할 프로젝트(projectId)를 지정하세요.' }
      if (input.params.workload === true) {
        return runRegistryTool('get_member_workload', {
          projectId,
          ...(str(input.params.team, 30) ? { team: str(input.params.team, 30) } : {}),
          ...(str(input.params.query, 100) ? { query: str(input.params.query, 100) } : {}),
        }, projectId)
      }
      return runRegistryTool('list_members', {
        projectId,
        ...(str(input.params.team, 30) ? { team: str(input.params.team, 30) } : {}),
        ...(str(input.params.query, 100) ? { query: str(input.params.query, 100) } : {}),
      }, projectId)
    }

    case 'agents': {
      if (!projectId) {
        if (!workspaceId) return { ok: false, action: 'agents', error: '워크스페이스 범위를 확인할 수 없습니다.' }
        const reviews = await getReviewRows(workspaceId, actor, { client: sb, now, limit: 30 })
        if (!reviews.ok) return { ok: false, action: 'agents', error: reviews.error }
        return { ok: true, action: 'agents', data: { pendingReviews: reviews.rows } }
      }
      const mods = await moduleSetFor({ projectId })
      if (!mods.has('agents')) {
        return { ok: false, action: 'agents', error: '이 프로젝트는 에이전트 모듈이 꺼져 있습니다.' }
      }
      const memberGate = await requireProjectMember(projectId)
      if (!memberGate.ok) {
        return { ok: false, action: 'agents', error: '이 프로젝트의 에이전트 허브를 조회할 권한이 없습니다.' }
      }
      const hub = await getAgentHub(projectId, {
        userId: memberGate.actor.userId,
        isAdmin: isProjectAdmin(memberGate.actor, projectId),
      })
      return {
        ok: true,
        action: 'agents',
        data: {
          projectId,
          projectName: hub.projectName,
          registered: hub.registered,
          enabled: hub.enabled,
          counters: hub.counters,
          approvals: hub.queue.slice(0, 20).map(a => ({
            orderId: a.orderId,
            wbsItemId: a.itemId,
            code: a.code,
            name: a.name,
            summary: a.summary,
            percent: a.percent,
            reportedAt: a.reportedAt,
            agentName: a.agent,
            canApprove: a.canApprove,
          })),
          rows: hub.rows.slice(0, 30).map(r => ({
            wbsItemId: r.itemId,
            code: r.code,
            name: r.name,
            delegated: r.delegated,
            stage: r.stage,
            done: r.done,
            orderStatus: r.order?.status ?? null,
            orderState: r.order?.state ?? null,
            agentName: r.order?.agent ?? null,
            waitReason: r.waitReason,
          })),
        },
      }
    }

    case 'usage': {
      if (!workspaceId) return { ok: false, action: 'usage', error: '워크스페이스 범위를 확인할 수 없습니다.' }
      const mods = await moduleSetFor({ workspaceId })
      if (!mods.has('usage')) {
        return { ok: false, action: 'usage', error: '사용 현황 모듈이 꺼져 있습니다.' }
      }
      if (!canViewUsage(actor)) {
        return { ok: false, action: 'usage', error: '사용 현황은 플랫폼 관리자만 조회할 수 있습니다.' }
      }
      const days = num(input.params.days, 1, 90, 30)
      const to = str(input.params.to, 10) ?? today
      const from = str(input.params.from, 10) ?? addDaysIso(to, -(days - 1))
      const [summary, ranking] = await Promise.all([
        getUsageSummary(from, to, today, timezone, workspaceId),
        getMenuRanking(from, to, timezone, workspaceId),
      ])
      return {
        ok: true,
        action: 'usage',
        data: { from, to, today, timezone, summary, topMenus: ranking.slice(0, 15) },
      }
    }

    case 'settings': {
      if (projectId) {
        const [safeSettings, mods, teams] = await Promise.all([
          runRegistryTool('get_safe_project_settings', { projectId }, projectId),
          moduleSetFor({ projectId }),
          projectTeams(projectId, { client: sb }),
        ])
        return {
          ok: true,
          action: 'settings',
          data: {
            scope: 'project',
            projectId,
            enabledModules: [...mods],
            teams: teams.filter(t => t.active).map(t => ({ code: t.code, name: t.name })),
            settings: safeSettings.ok ? safeSettings.data : null,
          },
        }
      }
      if (!workspaceId) return { ok: false, action: 'settings', error: '워크스페이스 범위를 확인할 수 없습니다.' }
      const [mods, teams] = await Promise.all([
        moduleSetFor({ workspaceId }),
        visibleTeams(teamViewOfScope({ isSuperuser, workspaceIds, allowedProjectIds }), { client: sb }),
      ])
      return {
        ok: true,
        action: 'settings',
        data: {
          scope: 'workspace',
          workspaceId,
          enabledModules: [...mods],
          teams: teams.filter(t => t.active).map(t => ({ code: t.code, name: t.name })),
        },
      }
    }
  }
}
