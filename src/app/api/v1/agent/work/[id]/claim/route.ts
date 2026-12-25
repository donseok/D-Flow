import { NextRequest, NextResponse, after } from 'next/server'
import { revalidatePath } from 'next/cache'
import { isFinishedWork, isUuidLike } from '@/lib/domain/agentWork'
import { createAdminClient } from '@/lib/supabase/admin'
import { apiBadRequest, apiFail, apiInternalError, apiNotFound } from '@/lib/agent/externalApi'
import { loadGatedOrderForUser, resolveWriteActor } from '@/lib/agent/routeShared'
import { myMemberIds } from '@/lib/agent/assignee'
import { ITEM_DETAIL_COLUMNS, loadDependsInfo, loadManualLinks, type DependInfo } from '@/lib/agent/depends'
import { loadPredecessorGate } from '@/lib/agent/predecessorGate'
import { dependencyNotMetMessage } from '@/lib/domain/agentWork'
import { emitNotification } from '@/lib/notify/emit'
import { applyWorkflowEvent, notifyOnReached } from '@/lib/agent/workflowEvent'
import { recordProgressSnapshot } from '@/lib/data/snapshots'

export const dynamic = 'force-dynamic'

type ItemDetail = Record<string, unknown> & { name?: string; assignee_member_id?: string | null; depends?: string[] | null; stage?: string | null }

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  if (!isUuidLike(id)) return apiBadRequest('경로 id 형식이 올바르지 않습니다.')
  let raw: unknown
  try { raw = await req.json() } catch { return apiBadRequest('잘못된 요청입니다.') }
  try {
    const admin = createAdminClient()
    const actor = await resolveWriteActor(req, admin, raw, 'work:claim')
    if (!actor.ok) return actor.res

    const loaded = await loadGatedOrderForUser(admin, id, actor.userId, actor.principal.userEmail, actor.principal)
    if (!loaded.ok) return loaded.res

    // 지워진 작업의 주문은 착수를 받지 않는다(2026-12-23). 작업을 지우면 주문의 항목 칸만 비므로(ON DELETE SET NULL) 착수 대기 주문이 주인 없이
    // 남을 수 있고, 전이 RPC 는 그 주문도 착수시킨다(skipped:'no_item' — 단계·실적만 건너뛴다). PC 는 없는 작업을 하고, 위임·승인 화면은 작업을
    // 축으로 그려 그 일이 아무에게도 보이지 않는다. 주문은 늘 작업에 붙여 만들므로(ensureOrder) 빈 칸은 지워졌다는 뜻이다.
    const missing = () => apiFail(409, 'wbs_item_missing', '지워진 작업의 주문입니다. 착수할 작업이 없습니다.')
    if (!loaded.order.wbs_item_id) return missing()

    // 배정 제한(①)·선행 게이트(결정 C-①)·응답 확장이 모두 쓰는 항목 상세 —
    // ITEM_DETAIL_COLUMNS 로 1회만 로드한다. 끝남 판정의 실적 축(actual_pct)을 같은 조회에 얹는다 —
    // 응답의 item 에는 싣지 않는다(에이전트 응답 키는 동결이다 — response-keys.test.ts).
    const { data: itemRow, error: itemErr } = await admin
      .from('wbs_items').select(`${ITEM_DETAIL_COLUMNS}, actual_pct`).eq('id', loaded.order.wbs_item_id).maybeSingle()
    if (itemErr) {
      console.error('[agent-api] 배정 확인 실패(거절):', itemErr.message) // fail-closed
      return apiInternalError()
    }
    if (!itemRow) return missing() // 주문을 읽은 뒤에 지워졌다
    const { actual_pct: actualPct, ...detail } = itemRow as unknown as ItemDetail & { actual_pct?: number | string | null }
    const item: ItemDetail = detail
    let dependsInfo: DependInfo[] = []

    // actor 신원 — 토큰 소유자(principal). 배정 판정은 people.user_id 하나로 한다.
    const actorUserId = actor.userId

    const assignee = item.assignee_member_id ?? null
    if (assignee) {
      const mine = await myMemberIds(admin, { userId: actorUserId, projectId: loaded.order.project_id })
      if (!mine.includes(assignee)) {
        return apiFail(403, 'not_assignee', '담당자가 배정된 작업입니다. 담당자만 착수할 수 있습니다.')
      }
    }

    // 끝난 작업은 착수를 받지 않는다(2026-12-23). 전이 RPC 의 착수 사건은 이전 단계를 보지 않고 단계를 '작업 중'으로, 실적을 그 단계의
    // 크레딧으로 쓴다 — 끝난 작업에 남은 착수 대기 주문(승인 뒤 다시 생긴 주문·사람이 끝낸 작업의 상주 주문)을 PC 가 집으면 끝난 작업이
    // 다시 열리고 실적이 깎인다. 착수 사건의 호출처는 이 라우트 하나라 여기가 관문이다. 킷은 409 를 상태 충돌(exit 4)로 받는다.
    if (isFinishedWork({ stage: item.stage, actual_pct: actualPct })) {
      return apiFail(409, 'item_finished', '이미 끝난 작업입니다(단계 완료 또는 실적 100%). 다시 하려면 D\'Flow 에서 재작업 요청을 받거나, 단계·실적을 되돌린 뒤 착수하세요.')
    }

    const depends = item.depends ?? []
    // 화면에서 그은 선후행 선도 막는다(계약 v2.8) — 판독 실패는 throw(아래 catch 의 500, fail-closed)
    const manualLinks = await loadManualLinks(admin, { projectId: loaded.order.project_id, itemId: loaded.order.wbs_item_id })
    if (depends.length > 0 || manualLinks.length > 0) {
      const gate = await loadPredecessorGate(admin, loaded.order.project_id)   // SP5b D21 — 판독 실패는 throw(아래 catch 의 500, fail-closed)
      dependsInfo = await loadDependsInfo(admin, { projectId: loaded.order.project_id, depends, gate, manualLinks, includeHandoff: actor.principal.scopes.includes('work:read'), includePending: true })
      // 충족 판정은 depends_evidence 의 reached 하나다(predecessorReachedFor — 프로젝트의 선행 기준, SP5b D21. 기본 reached 는 스펙 2026-09-15 §3.7):
      // stage ≥ im, **또는** 선행에 approved 주문이 있음(2026-08-25 — 승인이 반쪽으로 끝난 선행이 후속을
      // 영구히 막던 교착), **또는** 선행 실적 100(위임하지 않은 사람 Task). 응답에 실린 reached 와 같은
      // 값으로 막아야 스킬과 서버가 서로 다른 판정을 하지 않는다.
      const unmet = dependsInfo.filter((d) => !d.reached)
      if (unmet.length > 0) {
        return NextResponse.json({
          error: dependencyNotMetMessage(gate), code: 'dependency_not_met',
          unmet: unmet.map((d) => ({
            external_ref: d.external_ref, stage: d.stage,
            ...(d.origin ? { origin: d.origin } : {}), ...(d.name ? { name: d.name } : {}),
          })),
        }, { status: 403 })
      }
    }

    // 원자 전이(스펙 2026-09-15 §4) — 주문 ready→claimed CAS + 단계 ip + 실적 크레딧이 한 트랜잭션.
    // 점유자 신원은 서버 유도값이다(claimed_by_user_id 는 토큰 소유자 — body 에서 받지 않는다).
    // 위 판정과 이 전이 사이에 작업이 지워지거나 끝나면 막지 못한다 — RPC 는 이전 단계를 보지 않는다(그 틈은 요청 한 번 안이다).
    const transition = await applyWorkflowEvent(admin, {
      event: 'claim', actorUserId: loaded.userId, orderId: id,
      agent: actor.agentLabel,
      agentUserId: actor.userId, credentialId: actor.principal.runnerId,
    })
    if (!transition.ok) {
      if (transition.conflict) {
        return NextResponse.json(
          { error: '이미 다른 에이전트가 점유했거나 점유 불가 상태입니다.', code: 'conflict', status: transition.orderStatus ?? 'unknown' },
          { status: 409 },
        )
      }
      console.error('[agent-api] claim 전이 실패:', transition.error)
      return apiInternalError()
    }

    // 새 점유자에게 옛 재개 요청을 물려주지 않는다(0099). 회수→재claim 경로에서 표식이 남으면
    // 좌석이 「재개 요청됨」으로 잠기고, 팀장의 watch 가 방금 정상 점유된 주문을 되살릴 대상으로
    // 집어 가 같은 워크트리에 워커를 겹쳐 띄운다. heartbeat 가 지워 주기를 기다릴 수 없다 —
    // 훅이 없는 세션은 heartbeat 를 아예 보내지 않아 표식이 영영 남는다.
    // 전이는 이미 성공했으므로 이 뒷정리의 실패로 claim 을 되돌리지 않는다(로깅만).
    const { error: resumeClearErr } = await admin
      .from('agent_work_orders')
      .update({ resume_requested_at: null, resume_requested_by: null, resume_requested_host: null })
      .eq('id', id)
    if (resumeClearErr) console.error('[agent-api] claim 뒤 재개 요청 정리 실패:', resumeClearErr.message)

    // claim 알림 — fire-and-forget. 본인 배정 작업 본인 claim 은 행위자 제외 규칙(emitNotification)으로 자동 무발행.
    // actorUserId 는 loaded.userId(토큰 소유자)다(release/report 관례) — null 로 새면 자기제외가 비활성화되어 본인 claim 에도 알림이 간다.
    emitNotification({
      type: 'work.claimed', projectId: loaded.order.project_id,
      actorUserId: loaded.userId,
      entityType: 'agent_order', entityId: id,
      payload: { title: item.name ?? '작업', detail: '작업이 시작되었습니다', href: `/p/${loaded.order.project_id}/wbs` },
      recipientMemberIds: item.assignee_member_id ? [item.assignee_member_id] : [],
    }).catch(() => {
      // 알림 실패는 로깅만 하고 본 로직에 영향을 주지 않는다.
    })

    // 실적이 바뀌었으면 진척 스냅샷, im·xx 첫 도달이면 후행 알림 — 둘 다 실패는 로깅만(응답에 영향 없음).
    if (transition.actualChanged) {
      revalidatePath(`/p/${loaded.order.project_id}`, 'layout')
      after(() => recordProgressSnapshot(loaded.order.project_id, admin as never))
    }
    if (transition.reachedFirst) await notifyOnReached(admin, loaded.order.wbs_item_id, loaded.userId)

    return NextResponse.json({ ok: true, status: 'claimed', item, depends_evidence: dependsInfo })
  } catch (e) {
    console.error('[agent-api] claim 처리 실패:', e instanceof Error ? e.message : e)
    return apiInternalError()
  }
}

export const GET = apiNotFound
export const PUT = apiNotFound
export const DELETE = apiNotFound
export const PATCH = apiNotFound
export const OPTIONS = apiNotFound
