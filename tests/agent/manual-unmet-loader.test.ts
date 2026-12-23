import { describe, expect, it, vi } from 'vitest'
import type { AdminClient } from '@/lib/minutes/externalApi'
import { loadManualUnmet } from '@/lib/data/manualUnmet'

// 에이전트 화면(위임 표·좌석표)의 착수 대기 사유 재료 — 화면에서 그은 선의 미충족 선행을 항목별로 한 번에 읽는다.
type Resp = { data?: unknown; error?: { message: string } | null; count?: number }
function useAdmin(queues: Record<string, Resp[]>) {
  const fromCalls: string[] = []
  const inCalls: Array<[string, string, number]> = [] // [표, 열, 실은 값의 수]
  const admin = {
    from: vi.fn((table: string) => {
      fromCalls.push(table)
      const resp = (queues[table] ?? []).shift() ?? { data: null, error: null }
      const b: Record<string, unknown> = {}
      for (const k of ['select', 'eq', 'order', 'limit', 'gt']) b[k] = () => b
      b.in = (col: string, list: unknown[]) => { inCalls.push([table, col, list.length]); return b }
      b.then = (r: (v: unknown) => unknown) => Promise.resolve({ data: resp.data ?? null, error: resp.error ?? null, count: resp.count ?? (Array.isArray(resp.data) ? resp.data.length : 0) }).then(r)
      return b
    }),
  } as unknown as AdminClient
  return { admin, fromCalls, inCalls }
}
const P = 'p1'
const row = (id: string, over: Record<string, unknown> = {}) =>
  ({ id, project_id: P, parent_id: null, code: id.toUpperCase(), name: `작업 ${id}`, stage: null, actual_pct: 0, dev_workflow: false, ...over })
const link = (succ: string, pred: string, type = 'FS') => ({ id: `${succ}>${pred}`, project_id: P, successor_id: succ, predecessor_id: pred, dependency_type: type })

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
  // 로컬 게이트웨이(Supabase CLI 의 Kong)는 경로+질의가 8,177자를 넘으면 414 로 거부한다 — UUID 로 200개 남짓(2026-12-23 실측).
  // 위임된 항목이나 묶음 선행의 하위 작업이 그보다 많으면 이 조회가 던져 위임 화면 전체가 오류가 됐다(실제 로컬 DB: "URI too long").
  it('항목 id 와 승인 후보 id 는 100개씩 나눠 조회하고, 묶음마다 받은 결과를 합친다', async () => {
    const pad = (i: number) => String(i).padStart(3, '0')
    const successors = Array.from({ length: 450 }, (_, i) => `s${pad(i)}`)
    const leaves = Array.from({ length: 450 }, (_, i) => row(`l${pad(i)}`, { parent_id: 'g' })) // 묶음 g 의 끝나지 않은 하위 450개
    const approvedIn = (from: number, to: number) => ({ data: leaves.slice(from, to).map(l => ({ wbs_item_id: l.id })) })
    const { admin, inCalls } = useAdmin({
      task_dependencies: [{ data: [] }, { data: [] }, { data: [] }, { data: [] }, { data: [link('s449', 'g')] }], // 선은 마지막 묶음의 항목에만 있다
      wbs_items: [{ data: [row('g'), ...leaves, row('s449')] }],
      // 하위 전부에 승인 주문 — 다섯 묶음에 나뉘어 온다
      agent_work_orders: [approvedIn(0, 100), approvedIn(100, 200), approvedIn(200, 300), approvedIn(300, 400), approvedIn(400, 450)],
    })
    // 하위가 모두 승인됐으므로 묶음 선행은 충족이다 — 한 묶음의 결과만 보면 미충족으로 잘못 판정한다
    expect(await loadManualUnmet(admin, { itemIds: successors, gates: { [P]: 'reached' } })).toEqual({})
    expect(inCalls.filter(c => c[0] === 'task_dependencies').map(c => c[2])).toEqual([100, 100, 100, 100, 50])
    expect(inCalls.filter(c => c[0] === 'agent_work_orders').map(c => c[2])).toEqual([100, 100, 100, 100, 50])
  })
  it('선이 1,000개를 넘는 묶음도 끝까지 읽는다 — 잘린 선 목록으로 "선행 없음" 이라 하지 않는다', async () => {
    const many = Array.from({ length: 1000 }, (_, i) => link('s1', `gone${i}`))
    const { admin, fromCalls } = useAdmin({
      task_dependencies: [{ data: many, count: 1001 }, { data: [link('s2', 'p')] }, { data: [] }],
      wbs_items: [{ data: [row('p'), row('s1'), row('s2')] }],
      agent_work_orders: [{ data: [] }],
    })
    const out = await loadManualUnmet(admin, { itemIds: ['s1', 's2'], gates: { [P]: 'reached' } })
    expect(Object.keys(out).sort()).toEqual(['s1', 's2']) // 둘째 쪽에만 있던 s2 의 선도 읽혔다
    expect(fromCalls.filter(t => t === 'task_dependencies')).toHaveLength(3)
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
