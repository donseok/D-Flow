import { predecessorReachedFor, type PredecessorGate } from './agentWork'
import type { DependencyOrigin, DependencyType } from './types'

/** 선행 충족 판정에 필요한 최소 정보 — ComputedItem 전체를 요구하지 않는다(순수·테스트 용이). */
export interface ReadinessTask {
  id: string
  /** leaf=actualPct, 상위=가중 롤업(ComputedItem.rolledActualPct). manual 링크 판정에 쓴다. */
  rolledActualPct: number
  /** WBS Task 단계('as'|'ip'|'im'|'xx'). spec 링크 판정에 쓴다. 없으면 stage 축은 미달로 본다. */
  stage?: string | null
  /** SP5b D21 — spec 링크(claim 게이트 축)의 승인 주문 축. 숙주가 승인 맵을 주지 않으면(agents 모듈 꺼짐 등) false */
  orderApproved?: boolean
  /** SP5b D21 — 선행 기준 final 의 실적 축 재료(흐름 안 항목의 실적 100 은 충족이 아니다) */
  devWorkflow?: boolean | null
}

export interface ReadinessLink {
  id: string
  predecessorId: string
  type: DependencyType
  lagDays: number
  /** 어느 축에서 온 링크인가 — 축마다 충족 규칙이 다르다. @see evaluateStartReadiness */
  origin: DependencyOrigin
}

/** satisfied=선행 제약 충족, waiting=선행이 아직 조건 미달, unknown=선행 행을 찾을 수 없음. */
export type PredecessorState = 'satisfied' | 'waiting' | 'unknown'

export interface StartReadiness {
  byDependencyId: Map<string, PredecessorState>
  waitingCount: number
  /** 선행 행이 사라진(삭제·미조회) 건수. 0 이 아니면 판정을 신뢰할 수 없으므로 화면에 그대로 드러낸다. */
  unknownCount: number
  /** 선행 제약을 모두 만족해 지금 시작할 수 있다. unknown 이 하나라도 있으면 false(fail-closed). */
  ready: boolean
  /** 대상 작업 자신이 이미 시작됐다(실적 > 0). */
  started: boolean
}

/**
 * 선행 의존성만으로 "지금 시작할 수 있는가"를 판정한다.
 *
 * **끝남 판정은 두 축이 같다.** claim 게이트(src/lib/agent/depends.ts)가 두 축을 모두 막으므로(계약 v2.8, 2026-12-22),
 * 게이트와 **같은 함수·같은 입력**(stage·승인 주문·실적·dev_workflow)이어야 화면과 서버가 갈리지 않는다.
 *
 * - FS(spec 은 항상 FS): `predecessorReachedFor(…, gate)` — 프로젝트의 선행 기준(SP5b D21).
 *   실적 축은 원시값 비교라 99.5% 가 완료로 뒤집히지 않는다.
 * - manual SS: 선행이 시작만 했으면(실적 > 0) 충족, 이미 끝났어도 충족. 상태 문자열(delayed 등)은 쓰지 않는다 —
 *   지연은 "계획 시작일이 지났다"는 뜻이지 착수했다는 뜻이 아니다.
 * - 선행이 묶음(하위가 있는 행)이면 여기서는 롤업 실적으로 본다. 게이트는 맨 아래 작업마다 같은 함수를 적용하므로,
 *   하위가 검수 대기(im)인 동안에는 게이트가 먼저 열릴 수 있다(선행 기준이 reached 일 때).
 * - lagDays 는 실제 착수일 기록이 없어 충족 여부 판정에 쓰지 않는다(예상 일정은 computeDependencySchedule 의 몫).
 * - 선행 행을 찾지 못하면 unknown — 모르면 시작 가능으로 위장하지 않는다.
 * - unresolvedRefs(프로젝트에서 해석 안 되는 external_ref)도 unknown 으로 센다. claim 게이트가
 *   그것을 미충족으로 보고 409 를 내므로, 여기서 빼면 막힌 작업이 "시작 가능"으로 보인다.
 */
export function evaluateStartReadiness(
  task: ReadinessTask,
  links: readonly ReadinessLink[],
  predecessorById: ReadonlyMap<string, ReadinessTask>,
  unresolvedRefs: readonly string[] = [],
  /** 프로젝트의 선행 기준(SP5b D21) — 생략은 reached(현행, 호환 규칙 S1). src 호출부는 늘 넘긴다(tests/invariants/predecessor-gate-wiring) */
  gate: PredecessorGate = 'reached',
): StartReadiness {
  const byDependencyId = new Map<string, PredecessorState>()
  let waitingCount = 0
  let unknownCount = 0

  for (const dep of links) {
    const predecessor = predecessorById.get(dep.predecessorId)
    if (!predecessor) {
      byDependencyId.set(dep.id, 'unknown')
      unknownCount++
      continue
    }
    // 끝남 판정은 출신과 무관하게 한 함수다(계약 v2.8 — claim 게이트가 화면 선도 막는다. src/lib/agent/depends.ts 와 같은 규칙)
    const finished = predecessorReachedFor({
      stage: predecessor.stage ?? null, orderApproved: predecessor.orderApproved === true,
      actualPct: predecessor.rolledActualPct, devWorkflow: predecessor.devWorkflow,
    }, gate)
    const satisfied = dep.origin !== 'spec' && dep.type === 'SS' ? finished || predecessor.rolledActualPct > 0 : finished
    byDependencyId.set(dep.id, satisfied ? 'satisfied' : 'waiting')
    if (!satisfied) waitingCount++
  }

  unknownCount += unresolvedRefs.length

  return {
    byDependencyId,
    waitingCount,
    unknownCount,
    ready: waitingCount === 0 && unknownCount === 0,
    started: task.rolledActualPct > 0,
  }
}
