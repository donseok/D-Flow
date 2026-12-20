// 잡 change-files-gc — 변화관리 첨부의 미연결 객체 정리 본체와 라우트 응답 코드.
// 저장소·참조 표는 흉내다(픽스처의 실제 객체에 기대지 않는다 — RLS 픽스처에는 객체 없는 change_post_files 행이 있다).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CHANGE_FILES_GRACE_MS, runChangeFilesGc, type ChangeFilesGcClient } from '@/lib/changes/fileGc'

const mocks = vi.hoisted(() => ({ createAdminClient: vi.fn(), archivedWorkspaceIds: vi.fn() }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: mocks.createAdminClient }))
vi.mock('@/lib/workspace/archived', () => ({ archivedWorkspaceIds: mocks.archivedWorkspaceIds }))

import { GET } from '@/app/api/cron/change-files-gc/route'

const NOW = Date.parse('2026-12-20T00:00:00Z')
const W = '11111111-1111-4111-8111-111111111111'
const W2 = 'dddddddd-4444-4444-8444-444444444444'
const POST = '22222222-2222-4222-8222-222222222222'
const POST2 = '33333333-3333-4333-8333-333333333333'
const PR = '44444444-4444-4444-8444-444444444444'
const old = new Date(NOW - CHANGE_FILES_GRACE_MS - 1).toISOString()
const edge = new Date(NOW - CHANGE_FILES_GRACE_MS).toISOString()
const young = new Date(NOW - 60_000).toISOString()

const key = (file: string, post = POST, w = W, p = PR) => `ws/${w}/p/${p}/change-files/${post}/${file}`

type Obj = { path: string; createdAt: string | null }
type BucketOpts = {
  failList?: string; failRemove?: boolean; removeNothing?: boolean
  /** 그 접두의 call 번째 나열부터 실패(첫 나열은 되고 다시 나열이 실패하는 경우) */
  failListFrom?: { prefix: string; call: number }
}
type RefRow = { id: string; object_key: string }
type RefOpts = {
  failRefs?: boolean; noCount?: boolean
  /** 키셋 쪽 n 을 돌려준 뒤 참조 행을 바꾼다(쪽 사이의 수정) */
  afterPage?: (n: number, rows: RefRow[]) => void
  /** 지우기 직전 다시 보기 때 연결돼 있는 키(참조를 읽은 뒤 저장된 첨부) */
  linkOnRecheck?: string[]
  failRecheck?: boolean
  /** remove 직전에 다른 삭제가 먼저 지운 키 — remove 가 오류 없이 빼고 돌려준다 */
  goneBeforeRemove?: string[]
}
const refId = (i: number) => `r${String(i).padStart(4, '0')}`

/** 경로 목록으로 버킷을, 키 목록으로 change_post_files 를 흉내 낸다 — list 는 한 단계 아래의 폴더(id null)와 객체를 돌려준다.
 *  참조 쿼리는 키셋 쪽(gt·order·limit)과 다시 보기(filter eq, head count) 두 꼴만 받는다 */
function fake(objects: Obj[], refs: string[] = [], opts: BucketOpts & RefOpts = {}) {
  const store = new Map(objects.map((o) => [o.path, o.createdAt]))
  const rows: RefRow[] = refs.map((object_key, i) => ({ id: refId(i), object_key }))
  const listed: string[] = []
  const removed: string[][] = []
  const tables: string[] = []
  const pages: (string | null)[] = []
  const rechecked: string[] = []
  const api = {
    list: vi.fn(async (prefix: string, o: { limit: number; offset: number }) => {
      listed.push(prefix)
      if (opts.failList === prefix) return { data: null, error: { message: 'boom' } }
      if (opts.failListFrom?.prefix === prefix && listed.filter((p) => p === prefix).length >= opts.failListFrom.call) {
        return { data: null, error: { message: 'relist boom' } }
      }
      const names = new Map<string, { name: string; id: string | null; created_at: string | null }>()
      for (const [path, createdAt] of store) {
        if (!path.startsWith(`${prefix}/`)) continue
        const [head, ...rest] = path.slice(prefix.length + 1).split('/')
        names.set(head, rest.length ? { name: head, id: null, created_at: null } : { name: head, id: `id-${head}`, created_at: createdAt })
      }
      return { data: [...names.values()].slice(o.offset, o.offset + o.limit), error: null }
    }),
    remove: vi.fn(async (paths: string[]) => {
      removed.push(paths)
      if (opts.failRemove) return { data: null, error: { message: 'remove boom' } }
      if (opts.removeNothing) return { data: [], error: null }
      for (const g of opts.goneBeforeRemove ?? []) store.delete(g)
      const hit = paths.filter((p) => store.has(p))
      for (const p of hit) store.delete(p)
      return { data: hit.map((name) => ({ name })), error: null }
    }),
  }
  const storageFrom = vi.fn(() => api)
  const makeQuery = () => {
    const st: { after: string | null; limit: number; eqKey: string | null } = { after: null, limit: Infinity, eqKey: null }
    const run = async () => {
      if (st.eqKey !== null) {
        rechecked.push(st.eqKey)
        if (opts.failRecheck) return { data: null, error: { message: 'recheck boom' }, count: null }
        const linked = rows.some((r) => r.object_key === st.eqKey) || (opts.linkOnRecheck ?? []).includes(st.eqKey)
        return { data: null, error: null, count: linked ? 1 : 0 }
      }
      pages.push(st.after)
      if (opts.failRefs) return { data: null, error: { message: 'refs boom' }, count: null }
      const total = rows.length
      const data = [...rows].sort((a, b) => a.id.localeCompare(b.id)).filter((r) => st.after === null || r.id > st.after).slice(0, st.limit)
      opts.afterPage?.(pages.length, rows)
      return { data, error: null, count: opts.noCount ? null : total }
    }
    const q = {
      gt: (...a: [column: 'id', value: string]) => { st.after = a[1]; return q },
      order: () => q,
      limit: (n: number) => { st.limit = n; return q },
      filter: (...a: [column: 'object_key', operator: 'eq', value: string]) => { st.eqKey = a[2]; return q },
      then: <A, B>(ok?: ((v: Awaited<ReturnType<typeof run>>) => A | PromiseLike<A>) | null, ng?: ((e: unknown) => B | PromiseLike<B>) | null) => run().then(ok, ng),
    }
    return q
  }
  const select = vi.fn<(columns: string, options: { count: 'exact'; head?: boolean }) => ReturnType<typeof makeQuery>>(makeQuery)
  const client: ChangeFilesGcClient = {
    storage: { from: storageFrom },
    from: (table: string) => { tables.push(table); return { select } },
  }
  return { client, storageFrom, select, listed, removed, store, tables, pages, rechecked, rows }
}

describe('runChangeFilesGc', () => {
  it('참조되지 않고 24시간을 넘은 객체만 지운다 — 참조된 것·경계·젊은 것·시각 없는 것은 남긴다', async () => {
    const f = fake([
      { path: key('a-linked.png'), createdAt: old },
      { path: key('b-orphan.png'), createdAt: old },
      { path: key('c-edge.png'), createdAt: edge },        // 정확히 24시간 — "초과"가 아니다
      { path: key('d-young.png'), createdAt: young },
      { path: key('e-notime.png'), createdAt: null },
      { path: key('f-orphan.pdf', POST2), createdAt: old },
    ], [key('a-linked.png')])
    const res = await runChangeFilesGc(f.client, NOW)
    expect(res).toEqual({ ok: true, scanned: 6, deleted: 2, failed: 0, skippedYoung: 2, skippedNoTime: 1, skippedReferenced: 1, alreadyGone: 0 })
    expect(f.storageFrom).toHaveBeenCalledWith('change-files')
    expect(new Set(f.tables)).toEqual(new Set(['change_post_files']))
    expect(f.select).toHaveBeenCalledWith('id, object_key', { count: 'exact' })
    // 지우기 직전 후보마다 다시 본다
    expect(f.rechecked.sort()).toEqual([key('b-orphan.png'), key('f-orphan.pdf', POST2)].sort())
    expect(f.removed.flat().sort()).toEqual([key('b-orphan.png'), key('f-orphan.pdf', POST2)].sort())
    expect(f.store.has(key('a-linked.png'))).toBe(true)
  })

  it('ws/<w>/p/<pid>/change-files/<글>/<파일> (및 예전 _ 경로)만 내려간다 — 다른 엔티티·느슨한 객체는 건드리지 않는다', async () => {
    const f = fake([
      { path: key('orphan.png'), createdAt: old },
      { path: `ws/${W}/p/_/change-files/${POST}/legacy.png`, createdAt: old },   // 예전 공통 경로의 미연결 객체도 정리
      { path: `ws/${W}/p/${PR}/other/${POST}/x.png`, createdAt: old },
      { path: `ws/${W}/stray.png`, createdAt: old },
      { path: `ws/${W}/p/${PR}/change-files/loose.png`, createdAt: old },            // 글 폴더 밖의 객체 — 키 꼴이 아니다
      { path: `elsewhere/${W}/x.png`, createdAt: old },
    ])
    const res = await runChangeFilesGc(f.client, NOW)
    expect(res).toMatchObject({ ok: true, scanned: 2, deleted: 2 })
    expect(f.removed.flat().sort()).toEqual([key('orphan.png'), `ws/${W}/p/_/change-files/${POST}/legacy.png`].sort())
    expect(f.listed.some((p) => p.includes('/other'))).toBe(false)
  })

  it('참조 키를 id 키셋으로 끝까지 읽는다(1000건을 넘으면 마지막 id 다음부터)', async () => {
    const refs = Array.from({ length: 1001 }, (_, i) => key(`r${String(i).padStart(4, '0')}.png`))
    const f = fake([{ path: refs[1000], createdAt: old }, { path: key('orphan.png'), createdAt: old }], refs)
    expect(await runChangeFilesGc(f.client, NOW)).toMatchObject({ ok: true, scanned: 2, deleted: 1, skippedReferenced: 1 })
    expect(f.pages).toEqual([null, refId(999), refId(1000)])
    expect(f.removed.flat()).toEqual([key('orphan.png')])
  })

  it('쪽 사이에 수정이 첨부 하나를 빼고 하나를 넣어도(행 수 같음) 이미 있던 연결 키를 놓치지 않는다 — offset 이면 건너뛴다', async () => {
    const refs = Array.from({ length: 1001 }, (_, i) => key(`r${String(i).padStart(4, '0')}.png`))
    const stable = refs[1000]   // offset 쪽 나눔이면 두 번째 쪽(offset 1000)이 이 행을 건너뛴다
    const f = fake([{ path: stable, createdAt: old }, { path: key('orphan.png'), createdAt: old }], refs, {
      afterPage: (n, rows) => {
        if (n !== 1) return
        rows.splice(rows.findIndex((r) => r.id === refId(5)), 1)
        rows.push({ id: `${refId(3)}x`, object_key: key('new.png') })   // 커서 앞쪽에 들어온 새 행
      },
    })
    const res = await runChangeFilesGc(f.client, NOW)
    expect(res).toMatchObject({ ok: true, scanned: 2, deleted: 1, failed: 0, skippedReferenced: 1 })
    expect(f.store.has(stable)).toBe(true)
    expect(f.removed.flat()).toEqual([key('orphan.png')])
  })

  it('참조를 읽은 뒤 연결된 후보는 지우기 직전 다시 보기에서 빠진다', async () => {
    const f = fake([{ path: key('late.png'), createdAt: old }, { path: key('orphan.png'), createdAt: old }], [], { linkOnRecheck: [key('late.png')] })
    expect(await runChangeFilesGc(f.client, NOW)).toEqual({ ok: true, scanned: 2, deleted: 1, failed: 0, skippedYoung: 0, skippedNoTime: 0, skippedReferenced: 1, alreadyGone: 0 })
    expect(f.removed.flat()).toEqual([key('orphan.png')])
    expect(f.store.has(key('late.png'))).toBe(true)
  })

  it('다시 보기가 실패하면 그 후보는 지우지 않고 failed 로 센다', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const f = fake([{ path: key('orphan.png'), createdAt: old }], [], { failRecheck: true })
    expect(await runChangeFilesGc(f.client, NOW)).toMatchObject({ ok: true, deleted: 0, failed: 1 })
    expect(f.removed).toEqual([])
    expect(spy).toHaveBeenCalled()
    spy.mockRestore()
  })

  it('remove 전에 다른 삭제가 먼저 지운 객체는 실패가 아니라 alreadyGone 으로 센다', async () => {
    const f = fake([{ path: key('a.png'), createdAt: old }, { path: key('b.png'), createdAt: old }], [], { goneBeforeRemove: [key('a.png')] })
    expect(await runChangeFilesGc(f.client, NOW)).toMatchObject({ ok: true, deleted: 1, failed: 0, alreadyGone: 1 })
  })

  it.each([
    ['조회 오류', { failRefs: true }],
    ['행 수(count) 없음 — 잘림을 확인할 수 없다', { noCount: true }],
  ])('참조 읽기 실패(%s) → stage refs, 아무것도 지우지 않는다', async (_n, opts) => {
    const f = fake([{ path: key('orphan.png'), createdAt: old }], [], opts)
    const res = await runChangeFilesGc(f.client, NOW)
    expect(res).toMatchObject({ ok: false, stage: 'refs' })
    expect(f.removed).toEqual([])
  })

  it.each([
    ['ws', 'ws'],
    ['p 폴더', `ws/${W}/p`],
    ['change-files 폴더', `ws/${W}/p/${PR}/change-files`],
    ['글 폴더', `ws/${W}/p/${PR}/change-files/${POST}`],
  ])('목록 조회(%s)가 실패하면 stage list, 아무것도 지우지 않는다', async (_n, failList) => {
    const f = fake([{ path: key('orphan.png'), createdAt: old }], [], { failList })
    expect(await runChangeFilesGc(f.client, NOW)).toEqual({ ok: false, stage: 'list', error: 'boom' })
    expect(f.removed).toEqual([])
  })

  it('보관된 워크스페이스는 목록도 읽지 않고 지우지도 않는다 — 다른 워크스페이스는 그대로 정리한다', async () => {
    const f = fake([{ path: key('a.png'), createdAt: old }, { path: key('b.png', POST, W2), createdAt: old }])
    const res = await runChangeFilesGc(f.client, NOW, new Set([W2]))
    expect(res).toMatchObject({ ok: true, scanned: 1, deleted: 1 })
    expect(f.removed.flat()).toEqual([key('a.png')])
    expect(f.store.has(key('b.png', POST, W2))).toBe(true)
    expect(f.listed.some((p) => p.startsWith(`ws/${W2}`))).toBe(false)
  })

  it('지울 것이 없으면 remove 를 부르지 않는다', async () => {
    const empty = fake([])
    expect(await runChangeFilesGc(empty.client, NOW)).toEqual({ ok: true, scanned: 0, deleted: 0, failed: 0, skippedYoung: 0, skippedNoTime: 0, skippedReferenced: 0, alreadyGone: 0 })
    expect(empty.removed).toEqual([])
  })

  it('삭제 실패·오류 없이 지워지지 않고 남은 객체는 failed 로 센다', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const err = fake([{ path: key('o.png'), createdAt: old }], [], { failRemove: true })
    expect(await runChangeFilesGc(err.client, NOW)).toMatchObject({ ok: true, deleted: 0, failed: 1 })
    expect(spy).toHaveBeenCalled()
    spy.mockRestore()
    const none = fake([{ path: key('o.png'), createdAt: old }], [], { removeNothing: true })
    expect(await runChangeFilesGc(none.client, NOW)).toMatchObject({ ok: true, deleted: 0, failed: 1, alreadyGone: 0 })
  })

  it('remove 가 모자란 뒤 글 폴더를 다시 나열하지 못하면 모자란 수를 failed 로 센다', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const f = fake([{ path: key('o.png'), createdAt: old }], [], { removeNothing: true, failListFrom: { prefix: `ws/${W}/p/${PR}/change-files/${POST}`, call: 2 } })
    expect(await runChangeFilesGc(f.client, NOW)).toMatchObject({ ok: true, deleted: 0, failed: 1, alreadyGone: 0 })
    expect(spy).toHaveBeenCalled()
    spy.mockRestore()
  })

  it('한 글 폴더가 1000건을 넘어도 전 페이지를 읽고 100건씩 지운다', async () => {
    const many = Array.from({ length: 1001 }, (_, i) => ({ path: key(`f${String(i).padStart(4, '0')}.png`), createdAt: old }))
    const f = fake(many)
    expect(await runChangeFilesGc(f.client, NOW)).toMatchObject({ ok: true, scanned: 1001, deleted: 1001, failed: 0 })
    expect(f.removed.map((r) => r.length)).toEqual([...Array(10).fill(100), 1])
  })
})

describe('GET /api/cron/change-files-gc', () => {
  const req = (headers: Record<string, string> = {}) => new Request('http://localhost/api/cron/change-files-gc', { headers })
  const BEARER = { authorization: 'Bearer gc-secret' }
  const stale = () => new Date(Date.now() - CHANGE_FILES_GRACE_MS - 60_000).toISOString()

  beforeEach(() => {
    vi.clearAllMocks()
    vi.unstubAllEnvs()
    vi.stubEnv('CRON_SECRET', 'gc-secret')
    mocks.archivedWorkspaceIds.mockResolvedValue(new Set())
  })

  it('CRON_SECRET 미설정이면 404, 헤더 없음·불일치는 401 — 클라이언트를 만들지 않는다', async () => {
    const cases: Record<string, string>[] = [{}, { authorization: 'Bearer wrong' }, { authorization: 'gc-secret' }]
    for (const headers of cases) {
      expect((await GET(req(headers))).status).toBe(401)
    }
    vi.stubEnv('CRON_SECRET', '')
    expect((await GET(req(BEARER))).status).toBe(404)
    expect(mocks.createAdminClient).not.toHaveBeenCalled()
  })

  it('정상 호출은 200 과 수량만(경로를 싣지 않는다)', async () => {
    const f = fake([{ path: key('orphan.png'), createdAt: stale() }, { path: key('linked.png'), createdAt: stale() }, { path: key('young.png'), createdAt: new Date().toISOString() }], [key('linked.png')])
    mocks.createAdminClient.mockReturnValue(f.client)
    const res = await GET(req(BEARER))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toEqual({ ok: true, scanned: 3, deleted: 1, failed: 0, skippedYoung: 1, skippedNoTime: 0, skippedReferenced: 1, alreadyGone: 0 })
    expect(JSON.stringify(body)).not.toContain('change-files')
    expect(mocks.archivedWorkspaceIds).toHaveBeenCalledWith(f.client)
  })

  it('보관된 워크스페이스는 건너뛴다', async () => {
    const f = fake([{ path: key('orphan.png'), createdAt: stale() }])
    mocks.createAdminClient.mockReturnValue(f.client)
    mocks.archivedWorkspaceIds.mockResolvedValue(new Set([W]))
    const res = await GET(req(BEARER))
    expect(await res.json()).toMatchObject({ ok: true, scanned: 0, deleted: 0 })
    expect(f.removed).toEqual([])
  })

  it('보관 목록을 못 읽으면 아무것도 지우지 않고 500 LIST_FAILED', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const f = fake([{ path: key('orphan.png'), createdAt: stale() }])
    mocks.createAdminClient.mockReturnValue(f.client)
    mocks.archivedWorkspaceIds.mockRejectedValue(new Error('workspaces down'))
    const res = await GET(req(BEARER))
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'LIST_FAILED' })
    expect(f.removed).toEqual([])
    spy.mockRestore()
  })

  it.each([
    ['목록', { failList: 'ws' }, 'LIST_FAILED'],
    ['참조', { failRefs: true }, 'REFS_FAILED'],
  ] as const)('%s 읽기 실패는 500 — "지울 것 없음"으로 위장하지 않는다', async (_n, opts, code) => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const f = fake([{ path: key('orphan.png'), createdAt: stale() }], [], opts)
    mocks.createAdminClient.mockReturnValue(f.client)
    const res = await GET(req(BEARER))
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: code })
    expect(f.removed).toEqual([])
    expect(spy).toHaveBeenCalled()
    spy.mockRestore()
  })

  it('삭제가 일부라도 실패하면 500 REMOVE_FAILED 와 수량', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const f = fake([{ path: key('orphan.png'), createdAt: stale() }], [], { failRemove: true })
    mocks.createAdminClient.mockReturnValue(f.client)
    const res = await GET(req(BEARER))
    expect(res.status).toBe(500)
    expect(await res.json()).toMatchObject({ error: 'REMOVE_FAILED', deleted: 0, failed: 1 })
    spy.mockRestore()
  })
})
