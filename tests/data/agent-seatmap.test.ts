import { describe, expect, it, vi } from 'vitest'
import { DONE_WINDOW_MS, fetchMyMemberIds, fetchSeatmapRows } from '@/lib/data/agentSeatmap'

const NOW = Date.parse('2026-09-14T09:00:00Z')
type Resp = { data?: unknown; error?: { message: string } | null }

/** 테이블별 응답 큐 + 호출 기록. 체인은 전부 this 를 돌려주고 await 시 큐를 소비한다. */
function admin(queues: Record<string, Resp[]>, calls: Record<string, unknown[][]> = {}) {
  return {
    from: vi.fn((table: string) => {
      const resp = (queues[table] ?? []).shift() ?? { data: [], error: null }
      const b: Record<string, unknown> = {}
      for (const k of ['select', 'in', 'eq', 'or', 'gte', 'gt', 'order', 'limit']) {
        b[k] = (...a: unknown[]) => { (calls[`${table}.${k}`] ??= []).push(a); return b }
      }
      b.then = (r: (v: unknown) => unknown) => Promise.resolve({ data: resp.data ?? null, error: resp.error ?? null, count: Array.isArray(resp.data) ? resp.data.length : 0 }).then(r)
      return b
    }),
  } as never
}
const O = { id: '11111111-1111-4111-8111-111111111111', project_id: 'p1', wbs_item_id: 'i1', status: 'claimed', claimed_by: 'x', claimed_by_user_id: 'u1', claimed_at: null, created_at: '2026-09-14T08:00:00Z', updated_at: '2026-09-14T08:59:00Z', last_heartbeat_at: null, heartbeat_phase: null, heartbeat_agent: null, heartbeat_note: null }

describe('fetchSeatmapRows', () => {
  it('주문 → 항목 → 부모 → 보고 → watcher → 프로젝트 6개 조회를 하고 행 묶음을 돌려준다', async () => {
    const calls: Record<string, unknown[][]> = {}
    const a = admin({
      agent_work_orders: [{ data: [O] }],
      wbs_items: [{ data: [{ id: 'i1', project_id: 'p1', code: 'T', name: 'n', parent_id: 'z1', actual_pct: 25, assignee_member_id: 'm1', tags: ['agent'] }] }, { data: [{ id: 'z1', project_id: 'p1', code: 'Z', name: 'zone', parent_id: null, actual_pct: null, assignee_member_id: null, tags: null }] }],
      agent_work_reports: [{ data: [] }],
      agent_watchers: [{ data: [] }],
      projects: [{ data: [{ id: 'p1', name: 'P', workspace_id: 'ws-a' }] }],
      project_members: [{ data: [{ id: 'm1', project_id: 'p1', people: { display_name: '홍길동', user_id: 'u1' } }] }],
    }, calls)
    const rows = await fetchSeatmapRows(a, ['p1'], NOW)
    // 감시자는 층 프로젝트들의 워크스페이스로 좁힌다 — 다른 워크스페이스의 프로젝트 없는 감시자가 층마다 뜨지 않게(SP2 §4.2).
    expect(String(calls['projects.select']?.[0]?.[0] ?? '')).toBe('id, name, workspace_id')
    expect(calls['agent_watchers.in']?.[0]).toEqual(['workspace_id', ['ws-a']])
    expect(rows.projects).toEqual([{ id: 'p1', name: 'P' }])
    expect(rows.orders).toHaveLength(1)
    expect(rows.items[0].id).toBe('i1'); expect(rows.parents[0].id).toBe('z1')
    expect(rows.projects[0].name).toBe('P')
    // 담당자 판정에 쓰는 열을 항목 조회에 포함한다
    expect(String(calls['wbs_items.select']?.[0]?.[0] ?? '')).toContain('assignee_member_id')
    expect(String(calls['wbs_items.select']?.[0]?.[0] ?? '')).toContain('tags')
    expect(String(calls['wbs_items.select']?.[0]?.[0] ?? '')).toContain('depends')
    // 끝난 작업의 착수 대기 주문을 좌석으로 놓지 않는 판정(isFinishedWork)의 두 축
    expect(String(calls['wbs_items.select']?.[0]?.[0] ?? '').split(',').map(c => c.trim())).toEqual(expect.arrayContaining(['stage', 'actual_pct']))
    // 로스터는 층 프로젝트 범위로. 선행은 ready 주문이 없으면 조회하지 않는다.
    expect(calls['project_members.in']?.[0]).toEqual(['project_id', ['p1']])
    // 이름·계정은 people 임베드로 읽고 층 조립기에는 평평한 행으로 넘긴다.
    expect(String(calls['project_members.select']?.[0]?.[0] ?? '')).toContain('people!inner(')
    expect(rows.members).toEqual([{ id: 'm1', project_id: 'p1', user_id: 'u1', name: '홍길동' }]); expect(rows.predecessors).toEqual([])
    // 프로젝트 필터가 걸렸다
    expect(calls['agent_work_orders.in']?.[0]).toEqual(['project_id', ['p1']])
    // DONE 은 7일 창 — approved 는 updated_at >= now-7d 만
    const orFilter = String(calls['agent_work_orders.or']?.[0]?.[0] ?? '')
    expect(orFilter).toContain('status.in.(ready,claimed,reported)')
    expect(orFilter).toContain(`updated_at.gte.${new Date(NOW - DONE_WINDOW_MS).toISOString()}`)
    // 2000건 상한에 걸리면 오름차순은 최신(가장 claimed/ACTIVE 일 가능성이 큰) 주문을 버린다 — 내림차순이어야 한다.
    expect(calls['agent_work_orders.order']?.[0]).toEqual(['created_at', { ascending: false }])
  })
  it('전 워크스페이스(null) 갈래가 없다 — 층 목록만 받고 늘 프로젝트 필터를 건다(D21, W9)', async () => {
    // @ts-expect-error null(전체)은 받지 않는다
    void (() => fetchSeatmapRows(admin({}), null, NOW))
    const calls: Record<string, unknown[][]> = {}
    await fetchSeatmapRows(admin({ agent_work_orders: [{ data: [] }] }, calls), ['p1', 'p2'], NOW)
    expect(calls['agent_work_orders.in']).toEqual([['project_id', ['p1', 'p2']]])
  })
  it('층 프로젝트 행이 없으면 감시자를 조회하지 않는다 — 워크스페이스를 모르면 전역으로 넓히지 않는다', async () => {
    const calls: Record<string, unknown[][]> = {}
    const rows = await fetchSeatmapRows(admin({ agent_work_orders: [{ data: [O] }], projects: [{ data: [] }] }, calls), ['p1'], NOW)
    expect(rows.watchers).toEqual([])
    expect(calls['agent_watchers.select']).toBeUndefined()
  })
  it('projectIds 가 빈 배열이면 조회 없이 빈 묶음', async () => {
    const a = admin({})
    const rows = await fetchSeatmapRows(a, [], NOW)
    expect(rows.orders).toEqual([]); expect((a as { from: { mock: { calls: unknown[] } } }).from.mock.calls).toHaveLength(0)
  })
  it('어느 조회든 error 면 throw — 데이터 없음으로 위장하지 않는다', async () => {
    await expect(fetchSeatmapRows(admin({ agent_work_orders: [{ data: null, error: { message: 'boom' } }] }), ['p1'], NOW))
      .rejects.toThrow(/boom/)
  })
})

describe('fetchMyMemberIds', () => {
  it('people.user_id 한 축·활성 명단 행·활성 인물로 DB 에서 거르고, 프로젝트 범위를 건다(이메일 폴백 없음)', async () => {
    const calls: Record<string, unknown[][]> = {}
    const a = admin({ project_members: [{ data: [{ id: 'm1' }, { id: 'm2' }] }] }, calls)
    const ids = await fetchMyMemberIds(a, { userId: 'u1' }, ['p1'])
    expect(ids).toEqual(['m1', 'm2'])
    expect(calls['project_members.select']?.[0]).toEqual(['id, people!inner(user_id, active)'])
    expect(calls['project_members.eq']).toEqual([['people.user_id', 'u1'], ['active', true], ['people.active', true]])
    expect(calls['project_members.in']?.[0]).toEqual(['project_id', ['p1']])
  })
  it('전체(null) 갈래가 없다 — 층 목록만 받는다(W9)', () => {
    // @ts-expect-error null(전체)은 받지 않는다
    void (() => fetchMyMemberIds(admin({}), { userId: 'u1' }, null))
  })
  it('projectIds 가 빈 배열이면 조회하지 않는다', async () => {
    const calls: Record<string, unknown[][]> = {}
    expect(await fetchMyMemberIds(admin({}, calls), { userId: 'u1' }, [])).toEqual([])
    expect(calls['project_members.select']).toBeUndefined()
  })
  it('조회 실패는 throw', async () => {
    await expect(fetchMyMemberIds(admin({ project_members: [{ data: null, error: { message: 'roster boom' } }] }), { userId: 'u1' }, ['p1'])).rejects.toThrow(/roster boom/)
  })
})

describe('fetchSeatmapRows — 선행 항목(predecessors)', () => {
  const READY = { ...O, status: 'ready', claimed_by: null, claimed_by_user_id: null }
  const ITEM = { id: 'i1', project_id: 'p1', code: 'T', name: 'n', parent_id: null, actual_pct: 0, assignee_member_id: null, tags: ['agent'], depends: ['M/T1', 'M/T2'] }
  it('ready 주문 항목의 depends 가 있으면 프로젝트 안 external_ref 로 선행 항목 1회, 그 id 의 approved 주문 1회를 더 조회한다', async () => {
    const calls: Record<string, unknown[][]> = {}
    const a = admin({
      agent_work_orders: [{ data: [READY] }, { data: [{ wbs_item_id: 'x1' }] }],
      wbs_items: [{ data: [ITEM] }, { data: [
        { id: 'x1', project_id: 'p1', external_ref: 'M/T1', code: 'X1', name: 'x1', stage: 'ip' },
        { id: 'x2', project_id: 'p1', external_ref: 'M/T2', code: 'X2', name: 'x2', stage: null, actual_pct: 100 },
      ] }],
    }, calls)
    const rows = await fetchSeatmapRows(a, ['p1'], NOW)
    expect(calls['wbs_items.in']?.[1]).toEqual(['project_id', ['p1']])
    expect(calls['wbs_items.in']?.[2]).toEqual(['external_ref', ['M/T1', 'M/T2']])
    expect(calls['agent_work_orders.in']?.[1]).toEqual(['wbs_item_id', ['x1', 'x2']])
    expect(calls['agent_work_orders.eq']?.[0]).toEqual(['status', 'approved'])
    expect(rows.predecessors).toEqual([
      { id: 'x1', project_id: 'p1', external_ref: 'M/T1', code: 'X1', name: 'x1', stage: 'ip', order_approved: true },
      { id: 'x2', project_id: 'p1', external_ref: 'M/T2', code: 'X2', name: 'x2', stage: null, actual_pct: 100, order_approved: false },
    ])
  })
  it('depends 가 있어도 그 항목의 주문이 ready 가 아니면 선행을 조회하지 않는다', async () => {
    const calls: Record<string, unknown[][]> = {}
    const rows = await fetchSeatmapRows(admin({ agent_work_orders: [{ data: [O] }], wbs_items: [{ data: [ITEM] }] }, calls), ['p1'], NOW)
    expect(calls['wbs_items.in']).toHaveLength(1)
    expect(calls['agent_work_orders.in']).toHaveLength(1)
    expect(rows.predecessors).toEqual([])
  })
  it('선행 조회가 error 면 throw — 미충족으로 위장하지 않는다', async () => {
    const a = admin({ agent_work_orders: [{ data: [READY] }], wbs_items: [{ data: [ITEM] }, { data: null, error: { message: 'boom' } }] })
    await expect(fetchSeatmapRows(a, ['p1'], NOW)).rejects.toThrow('선행 항목')
  })
})

// 2026-12-23 — id 목록을 한 주소에 다 실으면 게이트웨이가 거부한다(로컬 8,177자·운영 2만 4천 자 남짓).
// 실제 로컬 DB 에서 주문 311건인 층은 "항목 조회 실패: URI too long" — 좌석표 전체가 오류였다.
describe('fetchSeatmapRows — 주문이 많은 층', () => {
  const pad = (i: number) => String(i).padStart(3, '0')
  type Ask = { table: string; select: string; in: Record<string, unknown[]>; limit: number | null }
  /** 요청을 보고 답하는 가짜 DB — 묶음이 나란히 돌아도 큐 순서에 기대지 않는다. reply 가 { error } 를 주면 그 조회가 실패한다 */
  function replying(reply: (ask: Ask) => unknown[] | { error: string }, asks: Ask[] = []) {
    return {
      from: vi.fn((table: string) => {
        const ask: Ask = { table, select: '', in: {}, limit: null }
        asks.push(ask)
        const b: Record<string, unknown> = {}
        for (const k of ['eq', 'or', 'gte', 'gt', 'order']) b[k] = () => b
        b.select = (cols: string) => { ask.select = cols; return b }
        b.in = (col: string, list: unknown[]) => { ask.in[col] = list; return b }
        b.limit = (n: number) => { ask.limit = n; return b }
        b.then = (r: (v: unknown) => unknown) => {
          const out = reply(ask)
          return Promise.resolve(Array.isArray(out) ? { data: ask.limit === null ? out : out.slice(0, ask.limit), error: null, count: out.length } : { data: null, error: { message: out.error }, count: null }).then(r)
        }
        return b
      }),
    } as never
  }
  const orders = Array.from({ length: 250 }, (_, i) => ({ ...O, id: `o${pad(i)}`, wbs_item_id: `i${pad(i)}`, status: 'claimed' }))
  const item = (id: string) => ({ id, project_id: 'p1', code: id.toUpperCase(), name: 'n', parent_id: null, actual_pct: 0, assignee_member_id: null, tags: ['agent'], depends: null })
  const minute = (i: number) => new Date(NOW - (750 - i) * 60_000).toISOString() // i 가 클수록 최근
  /** 주문마다 보고 3건 — 모두 최근 하루 안. 묶음 안에서는 DB 처럼 최신순으로 돌려준다 */
  const recentReports = (ids: unknown[]) => ids.flatMap(id => [0, 1, 2].map(k => {
    const n = Number(String(id).slice(1)) * 3 + k
    return { work_order_id: id, kind: 'progress', summary: `s${n}`, created_at: minute(n) }
  })).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
  const base = (ask: Ask): unknown[] | { error: string } => {
    if (ask.table === 'agent_work_orders') return orders
    if (ask.table === 'projects') return [{ id: 'p1', name: 'P', workspace_id: 'ws-a' }]
    if (ask.table === 'wbs_items' && ask.in.id) return ask.in.id.map(id => item(String(id)))
    if (ask.table === 'agent_work_reports' && ask.select.includes('review_action')) return (ask.in.work_order_id ?? []).map(id => ({ id: `r-${id}`, work_order_id: id, review_action: null, review_note: null, summary: 's', created_at: minute(0) }))
    if (ask.table === 'agent_work_reports') return recentReports(ask.in.work_order_id ?? [])
    return []
  }
  const sizes = (asks: Ask[], pick: (a: Ask) => unknown[] | undefined) => asks.map(pick).filter((l): l is unknown[] => !!l).map(l => l.length)
  const READY = { ...O, status: 'ready', claimed_by: null, claimed_by_user_id: null }
  const ITEM = { id: 'i1', project_id: 'p1', code: 'T', name: 'n', parent_id: null, actual_pct: 0, assignee_member_id: null, tags: ['agent'] }

  it('항목·완료 보고·최근 보고를 100개씩 나눠 조회해 합친다 — 최근 보고는 합친 뒤 다시 최신순 500건', async () => {
    const asks: Ask[] = []
    const rows = await fetchSeatmapRows(replying(base, asks), ['p1'], NOW)
    expect(sizes(asks, a => (a.table === 'wbs_items' ? a.in.id : undefined))).toEqual([100, 100, 50])
    expect(sizes(asks, a => (a.table === 'agent_work_reports' && a.select.includes('review_action') ? a.in.work_order_id : undefined))).toEqual([100, 100, 50])
    expect(sizes(asks, a => (a.table === 'agent_work_reports' && !a.select.includes('review_action') ? a.in.work_order_id : undefined))).toEqual([100, 100, 50])
    expect(rows.items.map(i => i.id)).toEqual(orders.map(o => o.wbs_item_id))
    expect(rows.reviews.map(r => r.work_order_id)).toEqual(orders.map(o => o.id))
    // 보고 750건(묶음마다 300·300·150) 가운데 가장 최근 500건만, 최신순으로 — 묶음 순서대로 잘랐다면 마지막 묶음(가장 최근)이 밀려난다
    const reports = rows.reports ?? []
    expect(reports).toHaveLength(500)
    expect(reports[0].summary).toBe('s749')
    expect(reports[499].summary).toBe('s250')
    expect(reports.map(r => Date.parse(r.created_at))).toEqual([...reports.map(r => Date.parse(r.created_at))].sort((x, y) => y - x))
  })
  it('조상 항목도 100개씩 나눠 읽는다 — 부모가 서로 다른 항목 250개의 부모를 빠짐없이 싣는다', async () => {
    const asks: Ask[] = []
    const rows = await fetchSeatmapRows(replying((ask) => {
      // 항목 i### 의 부모는 z### 이고, z### 는 뿌리다
      if (ask.table === 'wbs_items' && ask.in.id) return ask.in.id.map(id => (String(id).startsWith('z') ? item(String(id)) : { ...item(String(id)), parent_id: `z${String(id).slice(1)}` }))
      return base(ask)
    }, asks), ['p1'], NOW)
    const idAsks = asks.filter(a => a.table === 'wbs_items' && a.in.id).map(a => a.in.id as string[])
    expect(idAsks.filter(l => l[0].startsWith('z')).map(l => l.length)).toEqual([100, 100, 50])
    expect(rows.parents.map(p => p.id)).toEqual(orders.map(o => `z${String(o.wbs_item_id).slice(1)}`))
  })
  it('한 묶음이라도 실패하면 throw — 받은 묶음만으로 층을 그리지 않는다', async () => {
    const failing = (ask: Ask) => (ask.table === 'wbs_items' && ask.in.id?.[0] === 'i100' ? { error: 'down' } : base(ask))
    await expect(fetchSeatmapRows(replying(failing), ['p1'], NOW)).rejects.toThrow('[seatmap] 항목 조회 실패: down')
  })
  it('선행(depends)이 100개를 넘으면 선행 항목과 그 승인 주문도 나눠 조회해 합친다', async () => {
    const refs = Array.from({ length: 150 }, (_, i) => `M/T${pad(i)}`)
    const asks: Ask[] = []
    const rows = await fetchSeatmapRows(replying((ask) => {
      if (ask.table === 'agent_work_orders' && ask.in.wbs_item_id) return ask.in.wbs_item_id.filter(id => id === 'x000' || id === 'x149').map(id => ({ wbs_item_id: id }))
      if (ask.table === 'agent_work_orders') return [READY]
      if (ask.table === 'wbs_items' && ask.in.external_ref) return ask.in.external_ref.map(ref => ({ id: `x${String(ref).slice(3)}`, project_id: 'p1', external_ref: ref, code: 'X', name: 'x', stage: 'ip' }))
      if (ask.table === 'wbs_items' && ask.in.id) return [{ ...ITEM, depends: refs }]
      return base(ask)
    }, asks), ['p1'], NOW)
    expect(sizes(asks, a => (a.table === 'wbs_items' ? a.in.external_ref : undefined))).toEqual([100, 50])
    expect(sizes(asks, a => (a.table === 'agent_work_orders' ? a.in.wbs_item_id : undefined))).toEqual([100, 50])
    expect(rows.predecessors).toHaveLength(150)
    expect(rows.predecessors.filter(p => p.order_approved).map(p => p.id)).toEqual(['x000', 'x149'])
  })
})
