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
const old = new Date(NOW - CHANGE_FILES_GRACE_MS - 1).toISOString()
const edge = new Date(NOW - CHANGE_FILES_GRACE_MS).toISOString()
const young = new Date(NOW - 60_000).toISOString()

const key = (file: string, post = POST, w = W) => `ws/${w}/p/_/change-files/${post}/${file}`

type Obj = { path: string; createdAt: string | null }
type BucketOpts = { failList?: string; failRemove?: boolean; removeNothing?: boolean }
type RefOpts = { failRefs?: boolean; noCount?: boolean }

/** 경로 목록으로 버킷을, 키 목록으로 change_post_files 를 흉내 낸다 — list 는 한 단계 아래의 폴더(id null)와 객체를 돌려준다 */
function fake(objects: Obj[], refs: string[] = [], opts: BucketOpts & RefOpts = {}) {
  const store = new Map(objects.map((o) => [o.path, o.createdAt]))
  const listed: string[] = []
  const removed: string[][] = []
  const tables: string[] = []
  const ranges: [number, number][] = []
  const api = {
    list: vi.fn(async (prefix: string, o: { limit: number; offset: number }) => {
      listed.push(prefix)
      if (opts.failList === prefix) return { data: null, error: { message: 'boom' } }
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
      for (const p of paths) store.delete(p)
      return { data: paths.map((name) => ({ name })), error: null }
    }),
  }
  const storageFrom = vi.fn(() => api)
  type Refs = { data: { object_key: string }[] | null; error: { message: string } | null; count: number | null }
  const select = vi.fn<(columns: string, options: { count: 'exact' }) => { order: () => { range: (from: number, to: number) => Promise<Refs> } }>(() => ({
    order: () => ({
      range: async (from: number, to: number) => {
        ranges.push([from, to])
        if (opts.failRefs) return { data: null, error: { message: 'refs boom' }, count: null }
        return { data: refs.slice(from, to + 1).map((object_key) => ({ object_key })), error: null, count: opts.noCount ? null : refs.length }
      },
    }),
  }))
  const client: ChangeFilesGcClient = {
    storage: { from: storageFrom },
    from: (table: string) => { tables.push(table); return { select } },
  }
  return { client, storageFrom, select, listed, removed, store, tables, ranges }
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
    expect(res).toEqual({ ok: true, scanned: 6, deleted: 2, failed: 0, skippedYoung: 2, skippedNoTime: 1, skippedReferenced: 1 })
    expect(f.storageFrom).toHaveBeenCalledWith('change-files')
    expect(f.tables).toEqual(['change_post_files'])
    expect(f.select).toHaveBeenCalledWith('object_key', { count: 'exact' })
    expect(f.removed.flat().sort()).toEqual([key('b-orphan.png'), key('f-orphan.pdf', POST2)].sort())
    expect(f.store.has(key('a-linked.png'))).toBe(true)
  })

  it('ws/<w>/p/_/change-files/<글>/<파일> 만 내려간다 — 다른 접두·프로젝트 폴더는 나열하지 않는다', async () => {
    const f = fake([
      { path: key('orphan.png'), createdAt: old },
      { path: `ws/${W}/p/${POST}/change-files/${POST}/x.png`, createdAt: old },   // 프로젝트 폴더 — 이 잡의 키가 아니다
      { path: `ws/${W}/p/_/other/${POST}/x.png`, createdAt: old },
      { path: `ws/${W}/stray.png`, createdAt: old },
      { path: `ws/${W}/p/_/change-files/loose.png`, createdAt: old },            // 글 폴더 밖의 객체 — 키 꼴이 아니다
      { path: `elsewhere/${W}/x.png`, createdAt: old },
    ])
    const res = await runChangeFilesGc(f.client, NOW)
    expect(res).toMatchObject({ ok: true, scanned: 1, deleted: 1 })
    expect(f.removed.flat()).toEqual([key('orphan.png')])
    expect(f.listed.some((p) => p.startsWith(`ws/${W}/p/${POST}`) || p.includes('/other'))).toBe(false)
  })

  it('참조 키를 끝까지 읽는다(1000건을 넘으면 다음 범위까지)', async () => {
    const refs = Array.from({ length: 1001 }, (_, i) => key(`r${String(i).padStart(4, '0')}.png`))
    const f = fake([{ path: refs[1000], createdAt: old }, { path: key('orphan.png'), createdAt: old }], refs)
    expect(await runChangeFilesGc(f.client, NOW)).toMatchObject({ ok: true, scanned: 2, deleted: 1, skippedReferenced: 1 })
    expect(f.ranges).toEqual([[0, 999], [1000, 1999]])
    expect(f.removed.flat()).toEqual([key('orphan.png')])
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
    ['change-files 폴더', `ws/${W}/p/_/change-files`],
    ['글 폴더', `ws/${W}/p/_/change-files/${POST}`],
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
    expect(await runChangeFilesGc(empty.client, NOW)).toEqual({ ok: true, scanned: 0, deleted: 0, failed: 0, skippedYoung: 0, skippedNoTime: 0, skippedReferenced: 0 })
    expect(empty.removed).toEqual([])
  })

  it('삭제 실패·지워지지 않은 객체는 failed 로 센다', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const err = fake([{ path: key('o.png'), createdAt: old }], [], { failRemove: true })
    expect(await runChangeFilesGc(err.client, NOW)).toMatchObject({ ok: true, deleted: 0, failed: 1 })
    expect(spy).toHaveBeenCalled()
    spy.mockRestore()
    const none = fake([{ path: key('o.png'), createdAt: old }], [], { removeNothing: true })
    expect(await runChangeFilesGc(none.client, NOW)).toMatchObject({ ok: true, deleted: 0, failed: 1 })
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
    expect(body).toEqual({ ok: true, scanned: 3, deleted: 1, failed: 0, skippedYoung: 1, skippedNoTime: 0, skippedReferenced: 1 })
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
