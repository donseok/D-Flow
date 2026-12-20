import { describe, it, expect } from 'vitest'
import {
  validateChangeInput, normalizeChangeQuery, encodeChangeCursor, parseChangeCursor, makeChangeFileKey, isChangeFileKeyFor,
  checkNewFiles, sniffImageMime, storedChangeMime, isChangePreviewMime, withChangeDownload, canManageChangePost, CHANGE_FILE_MAX_BYTES,
} from '@/lib/domain/changePosts'
import { parseStoragePath } from '@/lib/domain/storagePath'

const W = '11111111-1111-4111-8111-111111111111'
const PR = '55555555-5555-4555-8555-555555555555'
const P = '22222222-2222-4222-8222-222222222222'
const F = '33333333-3333-4333-8333-333333333333'
const U = '44444444-4444-4444-8444-444444444444'

describe('validateChangeInput', () => {
  it('앞뒤 공백을 자른다', () => {
    expect(validateChangeInput({ title: '  a ', body: ' b\n' })).toEqual({ ok: true, title: 'a', body: 'b' })
  })
  it('제목 오류', () => {
    expect(validateChangeInput({ title: '   ', body: 'x' })).toEqual({ ok: false, error: 'titleRequired' })
    expect(validateChangeInput({ title: 'a'.repeat(121), body: 'x' })).toEqual({ ok: false, error: 'titleTooLong' })
    expect(validateChangeInput({ title: 'a'.repeat(120), body: 'x' }).ok).toBe(true)
    expect(validateChangeInput({ title: 'a\nb', body: 'x' })).toEqual({ ok: false, error: 'titleNewline' })
    expect(validateChangeInput({ title: 'a\rb', body: 'x' })).toEqual({ ok: false, error: 'titleNewline' })
  })
  it('내용 오류', () => {
    expect(validateChangeInput({ title: 't', body: 'x'.repeat(3001) })).toEqual({ ok: false, error: 'bodyTooLong' })
    expect(validateChangeInput({ title: 't', body: 'x'.repeat(3000) }).ok).toBe(true)
    expect(validateChangeInput({ title: 't', body: ' \n ' })).toEqual({ ok: false, error: 'bodyRequired' })
    expect(validateChangeInput({ title: 't', body: '줄1\n줄2' })).toEqual({ ok: true, title: 't', body: '줄1\n줄2' })
  })
  it('문자열이 아니면 필수 오류', () => {
    expect(validateChangeInput({ title: 1, body: 'x' })).toEqual({ ok: false, error: 'titleRequired' })
    expect(validateChangeInput({ title: 't', body: null })).toEqual({ ok: false, error: 'bodyRequired' })
  })
  it('normalizesNfd: NFD 한글을 NFC 로 저장·검색한다', () => {
    const nfd = '가'.normalize('NFD')
    expect(nfd).not.toBe('가')
    const r = validateChangeInput({ title: nfd, body: 'x' })
    expect(r.ok && r.title).toBe('가')
    expect(normalizeChangeQuery(`  ${nfd} `)).toBe('가')
  })
})

describe('코드 포인트·잘못된 문자', () => {
  it('120/3000 은 코드 포인트로 센다(DB char_length 와 같다)', () => {
    expect(validateChangeInput({ title: '😀'.repeat(120), body: 'x' }).ok).toBe(true)
    expect(validateChangeInput({ title: '😀'.repeat(121), body: 'x' })).toEqual({ ok: false, error: 'titleTooLong' })
    expect(validateChangeInput({ title: 't', body: '😀'.repeat(3000) }).ok).toBe(true)
    expect(validateChangeInput({ title: 't', body: '😀'.repeat(3001) })).toEqual({ ok: false, error: 'bodyTooLong' })
  })
  it('NUL·짝 없는 서로게이트는 거부', () => {
    expect(validateChangeInput({ title: 'a\u0000b', body: 'x' })).toEqual({ ok: false, error: 'titleInvalid' })
    expect(validateChangeInput({ title: 'a\uD83D', body: 'x' })).toEqual({ ok: false, error: 'titleInvalid' })
    expect(validateChangeInput({ title: 't', body: 'a\uDE00b' })).toEqual({ ok: false, error: 'bodyInvalid' })
    expect(validateChangeInput({ title: 't', body: 'a\u0000' })).toEqual({ ok: false, error: 'bodyInvalid' })
    expect(validateChangeInput({ title: 't😀', body: 'x😀' }).ok).toBe(true)
  })
  it('검색어는 지우고, 서로게이트 쌍을 가르지 않는다', () => {
    expect(normalizeChangeQuery('a\u0000b\uD83Dc')).toBe('abc')
    const cut = normalizeChangeQuery('😀'.repeat(101))
    expect([...cut]).toHaveLength(100)
    expect(cut).toBe('😀'.repeat(100))
    expect(parseOk(cut)).toBe(true)
  })
})
function parseOk(s: string): boolean { return !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s) }

describe('normalizeChangeQuery', () => {
  it('100자로 자르고 문자열이 아니면 빈 값', () => {
    expect(normalizeChangeQuery('a'.repeat(101))).toBe('a'.repeat(100))
    expect(normalizeChangeQuery(123)).toBe('')
    expect(normalizeChangeQuery(undefined)).toBe('')
  })
})

describe('커서', () => {
  it('µs 를 보존하는 왕복', () => {
    const c = { createdAt: '2026-12-20T01:02:03.123456+00:00', id: U }
    expect(parseChangeCursor(encodeChangeCursor(c))).toEqual(c)
    expect(parseChangeCursor(`2026-12-20T01:02:03Z|${U.toUpperCase()}`)).toEqual({ createdAt: '2026-12-20T01:02:03Z', id: U.toUpperCase() })
  })
  it.each([
    'x|y', `2026-12-20T01:02:03Z|${U},id.eq.1`, 'a|b|c', `2026-12-20T01:02:03.1234567Z|${U}`, `2026-12-20 01:02:03Z|${U}`, '', null, 5,
    `2026-12-20T01:02:03Z,id.eq.1|${U}`, `2026-12-20T01:02:03Z|${U}\n`,
  ])('주입·잘못된 꼴은 null: %s', (raw) => { expect(parseChangeCursor(raw)).toBeNull() })
})

describe('첨부 키', () => {
  it('규약 접두 + parseStoragePath 가 change-files 로 읽는다', () => {
    const k = makeChangeFileKey(W, PR, P, F, '보고서 (최종).pdf')
    expect(k.startsWith(`ws/${W}/p/${PR}/change-files/${P}/${F}-`)).toBe(true)
    const p = parseStoragePath(k)
    expect(p).toMatchObject({ workspaceId: W, projectId: PR, entity: 'change-files', entityId: P })
    expect(k.endsWith('.pdf')).toBe(true)
  })
  it('DB 가 받는 접두 꼴과 같다(0067 RPC·저장소 정책)', () => {
    const k = makeChangeFileKey(W.toUpperCase(), PR.toUpperCase(), P.toUpperCase(), F.toUpperCase(), 'a.png')
    expect(k.startsWith('ws/' + W + '/p/' + PR + '/change-files/' + P + '/' + F + '-')).toBe(true)
    // 저장소 정책: 4번째 세그먼트 projectId · 5번째 'change-files'
    const seg = k.split('/')
    expect(seg[3]).toBe(PR)
    expect(seg[4]).toBe('change-files')
    expect(seg).toHaveLength(7)
  })
  it('300자 이름도 마지막 세그먼트 ≤ 200, 확장자 보존', () => {
    const k = makeChangeFileKey(W, PR, P, F, `${'가'.repeat(300)}.xlsx`)
    expect(k.split('/').pop()!.length).toBeLessThanOrEqual(200)
    expect(k.endsWith('.xlsx')).toBe(true)
    const k2 = makeChangeFileKey(W, PR, P, F, `${'a'.repeat(300)}.pdf`)
    expect(k2.split('/').pop()!.length).toBeLessThanOrEqual(200)
  })
  it('isChangeFileKeyFor 는 다른 W·PR·P·F 에 false', () => {
    const k = makeChangeFileKey(W, PR, P, F, 'a.pdf')
    expect(isChangeFileKeyFor(k, W, PR, P, F)).toBe(true)
    expect(isChangeFileKeyFor(k, U, PR, P, F)).toBe(false)
    expect(isChangeFileKeyFor(k, W, U, P, F)).toBe(false)
    expect(isChangeFileKeyFor(k, W, PR, U, F)).toBe(false)
    expect(isChangeFileKeyFor(k, W, PR, P, U)).toBe(false)
    expect(isChangeFileKeyFor('garbage', W, PR, P, F)).toBe(false)
    expect(isChangeFileKeyFor(`ws/${W}/p/_/change-files/${P}/${F}-a.pdf`, W, PR, P, F)).toBe(false)
    // 대문자·정본이 아닌 id 는 거부(키가 소문자여도, 인자가 대문자여도) — 16진 글자가 든 id 로 확인
    const w = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', pr = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', p = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', f = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
    const k2 = makeChangeFileKey(w, pr, p, f, 'a.pdf')
    expect(isChangeFileKeyFor(k2, w, pr, p, f)).toBe(true)
    expect(isChangeFileKeyFor(k2, w.toUpperCase(), pr, p, f)).toBe(false)
    expect(isChangeFileKeyFor(k2, w, pr.toUpperCase(), p, f)).toBe(false)
    expect(isChangeFileKeyFor(k2, w, pr, p.toUpperCase(), f)).toBe(false)
    expect(isChangeFileKeyFor(k2, w, pr, p, f.toUpperCase())).toBe(false)
    expect(isChangeFileKeyFor(k2.replace(f, f.toUpperCase()), w, pr, p, f)).toBe(false)
    expect(isChangeFileKeyFor(k2.replace(pr, pr.toUpperCase()), w, pr, p, f)).toBe(false)
    expect(isChangeFileKeyFor(k2.replace(w, w.toUpperCase()), w, pr, p, f)).toBe(false)
  })
})

describe('checkNewFiles', () => {
  const two = [{ name: 'a', size: 1 }, { name: 'b', size: 2 }]
  it('개수', () => {
    expect(checkNewFiles(8, two)).toEqual({ ok: true })
    expect(checkNewFiles(9, two)).toEqual({ ok: false, error: 'tooMany' })
  })
  it('크기', () => {
    expect(checkNewFiles(0, [{ name: 'big', size: CHANGE_FILE_MAX_BYTES + 1 }])).toEqual({ ok: false, error: 'tooLarge', name: 'big' })
    expect(checkNewFiles(0, [{ name: 'ok', size: CHANGE_FILE_MAX_BYTES }])).toEqual({ ok: true })
    expect(checkNewFiles(0, [{ name: 'nan', size: NaN }])).toEqual({ ok: false, error: 'tooLarge', name: 'nan' })
  })
})

describe('이미지 판정', () => {
  const b = (...n: number[]) => new Uint8Array(n)
  it('sniffImageMime 네 서명', () => {
    expect(sniffImageMime(b(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0))).toBe('image/png')
    expect(sniffImageMime(b(0xff, 0xd8, 0xff, 0xe0))).toBe('image/jpeg')
    expect(sniffImageMime(b(0x47, 0x49, 0x46, 0x38, 0x39, 0x61))).toBe('image/gif')
    expect(sniffImageMime(b(0x47, 0x49, 0x46, 0x38, 0x37, 0x61))).toBe('image/gif')
    expect(sniffImageMime(b(0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50))).toBe('image/webp')
  })
  it('이미지가 아니면 null', () => {
    expect(sniffImageMime(new TextEncoder().encode('<html>'))).toBeNull()
    expect(sniffImageMime(b(0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x41, 0x56, 0x45))).toBeNull()
    expect(sniffImageMime(b())).toBeNull()
  })
  it('잘린 머리말은 null', () => {
    expect(sniffImageMime(b(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a))).toBeNull()
    expect(sniffImageMime(b(0xff, 0xd8))).toBeNull()
    expect(sniffImageMime(b(0x47, 0x49, 0x46, 0x38, 0x39))).toBeNull()
    expect(sniffImageMime(b(0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42))).toBeNull()
  })
  it('storedChangeMime', () => {
    expect(storedChangeMime('image/png', null)).toBe('application/octet-stream')
    expect(storedChangeMime('application/pdf', null)).toBe('application/pdf')
    expect(storedChangeMime('image/png', 'image/gif')).toBe('image/gif')
    expect(storedChangeMime('', null)).toBe('application/octet-stream')
    expect(storedChangeMime('x'.repeat(256), null)).toBe('application/octet-stream')
  })
  it('isChangePreviewMime', () => {
    expect(isChangePreviewMime('image/webp')).toBe(true)
    expect(isChangePreviewMime('image/svg+xml')).toBe(false)
    expect(isChangePreviewMime(null)).toBe(false)
  })
})

describe('withChangeDownload', () => {
  it('이미 쿼리가 있으면 & 로, 없으면 ? 로 붙이고 이름은 한 번만 인코딩한다', () => {
    expect(withChangeDownload('https://s/o?token=t', '표준 용어(개정).pdf'))
      .toBe(`https://s/o?token=t&download=${encodeURIComponent('표준 용어(개정).pdf')}`)
    expect(withChangeDownload('https://s/o', 'a b.pdf')).toBe('https://s/o?download=a%20b.pdf')
    expect(withChangeDownload('https://s/o?token=t', '표준.pdf')).not.toContain('%25')
  })
  it('이름이 비면 빈 download= — 이름 없는 강제 내려받기', () => {
    expect(withChangeDownload('https://s/o?token=t', '')).toBe('https://s/o?token=t&download=')
  })
  it('& · # · % 가 든 이름도 쿼리를 깨지 않는다', () => {
    const u = withChangeDownload('https://s/o?token=t', 'a&b#c%d.txt')
    expect(new URL(u).searchParams.get('download')).toBe('a&b#c%d.txt')
    expect(new URL(u).searchParams.get('token')).toBe('t')
  })
})

describe('canManageChangePost', () => {
  it('쓰기 권한(프로젝트 멤버 이상)이 있는 작성자 본인만 참', () => {
    expect(canManageChangePost({ createdBy: 'u-1' }, { userId: 'u-1', canWrite: true })).toBe(true)
  })
  it('작성자가 아니면 관리자(canWrite true)여도 거짓', () => {
    expect(canManageChangePost({ createdBy: 'u-1' }, { userId: 'u-2', canWrite: true })).toBe(false)
  })
  it('조회 전용(canWrite false)·비로그인·빈 userId·삭제된 계정(createdBy null)은 모두 거짓', () => {
    expect(canManageChangePost({ createdBy: 'u-1' }, { userId: 'u-1', canWrite: false })).toBe(false)
    expect(canManageChangePost({ createdBy: 'u-1' }, null)).toBe(false)
    expect(canManageChangePost({ createdBy: '' }, { userId: '', canWrite: true })).toBe(false)
    expect(canManageChangePost({ createdBy: null }, { userId: 'u-1', canWrite: true })).toBe(false)
  })
})
