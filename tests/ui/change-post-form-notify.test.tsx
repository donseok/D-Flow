// @vitest-environment jsdom
// 변화관리 폼의 메일 알림 — 체크 기본값(등록 켜짐·수정 꺼짐), 저장이 성공한 뒤에만 고른 구성원 id·추가 이메일로 발송,
// 체크를 끄거나 받는 사람이 없으면 보내지 않음, 추가 이메일 형식 오류는 저장 전에 막음, 결과 토스트·패널.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { ChangePostView } from '@/lib/domain/changePosts'
import type { ProjectMember } from '@/lib/domain/types'
import { makeRosterMember } from '../fixtures/rosterMember'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({
  prepareChangeUpload: vi.fn(),
  createChangePost: vi.fn(),
  updateChangePost: vi.fn(),
  notifyChangePostSaved: vi.fn(),
  toast: vi.fn(),
  onSaved: vi.fn(),
  onCancel: vi.fn(),
}))

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }) }))
vi.mock('@/app/actions/changes', () => ({
  fetchChangePosts: vi.fn(), getChangePreviewUrls: vi.fn(async () => ({ ok: true, urls: {} })), getChangeFileUrl: vi.fn(),
  prepareChangeUpload: (...a: unknown[]) => mocks.prepareChangeUpload(...a),
  createChangePost: (...a: unknown[]) => mocks.createChangePost(...a),
  updateChangePost: (...a: unknown[]) => mocks.updateChangePost(...a),
}))
vi.mock('@/app/actions/changeNotify', () => ({ notifyChangePostSaved: (...a: unknown[]) => mocks.notifyChangePostSaved(...a) }))
vi.mock('@/components/ui/Toast', () => ({ useToast: () => ({ toast: mocks.toast }) }))
vi.mock('@/lib/changes/uploadChangeFiles', () => ({ uploadChangeFiles: vi.fn() }))
vi.mock('@/components/providers/LocaleProvider', async () => {
  const { t } = await vi.importActual<typeof import('@/lib/i18n/dict')>('@/lib/i18n/dict')
  const api = { t: (k: Parameters<typeof t>[0]) => t(k) }
  return { useLocale: () => api }
})

import { ChangePostForm } from '@/components/changes/ChangePostForm'

const PR = '11111111-1111-4111-8111-111111111111'
const NEW_POST = '22222222-2222-4222-8222-222222222222'
const EXISTING: ChangePostView = {
  id: '55555555-5555-4555-8555-555555555555', title: '기존 제목', body: '기존 본문', version: 3,
  createdAt: '2026-12-18T00:30:00+00:00', createdBy: 'u-author', createdByName: '이서연', updatedAt: null, updatedByName: null, files: [],
}
const MEMBERS: ProjectMember[] = [
  makeRosterMember({ id: 'm-a', projectId: PR, name: '가람', email: 'a@example.com' }),
  makeRosterMember({ id: 'm-b', projectId: PR, name: '나래', email: 'b@example.com' }),
  makeRosterMember({ id: 'm-c', projectId: PR, name: '다온', email: null }),
]

let container: HTMLDivElement
let root: Root
beforeEach(() => {
  for (const m of Object.values(mocks)) m.mockReset()
  mocks.prepareChangeUpload.mockImplementation(async (_p: string, input: { postId: string | null }) => ({ ok: true, postId: input.postId ?? NEW_POST, uploads: [] }))
  mocks.createChangePost.mockResolvedValue({ ok: true, status: 'created', post: null })
  mocks.updateChangePost.mockResolvedValue({ ok: true, status: 'updated', post: { ...EXISTING, version: 4 } })
  mocks.notifyChangePostSaved.mockResolvedValue({ ok: true, sentTo: ['가람'], skipped: [] })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

const render = (post: ChangePostView | null = null, opts: { rosterFailed?: boolean } = {}) => act(async () => root.render(
  <ChangePostForm projectId={PR} post={post} members={MEMBERS} rosterFailed={opts.rosterFailed}
    onCancel={mocks.onCancel} onSaved={mocks.onSaved} />,
))
function setValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}
const titleInput = () => container.querySelector<HTMLInputElement>('input:not([type=file])')!
const bodyInput = () => container.querySelector<HTMLTextAreaElement>('textarea')!
const toggle = () => container.querySelector<HTMLInputElement>('[data-change-notify-toggle]')!
const extraInput = () => container.querySelector<HTMLTextAreaElement>('[data-change-extra-emails]')
const buttonByText = (s: string) => [...container.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.trim() === s)
const memberBox = (name: string) => [...container.querySelectorAll<HTMLInputElement>('label input[type=checkbox]')]
  .find(i => i.closest('label')?.textContent?.startsWith(name))!
const fillPost = () => act(async () => { setValue(titleInput(), '새 기준'); setValue(bodyInput(), '내용') })
const submit = () => act(async () => { container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })
const click = (el: HTMLElement | undefined) => act(async () => { el!.click() })
const alertText = () => container.querySelector('[role=alert]')?.textContent ?? ''

describe('메일 알림 체크 기본값', () => {
  it('등록은 켜져 있고 「등록 안내」 문구, 받는 사람 고르는 칸이 보인다', async () => {
    await render()
    expect(toggle().checked).toBe(true)
    expect(container.textContent).toContain('구성원에게 등록 안내 메일 보내기')
    expect(extraInput()).not.toBeNull()
    // 전체 선택은 두지 않는다 — 메일은 하나씩 고른 사람에게만 간다(12/21 결정)
    expect(buttonByText('전체 선택')).toBeUndefined()
  })

  it('수정은 꺼져 있고 「수정 안내」 문구, 고르는 칸은 접혀 있다', async () => {
    await render(EXISTING)
    expect(toggle().checked).toBe(false)
    expect(container.textContent).toContain('구성원에게 수정 안내 메일 보내기')
    expect(extraInput()).toBeNull()
  })

  it('명단을 못 읽었으면 그 사유를 보인다(빈 목록을 0명으로 보이지 않는다)', async () => {
    await render(null, { rosterFailed: true })
    expect(container.textContent).toContain('구성원 명단을 불러오지 못해')
  })
})

describe('저장 뒤 발송', () => {
  it('두 명을 고르고 추가 이메일 — 저장이 성공한 뒤 그 id·주소로 created 안내를 보내고, 전원 성공이면 토스트 + onSaved', async () => {
    mocks.notifyChangePostSaved.mockResolvedValue({ ok: true, sentTo: ['가람', '다온', 'guest@partner.co.kr'], skipped: [] })
    await render()
    await fillPost()
    await click(memberBox('가람'))
    await click(memberBox('다온'))
    await act(async () => setValue(extraInput()!, 'Guest@Partner.co.kr, '))
    await submit()
    expect(mocks.createChangePost).toHaveBeenCalledTimes(1)
    expect(mocks.notifyChangePostSaved).toHaveBeenCalledTimes(1)
    const [postId, kind, ids, extras] = mocks.notifyChangePostSaved.mock.calls[0]
    expect(postId).toBe(NEW_POST)
    expect(kind).toBe('created')
    expect([...(ids as string[])].sort()).toEqual(['m-a', 'm-c'])
    expect(extras).toEqual(['guest@partner.co.kr'])
    // 저장이 먼저, 메일이 다음
    expect(mocks.createChangePost.mock.invocationCallOrder[0]).toBeLessThan(mocks.notifyChangePostSaved.mock.invocationCallOrder[0])
    expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ variant: 'success', description: '수신자 3명에게 변화관리 안내 메일을 보냈습니다.' }))
    expect(mocks.onSaved).toHaveBeenCalledWith({ status: 'created', post: null })
  })

  it('체크를 끄면 고른 사람이 있어도 보내지 않는다', async () => {
    await render()
    await fillPost()
    await click(memberBox('가람'))
    await click(toggle())
    await submit()
    expect(mocks.createChangePost).toHaveBeenCalledTimes(1)
    expect(mocks.notifyChangePostSaved).not.toHaveBeenCalled()
    expect(mocks.onSaved).toHaveBeenCalledTimes(1)
  })

  it('받는 사람이 없으면 안내를 보이고, 저장은 하되 보내지 않는다', async () => {
    await render()
    expect(container.querySelector('[data-change-notify-empty]')).not.toBeNull()
    await fillPost()
    await submit()
    expect(mocks.createChangePost).toHaveBeenCalledTimes(1)
    expect(mocks.notifyChangePostSaved).not.toHaveBeenCalled()
    expect(mocks.onSaved).toHaveBeenCalledTimes(1)
  })

  it('저장이 실패하면 보내지 않는다', async () => {
    mocks.createChangePost.mockResolvedValue({ ok: false, error: '저장하지 못했습니다. 다시 시도해 주세요.' })
    await render()
    await fillPost()
    await click(memberBox('가람'))
    await submit()
    expect(mocks.notifyChangePostSaved).not.toHaveBeenCalled()
  })

  it('추가 이메일 형식이 틀리면 저장 전에 막는다(저장 뒤에 알면 고쳐 보낼 길이 없다)', async () => {
    await render()
    await fillPost()
    await act(async () => setValue(extraInput()!, 'ok@example.com, broken-email'))
    await submit()
    expect(alertText()).toContain('broken-email')
    expect(mocks.prepareChangeUpload).not.toHaveBeenCalled()
    expect(mocks.createChangePost).not.toHaveBeenCalled()
  })

  it('추가 이메일이 20개를 넘으면 저장 전에 막는다', async () => {
    await render()
    await fillPost()
    await act(async () => setValue(extraInput()!, Array.from({ length: 21 }, (_, i) => `g${i}@x.com`).join(',')))
    await submit()
    expect(alertText()).toContain('최대 20개')
    expect(mocks.createChangePost).not.toHaveBeenCalled()
  })

  it('수정에서 체크를 켜고 고르면 그 글 id 로 updated 안내를 보낸다', async () => {
    await render(EXISTING)
    await click(toggle())
    await click(memberBox('나래'))
    await submit()
    expect(mocks.updateChangePost).toHaveBeenCalledTimes(1)
    expect(mocks.notifyChangePostSaved).toHaveBeenCalledWith(EXISTING.id, 'updated', ['m-b'], [])
  })

  it('수정을 체크 없이 저장하면 보내지 않는다', async () => {
    await render(EXISTING)
    await submit()
    expect(mocks.updateChangePost).toHaveBeenCalledTimes(1)
    expect(mocks.notifyChangePostSaved).not.toHaveBeenCalled()
  })
})

describe('결과 패널', () => {
  it('일부 제외면 폼을 잠근 채 패널(이름·사유)을 띄우고, 「닫기」를 눌러야 onSaved', async () => {
    mocks.notifyChangePostSaved.mockResolvedValue({ ok: true, sentTo: ['가람'], skipped: [{ name: '다온', reason: 'no_email' }] })
    await render()
    await fillPost()
    await click(memberBox('가람'))
    await click(memberBox('다온'))
    await submit()
    const panel = container.querySelector('[data-change-notify-result]')
    expect(panel?.textContent).toBe('글이 저장되었습니다. 1명에게 발송했고, 다음 수신자는 제외했습니다 — 다온(이메일 없음)')
    expect(container.querySelector('fieldset')?.disabled).toBe(true)
    expect(mocks.onSaved).not.toHaveBeenCalled()
    expect(buttonByText('등록')).toBeUndefined()
    expect(document.activeElement).toBe(buttonByText('닫기'))
    await click(buttonByText('닫기'))
    expect(mocks.onSaved).toHaveBeenCalledWith({ status: 'created', post: null })
  })

  it('메일 설정이 없으면(ok:false) 글은 저장됐다는 오류 패널', async () => {
    mocks.notifyChangePostSaved.mockResolvedValue({ ok: false, error: '메일 발송이 설정되지 않았습니다.', sentTo: [], skipped: [] })
    await render()
    await fillPost()
    await click(memberBox('가람'))
    await submit()
    expect(container.querySelector('[data-change-notify-result]')?.textContent)
      .toBe('글은 정상 저장되었습니다. 다만 메일 발송에 실패했습니다 — 메일 발송이 설정되지 않았습니다.')
    expect(mocks.onSaved).not.toHaveBeenCalled()
  })

  it('발송 호출 자체가 던지면 「결과를 확인하지 못했습니다」 패널 — 다시 저장하지 않는다', async () => {
    mocks.notifyChangePostSaved.mockRejectedValue(new Error('network'))
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    await render()
    await fillPost()
    await click(memberBox('가람'))
    await submit()
    err.mockRestore()
    expect(container.querySelector('[data-change-notify-result]')?.textContent).toBe('글은 저장되었으나 메일 발송 결과를 확인하지 못했습니다.')
    await submit()
    expect(mocks.createChangePost).toHaveBeenCalledTimes(1)
  })
})
