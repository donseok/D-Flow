import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import {
  apiBadRequest, apiFail, apiInternalError,
  requireScope, resolveAgentPrincipal,
} from '@/lib/agent/externalApi'
import { accessibleProjectIds, myMemberIdsAcrossProjects } from '@/lib/agent/mineShared'
import { fetchAllByKeyset, type PageResult } from '@/lib/data/paging'
import { chunked } from '@/lib/ai/util'

/** GET /api/v1/agent/work/mine — 크로스 프로젝트 "내 작업"(계약 v2.0). */
export const dynamic = 'force-dynamic'

const SUPPORTED_SCOPES = ['available', 'claimed', 'all', 'assigned'] as const

type Row = { wbs_item_id: string | null } & Record<string, unknown>

/** .in() 에 한 번에 싣는 id 수 — 주소 길이 한도 안쪽(저장소 관례: wbsImport·projectConfig 와 같은 값) */
const IN_CHUNK = 200
/**
 * 구획 안 정렬 계약 — priority desc, created_at asc. 시각은 값으로 견준다: 문자열 정렬(localeCompare)로 견주면 소수 초가 없는 값
 * ("…03+00:00")이 같은 초의 소수 초 값("…03.5+00:00")보다 뒤로 가서, 먼저 만든 주문이 limit 밖으로 밀릴 수 있다.
 * 밀리초까지 같으면 원문의 글자 코드 순서로 가른다 — 같은 형식·같은 오프셋에서는 마이크로초 순서와 같다.
 */
const byPriorityThenCreated = (x: Row, y: Row) => {
  const byPriority = Number(y.priority) - Number(x.priority)
  if (byPriority) return byPriority
  const a = String(x.created_at), b = String(y.created_at)
  const byTime = Date.parse(a) - Date.parse(b) // 읽지 못한 값(NaN)은 아래 원문 비교로 넘어간다
  if (byTime) return byTime
  return a < b ? -1 : a > b ? 1 : 0
}

export async function GET(req: NextRequest) {
  const scope = req.nextUrl.searchParams.get('scope') ?? 'available'
  const limitRaw = req.nextUrl.searchParams.get('limit')
  const limit = limitRaw === null ? 20 : Number(limitRaw)
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) return apiBadRequest('limit은 1~100 정수입니다.')
  try {
    const admin = createAdminClient()
    const principal = await resolveAgentPrincipal(req, admin)
    if (principal instanceof NextResponse) return principal
    const scopeErr = requireScope(principal, 'work:read')
    if (scopeErr) return scopeErr
    if (!(SUPPORTED_SCOPES as readonly string[]).includes(scope)) {
      return apiFail(400, 'unsupported_scope', `지원하지 않는 scope 입니다: ${scope}`)
    }
    const wantClaimed = scope === 'claimed' || scope === 'all'
    const wantAssigned = scope === 'assigned' || scope === 'all'
    const wantAvailable = scope === 'available' || scope === 'all'

    const projectIds = await accessibleProjectIds(admin, principal)
    if (projectIds.length === 0) {
      const empty: Record<string, unknown> = { ok: true, scope }
      if (wantClaimed) empty.claimed = []
      if (wantAssigned) empty.assigned = []
      if (wantAvailable) empty.available = []
      return NextResponse.json(empty)
    }

    let claimedRows: Row[] = []
    let assignedRows: Row[] = []
    let availableRows: Row[] = []

    // §2.4 — all 응답은 claimed → assigned → available 순으로 구획을 채운다: available 의
    // limit 절단이 방금 claim/배정된 주문을 밀어내 "내 작업이 안 보이는" 문제를 구획 분리로 막는다.
    if (wantClaimed) {
      const { data: claimed, error: claimedErr } = await admin
        .from('agent_work_orders')
        .select('id, project_id, status, priority, instructions, claimed_at, wbs_item_id, created_at')
        .in('project_id', projectIds).eq('claimed_by_user_id', principal.userId)
        .or(`claimed_by_credential_id.is.null,claimed_by_credential_id.eq.${principal.runnerId}`).in('status', ['claimed', 'reported'])
        .order('priority', { ascending: false }).order('created_at', { ascending: true })
        .limit(limit)
      if (claimedErr) {
        console.error('[agent-api] mine claimed 조회 실패:', claimedErr.message)
        return apiInternalError()
      }
      claimedRows = (claimed ?? []) as Row[]
    }
    if (wantAssigned) {
      const memberIds = await myMemberIdsAcrossProjects(admin, {
        userId: principal.userId, projectIds,
      })
      if (memberIds.length > 0) {
        // 내 배정 항목은 끝까지 읽는다 — 한 번에 읽으면 응답 상한(1,000행)에서 조용히 잘려, 잘린 항목의 주문이 목록에서 빠진다
        let assignedItemIds: string[]
        try {
          assignedItemIds = (await fetchAllByKeyset<{ id: string }>('배정 항목', r => r.id, (after, lim) => {
            const q = admin.from('wbs_items').select('id', { count: 'exact' }).in('project_id', projectIds).in('assignee_member_id', memberIds)
            return (after ? q.gt('id', after.id) : q).order('id').limit(lim) as unknown as PromiseLike<PageResult<{ id: string }>>
          })).map(i => i.id)
        } catch (e) {
          console.error('[agent-api] mine', e instanceof Error ? e.message : e)
          return apiInternalError()
        }
        if (assignedItemIds.length > 0) {
          const assignedOrders = (ids: string[]) => admin
            .from('agent_work_orders')
            .select('id, project_id, status, priority, instructions, claimed_at, wbs_item_id, created_at')
            // project_id 방어 — wbs_item_id→project_id 를 잇는 DB 제약이 없다(0057, 복합 FK 아님).
            // 항목이 접근 가능해도 주문 project_id 는 별도로 다시 좁힌다(claimed·available 과 동일 관례).
            .in('project_id', projectIds).in('wbs_item_id', ids)
          // 착수 대기(ready)와 진행 중·승인 대기(claimed·reported)를 따로 limit 까지 읽는다(2026-12-23). 한 질의로 섞어 자르면
          // 승인을 기다리는 주문이 쌓인 사람의 새 착수 대기가 limit 밖으로 밀려, 감시 중인 PC 가 그 작업을 영영 보지 못한다.
          // 항목 id 는 IN_CHUNK 씩 나눠 싣는다 — 배정 항목이 수백 개인 사람의 조회가 주소 길이 한도에 걸리지 않게.
          const ready: Row[] = []
          const live: Row[] = []
          for (const ids of chunked(assignedItemIds, IN_CHUNK)) {
            const [readyRes, liveRes] = await Promise.all([
              assignedOrders(ids).eq('status', 'ready')
                .order('priority', { ascending: false }).order('created_at', { ascending: true }).limit(limit),
              assignedOrders(ids).in('status', ['claimed', 'reported'])
                .order('priority', { ascending: false }).order('created_at', { ascending: true }).limit(limit),
            ])
            const assignedErr = readyRes.error ?? liveRes.error
            if (assignedErr) {
              console.error('[agent-api] mine assigned 조회 실패:', assignedErr.message)
              return apiInternalError()
            }
            ready.push(...((readyRes.data ?? []) as Row[]))
            live.push(...((liveRes.data ?? []) as Row[]))
          }
          // 묶음마다 limit 까지 받았으므로 합쳐 정렬한 앞 limit 건이 전체의 앞 limit 건이다. 구획 안 정렬 계약은 합친 뒤에도 지킨다
          assignedRows = [...ready.sort(byPriorityThenCreated).slice(0, limit), ...live.sort(byPriorityThenCreated).slice(0, limit)]
            .sort(byPriorityThenCreated)
        }
      }
    }
    if (wantAvailable) {
      const { data: orders, error } = await admin
        .from('agent_work_orders')
        .select('id, project_id, status, priority, instructions, claimed_at, wbs_item_id, created_at')
        .in('project_id', projectIds).eq('status', 'ready')
        .order('priority', { ascending: false }).order('created_at', { ascending: true })
        .limit(limit)
      if (error) {
        console.error('[agent-api] mine 목록 조회 실패:', error.message)
        return apiInternalError()
      }
      availableRows = (orders ?? []) as Row[]
    }

    const allRows = [...claimedRows, ...assignedRows, ...availableRows]
    const itemIds = [...new Set(allRows.map(o => o.wbs_item_id).filter((v): v is string => !!v))]
    const itemById = new Map<string, unknown>()
    if (itemIds.length > 0) {
      const { data: items, error: itemErr } = await admin
        .from('wbs_items').select('id, code, name, planned_start, planned_end').in('id', itemIds)
      if (itemErr) {
        console.error('[agent-api] mine 항목 컨텍스트 조회 실패:', itemErr.message)
        return apiInternalError()
      }
      for (const it of (items ?? []) as Array<{ id: string }>) itemById.set(it.id, it)
    }
    const withItem = (rows: Row[]) =>
      rows.map(o => ({ ...o, item: o.wbs_item_id ? itemById.get(o.wbs_item_id) ?? null : null }))

    const body: Record<string, unknown> = { ok: true, scope }
    if (wantClaimed) body.claimed = withItem(claimedRows)
    if (wantAssigned) body.assigned = withItem(assignedRows)
    if (wantAvailable) body.available = withItem(availableRows)
    return NextResponse.json(body)
  } catch (e) {
    console.error('[agent-api] mine 처리 실패:', e instanceof Error ? e.message : e)
    return apiInternalError()
  }
}

export const POST = () => apiFail(404, 'not_found', 'Not Found')
export const PUT = POST
export const DELETE = POST
export const PATCH = POST
export const OPTIONS = POST
