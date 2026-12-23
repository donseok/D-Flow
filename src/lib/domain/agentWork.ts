/**
 * 에이전트 작업 루프 상태 머신 — 스펙 §2.2·§4.
 * 순수 함수만 둔다(도메인 계층 관례) — DB·요청 컨텍스트를 모른다.
 */
export type AgentOrderStatus = 'ready' | 'claimed' | 'reported' | 'approved' | 'cancelled'
export type AgentReportKind = 'progress' | 'completion'

/** WBS Task 단계 순서(스펙 2026-09-15 §3.2) — fp 는 0096 에서 ip 로 이관됐다. */
export const STAGE_ORDER = ['as', 'ip', 'im', 'xx'] as const

/** "완료 도달"로 보는 단계 — §2.10 알림·선행 게이트 판정 축. */
export const REACHED_STAGES: ReadonlySet<string> = new Set(['im', 'xx'])

/**
 * 선행 충족(§3.7) = stage ∈ {im,xx} ∨ 승인된 주문 ∨ 실적 ≥ 100. 세 번째 축은 위임하지 않은 사람 Task 가
 * 선행일 때 드롭다운 없이 풀리게 한다. claim 게이트·대기 사유·WBS 착수 판정·unblocked 알림이 전부 이 함수다.
 * 실적은 원시값 비교(statusOf 의 done 판정과 같다 — 99.6 은 완료가 아니다).
 * SP5b: 기준(gate)을 받는 predecessorReachedFor 의 'reached' 래퍼로 남는다(호환 규칙 S1) — src 의 새 사용은 0 이어야 한다.
 */
export function predecessorReached(p: { stage: string | null; orderApproved?: boolean; actualPct?: number | null }): boolean {
  return predecessorReachedFor(p, 'reached')
}

/** 선행 충족 기준(SP5b D21, 개정 §3.3.3) — 설정 `workflow.predecessor_gate`. reached = 현행, final = 최종 승인 전 후속 금지 */
export const PREDECESSOR_GATES = ['reached', 'final'] as const
export type PredecessorGate = (typeof PREDECESSOR_GATES)[number]

/** RPC 첫 도달(reached_first)과 같은 단계 축 — reached: im|xx, final: xx (SQL wbs_stage_reaches_gate) */
export function stageReachesGate(stage: string | null, gate: PredecessorGate): boolean {
  if (stage === null) return false
  return gate === 'final' ? stage === 'xx' : REACHED_STAGES.has(stage)
}

/** claim 거부 문구(에이전트 error 문자열 — 동결 대상 아님, 응답 키·code 는 불변). 기준마다 충족 조건을 말한다 */
export function dependencyNotMetMessage(gate: PredecessorGate): string {
  return gate === 'final'
    ? '선행 작업이 최종 승인되지 않았습니다(완료도, 승인된 주문도, 개발 워크플로 밖의 실적 100% 도 아님).'
    : '선행 작업이 끝나지 않았습니다(검수 대기 이상도, 승인도, 실적 100% 도 아님).'
}

/**
 * gate 를 받는 선행 충족(SQL wbs_predecessor_reached 와 패리티). gate 는 기본값 없는 필수 인자 — 소비처 전수가 tsc 로 드러난다(S1).
 * final 은 dev_workflow 항목의 실적 100 축을 뺀다(승인을 건너뛴 100 이 게이트를 여는 우회 차단). devWorkflow 미지정 = false(SQL coalesce 와 같다).
 */
export function predecessorReachedFor(
  p: { stage: string | null; orderApproved?: boolean; actualPct?: number | null; devWorkflow?: boolean | null },
  gate: PredecessorGate,
): boolean {
  if (stageReachesGate(p.stage, gate)) return true
  if (p.orderApproved === true) return true
  const hundred = typeof p.actualPct === 'number' && Number.isFinite(p.actualPct) && p.actualPct >= 100
  return gate === 'final' ? hundred && p.devWorkflow !== true : hundred
}

/** 에이전트가 쥐고 있는 주문 status — ready 는 dev_workflow 리프마다 상주하므로 넣지 않는다(스펙 §3.5). */
export const AGENT_HELD_ORDER_STATUSES = ['claimed', 'reported'] as const

/**
 * 사람의 단계 지정·실적 100 입력 잠금(§3.5·§3.6) = 위임됨 ∨ 에이전트가 주문을 쥠. 위임된 ready 주문은
 * /dflow-poll 이 자동 claim 하므로 잠그지 않으면 사람이 찍은 완료가 claim 사건으로 되돌아간다.
 * RPC apply_workflow_event 의 set_stage 가 같은 조건을 SQL 로 복제한다(tests/rls/workflow-parity.test.ts 가 대조).
 */
export function stageLockedForHuman(p: { delegated: boolean; orderStatus: string | null }): boolean {
  return p.delegated || (p.orderStatus !== null && (AGENT_HELD_ORDER_STATUSES as readonly string[]).includes(p.orderStatus))
}

/**
 * 끝난 작업인가 = 단계가 끝남(xx) ∨ 실적 100% 이상(2026-12-23). 끝난 작업에는 에이전트를 새로 붙이지 않는다 —
 * 주문을 만들지 않고(ensureOrderForWorkflowLeaf), PC 의 목록에 싣지 않고(work/mine), 착수를 받지 않는다(claim).
 * 착수 사건은 이전 단계를 보지 않고 단계를 '작업 중'으로, 실적을 그 단계의 크레딧으로 쓴다. 그래서 끝난 작업에 남은
 * 착수 대기 주문을 PC 가 집으면 끝난 작업이 다시 열리고 실적이 깎인다(재현: 승인된 작업 xx·100% → 착수 뒤 ip·30%).
 * ready 주문은 dev_workflow 리프마다 상주하고(스펙 §3.5) 끝남으로 가는 길은 여럿이라(승인·사람의 단계 지정·실적 100 입력·
 * 가져오기) 주문이 남아 있는지로는 판정할 수 없다 — 항목의 값으로 판정한다.
 * 실적 축은 원시값 비교다(99.6 은 끝난 것이 아니다 — predecessorReachedFor·완료 숨김과 같다). 크레딧 표에서 100 은 xx 뿐이라
 * 흐름으로 움직인 작업은 두 축이 같이 움직이고, 실적 축은 사람이 실적으로 끝낸 작업을 잡는다.
 * 다시 시키려면 재작업 요청(승인된 주문을 다시 쓴다)이나 단계·실적 되돌리기를 거친다. 항목을 모르면 끝났다고 하지 않는다.
 */
export function isFinishedWork(item: { stage?: string | null; actual_pct?: number | string | null } | null | undefined): boolean {
  if (!item) return false
  if (item.stage === 'xx') return true
  const raw = item.actual_pct
  const pct = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw
  return typeof pct === 'number' && Number.isFinite(pct) && pct >= 100
}

/**
 * isFinishedWork 의 조회판 — "끝나지 않은 작업" 을 DB 에서 거르는 PostgREST `or` 조건 둘(둘 다 만족해야 한다). 주문에 작업을 붙여 읽는
 * 자리(`wbs_items!inner`)에서 `.or(조건, { referencedTable: 'wbs_items' })` 로 하나씩 건다. 읽고 나서 버리면 상한·쪽을 끝난 작업의 주문이
 * 먼저 채운다. 규칙을 바꾸면 위 함수와 함께 바꾼다(tests/domain/agent-work.test.ts 가 두 답을 모든 조합에서 견준다).
 * null 을 따로 적는 까닭: SQL 에서 null 과의 비교는 참이 아니라, 단계·실적이 빈 작업(아직 손대지 않은 작업)이 빠진다.
 */
export const OPEN_WORK_FILTERS = ['stage.is.null,stage.neq.xx', 'actual_pct.is.null,actual_pct.lt.100'] as const
/** 반대쪽 — "끝난 작업" 을 거르는 `or` 조건 하나. 끝난 작업에 남은 착수 대기 주문을 찾아 치울 때 쓴다(lib/agent/hiddenOrders). */
export const FINISHED_WORK_FILTER = 'stage.eq.xx,actual_pct.gte.100'

/**
 * 작업의 "현재 주문" 은 보통 최신 주문이다 — 승인된 주문보다 새 주문이 있으면 재발행·재작업이라 옛 승인이 지금의 결과가 아니다.
 * 이 함수는 그 새 주문을 지나쳐도 되는가: 끝난 작업의 착수 대기·취소 주문은 지금 아무도 하고 있지 않다(끝난 뒤 생긴 상주 주문과 그것을
 * 정리한 흔적 — 2026-12-23 점검 4.1-②). 작업 중·승인 대기면 결과가 바뀌는 중이라 지나치지 않는다.
 * 작업 상세 패널(getAgentOrderForItem)이 쓴다 — 지나친 주문도 이력에는 남는다. 인수인계는 아래의 더 좁은 판정을 쓴다.
 */
export function idleOrderOfFinishedWork(orderStatus: string, item: Parameters<typeof isFinishedWork>[0]): boolean {
  return (orderStatus === 'ready' || orderStatus === 'cancelled') && isFinishedWork(item)
}

/** 인수인계 판정이 주문에서 읽는 열 — 보고는 있는지만 보므로 주문마다 한 건이면 된다(`.limit(1, { referencedTable: 'agent_work_reports' })`) */
export const HANDOFF_ORDER_COLUMNS = 'id, wbs_item_id, status, last_heartbeat_at, agent_work_reports(id)'

/**
 * 인수인계가 지나쳐도 되는 더 새 주문인가 — 위 조건에 더해 에이전트가 손댄 흔적이 없어야 한다. 승인 뒤 다시 시켰다가 중단하고 사람이 끝낸
 * 작업은 그 사이 코드가 바뀌었을 수 있어, 옛 승인 보고를 "선행의 결과" 로 넘기면 후속 작업이 틀린 전제로 시작한다 — 모르면 싣지 않는다.
 * 흔적은 신호 시각과 보고 둘 다 본다: 신호 훅이 없는 세션은 보고만 남기고, 반납은 신호 시각을 지운다. 취소는 둘 다 지우지 않는다.
 * 알아보지 못하는 경우가 남는다 — 보고 없이 반납한 뒤 취소된 주문과, 신호 훅이 없는 세션이 첫 보고 전에 중단된 주문은 흔적이 없어 지나친다
 * (착수 시각도 반납·취소가 비운다). 가르려면 지워지지 않는 착수 흔적 열이 필요하다.
 * PC 가 받는 인수인계(lib/agent/depends)와 에이전트 화면의 인수인계 카드(getOfficeHandoffs)가 같이 쓴다.
 */
export function orderIgnoredByHandoff(
  order: { status: string; last_heartbeat_at?: string | null; agent_work_reports?: readonly unknown[] | null },
  item: Parameters<typeof isFinishedWork>[0],
): boolean {
  return idleOrderOfFinishedWork(order.status, item) && !order.last_heartbeat_at && !order.agent_work_reports?.length
}

export const AGENT_CLAIM_STALE_HOURS = 24
/** 식별 라벨일 뿐 권한 주체가 아니다(권한은 user_email 계정) — 형식만 좁게 잡는다. */
export const AGENT_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
export const AGENT_LINKS_MAX = 20
export { UUID_RE, isUuidLike } from './validate'

/**
 * 승인·반려가 본 보고보다 새 완료 보고가 있을 때의 거부 문구(H1 Task 11). 액션 모듈('use server')은 async 함수만
 * 내보낼 수 있어 여기 둔다 — 화면·테스트가 같은 문자열을 본다.
 */
export const ERR_REPORT_STALE = '보고가 갱신되었습니다 — 새 내용을 확인한 뒤 다시 처리하세요.'

const TRANSITIONS: Record<AgentOrderStatus, readonly AgentOrderStatus[]> = {
  ready: ['claimed', 'cancelled'],
  claimed: ['ready', 'reported', 'cancelled'],
  reported: ['claimed', 'approved', 'cancelled'],
  // 승인은 종단이 아니다(2026-08-27) — 사람이 무를 수 있다: 검토 대기열 복귀(reported) 또는
  // 에이전트 재작업(claimed). ready 로는 못 간다 — 점유 이력을 지우고 아무나 다시 집게 만들 이유가 없다.
  approved: ['reported', 'claimed'],
  cancelled: [],
}

export function canTransition(from: AgentOrderStatus, to: AgentOrderStatus): boolean {
  return TRANSITIONS[from].includes(to)
}

/** null = 유효. 문자열 = 400 사유. progress 100 을 막아 완료를 승인 경로로 강제한다(스펙 §4-1). */
export function validateReport(kind: AgentReportKind, percent: number): string | null {
  if (!Number.isInteger(percent)) return 'percent는 정수여야 합니다.'
  if (kind === 'progress') {
    if (percent < 0 || percent > 99) return 'progress percent는 0~99입니다. 완료는 kind=completion으로 요청하세요.'
    return null
  }
  if (percent !== 100) return 'completion percent는 100이어야 합니다.'
  return null
}

export function isClaimStale(claimedAt: string | null, now: Date = new Date()): boolean {
  if (!claimedAt) return false
  const t = Date.parse(claimedAt)
  if (Number.isNaN(t)) return false
  return now.getTime() - t > AGENT_CLAIM_STALE_HOURS * 3600_000
}

const SHA_RE = /^[0-9a-f]{40}$/i
const EVIDENCE_KEYS = new Set(['branch', 'base_sha', 'head_sha', 'repo_url', 'pr_url', 'checks'])

/** evidence 는 형식 검증만 — 실재·일치는 서버가 확인하지 않는다(§6). */
export function validateEvidence(raw: unknown):
  { ok: true; evidence: Record<string, unknown> } | { ok: false; error: string } {
  if (raw === undefined) return { ok: true, evidence: {} }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { ok: false, error: 'evidence는 객체여야 합니다.' }
  const e = raw as Record<string, unknown>
  for (const k of Object.keys(e)) {
    if (!EVIDENCE_KEYS.has(k)) return { ok: false, error: `evidence에 알 수 없는 필드: ${k}` }
  }
  for (const k of ['base_sha', 'head_sha'] as const) {
    if (e[k] !== undefined && (typeof e[k] !== 'string' || !SHA_RE.test(e[k] as string))) {
      return { ok: false, error: `${k}는 40자 hex여야 합니다.` }
    }
  }
  for (const k of ['repo_url', 'pr_url'] as const) {
    if (e[k] !== undefined && (typeof e[k] !== 'string' || !/^https?:\/\//.test(e[k] as string))) {
      return { ok: false, error: `${k}는 http(s) URL이어야 합니다.` }
    }
  }
  if (e.branch !== undefined && typeof e.branch !== 'string') return { ok: false, error: 'branch는 문자열이어야 합니다.' }
  if (e.checks !== undefined) {
    if (!Array.isArray(e.checks)) return { ok: false, error: 'checks는 배열이어야 합니다.' }
    for (const c of e.checks) {
      if (typeof c !== 'object' || c === null) return { ok: false, error: 'checks 원소는 객체여야 합니다.' }
      const cc = c as Record<string, unknown>
      if (typeof cc.name !== 'string' || typeof cc.status !== 'string') return { ok: false, error: 'checks 원소는 {name,status} 문자열 필드가 필요합니다.' }
    }
  }
  return { ok: true, evidence: e }
}

export const ORDER_PRIORITY_BY_LABEL = { critical: 100, high: 50, medium: 10, low: 0 } as const

/**
 * WBS 항목 priority 라벨을 order.priority 정수로 매핑.
 * 미기재·미지 라벨은 0(low)으로 수렴한다.
 */
export function orderPriorityFromLabel(label: string | null): number {
  if (!label) return 0
  const priority = ORDER_PRIORITY_BY_LABEL[label as keyof typeof ORDER_PRIORITY_BY_LABEL]
  return priority !== undefined ? priority : 0
}

/**
 * 재개 요청이 지목할 PC — 점유 라벨(claimed_by)에서 호스트를 뽑아 agent_watchers.host 와 같은 축의
 * 슬러그로 맞춘다. 규칙은 dflow.sh 의 slug()·host_short() 와 같다(소문자, [a-z0-9-] 밖은 '-').
 * 라벨 두 형태를 다 받는다: 단독 러너의 `claude-<host>`(cmd_claim)와 팀원의 `<신원>/<host>/w<슬롯>`.
 * 클라이언트가 보낸 값을 쓰지 않는 이유: 호스트가 틀리면 워크트리가 없는 PC 의 팀장이 집어 가고,
 * 진행 중 작업은 원격 브랜치가 대개 없으므로 그 산출물을 아무도 복구하지 못한다.
 */
export function resumeHostFromClaimLabel(claimedBy: string | null): string | null {
  const label = (claimedBy ?? '').trim()
  if (label === '') return null
  const parts = label.split('/')
  const raw = parts.length >= 2 ? parts[1] : (label.startsWith('claude-') ? label.slice('claude-'.length) : label)
  const slug = raw.toLowerCase().replace(/[^a-z0-9-]/g, '-')
  return slug === '' || /^-+$/.test(slug) ? null : slug
}
