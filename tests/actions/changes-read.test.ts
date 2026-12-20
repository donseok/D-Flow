import { beforeEach, describe, expect, it, vi } from 'vitest'

// 변화관리 읽기 액션(src/app/actions/changes.ts) — 소속 → 모듈 관문 → 입력 검증 → 세션 조회 순서.
// 거부는 로더·조회·서명에 닿기 전이어야 하고, 다른 워크스페이스의 파일 id 는 「없음」이며, 내려받기는 항상 원본명 첨부로 서명한다.
const mocks = vi.hoisted(() => ({
  getActor: vi.fn(),
  listChangePosts: vi.fn(),
  from: vi.fn(),
  storageFrom: vi.fn(),
  createSignedUrl: vi.fn(),
  createSignedUrls: vi.fn(),
  fileRows: [] as Record<string, unknown>[],
  fileError: null as { message: string } | null,
  fileCalls: [] as unknown[][],
}))
vi.mock('@/lib/authz', () => ({ getActor: (...a: unknown[]) => mocks.getActor(...a) }))
vi.mock('@/lib/data/changes', () => ({ listChangePosts: (...a: unknown[]) => mocks.listChangePosts(...a) }))
vi.mock('@/lib/supabase/server', () => ({
  createServerClient: async () => ({ from: mocks.from, storage: { from: mocks.storageFrom } }),
}))

import { fetchChangePosts, getChangeFileUrl, getChangePreviewUrls } from '@/app/actions/changes'
import { requireModule } from '@/lib/modules/gate'
import { ERR_ANON, ERR_LOOKUP, ERR_MISSING, ERR_MODULE_DISABLED } from '@/lib/authz/errors'
import { CHANGE_BUCKET, CHANGE_PREVIEW_MIMES } from '@/lib/domain/changePosts'
import { SIGNED_URL_TTL_SEC } from '@/lib/domain/signedUrl'
import { serverKoTranslate } from '@/lib/i18n/serverDict'
import { makeActor, makeSuperuser, WS } from '../fixtures/actor'

const OTHER = 'bbbbbbbb-2222-4222-8222-222222222222'
const F1 = 'cccccccc-3333-4333-8333-333333333333'
const F2 = 'dddddddd-4444-4444-8444-444444444444'
const KEY = (f: string) => `ws/${WS}/p/_/change-files/eeeeeeee-5555-4555-8555-555555555555/${f}-x`
const CURSOR = `2026-12-20T00:00:00.123456+00:00|${F1}`

function fileBuilder() {
  const b: Record<string, unknown> = {}
  for (const m of ['select', 'eq', 'in', 'limit']) b[m] = (...a: unknown[]) => { mocks.fileCalls.push([m, ...a]); return b }
  b.maybeSingle = async () => ({ data: mocks.fileError ? null : (mocks.fileRows[0] ?? null), error: mocks.fileError })
  b.then = (ok: (r: unknown) => unknown, bad: (e: unknown) => unknown) =>
    Promise.resolve({ data: mocks.fileError ? null : mocks.fileRows, error: mocks.fileError }).then(ok, bad)
  return b
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  mocks.getActor.mockResolvedValue(makeActor())
  mocks.listChangePosts.mockResolvedValue({ ok: true, posts: [], nextCursor: null })
  mocks.from.mockImplementation(() => fileBuilder())
  mocks.storageFrom.mockImplementation(() => ({ createSignedUrl: mocks.createSignedUrl, createSignedUrls: mocks.createSignedUrls }))
  mocks.createSignedUrl.mockResolvedValue({ data: { signedUrl: 'https://s/one?token=t' }, error: null })
  mocks.createSignedUrls.mockImplementation(async (keys: string[]) => ({ data: keys.map(k => ({ path: k, signedUrl: `https://s/${k}?token=t`, error: null })), error: null }))
  mocks.fileRows = []
  mocks.fileError = null
  mocks.fileCalls = []
  vi.mocked(requireModule).mockResolvedValue({ ok: true })
})

describe('fetchChangePosts — 관문', () => {
  it('세션 없음 → ERR_ANON, 로더 미호출', async () => {
    mocks.getActor.mockResolvedValue(null)
    expect(await fetchChangePosts(WS, '', null)).toEqual({ ok: false, error: ERR_ANON })
    expect(mocks.listChangePosts).not.toHaveBeenCalled()
  })

  it('권한 조회 throw → ERR_LOOKUP, 로더 미호출', async () => {
    mocks.getActor.mockRejectedValue(new Error('db down'))
    expect(await fetchChangePosts(WS, '', null)).toEqual({ ok: false, error: ERR_LOOKUP })
    expect(mocks.listChangePosts).not.toHaveBeenCalled()
  })

  it('비소속 워크스페이스 → ERR_MISSING 이고 모듈 관문·로더 미호출', async () => {
    expect(await fetchChangePosts(OTHER, '', null)).toEqual({ ok: false, error: ERR_MISSING })
    expect(requireModule).not.toHaveBeenCalled()
    expect(mocks.listChangePosts).not.toHaveBeenCalled()
  })

  it('플랫폼 관리자라도 모양이 이상한 워크스페이스 id 는 ERR_MISSING', async () => {
    mocks.getActor.mockResolvedValue(makeSuperuser())
    expect(await fetchChangePosts('a,b)or(x', '', null)).toEqual({ ok: false, error: ERR_MISSING })
    expect(mocks.listChangePosts).not.toHaveBeenCalled()
  })

  it('모듈 꺼짐 → { ok: false, error: ERR_MODULE_DISABLED }, 로더 미호출. 관문은 그 워크스페이스의 changes', async () => {
    vi.mocked(requireModule).mockResolvedValue({ ok: false, error: ERR_MODULE_DISABLED })
    expect(await fetchChangePosts(WS, '', null)).toEqual({ ok: false, error: ERR_MODULE_DISABLED })
    expect(requireModule).toHaveBeenCalledWith({ workspaceId: WS }, 'changes')
    expect(mocks.listChangePosts).not.toHaveBeenCalled()
  })

  it('잘못된 커서 → 오류(빈 목록 아님), 로더 미호출', async () => {
    for (const bad of ['x', `2026-12-20|${F1},id.gt.0`, `${CURSOR}|x`, 'created_at.lt.now()']) {
      const r = await fetchChangePosts(WS, '', bad)
      expect(r).toEqual({ ok: false, error: serverKoTranslate('changes.err.badCursor') })
    }
    expect(mocks.listChangePosts).not.toHaveBeenCalled()
  })

  it('통과하면 해석한 커서와 검색어로 로더를 부르고 결과를 그대로 돌린다', async () => {
    const res = { ok: true, posts: [], nextCursor: CURSOR }
    mocks.listChangePosts.mockResolvedValue(res)
    expect(await fetchChangePosts(WS, '용어', CURSOR)).toBe(res)
    expect(mocks.listChangePosts).toHaveBeenCalledWith(WS, { q: '용어', cursor: { createdAt: '2026-12-20T00:00:00.123456+00:00', id: F1 } })
  })

  it('빈 커서·null 은 첫 페이지, 문자열이 아닌 검색어는 빈 검색어', async () => {
    await fetchChangePosts(WS, 42 as unknown as string, '')
    expect(mocks.listChangePosts).toHaveBeenCalledWith(WS, { q: '', cursor: null })
  })

  it('로더 실패는 그대로 실패로 돌린다', async () => {
    mocks.listChangePosts.mockResolvedValue({ ok: false, error: 'x' })
    expect(await fetchChangePosts(WS, '', null)).toEqual({ ok: false, error: 'x' })
  })
})

describe('getChangePreviewUrls', () => {
  it('비소속 → ERR_MISSING, 조회 미호출', async () => {
    expect(await getChangePreviewUrls(OTHER, [F1])).toEqual({ ok: false, error: ERR_MISSING })
    expect(mocks.from).not.toHaveBeenCalled()
  })

  it('모듈 꺼짐 → ERR_MODULE_DISABLED, 조회 미호출', async () => {
    vi.mocked(requireModule).mockResolvedValue({ ok: false, error: ERR_MODULE_DISABLED })
    expect(await getChangePreviewUrls(WS, [F1])).toEqual({ ok: false, error: ERR_MODULE_DISABLED })
    expect(mocks.from).not.toHaveBeenCalled()
  })

  it('id 가 uuid 가 아니거나 200개를 넘거나 배열이 아니면 거부, 조회 미호출', async () => {
    for (const bad of [['nope'], Array.from({ length: 201 }, () => F1), 'x' as unknown as string[]]) {
      expect((await getChangePreviewUrls(WS, bad)).ok).toBe(false)
    }
    expect(mocks.from).not.toHaveBeenCalled()
  })

  it('빈 배열은 조회 없이 빈 결과', async () => {
    expect(await getChangePreviewUrls(WS, [])).toEqual({ ok: true, urls: {} })
    expect(mocks.from).not.toHaveBeenCalled()
  })

  it('그 워크스페이스·id·미리보기 mime 으로 거른 행만 세션으로 서명한다(내려받기 처리 — 직접 열어도 화면에 그리지 않는다)', async () => {
    mocks.fileRows = [{ id: F1, object_key: KEY(F1) }]
    const r = await getChangePreviewUrls(WS, [F1, F2])
    expect(r).toEqual({ ok: true, urls: { [F1]: `https://s/${KEY(F1)}?token=t&download=` } })
    expect(mocks.from).toHaveBeenCalledWith('change_post_files')
    expect(mocks.fileCalls).toContainEqual(['eq', 'workspace_id', WS])
    expect(mocks.fileCalls).toContainEqual(['in', 'id', [F1, F2]])
    expect(mocks.fileCalls).toContainEqual(['in', 'mime', [...CHANGE_PREVIEW_MIMES]])
    expect(mocks.storageFrom).toHaveBeenCalledWith(CHANGE_BUCKET)
    // download 옵션은 넘기지 않는다(storage-js 가 이름을 두 번 인코딩한다) — 빈 download= 를 직접 붙여 첨부(attachment;)로 둔다
    expect(mocks.createSignedUrls).toHaveBeenCalledWith([KEY(F1)], SIGNED_URL_TTL_SEC)
  })

  it('crossWorkspaceFileNotFound — 다른 워크스페이스 파일 id(0행)는 URL 없음, 서명 미호출', async () => {
    mocks.fileRows = []
    expect(await getChangePreviewUrls(WS, [F2])).toEqual({ ok: true, urls: {} })
    expect(mocks.createSignedUrls).not.toHaveBeenCalled()
  })

  it('조회 오류 → 실패(빈 결과로 위장하지 않는다)', async () => {
    mocks.fileError = { message: 'boom' }
    const r = await getChangePreviewUrls(WS, [F1])
    expect(r).toEqual({ ok: false, error: serverKoTranslate('changes.err.linkFailed') })
    expect(console.error).toHaveBeenCalled()
  })

  it('서명 오류 → 실패', async () => {
    mocks.fileRows = [{ id: F1, object_key: KEY(F1) }]
    mocks.createSignedUrls.mockResolvedValue({ data: null, error: { message: 'denied' } })
    expect((await getChangePreviewUrls(WS, [F1])).ok).toBe(false)
  })

  it('항목별 서명 오류는 그 항목만 뺀다(화면은 내려받기 링크로 그린다)', async () => {
    mocks.fileRows = [{ id: F1, object_key: KEY(F1) }, { id: F2, object_key: KEY(F2) }]
    mocks.createSignedUrls.mockResolvedValue({ data: [
      { path: KEY(F1), signedUrl: 'https://s/1?token=t', error: null },
      { path: KEY(F2), signedUrl: null, error: 'Object not found' },
    ], error: null })
    expect(await getChangePreviewUrls(WS, [F1, F2])).toEqual({ ok: true, urls: { [F1]: 'https://s/1?token=t&download=' } })
  })
})

describe('getChangeFileUrl', () => {
  it('비소속 → ERR_MISSING, 조회·서명 미호출', async () => {
    expect(await getChangeFileUrl(OTHER, F1, 'download')).toEqual({ ok: false, error: ERR_MISSING })
    expect(mocks.from).not.toHaveBeenCalled()
    expect(mocks.createSignedUrl).not.toHaveBeenCalled()
  })

  it('모듈 꺼짐 → ERR_MODULE_DISABLED', async () => {
    vi.mocked(requireModule).mockResolvedValue({ ok: false, error: ERR_MODULE_DISABLED })
    expect(await getChangeFileUrl(WS, F1, 'download')).toEqual({ ok: false, error: ERR_MODULE_DISABLED })
    expect(mocks.from).not.toHaveBeenCalled()
  })

  it('잘못된 id·모드 → 거부, 조회 미호출', async () => {
    expect((await getChangeFileUrl(WS, 'nope', 'download')).ok).toBe(false)
    expect((await getChangeFileUrl(WS, F1, 'inline' as 'download')).ok).toBe(false)
    expect(mocks.from).not.toHaveBeenCalled()
  })

  it('crossWorkspaceFileNotFound — 다른 워크스페이스 파일 id(조회 0행) → 오류, 서명 미호출', async () => {
    mocks.fileRows = []
    expect(await getChangeFileUrl(WS, F2, 'download')).toEqual({ ok: false, error: ERR_MISSING })
    expect(mocks.fileCalls).toContainEqual(['eq', 'workspace_id', WS])
    expect(mocks.fileCalls).toContainEqual(['eq', 'id', F2])
    expect(mocks.createSignedUrl).not.toHaveBeenCalled()
  })

  it('조회 오류 → 실패(없음과 구분), 서명 미호출', async () => {
    mocks.fileError = { message: 'boom' }
    expect(await getChangeFileUrl(WS, F1, 'download')).toEqual({ ok: false, error: serverKoTranslate('changes.err.linkFailed') })
    expect(mocks.createSignedUrl).not.toHaveBeenCalled()
  })

  it('preview 모드에 pdf → 오류, 서명 미호출', async () => {
    mocks.fileRows = [{ id: F1, object_key: KEY(F1), original_name: '원본명.pdf', mime: 'application/pdf' }]
    expect((await getChangeFileUrl(WS, F1, 'preview')).ok).toBe(false)
    expect(mocks.createSignedUrl).not.toHaveBeenCalled()
  })

  it('preview 모드에 image/svg+xml·text/html 도 거부', async () => {
    for (const mime of ['image/svg+xml', 'text/html']) {
      mocks.fileRows = [{ id: F1, object_key: KEY(F1), original_name: 'x', mime }]
      expect((await getChangeFileUrl(WS, F1, 'preview')).ok).toBe(false)
    }
    expect(mocks.createSignedUrl).not.toHaveBeenCalled()
  })

  it('download 모드는 download 옵션 없이 서명하고, 원본 이름을 한 번만 인코딩해 download= 로 붙인다(%25 없음)', async () => {
    mocks.fileRows = [{ id: F1, object_key: KEY(F1), original_name: '표준 용어(개정).pdf', mime: 'application/pdf' }]
    const r = await getChangeFileUrl(WS, F1, 'download')
    expect(r).toEqual({ ok: true, url: `https://s/one?token=t&download=${encodeURIComponent('표준 용어(개정).pdf')}` })
    expect(mocks.storageFrom).toHaveBeenCalledWith(CHANGE_BUCKET)
    expect(mocks.createSignedUrl).toHaveBeenCalledWith(KEY(F1), SIGNED_URL_TTL_SEC)
    const url = (r as { url: string }).url
    expect(url).not.toContain('%25')
    expect(decodeURIComponent(new URL(url).search.split('download=')[1])).toBe('표준 용어(개정).pdf')
  })

  it('preview 모드의 이미지도 원본 이름 첨부로 붙인다(<img> 는 그대로 그리고, 주소를 직접 열면 내려받는다)', async () => {
    mocks.fileRows = [{ id: F1, object_key: KEY(F1), original_name: '사진.png', mime: 'image/png' }]
    expect(await getChangeFileUrl(WS, F1, 'preview')).toEqual({ ok: true, url: `https://s/one?token=t&download=${encodeURIComponent('사진.png')}` })
    expect(mocks.createSignedUrl).toHaveBeenCalledWith(KEY(F1), SIGNED_URL_TTL_SEC)
  })

  it('원본 이름이 비면 빈 download= — 이름 없는 첨부(attachment;)', async () => {
    mocks.fileRows = [{ id: F1, object_key: KEY(F1), original_name: '', mime: 'application/pdf' }]
    expect(await getChangeFileUrl(WS, F1, 'download')).toEqual({ ok: true, url: 'https://s/one?token=t&download=' })
  })

  it('서명 오류 → 실패', async () => {
    mocks.fileRows = [{ id: F1, object_key: KEY(F1), original_name: 'a.pdf', mime: 'application/pdf' }]
    mocks.createSignedUrl.mockResolvedValue({ data: null, error: { message: 'denied' } })
    expect(await getChangeFileUrl(WS, F1, 'download')).toEqual({ ok: false, error: serverKoTranslate('changes.err.linkFailed') })
  })
})
