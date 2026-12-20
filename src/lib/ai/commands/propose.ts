// src/lib/ai/commands/propose.ts
import type { ComputedItem } from '@/lib/domain/types'
import {
  BULK_LEAF_LIMIT, PICK_LEAF_LIMIT,
  type BulkParent, type BulkProposal, type CommandCandidate, type CommandProposal, type LeafJudge, type ParsedCommand,
} from './types'
import { leafCandidate } from './match'

const fmtDate = (d: string | null) => d ?? '미정'

type Ctx = { leavesOf: Map<string, ComputedItem[]>; judge: LeafJudge }

/**
 * 매칭 결과 → 제안. 최하위 하나면 지금의 proposal, 여럿이면 되묻기(상위 후보는 leafCount 를 단다).
 * 상위 하나면 그 실적을 직접 바꾸지 않는다 — set_actual·complete 는 최하위로 펼치고, set_dates 는 날짜를 붓지 않고 최하위를 되묻는다.
 * ctx.leavesOf 는 collectTargets 의 것, ctx.judge 는 라우트가 행위자로 만든 판정이다.
 */
export function buildProposal(cmd: ParsedCommand, matches: CommandCandidate[], ctx: Ctx): CommandProposal {
  if (!matches.length) return { kind: 'not_found', targetQuery: cmd.targetQuery }
  if (matches.length > 1) return { kind: 'disambiguate', targetQuery: cmd.targetQuery, candidates: matches }
  const target = matches[0]
  if (target.leafCount !== undefined) return expandParent(cmd, target, ctx)
  const changes: Extract<CommandProposal, { kind: 'proposal' }>['changes'] = []
  const params: Extract<CommandProposal, { kind: 'proposal' }>['params'] = {}
  if (cmd.action === 'set_actual' || cmd.action === 'complete') {
    const after = cmd.action === 'complete' ? 100 : (cmd.actualPct as number)
    params.actualPct = after
    changes.push({
      field: 'actual_pct', label: '실적',
      before: `${target.displayActual}%`, after: `${after}%`,
    })
  }
  if (cmd.action === 'set_dates') {
    if (cmd.plannedStart !== undefined) {
      params.plannedStart = cmd.plannedStart
      changes.push({ field: 'planned_start', label: '시작일', before: fmtDate(target.plannedStart), after: fmtDate(cmd.plannedStart) })
    }
    if (cmd.plannedEnd !== undefined) {
      params.plannedEnd = cmd.plannedEnd
      changes.push({ field: 'planned_end', label: '종료일', before: fmtDate(target.plannedEnd), after: fmtDate(cmd.plannedEnd) })
    }
  }
  return { kind: 'proposal', action: cmd.action, target, params, changes }
}

/** 상위 작업 하나 → 그 아래 최하위로 펼친 제안(또는 되묻기·너무 많음) */
function expandParent(cmd: ParsedCommand, target: CommandCandidate, ctx: Ctx): CommandProposal {
  const leaves = ctx.leavesOf.get(target.id) ?? []
  const parent: BulkParent = { id: target.id, name: target.name, leafCount: leaves.length }
  // 날짜를 최하위에 똑같이 부으면 일정이 납작해진다 — 어느 최하위의 날짜인지 되묻는다(상위 행 날짜도 이 길로 바꾸지 않는다)
  if (cmd.action === 'set_dates') {
    return { kind: 'pick_leaf', parent, leaves: leaves.slice(0, PICK_LEAF_LIMIT).map(n => leafCandidate(n, target.phaseName)) }
  }
  if (leaves.length > BULK_LEAF_LIMIT) return { kind: 'too_many', parent }
  const pct = cmd.action === 'complete' ? 100 : (cmd.actualPct as number)
  const out: BulkProposal = { kind: 'bulk', action: cmd.action, parent, actualPct: pct, rows: [], unchanged: 0, blocked: [] }
  for (const leaf of leaves) {
    // 바꿀 수 없는 줄을 먼저 거른다 — 서버가 거절할 줄을 체크 칸으로 내지 않는다
    const reason = ctx.judge(leaf, pct)
    if (reason) { out.blocked.push({ id: leaf.id, name: leaf.name, reason }); continue }
    // 원시 값으로 비교한다 — 쓰기의 기대값도 원시 값이라 79.6 → 80 은 바뀌는 줄이다(표시는 둘 다 80% 여도)
    if (leaf.rolledActualPct === pct) { out.unchanged++; continue }
    out.rows.push({ ...leafCandidate(leaf, target.phaseName), after: pct })
  }
  return out
}
