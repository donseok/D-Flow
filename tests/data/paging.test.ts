import { describe, expect, it } from 'vitest'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { fetchAllByKeyset, fetchAllPages, fetchInChunks, IN_CHUNK } from '@/lib/data/paging'

// PostgREST 흉내 — 한 응답은 maxRows 에서 잘리고, count 는 총합이다(count: 'exact').
function table(rows: number[], opts: { maxRows?: number; count?: number | null; failAt?: number } = {}) {
  const calls: Array<[number, number]> = []
  const page = async (from: number, to: number) => {
    calls.push([from, to])
    if (opts.failAt === from) return { data: null, error: { message: 'down' }, count: null }
    const end = Math.min(to + 1, from + (opts.maxRows ?? 1000))
    return { data: rows.slice(from, end), error: null, count: opts.count === undefined ? rows.length : opts.count }
  }
  return { page, calls }
}
const range = (n: number) => Array.from({ length: n }, (_, i) => i)

describe('fetchAllPages — max_rows 를 넘는 표를 끝까지, 잘리면 throw', () => {
  it('1500행은 두 페이지로 전부', async () => {
    const t = table(range(1500))
    expect(await fetchAllPages('t', t.page)).toEqual(range(1500))
    expect(t.calls).toEqual([[0, 999], [1000, 1999]])
  })

  it('서버 상한이 페이지보다 작아도(max_rows 300) 받은 만큼 전진해 빠짐없이', async () => {
    const t = table(range(1000), { maxRows: 300 })
    expect(await fetchAllPages('t', t.page)).toEqual(range(1000))
    expect(t.calls.map(c => c[0])).toEqual([0, 300, 600, 900])
  })

  it('빈 표는 한 번 묻고 []', async () => {
    const t = table([])
    expect(await fetchAllPages('t', t.page)).toEqual([])
    expect(t.calls).toHaveLength(1)
  })

  it('다 읽은 행 수가 count 와 다르면 잘린 것 — throw(빈 목록·부분 목록으로 위장하지 않는다)', async () => {
    const p = fetchAllPages('projects', table(range(3), { count: 4 }).page)
    await expect(p).rejects.toThrow('projects 목록을 끝까지 읽지 못했습니다(3/4건)')
    await expect(p).rejects.toThrow('잠시 후 다시 시도하세요')   // 이 문구를 그대로 보이는 화면·API 가 할 일을 알린다
  })

  it('count 가 없으면 잘림을 확인할 수 없다 — throw', async () => {
    await expect(fetchAllPages('teams', table(range(3), { count: null }).page)).rejects.toThrow('teams 행 수(count)를 받지 못해')
  })

  it('중간 페이지 오류도 throw — 앞 페이지만으로 돌려주지 않는다', async () => {
    await expect(fetchAllPages('teams', table(range(1500), { failAt: 1000 }).page)).rejects.toThrow('teams 조회 실패: down')
  })
})

// 키셋 쪽 나눔(SP4 A1-1 K1·K2) — offset 은 쪽 사이의 정렬 이동·삽입+삭제에서 중복 1 + 누락 1 을 만들고 행 수가 같아 count 대조를
// 통과한다. 바뀌지 않는 유일 키 다음부터 읽으면 이미 있던 행은 밀리지 않는다.
/** PostgREST 키셋 흉내 — 키 오름차순, after(마지막 행) 보다 큰 키만, 한 응답은 maxRows 에서 잘린다. onPage(n) 은 n 번째 응답 뒤에 표를 바꾼다. */
function keyed(initial: string[], opts: { maxRows?: number; onPage?: (n: number, rows: string[]) => void; ignoreAfter?: boolean } = {}) {
  let rows = [...initial]
  const calls: Array<[string | null, number]> = []
  const page = async (after: string | null, limit: number) => {
    calls.push([after, limit])
    const sorted = [...rows].sort()
    const count = sorted.length
    const data = sorted.filter((k) => opts.ignoreAfter || after === null || k > after).slice(0, Math.min(limit, opts.maxRows ?? 1000))
    opts.onPage?.(calls.length, rows)
    return { data, error: null, count }
  }
  return { page, calls, set: (next: string[]) => { rows = next } }
}
const ids = (n: number, from = 0) => Array.from({ length: n }, (_, i) => `k${String(i + from).padStart(5, '0')}`)

describe('fetchAllByKeyset — 바뀌지 않는 키 다음부터 읽는다(쪽 사이 변경에도 중복·누락 0)', () => {
  it('1500행은 마지막 키 다음부터 — 끝은 빈 쪽으로 확인한다', async () => {
    const t = keyed(ids(1500))
    expect(await fetchAllByKeyset('t', (k: string) => k, t.page)).toEqual(ids(1500))
    expect(t.calls).toEqual([[null, 1000], ['k00999', 1000], ['k01499', 1000]])
  })

  it('첫 쪽에 count 만큼 다 왔으면 한 번으로 끝난다(같은 문장의 스냅숏)', async () => {
    const t = keyed(ids(3))
    expect(await fetchAllByKeyset('t', (k: string) => k, t.page)).toEqual(ids(3))
    expect(t.calls).toHaveLength(1)
  })

  it('서버 상한이 쪽보다 작아도(max_rows 300) 빠짐없이', async () => {
    const t = keyed(ids(1000), { maxRows: 300 })
    expect(await fetchAllByKeyset('t', (k: string) => k, t.page)).toEqual(ids(1000))
  })

  it('[K2] 쪽 사이에 앞 구간으로 삽입돼도(총합이 쪽 크기의 배수) 이미 있던 행이 중복·누락되지 않는다', async () => {
    const base = ids(2000)
    const t = keyed(base, { onPage: (n, rows) => { if (n === 1) t.set([...rows, 'k00500a']) } })
    const out = await fetchAllByKeyset('t', (k: string) => k, t.page)
    expect(new Set(out).size).toBe(out.length)
    expect(out).toEqual(base)
  })

  it('[K2] 앞 구간 삽입 + 뒤 구간 삭제(순증 0) — 지운 행은 사라졌으니 count 와 달라 throw(중복으로 메워 통과하지 않는다)', async () => {
    const base = ids(1500)
    const t = keyed(base, { onPage: (n, rows) => { if (n === 1) t.set([...rows.filter((k) => k !== 'k01200'), 'k00500a']) } })
    await expect(fetchAllByKeyset('t', (k: string) => k, t.page)).rejects.toThrow('t 목록을 끝까지 읽지 못했습니다(1499/1500건)')
  })

  it('[K2] 같은 키가 두 번 오면 throw — 키셋 조건이 빠진 쿼리를 완전한 목록으로 돌려주지 않는다', async () => {
    const t = keyed(ids(5), { maxRows: 2, ignoreAfter: true })
    await expect(fetchAllByKeyset('t', (k: string) => k, t.page)).rejects.toThrow('t 같은 행을 두 번 읽었습니다')
  })

  it('조회 오류·count 없음은 throw', async () => {
    await expect(fetchAllByKeyset('t', (k: string) => k, async () => ({ data: null, error: { message: 'down' }, count: null })))
      .rejects.toThrow('t 조회 실패: down')
    await expect(fetchAllByKeyset('t', (k: string) => k, async () => ({ data: ['a'], error: null, count: null })))
      .rejects.toThrow('t 행 수(count)를 받지 못해')
  })
})

// 2026-12-23 실측 — 로컬 게이트웨이(Supabase CLI 의 Kong)는 경로+질의 8,177자까지 받고 8,178자부터 414 로 거부한다.
// 200개 묶음은 id 만으로 7.8천 자라, 프로젝트 목록을 같이 싣는 작업 목록 조회가 프로젝트 4개부터 한도를 넘었다.
describe('IN_CHUNK — 주소 길이 예산', () => {
  const GATEWAY_LIMIT = 8177
  const uuids = (n: number) => Array.from({ length: n }, () => crypto.randomUUID())
  /** 실제 클라이언트가 만드는 주소의 경로+질의 길이 — 전송하지 않고 가로챈다 */
  async function urlLength(run: (db: SupabaseClient) => PromiseLike<unknown>): Promise<number> {
    let length = 0
    const db: SupabaseClient = createClient('http://127.0.0.1:1', 'k', {
      auth: { persistSession: false },
      global: { fetch: async (input) => { const u = new URL(String(input)); length = (u.pathname + u.search).length; return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } }) } },
    })
    await run(db)
    return length
  }

  it('id 목록 한 묶음은 예산의 절반을 넘지 않는다 — 나머지 절반은 열 목록·다른 조건·다른 목록의 몫이다', async () => {
    const length = await urlLength(db => db.from('agent_work_orders').select('wbs_item_id').in('wbs_item_id', uuids(IN_CHUNK)))
    expect(length).toBeGreaterThan(IN_CHUNK * 36) // 가로채기가 실제 주소를 쟀다
    expect(length).toBeLessThanOrEqual(GATEWAY_LIMIT / 2)
  })
  it('가장 긴 조회(작업 목록의 배정 주문 — 프로젝트 50개를 같이 싣는다)도 한도 안이다', async () => {
    const length = await urlLength(db => db.from('agent_work_orders')
      .select('id, project_id, status, priority, instructions, claimed_at, wbs_item_id, created_at')
      .in('project_id', uuids(50)).in('wbs_item_id', uuids(IN_CHUNK)).in('status', ['claimed', 'reported'])
      .order('priority', { ascending: false }).order('created_at', { ascending: true }).limit(100))
    expect(length).toBeLessThanOrEqual(GATEWAY_LIMIT)
  })
})

describe('fetchInChunks — id 목록을 나눠 조회해 합친다', () => {
  const ids = (n: number) => Array.from({ length: n }, (_, i) => `id-${String(i).padStart(4, '0')}`)
  it('묶음은 순서를 지키고 빠짐·겹침이 없다 — 받은 행을 묶음 순서대로 이어 붙인다', async () => {
    const all = ids(IN_CHUNK * 2 + 7)
    const seen: string[][] = []
    const rows = await fetchInChunks(all, async (part) => { seen.push(part); return part.map(id => ({ id })) })
    expect(seen.map(p => p.length)).toEqual([IN_CHUNK, IN_CHUNK, 7])
    expect(seen.flat()).toEqual(all)
    expect(rows.map(r => r.id)).toEqual(all)
  })
  it('빈 목록은 조회하지 않는다', async () => {
    let called = 0
    expect(await fetchInChunks([], async () => { called++; return [] })).toEqual([])
    expect(called).toBe(0)
  })
  // ref 는 사람이 정하는 문자열이다 — 한글은 인코딩하면 글자당 9자(%XX 셋)라, 개수로만 끊으면 100개도 한도를 넘는다
  it('값이 길면 개수가 차기 전에 끊는다 — 한글 ref 100개도 묶음마다 실제 주소가 한도 안이다', async () => {
    const refs = Array.from({ length: 100 }, (_, i) => `생산관리/작업지시-화면-개발-${String(i).padStart(3, '0')}`)
    const parts: string[][] = []
    await fetchInChunks(refs, async (part) => { parts.push(part); return [] })
    expect(parts.flat()).toEqual(refs)
    expect(parts.length).toBeGreaterThan(1)
    const db: SupabaseClient = createClient('http://127.0.0.1:1', 'k', { auth: { persistSession: false }, global: { fetch: async () => new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } }) } })
    for (const part of parts) {
      // 주소는 실제 클라이언트가 만든 것으로 잰다(전송은 가로챈다)
      const url = (db.from('wbs_items').select('id').in('external_ref', part) as unknown as { url: URL }).url
      expect((url.pathname + url.search).length).toBeLessThanOrEqual(8177 / 2)
    }
  })
  // 쉼표·괄호가 든 값은 클라이언트가 따옴표로 감싸고, 괄호·느낌표·작은따옴표·물결표는 주소 질의 규칙에서 3자가 된다 —
  // encodeURIComponent 로 재면 이 글자들을 1자로 세어 실제보다 짧게 본다
  it('괄호·쉼표·느낌표가 든 ref 도 실제 주소 길이로 끊는다', async () => {
    const refs = Array.from({ length: 100 }, (_, i) => `(((((검토!!!), ~~~''(${String(i).padStart(3, '0')})))))`)
    const parts: string[][] = []
    await fetchInChunks(refs, async (part) => { parts.push(part); return [] })
    expect(parts.flat()).toEqual(refs)
    const db: SupabaseClient = createClient('http://127.0.0.1:1', 'k', { auth: { persistSession: false }, global: { fetch: async () => new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } }) } })
    for (const part of parts) {
      const url = (db.from('wbs_items').select('id').in('external_ref', part) as unknown as { url: URL }).url
      expect((url.pathname + url.search).length).toBeLessThanOrEqual(8177 / 2)
    }
  })
  it('값 하나가 예산보다 길어도 그 값만으로 한 묶음을 만든다 — 빠뜨리지 않는다', async () => {
    const long = '가'.repeat(600) // 인코딩하면 5,400자
    const parts: string[][] = []
    await fetchInChunks(['a', long, 'b'], async (part) => { parts.push(part); return [] })
    expect(parts).toEqual([['a'], [long], ['b']])
  })
  it('한 묶음이 던지면 그대로 던진다 — 앞 묶음까지의 결과로 대신하지 않고, 뒤 묶음은 묻지 않는다', async () => {
    const seen: number[] = []
    const run = async (part: string[]) => { seen.push(part.length); if (seen.length === 2) throw new Error('down'); return part }
    await expect(fetchInChunks(ids(IN_CHUNK * 3), run)).rejects.toThrow('down')
    expect(seen).toHaveLength(2)
  })
})
