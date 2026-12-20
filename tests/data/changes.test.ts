import { beforeEach, describe, expect, it, vi } from 'vitest'

// 변화관리 로더(src/lib/data/changes.ts) — 세션 클라이언트 체인을 가짜로 두고 부른 메서드·인자를 기록한다.
// 커서는 PostgREST 원문(µs) 그대로, 검색어는 ilikeOrPattern 으로 글자 그대로, 실패는 빈 목록으로 위장하지 않는다.
type Call = [string, ...unknown[]]
type Res = { data: unknown; error: { message: string } | null }
const state = vi.hoisted(() => ({
  calls: new Map<string, Call[]>(),
  results: new Map<string, Res>(),
}))
function builder(table: string) {
  const record = (c: Call) => { state.calls.set(table, [...(state.calls.get(table) ?? []), c]) }
  const b: Record<string, unknown> = {}
  for (const m of ['select', 'eq', 'or', 'order', 'limit', 'in']) b[m] = (...a: unknown[]) => { record([m, ...a]); return b }
  b.then = (ok: (r: Res) => unknown, bad: (e: unknown) => unknown) =>
    Promise.resolve(state.results.get(table) ?? { data: [], error: null }).then(ok, bad)
  return b
}
const from = vi.fn((table: string) => builder(table))
vi.mock('@/lib/supabase/server', () => ({ createServerClient: async () => ({ from }) }))
// 이름은 service_role(adminFor)로 읽는다 — 세션 profiles_read 가 워크스페이스를 떠난 계정을 가리기 때문
const adminFrom = vi.fn((table: string) => builder(table))
const adminFor = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase/adminFor', () => ({ adminFor: (...a: unknown[]) => adminFor(...a) }))

import { listChangePosts, getChangePost } from '@/lib/data/changes'
import { ilikeOrPattern } from '@/lib/domain/minutes'

const W = 'aaaaaaaa-1111-4111-8111-111111111111'
const PR = 'bbbbbbbb-2222-4222-8222-222222222222'
const pid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const MICROS = '2026-12-20T00:00:00.123456+00:00'
function post(n: number, over: Record<string, unknown> = {}) {
  return { id: pid(n), title: `제목${n}`, body: `본문${n}`, version: 1, created_at: `2026-12-${String(30 - (n % 20)).padStart(2, '0')}T00:00:00+00:00`, created_by: 'u-a', updated_at: null, updated_by: null, ...over }
}
const calls = (t: string) => state.calls.get(t) ?? []
const orArgs = (t: string) => calls(t).filter(c => c[0] === 'or').map(c => c[1])

beforeEach(() => {
  state.calls.clear(); state.results.clear(); from.mockClear(); adminFrom.mockClear()
  adminFor.mockReset()
  adminFor.mockImplementation((scope: { workspaceId: string }) => ({ ...scope, admin: { from: adminFrom } }))
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('listChangePosts — 쿼리 모양', () => {
  it('프로젝트로 거르고 created_at desc, id desc 로 21건을 묻는다', async () => {
    state.results.set('change_posts', { data: [post(1)], error: null })
    state.results.set('profiles', { data: [{ user_id: 'u-a', display_name: '가' }], error: null })
    const r = await listChangePosts(PR, W, { q: '', cursor: null })
    expect(r.ok).toBe(true)
    const c = calls('change_posts')
    expect(c).toContainEqual(['select', 'id, title, body, version, created_at, created_by, updated_at, updated_by'])
    expect(c).toContainEqual(['eq', 'project_id', PR])
    expect(c.filter(x => x[0] === 'order')).toEqual([['order', 'created_at', { ascending: false }], ['order', 'id', { ascending: false }]])
    expect(c).toContainEqual(['limit', 21])
    expect(orArgs('change_posts')).toEqual([])   // 검색어·커서가 없으면 .or 없음
  })

  it('cursorKeepsMicros — 21행이면 20건만 돌리고 nextCursor 는 20번째의 원문 created_at(µs)·id', async () => {
    const rows = Array.from({ length: 21 }, (_, i) => post(i + 1))
    rows[19] = post(20, { created_at: MICROS })
    state.results.set('change_posts', { data: rows, error: null })
    const r = await listChangePosts(PR, W, { q: '', cursor: null })
    if (!r.ok) throw new Error(r.error)
    expect(r.posts).toHaveLength(20)
    expect(r.nextCursor).toBe(`${MICROS}|${pid(20)}`)
  })

  it('20행 이하면 nextCursor 는 null', async () => {
    state.results.set('change_posts', { data: Array.from({ length: 20 }, (_, i) => post(i + 1)), error: null })
    const r = await listChangePosts(PR, W, { q: '', cursor: null })
    if (!r.ok) throw new Error(r.error)
    expect(r.posts).toHaveLength(20)
    expect(r.nextCursor).toBeNull()
  })

  it('cursorKeepsMicros — 커서 입력의 .or 인자가 원문 µs 시각 + id 타이브레이크', async () => {
    const id = pid(7)
    await listChangePosts(PR, W, { q: '', cursor: { createdAt: MICROS, id } })
    expect(orArgs('change_posts')).toEqual([`created_at.lt.${MICROS},and(created_at.eq.${MICROS},id.lt.${id})`])
  })

  it('searchIsLiteral — 필터 문법 글자가 든 검색어는 따옴표 안의 글자 그대로', async () => {
    await listChangePosts(PR, W, { q: 'a,b)or(id.eq.1', cursor: null })
    expect(orArgs('change_posts')).toEqual(['title.ilike."%a,b)or(id.eq.1%",body.ilike."%a,b)or(id.eq.1%"'])
  })

  it('searchIsLiteral — , ( ) % _ " \\ 모두 ilikeOrPattern 으로 이스케이프된다', async () => {
    const q = 'x,()%_"\\y'
    await listChangePosts(PR, W, { q, cursor: null })
    const pat = ilikeOrPattern(q)
    expect(pat).toBe('"%x,()\\\\%\\\\_\\"\\\\\\\\y%"')
    expect(orArgs('change_posts')).toEqual([`title.ilike.${pat},body.ilike.${pat}`])
  })

  it('queryIsNfc — NFD 검색어는 NFC 패턴으로(공백도 다듬는다)', async () => {
    const nfd = '  변화'.normalize('NFD') + ' '
    expect(nfd).not.toBe('변화')
    await listChangePosts(PR, W, { q: nfd, cursor: null })
    expect(orArgs('change_posts')).toEqual([`title.ilike.${ilikeOrPattern('변화')},body.ilike.${ilikeOrPattern('변화')}`])
  })

  it('검색어와 커서를 함께 주면 .or 두 번 — PostgREST 는 or= 매개변수들을 AND 로 묶는다(로컬 실측: 25건 일치, 20+5 쪽, 중복·누락 0)', async () => {
    await listChangePosts(PR, W, { q: '용어', cursor: { createdAt: MICROS, id: pid(3) } })
    expect(orArgs('change_posts')).toEqual([
      `title.ilike.${ilikeOrPattern('용어')},body.ilike.${ilikeOrPattern('용어')}`,
      `created_at.lt.${MICROS},and(created_at.eq.${MICROS},id.lt.${pid(3)})`,
    ])
  })

  it('공백만인 검색어는 검색하지 않는다', async () => {
    await listChangePosts(PR, W, { q: '   ', cursor: null })
    expect(orArgs('change_posts')).toEqual([])
  })
})

describe('listChangePosts — 첨부·이름', () => {
  it('글이 0건이면 files·profiles 를 부르지 않는다', async () => {
    state.results.set('change_posts', { data: [], error: null })
    const r = await listChangePosts(PR, W, { q: '', cursor: null })
    expect(r).toEqual({ ok: true, posts: [], nextCursor: null })
    expect(from.mock.calls.map(c => c[0])).toEqual(['change_posts'])
    expect(adminFor).not.toHaveBeenCalled()
  })

  it('그 페이지 글 id 로 파일을 한 번, 작성·수정자 id 로 이름을 한 번 읽어 붙인다', async () => {
    state.results.set('change_posts', { data: [post(1, { updated_at: '2026-12-21T00:00:00+00:00', updated_by: 'u-b' }), post(2)], error: null })
    state.results.set('change_post_files', { data: [
      { id: 'f2', post_id: pid(1), original_name: 'b.pdf', mime: 'application/pdf', byte_size: 20, position: 1 },
      { id: 'f1', post_id: pid(1), original_name: 'a.png', mime: 'image/png', byte_size: 10, position: 0 },
    ], error: null })
    state.results.set('profiles', { data: [{ user_id: 'u-a', display_name: '가' }, { user_id: 'u-b', display_name: '나' }], error: null })
    const r = await listChangePosts(PR, W, { q: '', cursor: null })
    if (!r.ok) throw new Error(r.error)
    expect(from.mock.calls.map(c => c[0]).sort()).toEqual(['change_post_files', 'change_posts'])   // 세션은 글·첨부만
    expect(adminFor).toHaveBeenCalledWith({ workspaceId: W })
    expect(adminFrom.mock.calls.map(c => c[0])).toEqual(['profiles'])                            // 이름만 service_role
    const fc = calls('change_post_files')
    expect(fc).toContainEqual(['select', 'id, post_id, original_name, mime, byte_size, position'])
    expect(fc).toContainEqual(['eq', 'project_id', PR])
    expect(fc).toContainEqual(['in', 'post_id', [pid(1), pid(2)]])
    expect(fc).toContainEqual(['order', 'position', { ascending: true }])
    const pc = calls('profiles')
    expect(pc).toContainEqual(['select', 'user_id, display_name'])
    const ids = pc.find(c => c[0] === 'in')
    expect(ids?.[1]).toBe('user_id')
    expect([...(ids?.[2] as string[])].sort()).toEqual(['u-a', 'u-b'])
    const [p1, p2] = r.posts
    expect(p1).toMatchObject({ id: pid(1), title: '제목1', body: '본문1', version: 1, createdBy: 'u-a', createdByName: '가', updatedAt: '2026-12-21T00:00:00+00:00', updatedByName: '나' })
    // 파일은 position 순(조회가 정렬해 준 순서) — 가짜는 정렬하지 않으니 로더가 받은 순서를 지키는지만 본다
    expect(p1.files).toEqual([
      { id: 'f2', name: 'b.pdf', size: 20, mime: 'application/pdf', preview: false },
      { id: 'f1', name: 'a.png', size: 10, mime: 'image/png', preview: true },
    ])
    expect(p2).toMatchObject({ files: [], updatedAt: null, updatedByName: null })
  })

  it('files 조회 오류 → { ok: false }(첨부 없음으로 위장하지 않는다)', async () => {
    state.results.set('change_posts', { data: [post(1)], error: null })
    state.results.set('change_post_files', { data: null, error: { message: 'boom' } })
    const r = await listChangePosts(PR, W, { q: '', cursor: null })
    expect(r.ok).toBe(false)
    expect(console.error).toHaveBeenCalled()
  })

  it('글 조회 오류 → { ok: false }(빈 목록으로 위장하지 않는다)', async () => {
    state.results.set('change_posts', { data: null, error: { message: 'invalid input syntax' } })
    const r = await listChangePosts(PR, W, { q: '', cursor: null })
    expect(r.ok).toBe(false)
    expect(console.error).toHaveBeenCalled()
  })

  it('profiles 오류 → ok 이고 이름은 \'\'(모름)', async () => {
    state.results.set('change_posts', { data: [post(1, { updated_at: '2026-12-21T00:00:00+00:00', updated_by: 'u-b' })], error: null })
    state.results.set('profiles', { data: null, error: { message: 'boom' } })
    const r = await listChangePosts(PR, W, { q: '', cursor: null })
    if (!r.ok) throw new Error(r.error)
    expect(r.posts[0]).toMatchObject({ createdByName: '', updatedByName: '' })
    expect(console.error).toHaveBeenCalled()
  })

  it('created_by null(계정 삭제) → createdByName null, 이름표에 없는 id → \'\'', async () => {
    state.results.set('change_posts', { data: [post(1, { created_by: null, updated_at: '2026-12-21T00:00:00+00:00', updated_by: 'u-x' })], error: null })
    state.results.set('profiles', { data: [], error: null })
    const r = await listChangePosts(PR, W, { q: '', cursor: null })
    if (!r.ok) throw new Error(r.error)
    expect(r.posts[0].createdBy).toBeNull()
    expect(r.posts[0].createdByName).toBeNull()
    expect(r.posts[0].updatedByName).toBe('')
  })

  it('수정 시각은 있는데 수정자가 null(계정 삭제) → updatedByName null', async () => {
    state.results.set('change_posts', { data: [post(1, { updated_at: '2026-12-21T00:00:00+00:00', updated_by: null })], error: null })
    const r = await listChangePosts(PR, W, { q: '', cursor: null })
    if (!r.ok) throw new Error(r.error)
    expect(r.posts[0].updatedByName).toBeNull()
  })
})

describe('listChangePosts — 이름(service_role, 읽기 전용)', () => {
  it('워크스페이스를 떠난 계정(세션 profiles_read 로는 안 보이는 행)도 이름이 보인다 — 이름은 세션이 아니라 adminFor 로 읽는다', async () => {
    state.results.set('change_posts', { data: [post(1, { created_by: 'u-left' })], error: null })
    state.results.set('profiles', { data: [{ user_id: 'u-left', display_name: '떠난 사람' }], error: null })
    const r = await listChangePosts(PR, W, { q: '', cursor: null })
    if (!r.ok) throw new Error(r.error)
    expect(r.posts[0].createdByName).toBe('떠난 사람')
    expect(from).not.toHaveBeenCalledWith('profiles')
    expect(calls('profiles')).toEqual([['select', 'user_id, display_name'], ['in', 'user_id', ['u-left']]])
  })

  it('작성·수정자가 모두 null(삭제된 계정)이면 이름 조회를 하지 않고 null 로 둔다', async () => {
    state.results.set('change_posts', { data: [post(1, { created_by: null })], error: null })
    const r = await listChangePosts(PR, W, { q: '', cursor: null })
    if (!r.ok) throw new Error(r.error)
    expect(r.posts[0].createdByName).toBeNull()
    expect(adminFor).not.toHaveBeenCalled()
  })

  it('adminFor 가 throw 해도 목록은 ok — 이름은 \'\'(모름)이지 null(삭제)이 아니다', async () => {
    adminFor.mockImplementation(() => { throw new Error('adminFor: 스코프 id 가 올바르지 않다') })
    state.results.set('change_posts', { data: [post(1, { created_by: 'u-a' })], error: null })
    const r = await listChangePosts(PR, W, { q: '', cursor: null })
    if (!r.ok) throw new Error(r.error)
    expect(r.posts[0].createdByName).toBe('')
    expect(console.error).toHaveBeenCalled()
  })
})

describe('getChangePost', () => {
  it('프로젝트·id 로 한 건을 읽어 같은 모양으로 돌린다', async () => {
    state.results.set('change_posts', { data: [post(1)], error: null })
    state.results.set('profiles', { data: [{ user_id: 'u-a', display_name: '가' }], error: null })
    const r = await getChangePost(PR, W, pid(1))
    if (!r.ok) throw new Error(r.error)
    expect(r.post).toMatchObject({ id: pid(1), createdBy: 'u-a', createdByName: '가', files: [] })
    const c = calls('change_posts')
    expect(c).toContainEqual(['eq', 'project_id', PR])
    expect(c).toContainEqual(['eq', 'id', pid(1)])
  })

  it('없으면(다른 프로젝트 id 포함) 오류', async () => {
    state.results.set('change_posts', { data: [], error: null })
    const r = await getChangePost(PR, W, pid(1))
    expect(r.ok).toBe(false)
  })

  it('조회 오류 → 오류', async () => {
    state.results.set('change_posts', { data: null, error: { message: 'boom' } })
    expect((await getChangePost(PR, W, pid(1))).ok).toBe(false)
  })
})
