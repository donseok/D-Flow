import { describe, expect, it, vi } from 'vitest'
import type { AdminClient } from '@/lib/minutes/externalApi'
import { loadManualUnmet } from '@/lib/data/manualUnmet'

// 에이전트 화면(위임 표·좌석표)의 착수 대기 사유 재료 — 화면에서 그은 선의 미충족 선행을 항목별로 한 번에 읽는다.
type Resp = { data?: unknown; error?: { message: string } | null }
function useAdmin(queues: Record<string, Resp[]>) {
  const fromCalls: string[] = []
  const admin = {
    from: vi.fn((table: string) => {
      fromCalls.push(table)
      const resp = (queues[table] ?? []).shift() ?? { data: null, error: null }
      const b: Record<string, unknown> = {}
      for (const k of ['select', 'in', 'eq']) b[k] = () => b
      b.then = (r: (v: unknown) => unknown) => Promise.resolve({ data: resp.data ?? null, error: resp.error ?? null }).then(r)
      return b
    }),
  } as unknown as AdminClient
  return { admin, fromCalls }
}
const P = 'p1'
const row = (id: string, over: Record<string, unknown> = {}) =>
  ({ id, project_id: P, parent_id: null, code: id.toUpperCase(), name: `작업 ${id}`, stage: null, actual_pct: 0, dev_workflow: false, ...over })
const link = (succ: string, pred: string, type = 'FS') => ({ project_id: P, successor_id: succ, predecessor_id: pred, dependency_type: type })

describe('loadManualUnmet', () => {
  it('항목이 없으면 아무것도 읽지 않는다', async () => {
    const { admin, fromCalls } = useAdmin({})
    expect(await loadManualUnmet(admin, { itemIds: [], gates: {} })).toEqual({})
    expect(fromCalls).toEqual([])
  })
  it('선이 없으면 선만 읽고 끝난다', async () => {
    const { admin, fromCalls } = useAdmin({ task_dependencies: [{ data: [] }] })
    expect(await loadManualUnmet(admin, { itemIds: ['s'], gates: {} })).toEqual({})
    expect(fromCalls).toEqual(['task_dependencies'])
  })
  it('미충족 선행이 있는 항목만 싣는다 — 묶음 선행은 맨 아래 작업으로, 승인 주문도 충족으로 본다', async () => {
    const { admin } = useAdmin({
      task_dependencies: [{ data: [link('s1', 'g'), link('s2', 'done'), link('s3', 'appr')] }],
      wbs_items: [{ data: [row('g'), row('leaf', { parent_id: 'g', actual_pct: 30 }), row('done', { stage: 'xx' }), row('appr'), row('s1'), row('s2'), row('s3')] }],
      agent_work_orders: [{ data: [{ wbs_item_id: 'appr' }] }],
    })
    const out = await loadManualUnmet(admin, { itemIds: ['s1', 's2', 's3'], gates: { [P]: 'reached' } })
    expect(out).toEqual({ s1: [{ ref: 'G', itemId: 'g', found: true, code: 'G', name: '작업 g', stage: null }] })
  })
  it('선행 기준이 final 인 프로젝트는 검수 대기(im) 선행을 미충족으로 본다', async () => {
    const { admin } = useAdmin({
      task_dependencies: [{ data: [link('s1', 'p')] }],
      wbs_items: [{ data: [row('p', { stage: 'im' }), row('s1')] }],
      agent_work_orders: [{ data: [] }],
    })
    expect(Object.keys(await loadManualUnmet(admin, { itemIds: ['s1'], gates: { [P]: 'final' } }))).toEqual(['s1'])
  })
  it.each(['task_dependencies', 'wbs_items', 'agent_work_orders'])('%s 를 읽지 못하면 던진다 — 선행 없음으로 위장하지 않는다', async (table) => {
    const ok: Record<string, Resp[]> = {
      task_dependencies: [{ data: [link('s1', 'p')] }], wbs_items: [{ data: [row('p'), row('s1')] }], agent_work_orders: [{ data: [] }],
    }
    const { admin } = useAdmin({ ...ok, [table]: [{ error: { message: 'boom' } }] })
    await expect(loadManualUnmet(admin, { itemIds: ['s1'], gates: { [P]: 'reached' } })).rejects.toThrow(/boom/)
  })
})
