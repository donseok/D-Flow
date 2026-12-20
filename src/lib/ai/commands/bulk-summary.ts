// src/lib/ai/commands/bulk-summary.ts
// 펼친 제안(상위 작업 → 최하위, 길잡이 2차 §6.1)의 건수와 AI(에이전트 길)에게 돌려줄 글. 카드와 에이전트 길이 같은 셈을 쓴다.
// 문구는 호출부가 넘기는 사전(t)에서 꺼낸다 — 이 모듈은 순수하다.
import type { DictKey } from '@/lib/i18n/dict'
import type { BulkApplyResult } from './apply'
import type { BlockReason, BulkParent, BulkProposal, CommandCandidate } from './types'

type T = (key: DictKey) => string

/** AI 에게 돌려줄 실패 줄 상한 — 나머지는 "외 N건" */
const AGENT_FAIL_LIMIT = 10

/** 바꿀 수 없는 줄을 까닭별로 센다 */
export function blockedCounts(blocked: readonly { reason: BlockReason }[]): { notOwner: number; locked: number } {
  let notOwner = 0
  let locked = 0
  for (const b of blocked) {
    if (b.reason === 'not_owner') notOwner += 1
    else locked += 1
  }
  return { notOwner, locked }
}

/** "{parent}: 적용 a건, 실패 f건(이름: 까닭, …), 이미 같은 값 u건, 바꿀 수 없음 b건" */
export function bulkAgentSummary(p: BulkProposal, r: BulkApplyResult, t: T): string {
  let fails = ''
  if (r.failed.length) {
    const shown = r.failed.slice(0, AGENT_FAIL_LIMIT).map(f => `${f.name}: ${f.error}`).join(', ')
    const rest = r.failed.length - AGENT_FAIL_LIMIT
    fails = `(${shown}${rest > 0 ? t('chat.bulk.agentFailMore').replace('{n}', String(rest)) : ''})`
  }
  return t('chat.bulk.agentResult')
    .replace('{parent}', () => p.parent.name)
    .replace('{a}', String(r.applied.length))
    .replace('{f}', String(r.failed.length))
    .replace('{fails}', () => fails)
    .replace('{u}', String(p.unchanged))
    .replace('{b}', String(p.blocked.length))
}

/** 날짜 명령이 상위를 가리켰을 때 AI 에게 — 최하위 이름(최대 PICK_LEAF_LIMIT 건)을 늘어놓아 하나를 골라 다시 부르게 한다 */
export function pickLeafAgentMessage(parent: BulkParent, leaves: readonly CommandCandidate[], t: T): string {
  const rest = parent.leafCount - leaves.length
  return t('chat.bulk.agentPickLeaf')
    .replace('{parent}', () => parent.name)
    .replace('{list}', () => leaves.map(l => l.name).join(', '))
    .replace('{more}', () => (rest > 0 ? ` ${t('chat.bulk.more').replace('{n}', String(rest))}` : ''))
}

/** 에이전트 길의 도구 결과(code-runner 의 wbsCommand 계약과 같은 꼴) */
export interface AgentBulkOut { ok: boolean; message: string; changes?: { label: string; before: string; after: string; fixed: true }[] }

/**
 * 에이전트 길 — 사용자가 카드에서 고른 뒤의 결과. choice 가 null 이면 취소(적용하지 않음), 바꿀 줄이 없으면 적용하지 않고 건수만 알린다.
 * 적용은 apply(고른 id) 한 번(줄마다 기존 길은 그 안에서). 하나라도 적용되면 ok:true 와 적용된 줄의 changes, 하나도 안 되면 ok:false.
 * 「자동」·이전 승인과 무관하다 — 이 함수는 사용자의 선택을 받은 뒤에만 불린다.
 */
export async function agentBulkOutcome(
  p: BulkProposal,
  choice: readonly string[] | null,
  apply: (ids: readonly string[]) => Promise<BulkApplyResult>,
  t: T,
): Promise<{ result?: BulkApplyResult; out: AgentBulkOut }> {
  if (choice === null) return { out: { ok: false, message: t('chat.bulk.agentCancelled').replace('{parent}', () => p.parent.name) } }
  if (p.rows.length === 0 || choice.length === 0) {
    return { out: { ok: false, message: bulkAgentSummary(p, { applied: [], failed: [] }, t) } }
  }
  const result = await apply(choice)
  const message = bulkAgentSummary(p, result, t)
  if (result.applied.length === 0) return { result, out: { ok: false, message } }
  const byId = new Map(p.rows.map(r => [r.id, r]))
  const changes = result.applied.flatMap(a => {
    const row = byId.get(a.id)
    return row
      ? [{ label: t('chat.bulk.changeLabel').replace('{name}', () => row.name), before: `${row.displayActual}%`, after: `${row.after}%`, fixed: true as const }]
      : []
  })
  return { result, out: { ok: true, message, changes } }
}
