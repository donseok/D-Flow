import { beforeEach, describe, expect, it, vi } from 'vitest'

// 변화관리 브라우저 업로드 루프(src/lib/changes/uploadChangeFiles.ts) — 서버가 발급한 서명 업로드 URL 로 하나씩 올린다.
// 실패(오류·reject)도 결과로 바꾸고 멈추지 않는다(파일마다 결과 하나). 저장 Content-Type 은 바이트로 판정한 이미지 mime, 아니면 octet-stream —
// 브라우저가 주장한 type 은 쓰지 않는다(storage-js 는 Blob 본문이면 contentType 옵션 대신 Blob.type 을 multipart 에 싣는다).
const h = vi.hoisted(() => ({ uploadToSignedUrl: vi.fn(), from: vi.fn() }))
vi.mock('@/lib/supabase/client', () => ({ createBrowserClient: () => ({ storage: { from: h.from } }) }))

import { uploadChangeFiles } from '@/lib/changes/uploadChangeFiles'
import { CHANGE_BUCKET } from '@/lib/domain/changePosts'

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52, 1, 2, 3])
const up = (n: number) => Array.from({ length: n }, (_, i) => ({ objectKey: `k${i}`, token: `t${i}` }))

beforeEach(() => {
  vi.clearAllMocks()
  h.from.mockImplementation(() => ({ uploadToSignedUrl: h.uploadToSignedUrl }))
  h.uploadToSignedUrl.mockResolvedValue({ data: { path: 'k', fullPath: 'k' }, error: null })
})

describe('uploadChangeFiles', () => {
  it('3파일 중 2번째가 reject 해도 멈추지 않고 결과를 모두 낸다', async () => {
    h.uploadToSignedUrl
      .mockResolvedValueOnce({ data: {}, error: null })
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValueOnce({ data: {}, error: null })
    const files = [new File(['a'], 'a.txt'), new File(['b'], 'b.txt'), new File(['c'], 'c.txt')]
    const r = await uploadChangeFiles(up(3), files)
    expect(r).toEqual([{ fileIndex: 0, ok: true }, { fileIndex: 1, ok: false, error: 'network down' }, { fileIndex: 2, ok: true }])
    expect(h.from).toHaveBeenCalledWith(CHANGE_BUCKET)
    expect(h.uploadToSignedUrl.mock.calls.map(c => [c[0], c[1]])).toEqual([['k0', 't0'], ['k1', 't1'], ['k2', 't2']])
  })

  it('오류 결과(error 객체)도 실패로 낸다', async () => {
    h.uploadToSignedUrl.mockResolvedValueOnce({ data: null, error: { message: 'The resource already exists' } })
    expect(await uploadChangeFiles(up(1), [new File(['a'], 'a.txt')])).toEqual([{ fileIndex: 0, ok: false, error: 'The resource already exists' }])
  })

  it('순차로 올린다(앞 업로드가 끝나야 다음)', async () => {
    let inFlight = 0, max = 0
    h.uploadToSignedUrl.mockImplementation(async () => {
      inFlight++; max = Math.max(max, inFlight)
      await new Promise(r => setTimeout(r, 5))
      inFlight--
      return { data: {}, error: null }
    })
    await uploadChangeFiles(up(3), [new File(['a'], 'a'), new File(['b'], 'b'), new File(['c'], 'c')])
    expect(max).toBe(1)
  })

  it('contentType — type 이 빈 파일은 application/octet-stream, upsert: false', async () => {
    await uploadChangeFiles(up(1), [new File(['hello'], 'x.bin')])
    const [, , body, opts] = h.uploadToSignedUrl.mock.calls[0]
    expect(opts).toEqual({ upsert: false, contentType: 'application/octet-stream' })
    expect((body as Blob).type).toBe('application/octet-stream')
    expect((body as Blob).size).toBe(5)
  })

  it('contentType — 브라우저가 image/png 라고 해도 바이트가 HTML 이면 octet-stream, type 이 비어도 PNG 바이트면 image/png', async () => {
    await uploadChangeFiles(up(2), [new File(['<html>evil</html>'], 'x.png', { type: 'image/png' }), new File([PNG], 'y', { type: '' })])
    const [a, b] = h.uploadToSignedUrl.mock.calls
    expect(a[3].contentType).toBe('application/octet-stream')
    expect((a[2] as Blob).type).toBe('application/octet-stream')
    expect(b[3].contentType).toBe('image/png')
    expect((b[2] as Blob).type).toBe('image/png')
    expect((b[2] as Blob).size).toBe(PNG.length)
  })

  it('브라우저가 주장한 이미지 아닌 type(text/html)은 쓰지 않는다', async () => {
    await uploadChangeFiles(up(1), [new File(['<p>x</p>'], 'x.html', { type: 'text/html' })])
    expect(h.uploadToSignedUrl.mock.calls[0][3].contentType).toBe('application/octet-stream')
  })

  it('업로드 항목이 모자라면 그 파일은 실패로, 남는 항목은 무시한다', async () => {
    const r = await uploadChangeFiles(up(1), [new File(['a'], 'a'), new File(['b'], 'b')])
    expect(r[0]).toEqual({ fileIndex: 0, ok: true })
    expect(r[1]).toMatchObject({ fileIndex: 1, ok: false })
    expect(h.uploadToSignedUrl).toHaveBeenCalledTimes(1)
  })
})
