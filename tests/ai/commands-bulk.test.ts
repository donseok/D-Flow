// 상위 작업 명령 — 최하위로 펼친 제안·적용(길잡이 2차 §6.1). 상위 작업의 실적은 직접 바꾸지 않고, 그 아래 최하위 작업 전부를 펼쳐
// 바꿀 수 없는 줄(남의 팀·잠금)과 이미 목표 값인 줄을 미리 거른 뒤 줄 단위로 확인받는다.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/ai/llm', () => ({ generateAnswer: vi.fn() }))

import { generateAnswer } from '@/lib/ai/llm'
import type { ComputedItem } from '@/lib/domain/types'
import { collectTargets, collectCandidates, matchCandidates } from '@/lib/ai/commands/match'
import { buildProposal } from '@/lib/ai/commands/propose'
import { runCommandPipeline } from '@/lib/ai/commands/pipeline'
import { applyBulkProposal, type ProposalActions } from '@/lib/ai/commands/apply'
import { leafJudgeFor } from '@/lib/ai/commands/judge'
import { BULK_LEAF_LIMIT, type BulkProposal, type LeafJudge } from '@/lib/ai/commands/types'
import { makeAdminActor, makeMemberActor } from '../fixtures/actor'

const mGen = vi.mocked(generateAnswer)
const TODAY = '2026-12-20'
const P = 'p1'

const node = (over: Partial<ComputedItem>): ComputedItem =>
  ({
    id: 'x', parentId: null, level: 'activity', code: '', sortOrder: 0,
    name: '', biz: null, deliverable: null, plannedStart: '2026-07-01',
    plannedEnd: '2026-07-31', weight: null, actualPct: 40, owners: [],
    plannedPct: 50, rolledActualPct: 40, achievement: null, isOwnerSplit: false,
    status: 'in_progress', children: [], depth: 1, ...over,
  }) as ComputedItem

// 단계 「설계」 — 최하위 4: 내 팀(A) 2 중 1개 이미 100, 남의 팀(B) 1, 위임 잠금 1(내 팀이지만 개발 흐름 + 위임)
const design = (): ComputedItem[] => [
  node({
    id: 'ph', name: '설계', depth: 0, actualPct: null, rolledActualPct: 60,
    children: [
      node({ id: 'd1', name: '화면 설계', owners: [{ team: 'A', kind: 'primary' }] }),
      node({ id: 'd2', name: '설계 문서', owners: [{ team: 'A', kind: 'primary' }], actualPct: 100, rolledActualPct: 100 }),
      node({ id: 'd3', name: '인터페이스 정의', owners: [{ team: 'B', kind: 'primary' }] }),
      node({ id: 'd4', name: '설계 검토', owners: [{ team: 'A', kind: 'primary' }], devWorkflow: true, agentDelegated: true, stage: 'ip' }),
    ],
  }),
]

// 시험용 판정 — 실제 판정(leafJudgeFor)은 아래 별도 describe 에서 확인한다
const judge: LeafJudge = (leaf, pct) => {
  if (!leaf.owners.some(o => o.team === 'A')) return 'not_owner'
  if (pct > 99 && leaf.agentDelegated) return 'locked'
  return null
}

const propose = (items: ComputedItem[], cmd: Parameters<typeof buildProposal>[0], j: LeafJudge = judge) => {
  const { candidates, leavesOf } = collectTargets(items)
  return buildProposal(cmd, matchCandidates(cmd.targetQuery, candidates), { leavesOf, judge: j })
}

describe('collectTargets — 최하위와 상위를 함께', () => {
  it('상위에는 leafCount(그 아래 최하위 수), 최하위에는 없다. leavesOf 는 상위마다 최하위 전부', () => {
    const tree: ComputedItem[] = [
      node({ id: 'r', name: '루트', depth: 0, children: [
        node({ id: 'm', name: '중간', depth: 1, children: [
          node({ id: 'l1', name: '잎1', depth: 2 }), node({ id: 'l2', name: '잎2', depth: 2 }),
        ] }),
        node({ id: 'l3', name: '잎3', depth: 1 }),
      ] }),
    ]
    const { candidates, leavesOf } = collectTargets(tree)
    const byId = new Map(candidates.map(c => [c.id, c]))
    expect(byId.get('r')?.leafCount).toBe(3)
    expect(byId.get('m')?.leafCount).toBe(2)
    expect(byId.get('l1')?.leafCount).toBeUndefined()
    expect(byId.get('l1')?.phaseName).toBe('루트')
    expect(leavesOf.get('r')?.map(n => n.id)).toEqual(['l1', 'l2', 'l3'])
    expect(leavesOf.get('m')?.map(n => n.id)).toEqual(['l1', 'l2'])
    expect(collectCandidates(tree).map(c => c.id)).toEqual(['l1', 'l2', 'l3'])
  })
})

describe('buildProposal — 상위 하나면 최하위로 펼친다', () => {
  it('"설계 완료 처리" → bulk: 바꿀 줄 1, 이미 같음 1, 막힘 [남의 팀, 잠금]', () => {
    const p = propose(design(), { action: 'complete', targetQuery: '설계' })
    expect(p.kind).toBe('bulk')
    const b = p as BulkProposal
    expect(b.action).toBe('complete')
    expect(b.actualPct).toBe(100)
    expect(b.parent).toEqual({ id: 'ph', name: '설계', leafCount: 4 })
    expect(b.rows.map(r => [r.id, r.after, r.currentActual])).toEqual([['d1', 100, 40]])
    expect(b.rows[0].phaseName).toBe('설계')
    expect(b.unchanged).toBe(1)
    expect(b.blocked).toEqual([
      { id: 'd3', name: '인터페이스 정의', reason: 'not_owner' },
      { id: 'd4', name: '설계 검토', reason: 'locked' },
    ])
  })

  it('set_actual 도 펼친다 — 99 이하면 잠금이 아니다', () => {
    const b = propose(design(), { action: 'set_actual', targetQuery: '설계', actualPct: 80 }) as BulkProposal
    expect(b.kind).toBe('bulk')
    expect(b.rows.map(r => [r.id, r.after])).toEqual([['d1', 80], ['d2', 80], ['d4', 80]])
    expect(b.unchanged).toBe(0)
    expect(b.blocked.map(x => x.reason)).toEqual(['not_owner'])
  })

  it('이미 같은 값은 원시 실적으로 비교한다 — 79.6 → 80 은 바꿀 줄이다(쓰기의 기대값도 원시 값)', () => {
    const t = design()
    t[0].children[0] = node({ ...t[0].children[0], actualPct: 79.6, rolledActualPct: 79.6 })
    const b = propose(t, { action: 'set_actual', targetQuery: '설계', actualPct: 80 }) as BulkProposal
    expect(b.rows.map(r => r.id)).toContain('d1')
    expect(b.rows.find(r => r.id === 'd1')).toMatchObject({ currentActual: 79.6, displayActual: 80, after: 80 })
    expect(b.unchanged).toBe(0)
  })

  it('모두 막히거나 이미 같으면 rows 는 0 — 까닭별 건수만 남는다', () => {
    const allMineDone = design()
    allMineDone[0].children[0] = node({ ...allMineDone[0].children[0], actualPct: 100, rolledActualPct: 100 })
    const b = propose(allMineDone, { action: 'complete', targetQuery: '설계' }) as BulkProposal
    expect(b.kind).toBe('bulk')
    expect(b.rows).toEqual([])
    expect(b.unchanged).toBe(2)
    expect(b.blocked).toHaveLength(2)
  })

  it(`최하위가 ${BULK_LEAF_LIMIT}건을 넘으면 too_many — 줄을 만들지 않는다`, () => {
    const many = Array.from({ length: BULK_LEAF_LIMIT + 1 }, (_, i) => node({ id: `l${i}`, name: `잎 ${i}` }))
    const p = propose([node({ id: 'big', name: '큰 단계', depth: 0, children: many })], { action: 'complete', targetQuery: '큰 단계' })
    expect(p).toEqual({ kind: 'too_many', parent: { id: 'big', name: '큰 단계', leafCount: BULK_LEAF_LIMIT + 1 } })
    const exact = Array.from({ length: BULK_LEAF_LIMIT }, (_, i) => node({ id: `l${i}`, name: `잎 ${i}` }))
    expect(propose([node({ id: 'big', name: '큰 단계', depth: 0, children: exact })], { action: 'complete', targetQuery: '큰 단계' }, () => null).kind).toBe('bulk')
  })

  it('set_dates 가 상위를 가리키면 pick_leaf — 날짜를 붓지 않고 최하위(최대 20)를 되묻는다', () => {
    const p = propose(design(), { action: 'set_dates', targetQuery: '설계', plannedEnd: '2026-08-31' })
    expect(p.kind).toBe('pick_leaf')
    if (p.kind !== 'pick_leaf') throw new Error('pick_leaf 여야 함')
    expect(p.parent).toEqual({ id: 'ph', name: '설계', leafCount: 4 })
    expect(p.leaves.map(l => l.id)).toEqual(['d1', 'd2', 'd3', 'd4'])
    expect(p.leaves[0]).toMatchObject({ plannedStart: '2026-07-01', plannedEnd: '2026-07-31', phaseName: '설계' })

    const many = Array.from({ length: 25 }, (_, i) => node({ id: `l${i}`, name: `잎 ${i}` }))
    const big = propose([node({ id: 'big', name: '큰 단계', depth: 0, children: many })], { action: 'set_dates', targetQuery: '큰 단계', plannedEnd: '2026-08-31' })
    if (big.kind !== 'pick_leaf') throw new Error('pick_leaf 여야 함')
    expect(big.leaves).toHaveLength(20)
    expect(big.parent.leafCount).toBe(25)
  })

  it('상위는 거꾸로 포함으로 걸리지 않는다 — "설계검토" 는 최하위 「설계 검토」 하나의 proposal', () => {
    const p = propose(design(), { action: 'complete', targetQuery: '설계검토' })
    expect(p.kind).toBe('proposal')
    if (p.kind === 'proposal') expect(p.target.id).toBe('d4')
  })

  it('상위와 최하위가 함께 앞으로 포함되면 disambiguate — 상위 후보에 leafCount', () => {
    const tree = [node({ id: 'ph2', name: '설계 단계', depth: 0, children: [
      node({ id: 'r1', name: '설계 검토' }), node({ id: 'r2', name: '요구 정리' }),
    ] })]
    const p = propose(tree, { action: 'complete', targetQuery: '설계' })
    expect(p.kind).toBe('disambiguate')
    if (p.kind !== 'disambiguate') throw new Error('disambiguate 여야 함')
    expect(p.candidates.map(c => [c.id, c.leafCount])).toEqual([['ph2', 2], ['r1', undefined]])
  })

  it('부분 일치 목록은 상위 최대 2개(트리 순서) 다음 최하위, 모두 5개까지', () => {
    const tree = ['가', '나', '다'].map(k => node({ id: `p${k}`, name: `${k} 설계 묶음`, depth: 0, children: [
      node({ id: `${k}1`, name: `${k} 설계 하나` }), node({ id: `${k}2`, name: `${k} 정리` }),
    ] }))
    tree[2].children.push(node({ id: '다3', name: '다 설계 둘' }))
    // 상위 3개(가·나·다 설계 묶음) + 최하위 4개(가·나·다 설계 하나, 다 설계 둘)가 "설계" 를 앞으로 포함한다
    const { candidates } = collectTargets(tree)
    expect(matchCandidates('설계', candidates).map(c => c.id)).toEqual(['p가', 'p나', '가1', '나1', '다1'])
  })

  it('최하위 하나는 예전 proposal 그대로', () => {
    const p = propose(design(), { action: 'set_actual', targetQuery: '화면 설계', actualPct: 80 })
    expect(p).toEqual({
      kind: 'proposal', action: 'set_actual',
      target: { id: 'd1', name: '화면 설계', phaseName: '설계', ownersText: 'A', currentActual: 40, displayActual: 40, plannedStart: '2026-07-01', plannedEnd: '2026-07-31' },
      params: { actualPct: 80 },
      changes: [{ field: 'actual_pct', label: '실적', before: '40%', after: '80%' }],
    })
  })
})

describe('runCommandPipeline — 판정을 받아 펼친다', () => {
  beforeEach(() => vi.clearAllMocks())
  it('"설계 완료 처리해줘" → bulk (LLM 미호출)', async () => {
    const r = await runCommandPipeline('설계 완료 처리해줘', design(), TODAY, judge)
    expect(r.kind).toBe('bulk')
    expect(mGen).not.toHaveBeenCalled()
  })
  it('되묻기 후속으로 상위 id 를 고르면 펼친다', async () => {
    const r = await runCommandPipeline('설계검토 완료 처리해줘', design(), TODAY, judge, 'ph')
    expect(r.kind).toBe('bulk')
  })
  it('회귀 — 짧은 상위 이름(「설계」)이 최하위 명령에 끌려 들어오지 않는다: "화면설계 실적 80으로" → 「화면 설계」 proposal', async () => {
    const r = await runCommandPipeline('화면설계 실적 80으로 올려줘', design(), TODAY, judge)
    expect(r.kind).toBe('proposal')
    if (r.kind === 'proposal') expect(r.target.id).toBe('d1')
  })
  it('날짜 명령이 상위를 가리키면 pick_leaf', async () => {
    mGen.mockResolvedValue('{"action":"set_dates","targetQuery":"설계","plannedEnd":"2026-08-31"}')
    const r = await runCommandPipeline('설계 종료일 미뤄줘', design(), TODAY, judge)
    expect(r.kind).toBe('pick_leaf')
  })
})

describe('leafJudgeFor — 서버 updateActual 과 같은 규칙으로 미리 거른다', () => {
  const [ph] = design()
  const [d1, , d3, d4] = ph.children
  it('멤버 — 내 팀이 맡지 않은 작업은 not_owner, 위임 잠금 작업의 100 은 locked, 99 이하는 통과', () => {
    const j = leafJudgeFor(makeMemberActor(P, ['A']), P)
    expect(j(d1, 100)).toBeNull()
    expect(j(d3, 100)).toBe('not_owner')
    expect(j(d4, 100)).toBe('locked')
    expect(j(d4, 99)).toBeNull()
  })
  it('담당자 본인 — 팀이 맡지 않아도 통과하고, 위임 잠금은 그대로다', () => {
    const j = leafJudgeFor(makeMemberActor(P), P)
    expect(j({ ...d3, assigneeMemberId: `m-${P}` }, 100)).toBeNull()
    expect(j({ ...d3, assigneeMemberId: 'm-other' }, 50)).toBe('not_owner')
    expect(j({ ...d4, assigneeMemberId: `m-${P}` }, 100)).toBe('locked')
  })
  it('관리자 — 담당과 무관하지만 잠금은 그대로', () => {
    const j = leafJudgeFor(makeAdminActor(P), P)
    expect(j(d3, 100)).toBeNull()
    expect(j(d4, 100)).toBe('locked')
  })
  it('행위자가 없으면 모두 not_owner(fail-closed)', () => {
    expect(leafJudgeFor(null, P)(d1, 50)).toBe('not_owner')
  })
  it('기본 승인 설정(1단계)에서는 검토 대기(im)·위임 안 된 개발 흐름 작업의 100 이 통과한다', () => {
    const j = leafJudgeFor(makeAdminActor(P), P)
    expect(j(node({ id: 'z', stage: 'im', devWorkflow: false }), 100)).toBeNull()
    expect(j(node({ id: 'z', stage: 'ip', devWorkflow: true, agentDelegated: false }), 100)).toBeNull()
  })
})

describe('applyBulkProposal — 줄마다 기존 적용 길, 실패해도 이어 간다', () => {
  const bulk = (): BulkProposal => {
    const p = propose(design(), { action: 'set_actual', targetQuery: '설계', actualPct: 80 })
    if (p.kind !== 'bulk') throw new Error('bulk 여야 함')
    return p
  }
  const act = (impl: ProposalActions['updateActual']) => ({ updateActual: vi.fn(impl) })

  it('2번째가 실패해도 3번째를 부르고 결과를 줄마다 돌려준다', async () => {
    const a = act(async id => (id === 'd2' ? { ok: false, error: '저장 실패' } : { ok: true }))
    const r = await applyBulkProposal(bulk(), ['d1', 'd2', 'd4'], a)
    expect(a.updateActual.mock.calls).toEqual([['d1', 80, 40], ['d2', 80, 100], ['d4', 80, 40]])
    expect(r.applied).toEqual([{ id: 'd1', name: '화면 설계' }, { id: 'd4', name: '설계 검토' }])
    expect(r.failed).toEqual([{ id: 'd2', name: '설계 문서', error: '저장 실패' }])
  })

  it('충돌은 conflict 표시만(문구는 사전 — 화면에서 옮긴다), 던진 오류도 까닭 없는 실패로 적고(원문은 로그로만) 이어 간다', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const a = act(async id => {
      if (id === 'd1') return { ok: false, conflict: true, latest: 70 }
      if (id === 'd2') throw new Error('network')
      return { ok: true }
    })
    const r = await applyBulkProposal(bulk(), ['d1', 'd2', 'd4'], a)
    expect(r.failed).toEqual([
      { id: 'd1', name: '화면 설계', conflict: true },
      { id: 'd2', name: '설계 문서' },
    ])
    expect('conflict' in r.failed[1]).toBe(false)
    expect('error' in r.failed[0] || 'error' in r.failed[1]).toBe(false)
    expect(r.applied.map(x => x.id)).toEqual(['d4'])
    expect(err).toHaveBeenCalledTimes(1)
    err.mockRestore()
  })

  it('rows 밖 id(막힌 줄·없는 줄)는 부르지 않고, 고르지 않은 줄도 부르지 않는다', async () => {
    const a = act(async () => ({ ok: true }))
    const r = await applyBulkProposal(bulk(), ['d3', 'nope', 'd4'], a)
    expect(a.updateActual.mock.calls).toEqual([['d4', 80, 40]])
    expect(r).toEqual({ applied: [{ id: 'd4', name: '설계 검토' }], failed: [] })
  })
})
