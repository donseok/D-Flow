// @vitest-environment jsdom
// 변화관리 등록·수정 폼(src/components/changes/ChangePostForm.tsx) — 화면 검증·두 번 누름·첨부 상한·업로드 실패와 재시도·저장 실패·수정의 첨부 제거·충돌.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { ChangePostView } from '@/lib/domain/changePosts'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({
  getChangePreviewUrls: vi.fn(),
  getChangeFileUrl: vi.fn(),
  prepareChangeUpload: vi.fn(),
  createChangePost: vi.fn(),
  updateChangePost: vi.fn(),
  uploadChangeFiles: vi.fn(),
  onSaved: vi.fn(),
  onCancel: vi.fn(),
  onConflict: vi.fn(),
}))

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }) }))
vi.mock('@/app/actions/changes', () => ({
  fetchChangePosts: vi.fn(),
  getChangePreviewUrls: (...a: unknown[]) => mocks.getChangePreviewUrls(...a),
  getChangeFileUrl: (...a: unknown[]) => mocks.getChangeFileUrl(...a),
  prepareChangeUpload: (...a: unknown[]) => mocks.prepareChangeUpload(...a),
  createChangePost: (...a: unknown[]) => mocks.createChangePost(...a),
  updateChangePost: (...a: unknown[]) => mocks.updateChangePost(...a),
}))
vi.mock('@/app/actions/changeNotify', () => ({ notifyChangePostSaved: vi.fn() }))
vi.mock('@/components/ui/Toast', () => ({ useToast: () => ({ toast: vi.fn() }) }))
vi.mock('@/lib/changes/uploadChangeFiles', () => ({ uploadChangeFiles: (...a: unknown[]) => mocks.uploadChangeFiles(...a) }))
vi.mock('@/components/providers/LocaleProvider', async () => {
  const { t } = await vi.importActual<typeof import('@/lib/i18n/dict')>('@/lib/i18n/dict')
  const api = { t: (k: Parameters<typeof t>[0]) => t(k) }
  return { useLocale: () => api }
})

import { ChangePostForm } from '@/components/changes/ChangePostForm'

const PR = '11111111-1111-4111-8111-111111111111'
const WS = '99999999-9999-4999-8999-999999999999'
const NEW_POST = '22222222-2222-4222-8222-222222222222'
const EXISTING: ChangePostView = {
  id: '55555555-5555-4555-8555-555555555555', title: '기존 제목', body: '기존 본문', version: 3,
  createdAt: '2026-12-18T00:30:00+00:00', createdBy: 'u-author', createdByName: '이서연', updatedAt: null, updatedByName: null,
  files: [
    { id: '66666666-6666-4666-8666-000000000001', name: '흐름도.png', size: 1000, mime: 'image/png', preview: true },
    { id: '66666666-6666-4666-8666-000000000002', name: '용어집.xlsx', size: 2000, mime: 'application/octet-stream', preview: false },
  ],
}
const slot = (i: number, postId: string) => ({
  fileId: `77777777-7777-4777-8777-${String(i).padStart(12, '0')}`,
  objectKey: `ws/${WS}/p/${PR}/change-files/${postId}/77777777-${i}`, token: `tok-${i}`,
})
function deferred<T>() {
  let resolve!: (v: T) => void
  const promise = new Promise<T>(r => { resolve = r })
  return { promise, resolve }
}

let container: HTMLDivElement
let root: Root
beforeEach(() => {
  for (const m of Object.values(mocks)) m.mockReset()
  mocks.getChangePreviewUrls.mockResolvedValue({ ok: true, urls: {} })
  mocks.prepareChangeUpload.mockImplementation(async (_w: string, input: { postId: string | null; files: unknown[] }) => ({
    ok: true, postId: input.postId ?? NEW_POST, uploads: input.files.map((_, i) => slot(i + 1, input.postId ?? NEW_POST)),
  }))
  mocks.uploadChangeFiles.mockImplementation(async (slots: unknown[]) => slots.map((_, i) => ({ fileIndex: i, ok: true })))
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

const text = () => container.textContent ?? ''
const render = (post: ChangePostView | null = null) => act(async () => root.render(
  <ChangePostForm projectId={PR} post={post} onCancel={mocks.onCancel} onSaved={mocks.onSaved} onConflict={mocks.onConflict} />,
))
const titleInput = () => container.querySelector<HTMLInputElement>('input:not([type=file])')!
const bodyInput = () => container.querySelector<HTMLTextAreaElement>('textarea')!
const fileInput = () => container.querySelector<HTMLInputElement>('input[type=file]')!
const buttons = () => Array.from(container.querySelectorAll('button'))
const buttonByText = (s: string) => buttons().find(b => b.textContent?.trim() === s)
function setValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}
const fill = (title: string, body: string) => act(async () => { setValue(titleInput(), title); setValue(bodyInput(), body) })
const submit = () => act(async () => { container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })
function file(name: string, size = 10, type = 'application/pdf') {
  const f = new File(['x'], name, { type })
  Object.defineProperty(f, 'size', { value: size })
  return f
}
const pick = (...files: File[]) => act(async () => {
  Object.defineProperty(fileInput(), 'files', { value: files, configurable: true })
  fileInput().dispatchEvent(new Event('change', { bubbles: true }))
})
const alertText = () => container.querySelector('[role=alert]')?.textContent ?? ''

describe('화면 검증', () => {
  it('열리면 제목에 포커스한다', async () => {
    await render()
    expect(document.activeElement).toBe(titleInput())
  })

  it('공백뿐인 제목은 「제목을 입력하세요.」 — 서버를 부르지 않는다', async () => {
    await render()
    await fill('   ', '내용')
    await submit()
    expect(alertText()).toBe('제목을 입력하세요.')
    expect(mocks.prepareChangeUpload).not.toHaveBeenCalled()
    expect(mocks.createChangePost).not.toHaveBeenCalled()
  })

  it('본문 textarea 의 Enter 는 제출하지 않는다', async () => {
    await render()
    await fill('제목', '첫 줄')
    await act(async () => { bodyInput().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })) })
    expect(mocks.prepareChangeUpload).not.toHaveBeenCalled()
    expect(mocks.createChangePost).not.toHaveBeenCalled()
  })
})

describe('등록 — 글 id·요청 키', () => {
  it('첨부가 없어도 글 id 를 먼저 받아 등록한다', async () => {
    mocks.createChangePost.mockResolvedValue({ ok: true, status: 'created', post: null })
    await render()
    await fill(' 새 기준 ', '내용')
    await submit()
    expect(mocks.prepareChangeUpload).toHaveBeenCalledWith(PR, { postId: null, existingCount: 0, files: [] })
    expect(mocks.uploadChangeFiles).not.toHaveBeenCalled()
    const [, input] = mocks.createChangePost.mock.calls[0]
    expect(input).toMatchObject({ postId: NEW_POST, title: '새 기준', body: '내용', newFiles: [] })
    expect(mocks.onSaved).toHaveBeenCalledWith({ status: 'created', post: null })
  })

  it('두 번 눌러도 한 번 저장하고, 실패 뒤 다시 누르면 같은 요청 키·같은 글 id 로 다시 보낸다', async () => {
    const first = deferred<unknown>()
    mocks.createChangePost.mockReturnValueOnce(first.promise).mockResolvedValueOnce({ ok: true, status: 'replayed', post: null })
    await render()
    await fill('제목', '내용')
    await submit()
    await submit()
    expect(mocks.createChangePost).toHaveBeenCalledTimes(1)
    const submitBtn = buttonByText('등록')!
    expect(submitBtn.disabled).toBe(true)
    expect(submitBtn.getAttribute('aria-busy')).toBe('true')
    expect(buttonByText('취소')!.disabled).toBe(true)
    await act(async () => { first.resolve({ ok: false, error: '저장하지 못했습니다. 다시 시도해 주세요.' }) })
    expect(alertText()).toBe('저장하지 못했습니다. 다시 시도해 주세요.')
    await submit()
    expect(mocks.createChangePost).toHaveBeenCalledTimes(2)
    expect(mocks.prepareChangeUpload).toHaveBeenCalledTimes(1)
    const [a, b] = mocks.createChangePost.mock.calls.map(c => c[1] as { requestId: string; postId: string })
    expect(a.requestId).toMatch(/^[0-9a-f-]{36}$/)
    expect(b.requestId).toBe(a.requestId)
    expect(b.postId).toBe(a.postId)
    expect(mocks.onSaved).toHaveBeenCalledWith({ status: 'replayed', post: null })
  })

  it('저장이 실패하면 입력과 고른 파일을 그대로 둔다', async () => {
    mocks.createChangePost.mockResolvedValue({ ok: false, error: '저장하지 못했습니다. 다시 시도해 주세요.' })
    await render()
    await fill('남길 제목', '남길 본문')
    await pick(file('안내.pdf'))
    await submit()
    expect(alertText()).toBe('저장하지 못했습니다. 다시 시도해 주세요.')
    expect(titleInput().value).toBe('남길 제목')
    expect(bodyInput().value).toBe('남길 본문')
    expect(text()).toContain('안내.pdf')
    expect(mocks.onSaved).not.toHaveBeenCalled()
  })
})

describe('첨부 상한', () => {
  it('11번째 파일은 받지 않고 「첨부는 10개까지 올릴 수 있습니다.」', async () => {
    await render()
    await pick(...Array.from({ length: 11 }, (_, i) => file(`f${i + 1}.pdf`)))
    expect(alertText()).toContain('첨부는 10개까지 올릴 수 있습니다.')
    expect(container.querySelectorAll('[data-picked-file]').length).toBe(10)
    expect(text()).not.toContain('f11.pdf')
  })

  it('수정에서는 기존 파일까지 세어 10개를 넘기지 않는다', async () => {
    await render(EXISTING)
    await pick(...Array.from({ length: 9 }, (_, i) => file(`n${i + 1}.pdf`)))
    expect(alertText()).toContain('첨부는 10개까지 올릴 수 있습니다.')
    expect(container.querySelectorAll('[data-picked-file]').length).toBe(8)
  })

  it('50MB 를 넘는 파일은 이름과 함께 거절한다', async () => {
    await render()
    await pick(file('큰파일.zip', 52_428_801), file('작은.pdf', 10))
    expect(alertText()).toContain('큰파일.zip: 파일당 50MB까지 올릴 수 있습니다.')
    expect(text()).toContain('작은.pdf')
    expect(container.querySelectorAll('[data-picked-file]').length).toBe(1)
  })
})

describe('업로드 실패와 재시도', () => {
  it('수정 — 한 파일이 실패하면 저장하지 않고 이름과 재시도 단추를 보이며, 재시도는 실패한 파일만 다시 준비한다', async () => {
    mocks.uploadChangeFiles
      .mockImplementationOnce(async () => [{ fileIndex: 0, ok: true }, { fileIndex: 1, ok: false, error: 'network' }])
      .mockImplementationOnce(async () => [{ fileIndex: 0, ok: true }])
    mocks.updateChangePost.mockResolvedValue({ ok: true, status: 'updated', post: null })
    await render(EXISTING)
    await pick(file('a.pdf'), file('b.pdf'))
    await submit()
    expect(mocks.updateChangePost).not.toHaveBeenCalled()
    expect(alertText()).toBe('b.pdf을(를) 올리지 못했습니다.')
    const retry = buttonByText('실패한 파일만 다시 올리기')!
    expect(retry).toBeDefined()
    await act(async () => { retry.click() })
    expect(mocks.prepareChangeUpload).toHaveBeenCalledTimes(2)
    expect(mocks.prepareChangeUpload.mock.calls[1][1]).toEqual({
      postId: EXISTING.id, existingCount: 3, files: [{ name: 'b.pdf', size: 10 }],
    })
    expect((mocks.uploadChangeFiles.mock.calls[1][1] as File[]).map(f => f.name)).toEqual(['b.pdf'])
    expect(mocks.updateChangePost).toHaveBeenCalledTimes(1)
    const [, pid, input] = mocks.updateChangePost.mock.calls[0]
    expect(pid).toBe(EXISTING.id)
    expect((input as { newFiles: { name: string }[] }).newFiles.map(f => f.name)).toEqual(['a.pdf', 'b.pdf'])
    expect((input as { expectedVersion: number }).expectedVersion).toBe(3)
  })

  it('등록 — 실패한 파일만 앞서 받은 새 글 id 로 다시 준비(isNew)해 올리고, 그 id 로 등록한다', async () => {
    mocks.prepareChangeUpload
      .mockImplementationOnce(async () => ({ ok: true, postId: NEW_POST, uploads: [slot(1, NEW_POST), slot(2, NEW_POST)] }))
      .mockImplementationOnce(async () => ({ ok: true, postId: NEW_POST, uploads: [slot(3, NEW_POST)] }))
    mocks.uploadChangeFiles
      .mockImplementationOnce(async () => [{ fileIndex: 0, ok: true }, { fileIndex: 1, ok: false, error: 'network' }])
      .mockImplementationOnce(async () => [{ fileIndex: 0, ok: true }])
    mocks.createChangePost.mockResolvedValue({ ok: true, status: 'created', post: null })
    await render()
    await fill('제목', '내용')
    await pick(file('a.pdf'), file('b.pdf'))
    await submit()
    expect(mocks.createChangePost).not.toHaveBeenCalled()
    await act(async () => { buttonByText('실패한 파일만 다시 올리기')!.click() })
    expect(mocks.prepareChangeUpload.mock.calls[1][1]).toEqual({ postId: NEW_POST, isNew: true, existingCount: 1, files: [{ name: 'b.pdf', size: 10 }] })
    expect((mocks.uploadChangeFiles.mock.calls[1][1] as File[]).map(f => f.name)).toEqual(['b.pdf'])
    const [, input] = mocks.createChangePost.mock.calls[0]
    expect(input).toMatchObject({ postId: NEW_POST })
    expect((input as { newFiles: { name: string; fileId: string }[] }).newFiles.map(f => [f.name, f.fileId]))
      .toEqual([['a.pdf', slot(1, NEW_POST).fileId], ['b.pdf', slot(3, NEW_POST).fileId]])
  })

  it('서버가 올린 파일을 확인하지 못하면(fileMissing) 안내하고, 다음 제출은 같은 글 id 로 파일을 모두 다시 올린다', async () => {
    mocks.createChangePost
      .mockResolvedValueOnce({ ok: false, error: '올린 파일을 확인하지 못했습니다. 다시 올려 주세요.', code: 'fileMissing' })
      .mockResolvedValueOnce({ ok: true, status: 'created', post: null })
    await render()
    await fill('제목', '내용')
    await pick(file('a.pdf'))
    await submit()
    expect(alertText()).toBe('올린 파일을 확인하지 못했습니다. 다시 올려 주세요.')
    expect(text()).toContain('a.pdf')
    await submit()
    expect(mocks.prepareChangeUpload.mock.calls[1][1]).toMatchObject({ postId: NEW_POST, isNew: true, files: [{ name: 'a.pdf', size: 10 }] })
    expect(mocks.uploadChangeFiles).toHaveBeenCalledTimes(2)
    expect(mocks.createChangePost).toHaveBeenCalledTimes(2)
    expect(mocks.onSaved).toHaveBeenCalledWith({ status: 'created', post: null })
  })

  it('저장하는 동안 「제거」 단추는 잠긴다', async () => {
    const pending = deferred<unknown>()
    mocks.updateChangePost.mockReturnValueOnce(pending.promise)
    await render(EXISTING)
    await pick(file('새.pdf'))
    await submit()
    const removes = buttons().filter(b => b.textContent?.trim() === '제거')
    expect(removes.length).toBe(3)
    expect(removes.every(b => b.disabled)).toBe(true)
    await act(async () => { pending.resolve({ ok: false, error: '저장하지 못했습니다. 다시 시도해 주세요.' }) })
    expect(buttons().filter(b => b.textContent?.trim() === '제거').every(b => !b.disabled)).toBe(true)
  })
})

describe('수정', () => {
  it('기존 파일을 「제거」하고 저장하면 keepFileIds 에서 빠진다', async () => {
    mocks.updateChangePost.mockResolvedValue({ ok: true, status: 'updated', post: null })
    await render(EXISTING)
    expect(titleInput().value).toBe('기존 제목')
    expect(buttonByText('수정 저장')).toBeDefined()
    await act(async () => { buttons().find(b => b.getAttribute('aria-label') === '흐름도.png 제거')!.click() })
    expect(text()).not.toContain('흐름도.png')
    await submit()
    expect(mocks.prepareChangeUpload).not.toHaveBeenCalled()
    const [, , input] = mocks.updateChangePost.mock.calls[0]
    expect((input as { keepFileIds: string[] }).keepFileIds).toEqual([EXISTING.files[1].id])
  })

  it('버전 충돌이면 안내하고 입력을 그대로 두며 화면에 알린다(onConflict)', async () => {
    mocks.updateChangePost.mockResolvedValue({ ok: false, error: '다른 사람이 먼저 고쳤습니다.', code: 'conflict' })
    await render(EXISTING)
    await fill('내가 고친 제목', '내가 고친 본문')
    await submit()
    expect(alertText()).toBe('다른 사람이 먼저 고쳤습니다. 입력한 내용을 복사해 두고 취소한 뒤 다시 고쳐 주세요.')
    expect(titleInput().value).toBe('내가 고친 제목')
    expect(bodyInput().value).toBe('내가 고친 본문')
    expect(mocks.onSaved).not.toHaveBeenCalled()
    expect(mocks.onConflict).toHaveBeenCalledTimes(1)
  })

  it('취소는 onCancel 만 부른다', async () => {
    await render(EXISTING)
    await act(async () => { buttonByText('취소')!.click() })
    expect(mocks.onCancel).toHaveBeenCalledTimes(1)
    expect(mocks.updateChangePost).not.toHaveBeenCalled()
  })
})
