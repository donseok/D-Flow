import { describe, expect, it, vi } from 'vitest'
import type { AdminClient } from '@/lib/minutes/externalApi'
import { loadManualUnmet } from '@/lib/data/manualUnmet'

// 에이전트 화면(위임 표·좌석표)의 착수 대기 사유 재료 — 화면에서 그은 선의 미충족 선행을 항목별로 한 번에 읽는다.
type Resp = { data?: unknown; error?: { message: string } | null; count?: number }
function useAdmin(queues: Record<string, Resp[]>) {
  const fromCalls: string[] = []
  const admin = {
    from: vi.fn((table: string) => {
      fromCalls.push(table)
      const resp = (queues[table] ?? []).shift() ?? { data: null, error: null }
      const b: Record<string, unknown> = {}
      for (const k of ['select', 'in', 'eq', 'order', 'limit', 'gt']) b[k] = () => b
      b.then = (r: (v: unknown) => unknown) => Promise.resolve({ data: resp.data ?? null, error: resp.error ?? null, count: resp.count ?? (Array.isArray(resp.data) ? resp.data.length : 0) }).then(r)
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
  // 2026-12-23 점검 4.6 — 한 번에 읽으면 응답 상한(1,000행)에서 조용히 잘려, 묶음의 하위 일부만 보고 "끝남" 으로 판정했다.
  it('항목이 1,000개를 넘어도 나무를 끝까지 읽는다 — 둘째 쪽에 남은 하위 작업이 있으면 묶음 선행은 미충족이다', async () => {
    const done = Array.from({ length: 999 }, (_, i) => row(`leaf${String(i).padStart(4, '0')}`, { parent_id: 'g', stage: 'xx' }))
    const firstPage = [row('g'), ...done]                       // 1,000행 — 상한에서 잘린 응답과 같은 꼴
    const secondPage = [row('zlast', { parent_id: 'g' }), row('zs1')] // 남은 하위 작업은 여기에 있다
    const { admin, fromCalls } = useAdmin({
      task_dependencies: [{ data: [link('zs1', 'g')] }],
      wbs_items: [{ data: firstPage, count: 1002 }, { data: secondPage }, { data: [] }],
      agent_work_orders: [{ data: [] }],
    })
    const out = await loadManualUnmet(admin, { itemIds: ['zs1'], gates: { [P]: 'reached' } })
    expect(Object.keys(out)).toEqual(['zs1'])
    expect(fromCalls.filter(t => t === 'wbs_items')).toHaveLength(3) // 첫 쪽, 둘째 쪽, 끝 확인
  })
  it('읽는 중에 행 수가 어긋나면 던진다 — 잘린 나무로 판정하지 않는다', async () => {
    const { admin } = useAdmin({
      task_dependencies: [{ data: [link('s1', 'p')] }],
      wbs_items: [{ data: [row('p'), row('s1')], count: 5 }, { data: [] }],
    })
    await expect(loadManualUnmet(admin, { itemIds: ['s1'], gates: { [P]: 'reached' } })).rejects.toThrow(/끝까지 읽지 못했습니다/)
  })
  it.each(['task_dependencies', 'wbs_items', 'agent_work_orders'])('%s 를 읽지 못하면 던진다 — 선행 없음으로 위장하지 않는다', async (table) => {
    const ok: Record<string, Resp[]> = {
      task_dependencies: [{ data: [link('s1', 'p')] }], wbs_items: [{ data: [row('p'), row('s1')] }], agent_work_orders: [{ data: [] }],
    }
    const { admin } = useAdmin({ ...ok, [table]: [{ error: { message: 'boom' } }] })
    await expect(loadManualUnmet(admin, { itemIds: ['s1'], gates: { [P]: 'reached' } })).rejects.toThrow(/boom/)
  })
})
