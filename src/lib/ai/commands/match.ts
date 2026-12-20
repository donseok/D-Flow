// src/lib/ai/commands/match.ts
import type { ComputedItem } from '@/lib/domain/types'
import type { CommandCandidate } from './types'

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, '')

const toCandidate = (n: ComputedItem, phaseName: string): CommandCandidate => ({
  id: n.id,
  name: n.name,
  phaseName,
  ownersText: n.owners.map(o => o.team).join('·') || '미배정',
  currentActual: n.actualPct,
  displayActual: Math.round(n.rolledActualPct),
  plannedStart: n.plannedStart,
  plannedEnd: n.plannedEnd,
})

/**
 * 명령 대상 후보 — 최하위 작업과 상위 작업(자식 있는 모든 항목, leafCount 붙임)을 트리 순서(상위가 먼저)로 함께 낸다.
 * leavesOf — 상위 id → 그 아래 최하위 작업 전부(접힌 줄과 무관, 트리 순서). 상위 명령을 최하위로 펼치는 재료다.
 */
export function collectTargets(items: ComputedItem[]): { candidates: CommandCandidate[]; leavesOf: Map<string, ComputedItem[]> } {
  const candidates: CommandCandidate[] = []
  const leavesOf = new Map<string, ComputedItem[]>()
  const walk = (nodes: ComputedItem[], phaseName: string): ComputedItem[] => {
    const leaves: ComputedItem[] = []
    for (const n of nodes) {
      const ph = n.depth === 0 ? n.name : phaseName
      if (n.children.length) {
        const parent = toCandidate(n, ph)
        candidates.push(parent)
        const under = walk(n.children, ph)
        parent.leafCount = under.length
        leavesOf.set(n.id, under)
        leaves.push(...under)
      } else {
        candidates.push(toCandidate(n, ph))
        leaves.push(n)
      }
    }
    return leaves
  }
  walk(items, '')
  return { candidates, leavesOf }
}

/** 최하위 작업만 — 상위를 다루지 않는 호출부용 */
export function collectCandidates(items: ComputedItem[]): CommandCandidate[] {
  return collectTargets(items).candidates.filter(c => c.leafCount === undefined)
}

/** 최하위 작업을 명령 후보 꼴로 — 상위 후보의 phaseName 을 그대로 물려받는다(같은 단계 아래다) */
export function leafCandidate(n: ComputedItem, phaseName: string): CommandCandidate {
  return toCandidate(n, phaseName)
}

export function matchCandidates(query: string, all: CommandCandidate[]): CommandCandidate[] {
  const q = norm(query)
  if (!q) return []
  // 정확 일치는 원문(trim만) 비교 — 정규화 비교는 부분일치 단계에서만 적용한다.
  // (정규화 비교를 여기서 쓰면 "ERP 인터페이스 설계"가 "ERP 인터페이스 설계 검토"를 배제하지 못하는
  // 케이스와 반대로, 공백만 다른 여러 후보를 모두 "정확 일치"로 오판하는 문제가 생긴다.)
  const exact = all.filter(c => c.name.trim() === query.trim())
  if (exact.length) return exact.slice(0, 5)
  // 상위는 앞으로 포함(이름이 말을 품음)만 — 거꾸로 포함을 허용하면 짧은 상위 이름(「설계」)이 "화면설계 실적 80으로" 같은
  // 최하위 명령마다 끌려 들어와 되묻기가 된다. 최하위는 지금 규칙 그대로(양방향).
  const parents = all.filter(c => c.leafCount !== undefined && norm(c.name).includes(q))
  const leaves = all.filter(c => c.leafCount === undefined && (norm(c.name).includes(q) || q.includes(norm(c.name))))
  // 상위가 최하위를 밀어내지 않게 상위는 2개까지(트리 순서), 그 뒤 최하위 — 모두 5개까지
  return [...parents.slice(0, 2), ...leaves].slice(0, 5)
}
