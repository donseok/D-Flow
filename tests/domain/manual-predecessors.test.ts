import { describe, expect, it } from 'vitest'
import { childrenIndex, manualLinkReached, unmetManualPredecessors, type ManualPredRow } from '@/lib/domain/manualPredecessors'

// 화면에서 그은 선후행 선의 충족 판정 — claim 게이트(서버)·후속 알림·에이전트 화면의 착수 대기 사유가 모두 이 함수를 쓴다.
const row = (id: string, over: Partial<ManualPredRow> = {}): ManualPredRow =>
  ({ id, parent_id: null, code: id.toUpperCase(), name: `작업 ${id}`, stage: null, actual_pct: 0, dev_workflow: false, ...over })
const none = () => false

describe('manualLinkReached', () => {
  it('FS — 선행이 프로젝트의 선행 기준으로 끝나야 충족', () => {
    const kids = childrenIndex([])
    expect(manualLinkReached('FS', row('p', { actual_pct: 40 }), kids, none, 'reached')).toBe(false)
    expect(manualLinkReached('FS', row('p', { stage: 'im' }), kids, none, 'reached')).toBe(true)
    expect(manualLinkReached('FS', row('p', { stage: 'im' }), kids, none, 'final')).toBe(false)
    expect(manualLinkReached('FS', row('p', { actual_pct: '100' }), kids, none, 'reached')).toBe(true)
    expect(manualLinkReached('FS', row('p'), kids, id => id === 'p', 'final')).toBe(true)
  })
  it('SS — 선행이 시작했거나 이미 끝났으면 충족', () => {
    const kids = childrenIndex([])
    expect(manualLinkReached('SS', row('p'), kids, none, 'reached')).toBe(false)
    expect(manualLinkReached('SS', row('p', { actual_pct: 5 }), kids, none, 'reached')).toBe(true)
    expect(manualLinkReached('SS', row('p', { stage: 'xx' }), kids, none, 'reached')).toBe(true)
  })
  it('묶음 — 맨 아래 작업이 모두 끝나야 FS 충족, 하나라도 시작하면 SS 충족. 묶음 행 자신의 값은 보지 않는다', () => {
    const tree = [row('g', { actual_pct: 100 }), row('a', { parent_id: 'g', actual_pct: 100 }), row('m', { parent_id: 'g' }), row('b', { parent_id: 'm', actual_pct: 30 })]
    const kids = childrenIndex(tree)
    expect(manualLinkReached('FS', tree[0], kids, none, 'reached')).toBe(false)
    expect(manualLinkReached('SS', tree[0], kids, none, 'reached')).toBe(true)
    expect(manualLinkReached('FS', tree[0], kids, id => id === 'b', 'reached')).toBe(true)
  })
  it('parent_id 가 순환해도 끝난다', () => {
    const tree = [row('g', { parent_id: 'x' }), row('x', { parent_id: 'g' })]
    expect(manualLinkReached('FS', tree[0], childrenIndex(tree), none, 'reached')).toBe(false)
  })
})

describe('unmetManualPredecessors', () => {
  const tree = [row('p1', { actual_pct: 40, stage: 'ip' }), row('p2', { stage: 'xx' }), row('s')]
  it('충족되지 않은 선행만 이름·단계와 함께 돌려준다', () => {
    const u = unmetManualPredecessors([{ predecessorId: 'p1', type: 'FS' }, { predecessorId: 'p2', type: 'FS' }], tree, none, 'reached')
    expect(u).toEqual([{ ref: 'P1', itemId: 'p1', found: true, code: 'P1', name: '작업 p1', stage: 'ip' }])
  })
  it('행을 찾지 못한 선행은 미충족이다(fail-closed)', () => {
    const u = unmetManualPredecessors([{ predecessorId: 'gone', type: 'FS' }], tree, none, 'reached')
    expect(u).toEqual([{ ref: 'gone', found: false }])
  })
  it('같은 선행을 가리키는 선이 둘이면 한 번만 센다', () => {
    const u = unmetManualPredecessors([{ predecessorId: 'p1', type: 'SS' }, { predecessorId: 'p1', type: 'FS' }], tree, none, 'reached')
    expect(u).toHaveLength(0) // SS 가 먼저 — 시작했으므로 충족. 서버 게이트와 같은 중복 제거(첫 선)
  })
})
