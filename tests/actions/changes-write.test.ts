import { beforeEach, describe, expect, it, vi } from 'vitest'

// 변화관리 쓰기 액션(src/app/actions/changes.ts — prepareChangeUpload·createChangePost·updateChangePost·deleteChangePost).
// 순서: 프로젝트 멤버 이상 가드(requireProjectMember) → 모듈 관문 → 입력 검증 → (기존 글은 작성자 본인 사전 확인) → (service_role) 업로드 서명·바이트 판정·RPC.
// 거부는 그 뒤 단계에 닿지 않는다. RPC 의 p_actor 는 가드 결과의 userId 뿐이고, 수정·삭제에서 뺀 파일은 RPC 성공 뒤에만 지운다(noRemoveOnRpcFailure).
const h = vi.hoisted(() => ({
  requireProjectMember: vi.fn(),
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
  session: {} as Record<string, { data?: unknown; count?: number | null; error: { message: string } | null }>,
  sessionCalls: [] as unknown[][],
  heads: {} as Record<string, { bytes: number[]; type: string | null; status?: number; size?: number }>,
  adminRows: { data: [] as unknown[] | null, error: null as { message: string } | null },
  adminCalls: [] as unknown[][],
}))
vi.mock('@/lib/authz', () => ({ requireProjectMember: (...a: unknown[]) => h.requireProjectMember(...a), getActor: vi.fn() }))
vi.mock('@/lib/authz/visibility', () => ({ getHiddenProjectIds: vi.fn() }))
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

import { createChangePost, deleteChangePost, prepareChangeUpload, updateChangePost } from '@/app/actions/changes'
import { requireModule } from '@/lib/modules/gate'
import { ERR_DENIED, ERR_MISSING, ERR_MODULE_DISABLED } from '@/lib/authz/errors'
import { CHANGE_BUCKET, makeChangeFileKey } from '@/lib/domain/changePosts'
import { serverKoTranslate } from '@/lib/i18n/serverDict'
import { makeActor } from '../fixtures/actor'

const WS = 'aaaaaaaa-1111-4111-8111-111111111111'
const WS_B = 'bbbbbbbb-2222-4222-8222-222222222222'
const PR = '99999999-1111-4111-8111-111111111111'
const PR_B = '88888888-2222-4222-8222-222222222222'
const POST = 'cccccccc-3333-4333-8333-333333333333'
const POST_B = 'dddddddd-4444-4444-8444-444444444444'
const F1 = 'eeeeeeee-5555-4555-8555-555555555555'
const F2 = 'ffffffff-6666-4666-8666-666666666666'
const REQ = '12345678-7777-4777-8777-777777777777'
const MEMBER = makeActor({
  userId: 'u-author',
  workspaceRoles: new Map([[WS, 'member']]),
  projectWorkspace: new Map([[PR, WS]]),
  projectRoles: new Map([[PR, 'member']]),
})
const OTHER_ADMIN = makeActor({
  userId: 'u-other-admin',
  isSuperuser: true,
  workspaceRoles: new Map([[WS, 'admin']]),
  projectWorkspace: new Map([[PR, WS]]),
  projectRoles: new Map([[PR, 'admin']]),
})
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52]
const HTML = [...'<html><body>x</b'].map(c => c.charCodeAt(0))
const t = serverKoTranslate

const key = (fid: string, name = 'a.png', post = POST, proj = PR, ws = WS) => makeChangeFileKey(ws, proj, post, fid, name)
const nf = (fid: string, over: Record<string, unknown> = {}) => ({ fileId: fid, objectKey: key(fid), name: 'a.png', mime: 'image/png', ...over })
const createInput = (over: Record<string, unknown> = {}) => ({ requestId: REQ, postId: POST, title: '표준 용어 변경', body: '본문', newFiles: [], ...over })
const updateInput = (over: Record<string, unknown> = {}) => ({ expectedVersion: 2, title: '제목', body: '본문', keepFileIds: [], newFiles: [], ...over })
const POST_VIEW = { id: POST, title: '표준 용어 변경', body: '본문', version: 1, createdAt: 'x', createdBy: MEMBER.userId, createdByName: 'A', updatedAt: null, updatedByName: null, files: [] }

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  h.requireProjectMember.mockResolvedValue({ ok: true, actor: MEMBER })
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
    h.ranges.push(init?.headers?.Range ?? '(없음)')
    return new Response(new Uint8Array(x.bytes.slice(0, 16)), { status: x.status ?? 206 })
  })
  vi.stubGlobal('fetch', h.fetch)
})

describe('관문 순서 — 가드 → 모듈 → 검증', () => {
  const calls: Array<[string, () => Promise<unknown>]> = [
    ['prepareChangeUpload', () => prepareChangeUpload(PR, { postId: null, existingCount: 0, files: [{ name: 'a.png', size: 1 }] })],
    ['createChangePost', () => createChangePost(PR, createInput())],
    ['updateChangePost', () => updateChangePost(PR, POST, updateInput())],
    ['deleteChangePost', () => deleteChangePost(PR, POST)],
  ]

  it.each(calls)('%s — 가드 거부면 모듈·서명·RPC 미호출, 가드의 오류 그대로', async (_n, run) => {
    h.requireProjectMember.mockResolvedValue({ ok: false, error: ERR_DENIED })
    expect(await run()).toEqual({ ok: false, error: ERR_DENIED })
    expect(h.requireProjectMember).toHaveBeenCalledWith(PR)
    expect(requireModule).not.toHaveBeenCalled()
    expect(h.adminFor).not.toHaveBeenCalled()
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it.each(calls)('%s — 모듈 꺼짐 → ERR_MODULE_DISABLED, 검증·서명·RPC 미호출. 관문은 그 프로젝트의 changes', async (_n, run) => {
    vi.mocked(requireModule).mockResolvedValue({ ok: false, error: ERR_MODULE_DISABLED })
    expect(await run()).toEqual({ ok: false, error: ERR_MODULE_DISABLED })
    expect(requireModule).toHaveBeenCalledWith({ projectId: PR }, 'changes')
    expect(h.adminFor).not.toHaveBeenCalled()
    expect(h.rpc).not.toHaveBeenCalled()
    expect(h.sessionCalls).toEqual([])
  })

  it('플랫폼 관리자 가드가 통과해도 uuid 가 아닌 프로젝트 id 나 워크스페이스 미매핑은 ERR_MISSING(service_role 미생성)', async () => {
    for (const bad of ['p-1', '', PR_B]) {
      expect(await createChangePost(bad, createInput())).toEqual({ ok: false, error: ERR_MISSING })
    }
    expect(h.adminFor).not.toHaveBeenCalled()
    expect(h.rpc).not.toHaveBeenCalled()
  })
})

describe('createChangePost', () => {
  it('빈 제목 → 사전 changes.err.titleRequired, RPC 미호출', async () => {
    expect(await createChangePost(PR, createInput({ title: '   ' }))).toEqual({ ok: false, error: t('changes.err.titleRequired') })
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
      const r = await createChangePost(PR, createInput(over))
      expect(r).toEqual({ ok: false, error: t(k) })
      expect(t(k)).not.toBe(k)
    }
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('RPC 인자 — p_actor 는 가드의 userId, p_project_id, 정규화한 제목·본문, 첨부는 바이트 판정한 mime', async () => {
    const r = await createChangePost(PR, { ...createInput({ title: ' 제목 ', newFiles: [nf(F1)] }), actor: 'u-evil', p_actor: 'u-evil' } as never)
    expect(r).toEqual({ ok: true, status: 'created', post: POST_VIEW })
    expect(h.adminFor).toHaveBeenCalledWith({ workspaceId: WS })
    expect(h.rpc).toHaveBeenCalledTimes(1)
    expect(h.rpc).toHaveBeenCalledWith('create_change_post', {
      p_actor: 'u-author', p_project_id: PR, p_post_id: POST, p_request_id: REQ, p_title: '제목', p_body: '본문',
      p_files: [{ id: F1, object_key: key(F1), original_name: 'a.png', mime: 'image/png' }],
    })
    expect(h.createSignedUrl).toHaveBeenCalledWith(key(F1), 60)
    expect(h.revalidatePath).toHaveBeenCalledWith('/p/[projectId]/changes', 'page')
    expect(h.getChangePost).toHaveBeenCalledWith(PR, WS, POST)
  })

  it('이미지 판별 — HTML 바이트에 image/png 를 주장하면 application/octet-stream 로 저장한다', async () => {
    h.heads[key(F1)] = { bytes: HTML, type: 'application/octet-stream' }
    await createChangePost(PR, createInput({ newFiles: [nf(F1)] }))
    expect(h.rpc.mock.calls[0][1].p_files[0].mime).toBe('application/octet-stream')
  })

  it('이미지 판별 — 저장된 Content-Type 이 바이트 판정과 다르면 미리보기 없이 저장한다', async () => {
    h.heads[key(F1)] = { bytes: PNG, type: 'application/octet-stream' }
    await createChangePost(PR, createInput({ newFiles: [nf(F1)] }))
    expect(h.rpc.mock.calls[0][1].p_files[0].mime).toBe('application/octet-stream')
  })

  it('Range 끝은 객체 크기 안으로 — 10바이트 객체는 bytes=0-9, 0바이트 객체는 읽지 않는다', async () => {
    h.heads[key(F1)] = { bytes: HTML.slice(0, 10), type: 'application/octet-stream' }
    h.heads[key(F2)] = { bytes: [], type: 'application/octet-stream' }
    await createChangePost(PR, createInput({ newFiles: [nf(F1), nf(F2, { objectKey: key(F2) })] }))
    expect(h.ranges).toEqual(['bytes=0-9'])
    expect(h.rpc).toHaveBeenCalledTimes(1)
  })

  it('16바이트 이상 객체는 bytes=0-15', async () => {
    await createChangePost(PR, createInput({ newFiles: [nf(F1)] }))
    expect(h.ranges).toEqual(['bytes=0-15'])
  })

  it('이미지 Content-Type 으로 저장됐는데 바이트가 다르면 저장하지 않는다', async () => {
    h.heads[key(F1)] = { bytes: HTML, type: 'image/png' }
    expect(await createChangePost(PR, createInput({ newFiles: [nf(F1)] }))).toEqual({ ok: false, error: t('changes.err.fileMissing'), code: 'fileMissing' })
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('정보 조회 실패는 닫는다 — 객체 없음은 fileMissing, 그 밖은 saveFailed', async () => {
    h.info.mockResolvedValueOnce({ data: null, error: { message: 'Object not found', status: 400, statusCode: '404' } })
    expect(await createChangePost(PR, createInput({ newFiles: [nf(F1)] }))).toEqual({ ok: false, error: t('changes.err.fileMissing'), code: 'fileMissing' })
    h.info.mockResolvedValueOnce({ data: null, error: { message: 'fetch failed' } })
    expect(await createChangePost(PR, createInput({ newFiles: [nf(F1)] }))).toEqual({ ok: false, error: t('changes.err.saveFailed') })
    h.info.mockRejectedValueOnce(new Error('socket hang up'))
    expect(await createChangePost(PR, createInput({ newFiles: [nf(F1)] }))).toEqual({ ok: false, error: t('changes.err.saveFailed') })
    expect(h.fetch).not.toHaveBeenCalled()
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('저장된 Content-Type 이 비어 있으면 저장하지 않는다', async () => {
    h.heads[key(F1)] = { bytes: PNG, type: null }
    expect(await createChangePost(PR, createInput({ newFiles: [nf(F1)] }))).toEqual({ ok: false, error: t('changes.err.fileMissing'), code: 'fileMissing' })
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('한 요청에 같은 파일 id·키가 두 번이면 RPC 앞에서 거부', async () => {
    const dupId = [nf(F1), nf(F1)]
    const dupKey = [nf(F1), nf(F2, { objectKey: key(F1) })]
    expect(await createChangePost(PR, createInput({ newFiles: dupId }))).toEqual({ ok: false, error: t('changes.err.fileDuplicate') })
    expect((await createChangePost(PR, createInput({ newFiles: dupKey }))).ok).toBe(false)
    expect(await updateChangePost(PR, POST, updateInput({ newFiles: dupId }))).toEqual({ ok: false, error: t('changes.err.fileDuplicate') })
    expect(h.createSignedUrl).not.toHaveBeenCalled()
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('foreignPostRejected — 다른 워크스페이스·다른 프로젝트·예전 _ 경로·다른 글·다른 파일 id 의 키는 거부', async () => {
    const foreign = [
      nf(F1, { objectKey: key(F1, 'a.png', POST, PR, WS_B) }),
      nf(F1, { objectKey: key(F1, 'a.png', POST, PR_B, WS) }),
      nf(F1, { objectKey: `ws/${WS}/p/_/change-files/${POST}/${F1}-a.png` }),
      nf(F1, { objectKey: key(F1, 'a.png', POST_B) }),
      nf(F1, { objectKey: key(F2) }),
      nf('not-a-uuid'),
      nf(F1, { objectKey: `ws/${WS}/p/${PR}/issue-attachments/${POST}/${F1}-a.png` }),
    ]
    for (const f of foreign) {
      expect(await createChangePost(PR, createInput({ newFiles: [f] }))).toEqual({ ok: false, error: ERR_MISSING })
    }
    expect(h.createSignedUrl).not.toHaveBeenCalled()
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('첨부가 10개를 넘으면 tooMany, RPC 미호출', async () => {
    const ids = Array.from({ length: 11 }, (_, i) => `eeeeeeee-5555-4555-8555-${String(i).padStart(12, '0')}`)
    expect(await createChangePost(PR, createInput({ newFiles: ids.map(id => nf(id)) }))).toEqual({ ok: false, error: t('changes.err.tooMany') })
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('postId null — 첨부가 있으면 거부, 없으면 새 uuid(같은 요청 키의 글이 이미 있으면 그 id 로 재전송)', async () => {
    expect(await createChangePost(PR, createInput({ postId: null, newFiles: [nf(F1)] }))).toEqual({ ok: false, error: ERR_MISSING })
    expect(h.rpc).not.toHaveBeenCalled()

    await createChangePost(PR, createInput({ postId: null }))
    const fresh = h.rpc.mock.calls[0][1].p_post_id as string
    expect(fresh).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(h.sessionCalls).toContainEqual(['change_posts', 'eq', 'project_id', PR])
    expect(h.sessionCalls).toContainEqual(['change_posts', 'eq', 'request_id', REQ])

    h.session.change_posts = { data: [{ id: POST }], error: null }
    h.rpc.mockResolvedValue({ data: { status: 'replayed', id: POST, version: 1 }, error: null })
    expect(await createChangePost(PR, createInput({ postId: null }))).toEqual({ ok: true, status: 'replayed', post: POST_VIEW })
    expect(h.rpc.mock.calls[1][1].p_post_id).toBe(POST)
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
      expect(await createChangePost(PR, createInput())).toEqual(want)
    }
  })

  it('저장 뒤 다시 읽기에 실패하면 post: null 로 성공', async () => {
    h.getChangePost.mockResolvedValue({ ok: false, error: 'x' })
    expect(await createChangePost(PR, createInput())).toEqual({ ok: true, status: 'created', post: null })
  })
})

describe('updateChangePost', () => {
  beforeEach(() => {
    h.session.change_posts = { data: [{ id: POST, created_by: MEMBER.userId }], error: null }
  })

  it('RPC 인자 — p_actor·p_project_id·버전·남길 파일(중복 제거)·새 파일', async () => {
    h.rpc.mockResolvedValue({ data: { status: 'updated', id: POST, version: 3, removed_keys: [] }, error: null })
    const r = await updateChangePost(PR, POST, { ...updateInput({ keepFileIds: [F2, F2], newFiles: [nf(F1)] }), p_actor: 'u-evil' } as never)
    expect(r).toEqual({ ok: true, status: 'updated', post: POST_VIEW })
    expect(h.rpc).toHaveBeenCalledWith('update_change_post', {
      p_actor: 'u-author', p_project_id: PR, p_post_id: POST, p_expected_version: 2, p_title: '제목', p_body: '본문',
      p_keep_file_ids: [F2], p_new_files: [{ id: F1, object_key: key(F1), original_name: 'a.png', mime: 'image/png' }],
    })
    expect(h.remove).not.toHaveBeenCalled()
  })

  it('작성자가 아니면(플랫폼·워크스페이스·프로젝트 관리자라도) ERR_DENIED, adminFor·RPC 미호출', async () => {
    h.requireProjectMember.mockResolvedValue({ ok: true, actor: OTHER_ADMIN })
    expect(await updateChangePost(PR, POST, updateInput())).toEqual({ ok: false, error: ERR_DENIED })
    expect(h.adminFor).not.toHaveBeenCalled()
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('작성자 계정이 삭제된 글(created_by null)은 관리자도 수정 불가(ERR_DENIED)', async () => {
    h.requireProjectMember.mockResolvedValue({ ok: true, actor: OTHER_ADMIN })
    h.session.change_posts = { data: [{ id: POST, created_by: null }], error: null }
    expect(await updateChangePost(PR, POST, updateInput())).toEqual({ ok: false, error: ERR_DENIED })
    expect(h.adminFor).not.toHaveBeenCalled()
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('글이 없거나 사전 조회가 실패하면 RPC 미호출 — 없음은 ERR_MISSING, 조회 실패는 saveFailed', async () => {
    h.session.change_posts = { data: [], error: null }
    expect(await updateChangePost(PR, POST, updateInput())).toEqual({ ok: false, error: ERR_MISSING })
    h.session.change_posts = { data: null, error: { message: 'db down' } }
    expect(await updateChangePost(PR, POST, updateInput())).toEqual({ ok: false, error: t('changes.err.saveFailed') })
    expect(h.adminFor).not.toHaveBeenCalled()
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('noRemoveOnRpcFailure — RPC 오류면 저장소를 건드리지 않는다', async () => {
    h.rpc.mockResolvedValue({ data: null, error: { message: 'CHANGE_POST_VERSION_CONFLICT', code: 'P0001' } })
    expect(await updateChangePost(PR, POST, updateInput())).toEqual({ ok: false, error: t('changes.err.conflict'), code: 'conflict' })
    expect(h.remove).not.toHaveBeenCalled()
  })

  it('updated + removed_keys 면 RPC 뒤 remove 1회(이 프로젝트·글 아래 키만)', async () => {
    const k = key(F2, 'old.pdf')
    h.rpc.mockResolvedValue({
      data: {
        status: 'updated', id: POST, version: 3,
        removed_keys: [k, `ws/${WS}/p/${PR_B}/change-files/${POST}/${F1}-x`, `ws/${WS_B}/p/${PR}/change-files/${POST}/${F1}-x`, 7],
      },
      error: null,
    })
    expect(await updateChangePost(PR, POST, updateInput())).toEqual({ ok: true, status: 'updated', post: POST_VIEW })
    expect(h.remove).toHaveBeenCalledTimes(1)
    expect(h.remove).toHaveBeenCalledWith([k])
    expect(h.storageFrom).toHaveBeenCalledWith(CHANGE_BUCKET)
    expect(h.rpc.mock.invocationCallOrder[0]).toBeLessThan(h.remove.mock.invocationCallOrder[0])
  })

  it('unchanged → ok, status unchanged, remove 없음', async () => {
    h.rpc.mockResolvedValue({ data: { status: 'unchanged', id: POST, version: 2, removed_keys: [] }, error: null })
    expect(await updateChangePost(PR, POST, updateInput())).toEqual({ ok: true, status: 'unchanged', post: POST_VIEW })
    expect(h.remove).not.toHaveBeenCalled()
  })
})

describe('deleteChangePost', () => {
  beforeEach(() => {
    h.session.change_posts = { data: [{ id: POST, created_by: MEMBER.userId }], error: null }
    h.rpc.mockResolvedValue({ data: { status: 'deleted', id: POST, removed_keys: [] }, error: null })
  })

  it('잘못된 글 id 는 ERR_MISSING, 세션·RPC 미호출', async () => {
    expect(await deleteChangePost(PR, 'not-a-uuid')).toEqual({ ok: false, error: ERR_MISSING })
    expect(h.sessionCalls).toEqual([])
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('작성자 본인이 삭제하면 delete_change_post RPC 뒤 이 글 접두의 removed_keys 만 지우고 갱신한다', async () => {
    const k1 = key(F1, 'a.png')
    const k2 = key(F2, 'b.pdf')
    h.rpc.mockResolvedValue({
      data: {
        status: 'deleted', id: POST,
        removed_keys: [k1, k2, `ws/${WS}/p/${PR_B}/change-files/${POST}/${F1}-x`, `ws/${WS}/p/${PR}/change-files/${POST}/../escape`, 9],
      },
      error: null,
    })
    expect(await deleteChangePost(PR, POST.toUpperCase())).toEqual({ ok: true, postId: POST })
    expect(h.rpc).toHaveBeenCalledWith('delete_change_post', { p_actor: 'u-author', p_project_id: PR, p_post_id: POST })
    expect(h.remove).toHaveBeenCalledTimes(1)
    expect(h.remove).toHaveBeenCalledWith([k1, k2])
    expect(h.rpc.mock.invocationCallOrder[0]).toBeLessThan(h.remove.mock.invocationCallOrder[0])
    expect(h.revalidatePath).toHaveBeenCalledWith('/p/[projectId]/changes', 'page')
  })

  it('첨부가 없으면 저장소 remove 없이 성공한다', async () => {
    expect(await deleteChangePost(PR, POST)).toEqual({ ok: true, postId: POST })
    expect(h.remove).not.toHaveBeenCalled()
    expect(h.revalidatePath).toHaveBeenCalledWith('/p/[projectId]/changes', 'page')
  })

  it('작성자가 아니거나(관리자 포함) 계정이 삭제된 글(created_by null)이면 ERR_DENIED, adminFor·RPC 미호출', async () => {
    h.requireProjectMember.mockResolvedValue({ ok: true, actor: OTHER_ADMIN })
    expect(await deleteChangePost(PR, POST)).toEqual({ ok: false, error: ERR_DENIED })
    h.session.change_posts = { data: [{ id: POST, created_by: null }], error: null }
    expect(await deleteChangePost(PR, POST)).toEqual({ ok: false, error: ERR_DENIED })
    expect(h.adminFor).not.toHaveBeenCalled()
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('사전 조회 실패는 deleteFailed, 없음은 ERR_MISSING — RPC 미호출', async () => {
    h.session.change_posts = { data: [], error: null }
    expect(await deleteChangePost(PR, POST)).toEqual({ ok: false, error: ERR_MISSING })
    h.session.change_posts = { data: null, error: { message: 'boom' } }
    expect(await deleteChangePost(PR, POST)).toEqual({ ok: false, error: t('changes.err.deleteFailed') })
    expect(h.adminFor).not.toHaveBeenCalled()
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('noRemoveOnRpcFailure — RPC 실패면 저장소와 revalidatePath 를 건드리지 않는다', async () => {
    h.rpc.mockResolvedValueOnce({ data: null, error: { message: 'CHANGE_ACTOR_FORBIDDEN', code: '42501' } })
    expect(await deleteChangePost(PR, POST)).toEqual({ ok: false, error: ERR_DENIED })
    h.rpc.mockResolvedValueOnce({ data: null, error: { message: 'CHANGE_POST_NOT_FOUND', code: 'P0002' } })
    expect(await deleteChangePost(PR, POST)).toEqual({ ok: false, error: ERR_MISSING })
    h.rpc.mockResolvedValueOnce({ data: null, error: { message: 'unexpected', code: 'XX000' } })
    expect(await deleteChangePost(PR, POST)).toEqual({ ok: false, error: t('changes.err.deleteFailed') })
    expect(h.remove).not.toHaveBeenCalled()
    expect(h.revalidatePath).not.toHaveBeenCalled()
  })

  it('RPC 성공 뒤 저장소 remove 가 실패해도 삭제는 성공(정리 잡이 치운다)', async () => {
    h.rpc.mockResolvedValue({ data: { status: 'deleted', id: POST, removed_keys: [key(F1)] }, error: null })
    h.remove.mockResolvedValue({ data: null, error: { message: 'storage timeout' } })
    expect(await deleteChangePost(PR, POST)).toEqual({ ok: true, postId: POST })
    expect(console.error).toHaveBeenCalled()
    expect(h.revalidatePath).toHaveBeenCalledWith('/p/[projectId]/changes', 'page')
  })
})

describe('prepareChangeUpload', () => {
  it('새 글 — 새 글 id·파일 id 로 프로젝트 경로 키를 만들고 service_role 로 서명 업로드 URL 을 받는다', async () => {
    const r = await prepareChangeUpload(PR, { postId: null, existingCount: 0, files: [{ name: '그림.png', size: 10 }, { name: 'b.pdf', size: 20 }] })
    if (!r.ok) throw new Error(r.error)
    expect(r.uploads).toHaveLength(2)
    for (const [i, u] of r.uploads.entries()) {
      expect(u.objectKey).toBe(makeChangeFileKey(WS, PR, r.postId, u.fileId, ['그림.png', 'b.pdf'][i]))
      expect(u.token).toBe(`tk-${u.objectKey}`)
    }
    expect(new Set([r.postId, ...r.uploads.map(u => u.fileId)]).size).toBe(3)
    expect(h.adminFor).toHaveBeenCalledWith({ workspaceId: WS })
    expect(h.storageFrom).toHaveBeenCalledWith(CHANGE_BUCKET)
    expect(h.createSignedUploadUrl).toHaveBeenCalledTimes(2)
    expect(h.sessionCalls).toEqual([])
  })

  it('기존 글 — 세션으로 작성자 본인 글을 확인하고 DB 파일 수를 센다. DB 9 + 새 2 → tooMany', async () => {
    h.session.change_posts = { data: [{ id: POST, created_by: MEMBER.userId }], error: null }
    h.session.change_post_files = { data: null, count: 9, error: null }
    expect(await prepareChangeUpload(PR, { postId: POST, existingCount: 9, files: [{ name: 'a', size: 1 }, { name: 'b', size: 1 }] }))
      .toEqual({ ok: false, error: t('changes.err.tooMany') })
    expect(h.sessionCalls).toContainEqual(['change_posts', 'eq', 'project_id', PR])
    expect(h.sessionCalls).toContainEqual(['change_post_files', 'eq', 'project_id', PR])
    expect(h.sessionCalls).toContainEqual(['change_post_files', 'eq', 'post_id', POST])
    expect(h.createSignedUploadUrl).not.toHaveBeenCalled()
  })

  it('기존 글 — 작성자가 아니면(관리자라도) 또는 작성자 삭제(null)면 ERR_DENIED, 서명·첨부 수 미호출', async () => {
    h.requireProjectMember.mockResolvedValue({ ok: true, actor: OTHER_ADMIN })
    h.session.change_posts = { data: [{ id: POST, created_by: MEMBER.userId }], error: null }
    expect(await prepareChangeUpload(PR, { postId: POST, existingCount: 0, files: [{ name: 'a', size: 1 }] })).toEqual({ ok: false, error: ERR_DENIED })
    h.session.change_posts = { data: [{ id: POST, created_by: null }], error: null }
    expect(await prepareChangeUpload(PR, { postId: POST, existingCount: 0, files: [{ name: 'a', size: 1 }] })).toEqual({ ok: false, error: ERR_DENIED })
    expect(h.sessionCalls.some(c => c[0] === 'change_post_files')).toBe(false)
    expect(h.createSignedUploadUrl).not.toHaveBeenCalled()
  })

  it('기존 글이 없거나 다른 프로젝트 글 → ERR_MISSING, 서명 미호출', async () => {
    h.session.change_posts = { data: [], error: null }
    expect(await prepareChangeUpload(PR, { postId: POST, existingCount: 0, files: [{ name: 'a', size: 1 }] })).toEqual({ ok: false, error: ERR_MISSING })
    expect(h.createSignedUploadUrl).not.toHaveBeenCalled()
  })

  it('isNew — 전역 확인 후 그 id 로 프로젝트 경로 다시 준비', async () => {
    const r = await prepareChangeUpload(PR, { postId: POST.toUpperCase(), isNew: true, existingCount: 1, files: [{ name: 'b.pdf', size: 20 }] })
    if (!r.ok) throw new Error(r.error)
    expect(r.postId).toBe(POST)
    expect(r.uploads[0].objectKey).toBe(makeChangeFileKey(WS, PR, POST, r.uploads[0].fileId, 'b.pdf'))
    expect(h.adminCalls).toContainEqual(['change_posts', 'eq', 'id', POST])
    expect(h.adminCalls.some(c => c[2] === 'project_id')).toBe(false)
    expect(h.sessionCalls).toEqual([])
  })

  it('isNew — 그 id 의 글이 이미 있으면 거부', async () => {
    h.adminRows = { data: [{ id: POST }], error: null }
    expect(await prepareChangeUpload(PR, { postId: POST, isNew: true, existingCount: 0, files: [{ name: 'a', size: 1 }] }))
      .toEqual({ ok: false, error: t('changes.err.requestReused') })
    expect(h.createSignedUploadUrl).not.toHaveBeenCalled()
  })
})
