// src/lib/ai/commands/judge.ts
// 상위 작업 명령을 펼칠 때 바꿀 수 없는 최하위를 미리 거르는 판정 — 서버 updateActual(src/app/actions/wbs.ts)이 거절하는 규칙을 행 값으로 옮긴 것.
// 순수: 행위자는 라우트가 getActor() 로 읽어 넘긴다. 미리 거르기일 뿐 관문이 아니다 — 적용은 여전히 updateActual 이 다시 판정한다.
import type { Actor } from '@/lib/domain/authz'
import { canEditActual } from '@/lib/domain/permissions'
import { DEFAULT_APPROVAL_STEPS, actualHundredBlocked } from '@/lib/domain/approvalSteps'
import type { LeafJudge } from './types'

/**
 * - 멤버는 자기 팀이 맡았거나 자기가 담당자인 작업만(관리자 이상은 전체) → 아니면 'not_owner'(canEditActual — WBS 화면 실적 칸과 같은 술어. 행위자 없음도 여기)
 * - 99 초과는 흐름 잠금·승인 대기면 막는다 → 'locked'(actualHundredBlocked — 서버와 같은 순서). 잠금은 위임 태그로 판정한다:
 *   ComputedItem 에 없는 재료(에이전트가 쥔 주문 상태·항목의 승인 단계 스냅샷)는 기본값으로 본다 — 그런 줄은 적용 때 서버가 거절한다.
 */
export function leafJudgeFor(actor: Actor | null, projectId: string): LeafJudge {
  return (leaf, pct) => {
    if (!canEditActual(leaf, actor, projectId)) return 'not_owner'
    if (pct > 99) {
      const blocked = actualHundredBlocked({
        devWorkflow: leaf.devWorkflow === true,
        locked: leaf.agentDelegated === true,
        stage: leaf.stage ?? null,
        reviewSteps: null,
        approvalSteps: DEFAULT_APPROVAL_STEPS,
      })
      if (blocked) return 'locked'
    }
    return null
  }
}
