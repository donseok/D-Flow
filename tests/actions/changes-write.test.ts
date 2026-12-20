import { beforeEach, describe, expect, it, vi } from 'vitest'

// 변화관리 쓰기 액션(src/app/actions/changes.ts — prepareChangeUpload·createChangePost·updateChangePost).
// 순서: 워크스페이스 관리자 가드 → 모듈 관문 → 입력 검증 → (service_role) 업로드 서명·바이트 판정·RPC. 거부는 그 뒤 단계에 닿지 않는다.
// RPC 의 p_actor 는 가드 결과의 userId 뿐이고, 수정에서 뺀 파일은 RPC 성공 뒤에만 지운다(noRemoveOnRpcFailure).
const h = vi.hoisted(() => ({
  requireWorkspaceAdmin: vi.fn(),
  getChangePost: vi.fn(),
  adminFor: vi.fn(),
  rpc: vi.fn(),
  createSignedUploadUrl: vi.fn(),
  createSignedUrl: vi.fn(),
  info: vi.fn(),
  remove: vi.fn(),
  storageFrom: vi.fn(),
  revalidatePath: vi.fn(),
  fetch: vi.fn(),
  ranges: [] as string[],
  // 세션 조회 — 표마다 결과
  session: {} as Record<string, { data?: unknown; count?: number | null; error: { message: string } | null }>,
  sessionCalls: [] as unknown[][],
  heads: {} as Record<string, { bytes: number[]; type: string | null; status?: number; size?: number }>,
  // service_role 표 읽기(새 글 id 의 전역 확인)
  adminRows: { data: [] as unknown[] | null, error: null as { message: string } | null },
  adminCalls: [] as unknown[][],
}))
vi.mock('@/lib/authz', () => ({ requireWorkspaceAdmin: (...a: unknown[]) => h.requireWorkspaceAdmin(...a), getActor: vi.fn() }))
vi.mock('@/lib/data/changes', () => ({ getChangePost: (...a: unknown[]) => h.getChangePost(...a), listChangePosts: vi.fn() }))
vi.mock('@/lib/supabase/adminFor', () => ({ adminFor: (...a: unknown[]) => h.adminFor(...a) }))
vi.mock('next/cache', () => ({ revalidatePath: (...a: unknown[]) => h.revalidatePath(...a) }))
vi.mock('@/lib/supabase/server', () => ({
  createServerClient: async () => ({
    from: (table: string) => {
      const b: Record<string, unknown> = {}
      for (const m of ['select', 'eq', 'in', 'limit']) b[m] = (...a: unknown[]) => { h.sessionCalls.push([table, m, ...a]); return b }
      b.then = (ok: (r: unknown) => unknown, bad: (e: unknown) => unknown) =>
        Promise.resolve(h.session[table] ?? { data: [], count: 0, error: null }).then(ok, bad)
      return b
    },
    storage: { from: () => { throw new Error('세션 저장소 접근 금지(서명은 service_role)') } },
  }),
}))

import { createChangePost, prepareChangeUpload, updateChangePost } from '@/app/actions/changes'
import { requireModule } from '@/lib/modules/gate'
import { ERR_DENIED, ERR_MISSING, ERR_MODULE_DISABLED } from '@/lib/authz/errors'
import { CHANGE_BUCKET, makeChangeFileKey } from '@/lib/domain/changePosts'
import { serverKoTranslate } from '@/lib/i18n/serverDict'
import { makeActor } from '../fixtures/actor'

const WS = 'aaaaaaaa-1111-4111-8111-111111111111'
const WS_B = 'bbbbbbbb-2222-4222-8222-222222222222'
const POST = 'cccccccc-3333-4333-8333-333333333333'
const POST_B = 'dddddddd-4444-4444-8444-444444444444'
const F1 = 'eeeeeeee-5555-4555-8555-555555555555'
const F2 = 'ffffffff-6666-4666-8666-666666666666'
const REQ = '12345678-7777-4777-8777-777777777777'
const ADMIN = makeActor({ userId: 'u-admin', workspaceRoles: new Map([[WS, 'admin']]) })
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52]
const HTML = [...'<html><body>x</b'].map(c => c.charCodeAt(0))
const t = serverKoTranslate

const key = (fid: string, name = 'a.png', post = POST, ws = WS) => makeChangeFileKey(ws, post, fid, name)
const nf = (fid: string, over: Record<string, unknown> = {}) => ({ fileId: fid, objectKey: key(fid), name: 'a.png', mime: 'image/png', ...over })
const createInput = (over: Record<string, unknown> = {}) => ({ requestId: REQ, postId: POST, title: '표준 용어 변경', body: '본문', newFiles: [], ...over })
const updateInput = (over: Record<string, unknown> = {}) => ({ expectedVersion: 2, title: '제목', body: '본문', keepFileIds: [], newFiles: [], ...over })
const POST_VIEW = { id: POST, title: '표준 용어 변경', body: '본문', version: 1, createdAt: 'x', createdByName: 'A', updatedAt: null, updatedByName: null, files: [] }

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  h.requireWorkspaceAdmin.mockResolvedValue({ ok: true, actor: ADMIN })
  vi.mocked(requireModule).mockResolvedValue({ ok: true })
  h.storageFrom.mockImplementation(() => ({ createSignedUploadUrl: h.createSignedUploadUrl, createSignedUrl: h.createSignedUrl, info: h.info, remove: h.remove }))
  const adminFrom = (table: string) => {
    const b: Record<string, unknown> = {}
    for (const m of ['select', 'eq', 'limit']) b[m] = (...a: unknown[]) => { h.adminCalls.push([table, m, ...a]); return b }
    b.then = (ok: (r: unknown) => unknown, bad: (e: unknown) => unknown) => Promise.resolve(h.adminRows).then(ok, bad)
    return b
  }
  h.adminFor.mockImplementation((scope: { workspaceId: string }) => ({ ...scope, admin: { rpc: h.rpc, storage: { from: h.storageFrom }, from: adminFrom } }))
  h.adminRows = { data: [], error: null }
  h.adminCalls = []
  h.createSignedUploadUrl.mockImplementation(async (k: string) => ({ data: { signedUrl: `https://s/up/${k}?token=tk`, token: `tk-${k}`, path: k }, error: null }))
  h.createSignedUrl.mockImplementation(async (k: string) => ({ data: { signedUrl: `https://s/get/${encodeURIComponent(k)}` }, error: null }))
  h.remove.mockResolvedValue({ data: [], error: null })
  h.rpc.mockResolvedValue({ data: { status: 'created', id: POST, version: 1 }, error: null })
  h.getChangePost.mockResolvedValue({ ok: true, post: POST_VIEW })
  h.session = {}
  h.sessionCalls = []
  h.heads = {}
  h.ranges = []
  const headOf = (k: string) => h.heads[k] ?? { bytes: PNG, type: 'image/png' }
  h.info.mockImplementation(async (k: string) => {
    const x = headOf(k)
    return { data: { size: x.size ?? x.bytes.length, contentType: x.type }, error: null }
  })
  h.fetch.mockImplementation(async (url: string, init?: { headers?: Record<string, string> }) => {
    const x = headOf(decodeURIComponent(url.replace('https://s/get/', '')))
    h.ranges.push(init?.headers?.Range ?? '(없음)')   // 단언은 호출 뒤에 — 여기서 던지면 inspectUploaded 의 catch 가 삼킨다
    return new Response(new Uint8Array(x.bytes.slice(0, 16)), { status: x.status ?? 206 })
  })
  vi.stubGlobal('fetch', h.fetch)
})

describe('관문 순서 — 가드 → 모듈 → 검증', () => {
  const calls: Array<[string, () => Promise<unknown>]> = [
    ['prepareChangeUpload', () => prepareChangeUpload(WS, { postId: null, existingCount: 0, files: [{ name: 'a.png', size: 1 }] })],
    ['createChangePost', () => createChangePost(WS, createInput())],
    ['updateChangePost', () => updateChangePost(WS, POST, updateInput())],
  ]

  it.each(calls)('%s — 가드 거부면 모듈·서명·RPC 미호출, 가드의 오류 그대로', async (_n, run) => {
    h.requireWorkspaceAdmin.mockResolvedValue({ ok: false, error: ERR_DENIED })
    expect(await run()).toEqual({ ok: false, error: ERR_DENIED })
    expect(h.requireWorkspaceAdmin).toHaveBeenCalledWith(WS)
    expect(requireModule).not.toHaveBeenCalled()
    expect(h.adminFor).not.toHaveBeenCalled()
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it.each(calls)('%s — 모듈 꺼짐 → ERR_MODULE_DISABLED, 검증·서명·RPC 미호출. 관문은 그 워크스페이스의 changes', async (_n, run) => {
    vi.mocked(requireModule).mockResolvedValue({ ok: false, error: ERR_MODULE_DISABLED })
    expect(await run()).toEqual({ ok: false, error: ERR_MODULE_DISABLED })
    expect(requireModule).toHaveBeenCalledWith({ workspaceId: WS }, 'changes')
    expect(h.adminFor).not.toHaveBeenCalled()
    expect(h.rpc).not.toHaveBeenCalled()
    expect(h.sessionCalls).toEqual([])
  })

  it('플랫폼 관리자 가드가 통과해도 uuid 가 아닌 워크스페이스 id 는 ERR_MISSING(service_role 미생성)', async () => {
    for (const bad of ['ws-1', '']) {
      expect(await createChangePost(bad, createInput())).toEqual({ ok: false, error: ERR_MISSING })
    }
    expect(h.adminFor).not.toHaveBeenCalled()
    expect(h.rpc).not.toHaveBeenCalled()
  })
})

describe('createChangePost', () => {
  it('빈 제목 → 사전 changes.err.titleRequired, RPC 미호출', async () => {
    expect(await createChangePost(WS, createInput({ title: '   ' }))).toEqual({ ok: false, error: t('changes.err.titleRequired') })
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('검증 오류는 모두 사전 문구다(titleInvalid·bodyInvalid 포함)', async () => {
    const cases: Array<[Record<string, unknown>, Parameters<typeof t>[0]]> = [
      [{ title: 'a'.repeat(121) }, 'changes.err.titleTooLong'],
      [{ title: 'a\nb' }, 'changes.err.titleNewline'],
      [{ title: 'a\u0000b' }, 'changes.err.titleInvalid'],
      [{ body: '' }, 'changes.err.bodyRequired'],
      [{ body: 'a'.repeat(3001) }, 'changes.err.bodyTooLong'],
      [{ body: 'a\uD800b' }, 'changes.err.bodyInvalid'],
    ]
    for (const [over, k] of cases) {
      const r = await createChangePost(WS, createInput(over))
      expect(r).toEqual({ ok: false, error: t(k) })
      expect(t(k)).not.toBe(k)   // 사전에 문구가 있다(키가 그대로 새지 않는다)
    }
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('RPC 인자 — p_actor 는 가드의 userId(입력에 다른 id 를 넣어도), 정규화한 제목·본문, 첨부는 바이트 판정한 mime', async () => {
    const r = await createChangePost(WS, { ...createInput({ title: ' 제목 ', newFiles: [nf(F1)] }), actor: 'u-evil', p_actor: 'u-evil' } as never)
    expect(r).toEqual({ ok: true, status: 'created', post: POST_VIEW })
    expect(h.adminFor).toHaveBeenCalledWith({ workspaceId: WS })
    expect(h.rpc).toHaveBeenCalledTimes(1)
    expect(h.rpc).toHaveBeenCalledWith('create_change_post', {
      p_actor: 'u-admin', p_workspace_id: WS, p_post_id: POST, p_request_id: REQ, p_title: '제목', p_body: '본문',
      p_files: [{ id: F1, object_key: key(F1), original_name: 'a.png', mime: 'image/png' }],
    })
    expect(h.createSignedUrl).toHaveBeenCalledWith(key(F1), 60)
    expect(h.revalidatePath).toHaveBeenCalledWith('/w/[slug]/changes', 'page')
    expect(h.getChangePost).toHaveBeenCalledWith(WS, POST)
  })

  it('이미지 판별 — HTML 바이트에 image/png 를 주장하면 application/octet-stream 로 저장한다', async () => {
    h.heads[key(F1)] = { bytes: HTML, type: 'application/octet-stream' }
    await createChangePost(WS, createInput({ newFiles: [nf(F1)] }))
    expect(h.rpc.mock.calls[0][1].p_files[0].mime).toBe('application/octet-stream')
  })

  it('이미지 판별 — 저장된 Content-Type 이 바이트 판정과 다르면(image/png 바이트·octet-stream 저장) 미리보기 없이 저장한다', async () => {
    h.heads[key(F1)] = { bytes: PNG, type: 'application/octet-stream' }
    await createChangePost(WS, createInput({ newFiles: [nf(F1)] }))
    expect(h.rpc.mock.calls[0][1].p_files[0].mime).toBe('application/octet-stream')
  })

  it('Range 끝은 객체 크기 안으로 — 10바이트 객체는 bytes=0-9, 0바이트 객체는 읽지 않는다', async () => {
    h.heads[key(F1)] = { bytes: HTML.slice(0, 10), type: 'application/octet-stream' }
    h.heads[key(F2)] = { bytes: [], type: 'application/octet-stream' }
    await createChangePost(WS, createInput({ newFiles: [nf(F1), nf(F2, { objectKey: key(F2) })] }))
    expect(h.ranges).toEqual(['bytes=0-9'])
    expect(h.rpc).toHaveBeenCalledTimes(1)
  })

  it('16바이트 이상 객체는 bytes=0-15', async () => {
    await createChangePost(WS, createInput({ newFiles: [nf(F1)] }))
    expect(h.ranges).toEqual(['bytes=0-15'])
  })

  it('이미지 Content-Type 으로 저장됐는데 바이트가 다르면(HTML 바이트·image/png) 저장하지 않는다', async () => {
    h.heads[key(F1)] = { bytes: HTML, type: 'image/png' }
    expect(await createChangePost(WS, createInput({ newFiles: [nf(F1)] }))).toEqual({ ok: false, error: t('changes.err.fileMissing'), code: 'fileMissing' })
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('정보 조회 실패는 닫는다 — 객체 없음은 fileMissing, 그 밖(오류·throw)은 saveFailed, RPC 미호출', async () => {
    h.info.mockResolvedValueOnce({ data: null, error: { message: 'Object not found', status: 400, statusCode: '404' } })
    expect(await createChangePost(WS, createInput({ newFiles: [nf(F1)] }))).toEqual({ ok: false, error: t('changes.err.fileMissing'), code: 'fileMissing' })
    h.info.mockResolvedValueOnce({ data: null, error: { message: 'fetch failed' } })
    expect(await createChangePost(WS, createInput({ newFiles: [nf(F1)] }))).toEqual({ ok: false, error: t('changes.err.saveFailed') })
    h.info.mockRejectedValueOnce(new Error('socket hang up'))
    expect(await createChangePost(WS, createInput({ newFiles: [nf(F1)] }))).toEqual({ ok: false, error: t('changes.err.saveFailed') })
    expect(h.fetch).not.toHaveBeenCalled()
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('저장된 Content-Type 이 비어 있으면 저장하지 않는다(모르는 형식은 닫는다)', async () => {
    h.heads[key(F1)] = { bytes: PNG, type: null }
    expect(await createChangePost(WS, createInput({ newFiles: [nf(F1)] }))).toEqual({ ok: false, error: t('changes.err.fileMissing'), code: 'fileMissing' })
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('한 요청에 같은 파일 id·키가 두 번이면 RPC 앞에서 fileDuplicate', async () => {
    const dupId = [nf(F1), nf(F1)]
    const dupKey = [nf(F1), nf(F2, { objectKey: key(F1) })]
    for (const files of [dupId]) {
      expect(await createChangePost(WS, createInput({ newFiles: files }))).toEqual({ ok: false, error: t('changes.err.fileDuplicate') })
    }
    // 다른 id 에 같은 키는 키 검사(파일 id 접두)에서 먼저 막힌다 — 어느 쪽이든 RPC 는 부르지 않는다
    expect((await createChangePost(WS, createInput({ newFiles: dupKey }))).ok).toBe(false)
    expect(await updateChangePost(WS, POST, updateInput({ newFiles: dupId }))).toEqual({ ok: false, error: t('changes.err.fileDuplicate') })
    expect(h.createSignedUrl).not.toHaveBeenCalled()
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('저장된 Content-Type 이 이미지도 octet-stream 도 아니면(text/html) 저장하지 않는다 — fileMissing', async () => {
    h.heads[key(F1)] = { bytes: HTML, type: 'text/html; charset=utf-8' }
    const r = await createChangePost(WS, createInput({ newFiles: [nf(F1, { name: 'x.html', mime: 'text/html' })] }))
    expect(r).toEqual({ ok: false, error: t('changes.err.fileMissing'), code: 'fileMissing' })
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('바이트 읽기 실패는 로그하고 미리보기만 뺀다(주장한 이미지 mime 은 octet-stream), 이미지가 아닌 주장은 형식이 맞으면 그대로', async () => {
    h.fetch.mockRejectedValue(new Error('network'))
    h.heads[key(F2, 'b.pdf')] = { bytes: HTML, type: 'application/octet-stream' }
    await createChangePost(WS, createInput({ newFiles: [nf(F1), nf(F2, { objectKey: key(F2, 'b.pdf'), name: 'b.pdf', mime: 'application/pdf' })] }))
    const files = h.rpc.mock.calls[0][1].p_files
    expect(files.map((f: { mime: string }) => f.mime)).toEqual(['application/octet-stream', 'application/pdf'])
    expect(console.error).toHaveBeenCalled()
  })

  it('주장 mime 이 형식에 안 맞으면 octet-stream, 원본 이름의 제어 문자는 지운다', async () => {
    h.heads[key(F1)] = { bytes: HTML, type: 'application/octet-stream' }
    await createChangePost(WS, createInput({ newFiles: [nf(F1, { name: 'a\u0007b\n.txt', mime: 'text/plain\r\nX-Evil: 1' })] }))
    expect(h.rpc.mock.calls[0][1].p_files[0]).toMatchObject({ original_name: 'ab.txt', mime: 'application/octet-stream' })
  })

  it('foreignPostRejected — 다른 워크스페이스·다른 글·다른 파일 id 의 키는 거부, RPC·판정 미호출', async () => {
    const foreign = [
      nf(F1, { objectKey: key(F1, 'a.png', POST, WS_B) }),
      nf(F1, { objectKey: key(F1, 'a.png', POST_B) }),
      nf(F1, { objectKey: key(F2) }),
      nf('not-a-uuid'),
      nf(F1, { objectKey: `ws/${WS}/p/_/issue-attachments/${POST}/${F1}-a.png` }),
    ]
    for (const f of foreign) {
      expect(await createChangePost(WS, createInput({ newFiles: [f] }))).toEqual({ ok: false, error: ERR_MISSING })
    }
    expect(h.createSignedUrl).not.toHaveBeenCalled()
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('첨부가 10개를 넘으면 tooMany, RPC 미호출', async () => {
    const ids = Array.from({ length: 11 }, (_, i) => `eeeeeeee-5555-4555-8555-${String(i).padStart(12, '0')}`)
    expect(await createChangePost(WS, createInput({ newFiles: ids.map(id => nf(id)) }))).toEqual({ ok: false, error: t('changes.err.tooMany') })
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('잘못된 요청 키·글 id → ERR_MISSING', async () => {
    expect(await createChangePost(WS, createInput({ requestId: 'x' }))).toEqual({ ok: false, error: ERR_MISSING })
    expect(await createChangePost(WS, createInput({ postId: 'x' }))).toEqual({ ok: false, error: ERR_MISSING })
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('postId null — 첨부가 있으면 거부, 없으면 새 uuid(같은 요청 키의 글이 이미 있으면 그 id 로 — 재전송)', async () => {
    expect(await createChangePost(WS, createInput({ postId: null, newFiles: [nf(F1)] }))).toEqual({ ok: false, error: ERR_MISSING })
    expect(h.rpc).not.toHaveBeenCalled()

    await createChangePost(WS, createInput({ postId: null }))
    const fresh = h.rpc.mock.calls[0][1].p_post_id as string
    expect(fresh).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(h.sessionCalls).toContainEqual(['change_posts', 'eq', 'request_id', REQ])

    h.session.change_posts = { data: [{ id: POST }], error: null }
    h.rpc.mockResolvedValue({ data: { status: 'replayed', id: POST, version: 1 }, error: null })
    expect(await createChangePost(WS, createInput({ postId: null }))).toEqual({ ok: true, status: 'replayed', post: POST_VIEW })
    expect(h.rpc.mock.calls[1][1].p_post_id).toBe(POST)
  })

  it('postId null 의 선행 조회 실패는 중단한다(RPC 미호출)', async () => {
    h.session.change_posts = { data: null, error: { message: 'down' } }
    expect(await createChangePost(WS, createInput({ postId: null }))).toEqual({ ok: false, error: t('changes.err.saveFailed') })
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('RPC 사유 코드 → 사전 문구·code', async () => {
    const cases: Array<[string, unknown]> = [
      ['CHANGE_FILE_NOT_UPLOADED', { ok: false, error: t('changes.err.fileMissing'), code: 'fileMissing' }],
      ['CHANGE_FILE_PATH_INVALID', { ok: false, error: t('changes.err.fileMissing'), code: 'fileMissing' }],
      ['CHANGE_FILES_TOO_MANY', { ok: false, error: t('changes.err.tooMany') }],
      ['CHANGE_REQUEST_REUSED', { ok: false, error: t('changes.err.requestReused') }],
      ['CHANGE_ACTOR_FORBIDDEN', { ok: false, error: ERR_DENIED }],
      ['CHANGE_POST_NOT_FOUND', { ok: false, error: ERR_MISSING }],
      ['CHANGE_FILE_NOT_FOUND', { ok: false, error: ERR_MISSING }],
      ['CHANGE_INPUT_INVALID', { ok: false, error: t('changes.err.saveFailed') }],
      ['something else', { ok: false, error: t('changes.err.saveFailed') }],
    ]
    for (const [message, want] of cases) {
      h.rpc.mockResolvedValueOnce({ data: null, error: { message, code: 'P0001' } })
      expect(await createChangePost(WS, createInput())).toEqual(want)
    }
    // 크기 초과는 RPC 가 파일을 알리지 않으므로 이름 없는 사전 문구로
    h.rpc.mockResolvedValueOnce({ data: null, error: { message: 'CHANGE_FILE_TOO_LARGE' } })
    expect(await createChangePost(WS, createInput())).toEqual({ ok: false, error: t('changes.err.tooLargeAny') })
    h.rpc.mockResolvedValueOnce({ data: null, error: { message: 'CHANGE_FILE_DUPLICATE' } })
    expect(await createChangePost(WS, createInput())).toEqual({ ok: false, error: t('changes.err.fileDuplicate') })
    expect(t('changes.err.tooLargeAny')).not.toContain('{name}')
    expect(h.revalidatePath).not.toHaveBeenCalled()
  })

  it('RPC 가 throw 해도 결과로 바꾼다(saveFailed)', async () => {
    h.rpc.mockRejectedValue(new Error('boom'))
    expect(await createChangePost(WS, createInput())).toEqual({ ok: false, error: t('changes.err.saveFailed') })
  })

  it('저장 뒤 다시 읽기에 실패하면 post: null 로 성공', async () => {
    h.getChangePost.mockResolvedValue({ ok: false, error: 'x' })
    expect(await createChangePost(WS, createInput())).toEqual({ ok: true, status: 'created', post: null })
  })
})

describe('updateChangePost', () => {
  it('RPC 인자 — p_actor·버전·남길 파일(중복 제거)·새 파일', async () => {
    h.rpc.mockResolvedValue({ data: { status: 'updated', id: POST, version: 3, removed_keys: [] }, error: null })
    const r = await updateChangePost(WS, POST, { ...updateInput({ keepFileIds: [F2, F2], newFiles: [nf(F1)] }), p_actor: 'u-evil' } as never)
    expect(r).toEqual({ ok: true, status: 'updated', post: POST_VIEW })
    expect(h.rpc).toHaveBeenCalledWith('update_change_post', {
      p_actor: 'u-admin', p_workspace_id: WS, p_post_id: POST, p_expected_version: 2, p_title: '제목', p_body: '본문',
      p_keep_file_ids: [F2], p_new_files: [{ id: F1, object_key: key(F1), original_name: 'a.png', mime: 'image/png' }],
    })
    expect(h.remove).not.toHaveBeenCalled()
  })

  it('foreignPostRejected — 다른 글의 키를 이 글 수정에 끼우면 거부', async () => {
    expect(await updateChangePost(WS, POST, updateInput({ newFiles: [nf(F1, { objectKey: key(F1, 'a.png', POST_B) })] })))
      .toEqual({ ok: false, error: ERR_MISSING })
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('잘못된 글 id·버전·남길 id → ERR_MISSING, RPC 미호출', async () => {
    expect(await updateChangePost(WS, 'x', updateInput())).toEqual({ ok: false, error: ERR_MISSING })
    expect(await updateChangePost(WS, POST, updateInput({ expectedVersion: 0 }))).toEqual({ ok: false, error: ERR_MISSING })
    expect(await updateChangePost(WS, POST, updateInput({ expectedVersion: 1.5 }))).toEqual({ ok: false, error: ERR_MISSING })
    expect(await updateChangePost(WS, POST, updateInput({ keepFileIds: ['x'] }))).toEqual({ ok: false, error: ERR_MISSING })
    expect(await updateChangePost(WS, POST, updateInput({ keepFileIds: 'x' }))).toEqual({ ok: false, error: ERR_MISSING })
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('noRemoveOnRpcFailure — RPC 오류면 저장소를 건드리지 않는다', async () => {
    h.rpc.mockResolvedValue({ data: null, error: { message: 'CHANGE_POST_VERSION_CONFLICT', code: 'P0001' } })
    expect(await updateChangePost(WS, POST, updateInput())).toEqual({ ok: false, error: t('changes.err.conflict'), code: 'conflict' })
    expect(h.remove).not.toHaveBeenCalled()
    h.rpc.mockRejectedValue(new Error('boom'))
    await updateChangePost(WS, POST, updateInput())
    expect(h.remove).not.toHaveBeenCalled()
  })

  it('updated + removed_keys 면 RPC 뒤 remove 1회(이 글 아래 키만)', async () => {
    const k = key(F2, 'old.pdf')
    h.rpc.mockResolvedValue({ data: { status: 'updated', id: POST, version: 3, removed_keys: [k, `ws/${WS_B}/p/_/change-files/${POST}/${F1}-x`, 7] }, error: null })
    expect(await updateChangePost(WS, POST, updateInput())).toEqual({ ok: true, status: 'updated', post: POST_VIEW })
    expect(h.remove).toHaveBeenCalledTimes(1)
    expect(h.remove).toHaveBeenCalledWith([k])
    expect(h.storageFrom).toHaveBeenCalledWith(CHANGE_BUCKET)
    // 지우기는 RPC 뒤
    expect(h.rpc.mock.invocationCallOrder[0]).toBeLessThan(h.remove.mock.invocationCallOrder[0])
  })

  it('remove 가 실패(오류·throw)해도 저장은 성공이다(고아는 정리 잡이 치운다)', async () => {
    h.rpc.mockResolvedValue({ data: { status: 'updated', id: POST, version: 3, removed_keys: [key(F2)] }, error: null })
    h.remove.mockResolvedValueOnce({ data: null, error: { message: 'x' } })
    expect((await updateChangePost(WS, POST, updateInput())).ok).toBe(true)
    h.remove.mockRejectedValueOnce(new Error('x'))
    expect((await updateChangePost(WS, POST, updateInput())).ok).toBe(true)
  })

  it('unchanged → ok, status unchanged, remove 없음', async () => {
    h.rpc.mockResolvedValue({ data: { status: 'unchanged', id: POST, version: 2, removed_keys: [] }, error: null })
    expect(await updateChangePost(WS, POST, updateInput())).toEqual({ ok: true, status: 'unchanged', post: POST_VIEW })
    expect(h.remove).not.toHaveBeenCalled()
  })

  it('알 수 없는 응답 모양은 저장 실패로 알린다(로그)', async () => {
    h.rpc.mockResolvedValue({ data: { status: 'weird' }, error: null })
    expect(await updateChangePost(WS, POST, updateInput())).toEqual({ ok: false, error: t('changes.err.saveFailed') })
  })
})

describe('prepareChangeUpload', () => {
  it('새 글 — 새 글 id·파일 id 로 키를 만들고 service_role 로 서명 업로드 URL 을 받는다(토큰은 응답에만)', async () => {
    const r = await prepareChangeUpload(WS, { postId: null, existingCount: 0, files: [{ name: '그림.png', size: 10 }, { name: 'b.pdf', size: 20 }] })
    if (!r.ok) throw new Error(r.error)
    expect(r.uploads).toHaveLength(2)
    for (const [i, u] of r.uploads.entries()) {
      expect(u.objectKey).toBe(makeChangeFileKey(WS, r.postId, u.fileId, ['그림.png', 'b.pdf'][i]))
      expect(u.token).toBe(`tk-${u.objectKey}`)
    }
    expect(new Set([r.postId, ...r.uploads.map(u => u.fileId)]).size).toBe(3)
    expect(h.adminFor).toHaveBeenCalledWith({ workspaceId: WS })
    expect(h.storageFrom).toHaveBeenCalledWith(CHANGE_BUCKET)
    expect(h.createSignedUploadUrl).toHaveBeenCalledTimes(2)
    for (const c of h.createSignedUploadUrl.mock.calls) expect(c[1]?.upsert ?? false).toBe(false)
    expect(h.sessionCalls).toEqual([])   // 새 글은 DB 를 세지 않는다
  })

  it('기존 글 — 세션으로 글을 확인하고 DB 파일 수를 센다. DB 9 + 새 2 → tooMany', async () => {
    h.session.change_posts = { data: [{ id: POST }], error: null }
    h.session.change_post_files = { data: null, count: 9, error: null }
    expect(await prepareChangeUpload(WS, { postId: POST, existingCount: 9, files: [{ name: 'a', size: 1 }, { name: 'b', size: 1 }] }))
      .toEqual({ ok: false, error: t('changes.err.tooMany') })
    expect(h.sessionCalls).toContainEqual(['change_posts', 'eq', 'workspace_id', WS])
    expect(h.sessionCalls).toContainEqual(['change_post_files', 'eq', 'post_id', POST])
    expect(h.createSignedUploadUrl).not.toHaveBeenCalled()
  })

  it('기존 글 — 화면이 뺀 파일만큼 적게 세면 그 값을 쓰되 DB 값을 넘지 않는다', async () => {
    h.session.change_posts = { data: [{ id: POST }], error: null }
    h.session.change_post_files = { data: null, count: 9, error: null }
    // 9개 중 2개를 빼고(7) 3개 추가 = 10 → 통과
    const ok = await prepareChangeUpload(WS, { postId: POST, existingCount: 7, files: [{ name: 'a', size: 1 }, { name: 'b', size: 1 }, { name: 'c', size: 1 }] })
    expect(ok.ok).toBe(true)
    if (ok.ok) expect(ok.postId).toBe(POST)
    // 화면이 더 많이(99) 말해도 DB 의 9 를 쓴다 → 1개는 통과
    expect((await prepareChangeUpload(WS, { postId: POST, existingCount: 99, files: [{ name: 'a', size: 1 }] })).ok).toBe(true)
  })

  it('기존 글이 없거나 다른 워크스페이스 글 → ERR_MISSING, 서명 미호출', async () => {
    h.session.change_posts = { data: [], error: null }
    expect(await prepareChangeUpload(WS, { postId: POST, existingCount: 0, files: [{ name: 'a', size: 1 }] })).toEqual({ ok: false, error: ERR_MISSING })
    expect(h.createSignedUploadUrl).not.toHaveBeenCalled()
  })

  it('선행 조회 실패 → uploadPrepare 오류로 중단', async () => {
    h.session.change_posts = { data: [{ id: POST }], error: null }
    h.session.change_post_files = { data: null, count: null, error: { message: 'down' } }
    expect(await prepareChangeUpload(WS, { postId: POST, existingCount: 0, files: [{ name: 'a', size: 1 }] }))
      .toEqual({ ok: false, error: t('changes.err.uploadPrepare') })
    expect(h.createSignedUploadUrl).not.toHaveBeenCalled()
  })

  it('파일당 50MB 초과 → tooLarge(파일 이름을 채운 문구)', async () => {
    const r = await prepareChangeUpload(WS, { postId: null, existingCount: 0, files: [{ name: 'big.zip', size: 52_428_801 }] })
    expect(r).toEqual({ ok: false, error: t('changes.err.tooLarge').replace('{name}', 'big.zip') })
    expect(h.createSignedUploadUrl).not.toHaveBeenCalled()
  })

  it('서명 실패(오류·throw) → uploadPrepare 오류', async () => {
    h.createSignedUploadUrl.mockResolvedValueOnce({ data: null, error: { message: 'x' } })
    expect(await prepareChangeUpload(WS, { postId: null, existingCount: 0, files: [{ name: 'a', size: 1 }] }))
      .toEqual({ ok: false, error: t('changes.err.uploadPrepare') })
    h.createSignedUploadUrl.mockRejectedValueOnce(new Error('x'))
    expect(await prepareChangeUpload(WS, { postId: null, existingCount: 0, files: [{ name: 'a', size: 1 }] }))
      .toEqual({ ok: false, error: t('changes.err.uploadPrepare') })
  })

  it('모양이 틀린 입력 → ERR_MISSING', async () => {
    for (const bad of [null, { postId: 'x', existingCount: 0, files: [] }, { postId: null, existingCount: 0, files: 'x' },
      { postId: null, existingCount: 0, files: [{ name: 1, size: 1 }] }]) {
      expect(await prepareChangeUpload(WS, bad as never)).toEqual({ ok: false, error: ERR_MISSING })
    }
    expect(h.createSignedUploadUrl).not.toHaveBeenCalled()
  })

  it('isNew — 앞서 받은 새 글 id 가 어디에도 없으면 그 id 로 다시 준비한다(실패한 파일만 다시 올리기)', async () => {
    const r = await prepareChangeUpload(WS, { postId: POST.toUpperCase(), isNew: true, existingCount: 1, files: [{ name: 'b.pdf', size: 20 }] })
    if (!r.ok) throw new Error(r.error)
    expect(r.postId).toBe(POST)
    expect(r.uploads).toHaveLength(1)
    expect(r.uploads[0].objectKey).toBe(makeChangeFileKey(WS, POST, r.uploads[0].fileId, 'b.pdf'))
    // 전역 확인 — 워크스페이스 조건 없이 그 id 만
    expect(h.adminCalls).toContainEqual(['change_posts', 'eq', 'id', POST])
    expect(h.adminCalls.some(c => c[2] === 'workspace_id')).toBe(false)
    expect(h.sessionCalls).toEqual([])
  })

  it('isNew — 그 id 의 글이 이미 있으면(어느 워크스페이스든) 거부하고 서명하지 않는다', async () => {
    h.adminRows = { data: [{ id: POST }], error: null }
    expect(await prepareChangeUpload(WS, { postId: POST, isNew: true, existingCount: 0, files: [{ name: 'a', size: 1 }] }))
      .toEqual({ ok: false, error: t('changes.err.requestReused') })
    expect(h.createSignedUploadUrl).not.toHaveBeenCalled()
  })

  it('isNew — 확인 조회가 실패하면 uploadPrepare 로 중단', async () => {
    h.adminRows = { data: null, error: { message: 'down' } }
    expect(await prepareChangeUpload(WS, { postId: POST, isNew: true, existingCount: 0, files: [{ name: 'a', size: 1 }] }))
      .toEqual({ ok: false, error: t('changes.err.uploadPrepare') })
    expect(h.createSignedUploadUrl).not.toHaveBeenCalled()
  })

  it('isNew — 개수는 화면이 센 올려 둔 파일 + 새 파일로 10개까지', async () => {
    expect(await prepareChangeUpload(WS, { postId: POST, isNew: true, existingCount: 9, files: [{ name: 'a', size: 1 }, { name: 'b', size: 1 }] }))
      .toEqual({ ok: false, error: t('changes.err.tooMany') })
  })

  it('isNew — 멤버(관리자 가드 거부)는 확인 조회·서명 전에 막힌다', async () => {
    h.requireWorkspaceAdmin.mockResolvedValueOnce({ ok: false, error: ERR_DENIED })
    expect(await prepareChangeUpload(WS, { postId: POST, isNew: true, existingCount: 0, files: [{ name: 'a', size: 1 }] }))
      .toEqual({ ok: false, error: ERR_DENIED })
    expect(h.adminCalls).toEqual([])
    expect(h.createSignedUploadUrl).not.toHaveBeenCalled()
  })

  it('isNew 모양 — 글 id 없이 isNew, 불리언이 아닌 isNew 는 ERR_MISSING', async () => {
    for (const bad of [{ postId: null, isNew: true, existingCount: 0, files: [] }, { postId: POST, isNew: 'yes', existingCount: 0, files: [] }]) {
      expect(await prepareChangeUpload(WS, bad as never)).toEqual({ ok: false, error: ERR_MISSING })
    }
    expect(h.adminCalls).toEqual([])
  })

  it('파일 0개면 글 id 만 돌려준다(첨부 없는 등록이 미리 id 를 받을 때)', async () => {
    const r = await prepareChangeUpload(WS, { postId: null, existingCount: 0, files: [] })
    expect(r.ok && r.uploads).toEqual([])
    expect(h.createSignedUploadUrl).not.toHaveBeenCalled()
  })
})
