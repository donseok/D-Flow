// src/lib/ai/commands/apply.ts
// 제안 적용 — 제안을 만들 때 본 값(target)을 기대값으로 실어 쓰기 액션을 부른다(SPU1, 개정 §5.8 — 무통보 덮어쓰기 0건).
// 사용자가 확인을 누르는 사이 다른 사람이 바꾼 값은 서버가 충돌로 답하고 쓰지 않는다. 액션은 호출부(챗 위젯)가 넘긴다 — 이 모듈은 순수하다.
import type { BulkProposal, CommandProposal } from './types'

type Proposal = Extract<CommandProposal, { kind: 'proposal' }>
type DateFields = { plannedStart?: string | null; plannedEnd?: string | null }
type DateLatest = { plannedStart?: string | null; plannedEnd?: string | null }

export interface ProposalActions {
  updateActual: (itemId: string, pct: number, expectedCurrent?: number | null) => Promise<{ ok: boolean; error?: string; conflict?: boolean; latest?: number | null }>
  updateWbsFields: (itemId: string, input: DateFields, expected?: DateFields) => Promise<{ ok: boolean; error?: string; conflict?: boolean; latest?: DateLatest }>
}

export type ProposalApplyResult =
  | { ok: true }
  /** latestText — 서버의 현재 값을 말로 옮긴 것(없으면 빈 문자열). 쓰지 않았다 */
  | { ok: false; conflict: true; latestText: string }
  | { ok: false; conflict?: false; error?: string }

const fmtDate = (d: string | null | undefined) => d ?? '미정'

/** 원시 params 사용 — 표시 문자열('80%', '미정') 역파싱 금지. 기대값도 표시값(displayActual)이 아니라 원시 값이다 */
export async function applyCommandProposal(p: Proposal, act: ProposalActions): Promise<ProposalApplyResult> {
  if (p.params.actualPct !== undefined) {
    const r = await act.updateActual(p.target.id, p.params.actualPct, p.target.currentActual)
    if (r.ok) return { ok: true }
    if (r.conflict) return { ok: false, conflict: true, latestText: r.latest === undefined ? '' : `실적 ${Math.round(Number(r.latest ?? 0))}%` }
    return { ok: false, error: r.error }
  }
  const hasStart = p.params.plannedStart !== undefined
  const hasEnd = p.params.plannedEnd !== undefined
  const r = await act.updateWbsFields(p.target.id, {
    ...(hasStart ? { plannedStart: p.params.plannedStart } : {}),
    ...(hasEnd ? { plannedEnd: p.params.plannedEnd } : {}),
  }, {
    ...(hasStart ? { plannedStart: p.target.plannedStart } : {}),
    ...(hasEnd ? { plannedEnd: p.target.plannedEnd } : {}),
  })
  if (r.ok) return { ok: true }
  if (r.conflict) {
    const parts: string[] = []
    if (r.latest && 'plannedStart' in r.latest) parts.push(`시작일 ${fmtDate(r.latest.plannedStart)}`)
    if (r.latest && 'plannedEnd' in r.latest) parts.push(`종료일 ${fmtDate(r.latest.plannedEnd)}`)
    return { ok: false, conflict: true, latestText: parts.join(', ') }
  }
  return { ok: false, error: r.error }
}

/** 펼친 제안 적용 중 충돌(제안을 만든 뒤 그 줄의 실적이 바뀜)의 문구 — 이 모듈은 순수(사전 없음)라 고정 문구로 둔다 */
export const BULK_CONFLICT_TEXT = '그새 다른 사람이 바꿨습니다'
/** 액션이 까닭 없이 실패했을 때의 문구 */
export const BULK_UNKNOWN_ERROR = '저장하지 못했습니다'

/** failed[].conflict — 그새 다른 사람이 바꿔 쓰지 않은 줄(문구는 error 에도 BULK_CONFLICT_TEXT 로 있다) */
export interface BulkApplyResult { applied: { id: string; name: string }[]; failed: { id: string; name: string; error: string; conflict?: true }[] }

/**
 * 펼친 제안 적용 — 고른 줄(selectedIds 중 rows 에 있는 것만, rows 순서)을 하나씩 기존 길(updateActual)로 쓴다. 새 쓰기 길은 없다.
 * 줄마다 제안 때의 원시 실적을 기대값으로 싣는다(무통보 덮어쓰기 0건). 트랜잭션이 아니다 — 실패·충돌·던진 오류가 나도 멈추지 않고
 * 나머지를 이어 가고, 줄마다 결과를 돌려준다. 막힌 줄(blocked)·이미 같은 줄은 rows 에 없으므로 골라도 부르지 않는다.
 */
export async function applyBulkProposal(
  p: BulkProposal,
  selectedIds: readonly string[],
  act: Pick<ProposalActions, 'updateActual'>,
): Promise<BulkApplyResult> {
  const picked = new Set(selectedIds)
  const out: BulkApplyResult = { applied: [], failed: [] }
  for (const row of p.rows) {
    if (!picked.has(row.id)) continue
    try {
      const r = await act.updateActual(row.id, row.after, row.currentActual)
      if (r.ok) out.applied.push({ id: row.id, name: row.name })
      else if (r.conflict) out.failed.push({ id: row.id, name: row.name, error: BULK_CONFLICT_TEXT, conflict: true })
      else out.failed.push({ id: row.id, name: row.name, error: r.error || BULK_UNKNOWN_ERROR })
    } catch (e) {
      // 던진 오류(네트워크·서버 예외)의 원문은 사용자에게 보이지 않는다 — 로그로 남기고 고정 문구로 적는다(표시 = 로깅)
      console.error('[applyBulkProposal] 줄 적용 실패:', row.id, e instanceof Error ? e.message : e)
      out.failed.push({ id: row.id, name: row.name, error: BULK_UNKNOWN_ERROR })
    }
  }
  return out
}
