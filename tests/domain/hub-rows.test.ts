// tests/domain/hub-rows.test.ts — 위임 표 행에서 파생하는 표시값: 줄 순서(작업 계획과 같게)·번호·완료 숨김
import { describe, expect, it } from 'vitest'
import type { HubRow } from '@/lib/domain/agentHub'
import { hideDoneRows, hubOutlineNumbers, rowsInPlanOrder } from '@/lib/domain/hubRows'

const row = (itemId: string, parentId: string | null, over: Partial<HubRow> = {}): HubRow => ({
  itemId, code: itemId, name: itemId, depth: parentId === null ? 0 : 1, parentId, sortOrder: 0, isLeaf: parentId !== null, done: false,
  milestone: false, assigneeName: null, assigneeMine: false, canManage: false, canApprove: false, delegated: false, devWorkflow: false,
  stage: null, stageLocked: false, order: null, prompt: null, canToggle: true, waitReason: null, ...over,
})
const order = (status: string): NonNullable<HubRow['order']> =>
  ({ id: 'o', status, state: status === 'reported' ? 'WAIT' : 'READY', agent: null, lastSignalAt: null, reportId: null }) as NonNullable<HubRow['order']>
type Plan = { id: string; parentId: string | null; sortOrder: number; children: Plan[] }
const plan = (id: string, parentId: string | null, sortOrder: number, children: Plan[] = []): Plan => ({ id, parentId, sortOrder, children })
const ids = (rows: readonly HubRow[]) => rows.map(r => r.itemId)

describe('rowsInPlanOrder — 작업 계획 트리와 구조가 같으면 그 순서를 따른다', () => {
  const rows = [row('p', null, { isLeaf: false }), row('a', 'p', { sortOrder: 1 }), row('b', 'p', { sortOrder: 1 })]
  it('정렬값이 같은 형제는 작업 계획의 순서로 선다 — 번호가 두 화면에서 같아진다', () => {
    const tree = [plan('p', null, 0, [plan('b', 'p', 1), plan('a', 'p', 1)])]
    expect(ids(rowsInPlanOrder(rows, tree))).toEqual(['p', 'b', 'a'])
  })
  it('누가 작업을 더해 트리에 없는 줄이 있으면 허브의 순서를 그대로 쓴다', () => {
    const tree = [plan('p', null, 0, [plan('b', 'p', 1)])]
    expect(rowsInPlanOrder(rows, tree)).toBe(rows)
  })
  it('누가 순서를 바꿔 정렬값이 달라졌으면 허브의 순서를 그대로 쓴다 — 옛 순서로 되돌리지 않는다', () => {
    const moved = [row('p', null, { isLeaf: false }), row('b', 'p', { sortOrder: 1 }), row('a', 'p', { sortOrder: 2 })]
    const tree = [plan('p', null, 0, [plan('a', 'p', 1), plan('b', 'p', 2)])]
    expect(rowsInPlanOrder(moved, tree)).toBe(moved)
  })
  it('누가 다른 묶음으로 옮겨 부모가 달라졌으면 허브의 순서를 그대로 쓴다', () => {
    const moved = [row('p', null, { isLeaf: false }), row('a', 'p', { sortOrder: 1 }), row('b', null, { sortOrder: 1 })]
    const tree = [plan('p', null, 0, [plan('a', 'p', 1), plan('b', 'p', 1)])]
    expect(rowsInPlanOrder(moved, tree)).toBe(moved)
  })
  it('트리가 비었으면(달력 손상) 허브의 순서 그대로', () => {
    expect(rowsInPlanOrder(rows, [])).toBe(rows)
  })
})

describe('hubOutlineNumbers — 그려진 줄 순서대로 매긴 개요 번호', () => {
  it('형제 안의 자리로 1 / 1.1 / 1.2 / 2 를 매긴다', () => {
    const rows = [row('p', null, { isLeaf: false }), row('a', 'p'), row('b', 'p'), row('q', null, { isLeaf: false }), row('c', 'q')]
    expect([...hubOutlineNumbers(rows)]).toEqual([['p', '1'], ['a', '1.1'], ['b', '1.2'], ['q', '2'], ['c', '2.1']])
  })
})

describe('hideDoneRows — 작업 계획과 같은 완료 숨김, 할 일이 남은 줄은 끝난 것으로 치지 않는다', () => {
  const section = (...leaves: HubRow[]) => [row('p', null, { isLeaf: false }), ...leaves]
  it('전부 끝난 구간은 통째로 숨긴다', () => {
    const r = hideDoneRows(section(row('a', 'p', { done: true }), row('b', 'p', { done: true })))
    expect([...r.hiddenIds]).toEqual(['p', 'a', 'b'])
  })
  it('덜 끝난 구간은 남기고 끝난 작업만 흐리게 한다', () => {
    const r = hideDoneRows(section(row('a', 'p', { done: true }), row('b', 'p')))
    expect(r.hiddenIds.size).toBe(0)
    expect([...r.dimIds]).toEqual(['a'])
  })
  it('승인을 기다리는 작업은 실적이 100% 여도 구간째 남고 흐려지지도 않는다', () => {
    for (const status of ['ready', 'claimed', 'reported']) {
      const r = hideDoneRows(section(row('a', 'p', { done: true, order: order(status) }), row('b', 'p', { done: true })))
      expect(r.hiddenIds.size, status).toBe(0)
      expect(r.dimIds.has('a'), status).toBe(false)
    }
  })
  it('승인이 끝난 주문은 완료로 친다', () => {
    expect(hideDoneRows(section(row('a', 'p', { done: true, order: order('approved') }))).hiddenIds.has('a')).toBe(true)
  })
  it('지금 손대고 있는 줄(keep)은 구간째 남는다', () => {
    const rows = section(row('a', 'p', { done: true }), row('b', 'p', { done: true }))
    expect(hideDoneRows(rows, new Set(['a'])).hiddenIds.size).toBe(0)
  })
})
