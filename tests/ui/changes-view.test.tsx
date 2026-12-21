// @vitest-environment jsdom
// 변화관리 화면(src/components/changes/ChangesView.tsx) — 목록에서 바로 읽기·검색 경합·더 보기·등록 뒤 다시 읽기·취소·첨부 미리보기 대체·확대 창 포커스.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { ChangeListResult, ChangePostView } from '@/lib/domain/changePosts'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({
  fetchChangePosts: vi.fn(),
  getChangePreviewUrls: vi.fn(),
  getChangeFileUrl: vi.fn(),
  prepareChangeUpload: vi.fn(),
  createChangePost: vi.fn(),
  updateChangePost: vi.fn(),
  deleteChangePost: vi.fn(),
  uploadChangeFiles: vi.fn(),
}))

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }) }))
vi.mock('@/app/actions/changes', () => ({
  fetchChangePosts: (...a: unknown[]) => mocks.fetchChangePosts(...a),
  getChangePreviewUrls: (...a: unknown[]) => mocks.getChangePreviewUrls(...a),
  getChangeFileUrl: (...a: unknown[]) => mocks.getChangeFileUrl(...a),
  prepareChangeUpload: (...a: unknown[]) => mocks.prepareChangeUpload(...a),
  createChangePost: (...a: unknown[]) => mocks.createChangePost(...a),
  updateChangePost: (...a: unknown[]) => mocks.updateChangePost(...a),
  deleteChangePost: (...a: unknown[]) => mocks.deleteChangePost(...a),
}))
vi.mock('@/app/actions/changeNotify', () => ({ notifyChangePostSaved: vi.fn() }))
vi.mock('@/components/ui/Toast', () => ({ useToast: () => ({ toast: vi.fn() }) }))
vi.mock('@/lib/changes/uploadChangeFiles', () => ({ uploadChangeFiles: (...a: unknown[]) => mocks.uploadChangeFiles(...a) }))
vi.mock('@/components/providers/LocaleProvider', async () => {
  const { t } = await vi.importActual<typeof import('@/lib/i18n/dict')>('@/lib/i18n/dict')
  const api = { t: (k: Parameters<typeof t>[0]) => t(k) }
  return { useLocale: () => api }
})

import { ChangesView } from '@/components/changes/ChangesView'

const PR = '11111111-1111-4111-8111-111111111111'
const TZ = 'Asia/Seoul'
const ME = 'u-me'
const OTHER = 'u-other'
let n = 0
function post(over: Partial<ChangePostView> = {}): ChangePostView {
  n++
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    title: `제목 ${n}`, body: `본문 ${n}`, version: 1,
    createdAt: '2026-12-18T00:30:00.123456+00:00', createdBy: ME, createdByName: '이서연',
    updatedAt: null, updatedByName: null, files: [], ...over,
  }
}
const page = (posts: ChangePostView[], nextCursor: string | null = null): ChangeListResult => ({ ok: true, posts, nextCursor })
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
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.useRealTimers()
})

const text = () => container.textContent ?? ''
const render = (initial: ChangeListResult, canWrite = true, currentUserId = ME) =>
  act(async () => root.render(<ChangesView projectId={PR} timeZone={TZ} canWrite={canWrite} currentUserId={currentUserId} initial={initial} />))
const buttons = () => Array.from(container.querySelectorAll('button'))
const buttonByText = (s: string) => buttons().find(b => b.textContent?.trim() === s)
const click = (el: Element | undefined | null) => act(async () => { (el as HTMLElement).click() })
function setValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}
const search = () => container.querySelector<HTMLInputElement>('input[type=search]')!
const typeSearch = (v: string) => act(async () => { setValue(search(), v) })

describe('목록에서 바로 읽기', () => {
  it('제목·본문(줄바꿈 유지)을 그리고 본문의 태그는 글자 그대로다', async () => {
    await render(page([post({ title: '‘거래처’를 바꿉니다', body: '첫 줄\n<script>alert(1)</script>' })]))
    const article = container.querySelector('article')!
    expect(article.querySelector('h2')!.textContent).toBe('‘거래처’를 바꿉니다')
    const body = article.querySelector('p')!
    expect(body.textContent).toBe('첫 줄\n<script>alert(1)</script>')
    expect(body.className).toContain('whitespace-pre-wrap')
    expect(container.querySelector('script')).toBeNull()
  })

  it('수정 이력이 없으면 작성만, 있으면 작성·최종 수정 둘 다(프로젝트 시간대)', async () => {
    await render(page([
      post({ title: 'A' }),
      post({ title: 'B', updatedAt: '2026-12-19T01:15:00+00:00', updatedByName: '정민호', version: 2 }),
    ]))
    const [a, b] = Array.from(container.querySelectorAll('article'))
    expect(a.textContent).toContain('작성 이서연 · 2026-12-18 09:30')
    expect(a.textContent).not.toContain('최종 수정')
    expect(b.textContent).toContain('최종 수정 정민호 · 2026-12-19 10:15')
  })

  it('계정이 지워진 작성자(null)는 「삭제된 사용자」, 이름을 모르면(\'\') 「—」 — 모름을 삭제로 그리지 않는다', async () => {
    await render(page([post({ title: 'A', createdByName: null }), post({ title: 'B', createdByName: '' })]))
    const [a, b] = Array.from(container.querySelectorAll('article'))
    expect(a.textContent).toContain('작성 삭제된 사용자')
    expect(b.textContent).toContain('작성 — ·')
    expect(b.textContent).not.toContain('삭제된 사용자')
  })

  it('쓰기 권한이 없으면 「등록」·「수정」·「삭제」 단추가 없다', async () => {
    await render(page([post({ createdBy: ME })]), false, ME)
    expect(buttonByText('등록')).toBeUndefined()
    expect(buttonByText('수정')).toBeUndefined()
    expect(buttonByText('삭제')).toBeUndefined()
  })

  it('쓰기 권한이 있으면 「등록」이 보이고, 「수정」·「삭제」는 작성자 본인의 글에만 보인다', async () => {
    await render(page([
      post({ title: '내 글', createdBy: ME }),
      post({ title: '남의 글', createdBy: OTHER }),
      post({ title: '삭제된 계정 글', createdBy: null, createdByName: null }),
    ]), true, ME)
    expect(buttonByText('등록')).toBeDefined()
    const [mine, theirs, orphan] = Array.from(container.querySelectorAll('article'))
    expect(mine.querySelector('[data-edit-for]')!.getAttribute('aria-label')).toBe('내 글 수정')
    expect(mine.querySelector('[data-delete-for]')!.getAttribute('aria-label')).toBe('내 글 삭제')
    expect(theirs.querySelector('[data-edit-for]')).toBeNull()
    expect(theirs.querySelector('[data-delete-for]')).toBeNull()
    expect(orphan.querySelector('[data-edit-for]')).toBeNull()
    expect(orphan.querySelector('[data-delete-for]')).toBeNull()
  })
})

describe('빈 상태·오류', () => {
  it('글이 없으면 「아직 등록된 변화가 없습니다.」', async () => {
    await render(page([]))
    expect(text()).toContain('아직 등록된 변화가 없습니다.')
  })

  it('검색 결과가 없으면 「검색 결과가 없습니다.」', async () => {
    vi.useFakeTimers()
    await render(page([post()]))
    mocks.fetchChangePosts.mockResolvedValue(page([]))
    await typeSearch('없는말')
    await act(async () => { await vi.advanceTimersByTimeAsync(300) })
    expect(mocks.fetchChangePosts).toHaveBeenCalledWith(PR, '없는말', null)
    expect(text()).toContain('검색 결과가 없습니다.')
    expect(text()).not.toContain('아직 등록된 변화가 없습니다.')
  })

  it('첫 조회 실패는 오류 알림 — 빈 상태 문구로 위장하지 않고, 다시 시도는 지금 검색어로 읽는다', async () => {
    await render({ ok: false, error: '변화관리 글을 불러오지 못했습니다.' })
    expect(container.querySelector('[role=alert]')!.textContent).toContain('변화관리 글을 불러오지 못했습니다.')
    expect(text()).not.toContain('아직 등록된 변화가 없습니다.')
    mocks.fetchChangePosts.mockResolvedValue(page([post({ title: '다시 읽은 글' })]))
    await click(buttonByText('다시 시도'))
    expect(mocks.fetchChangePosts).toHaveBeenCalledWith(PR, '', null)
    expect(text()).toContain('다시 읽은 글')
  })
})

describe('검색', () => {
  it('입력을 300ms 기다려 한 번 부른다', async () => {
    vi.useFakeTimers()
    await render(page([post()]))
    mocks.fetchChangePosts.mockResolvedValue(page([]))
    await typeSearch('배')
    await typeSearch('배포')
    await act(async () => { await vi.advanceTimersByTimeAsync(299) })
    expect(mocks.fetchChangePosts).not.toHaveBeenCalled()
    await act(async () => { await vi.advanceTimersByTimeAsync(1) })
    expect(mocks.fetchChangePosts).toHaveBeenCalledTimes(1)
    expect(mocks.fetchChangePosts).toHaveBeenCalledWith(PR, '배포', null)
  })

  it('먼저 보낸 검색이 늦게 끝나도 마지막 검색어의 결과만 남는다', async () => {
    vi.useFakeTimers()
    await render(page([post()]))
    const first = deferred<ChangeListResult>()
    const second = deferred<ChangeListResult>()
    mocks.fetchChangePosts.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    await typeSearch('용어')
    await act(async () => { await vi.advanceTimersByTimeAsync(300) })
    await typeSearch('배포')
    await act(async () => { await vi.advanceTimersByTimeAsync(300) })
    await act(async () => { second.resolve(page([post({ title: '배포 절차 결과' })])) })
    await act(async () => { first.resolve(page([post({ title: '용어 결과(늦음)' })])) })
    expect(text()).toContain('배포 절차 결과')
    expect(text()).not.toContain('용어 결과(늦음)')
  })
})

describe('더 보기', () => {
  it('다음 쪽이 없으면 단추가 없다', async () => {
    await render(page([post()], null))
    expect(buttonByText('더 보기')).toBeUndefined()
  })

  it('누르면 같은 검색어·커서로 다음 쪽을 읽어 뒤에 붙인다', async () => {
    const first = post({ title: '첫 쪽 글' })
    await render(page([first], 'CURSOR-1'))
    mocks.fetchChangePosts.mockResolvedValue(page([post({ title: '둘째 쪽 글' })], null))
    await click(buttonByText('더 보기'))
    expect(mocks.fetchChangePosts).toHaveBeenCalledWith(PR, '', 'CURSOR-1')
    const titles = Array.from(container.querySelectorAll('article h2')).map(h => h.textContent)
    expect(titles).toEqual(['첫 쪽 글', '둘째 쪽 글'])
    expect(buttonByText('더 보기')).toBeUndefined()
  })

  it('그사이 검색어가 바뀌면 늦게 온 다음 쪽을 붙이지 않는다', async () => {
    vi.useFakeTimers()
    await render(page([post({ title: '첫 쪽 글' })], 'CURSOR-1'))
    const more = deferred<ChangeListResult>()
    mocks.fetchChangePosts.mockReturnValueOnce(more.promise).mockResolvedValueOnce(page([post({ title: '검색 결과' })]))
    await click(buttonByText('더 보기'))
    await typeSearch('검색')
    await act(async () => { await vi.advanceTimersByTimeAsync(300) })
    await act(async () => { more.resolve(page([post({ title: '옛 목록의 다음 쪽' })])) })
    expect(text()).toContain('검색 결과')
    expect(text()).not.toContain('옛 목록의 다음 쪽')
  })
})

describe('등록·수정·취소', () => {
  async function openCreateAndFill() {
    await click(buttonByText('등록'))
    const form = container.querySelector('form')!
    await act(async () => {
      setValue(form.querySelector('input:not([type=file])')!, '새 기준')
      setValue(form.querySelector('textarea')!, '1월부터 적용합니다.')
    })
    return form
  }

  it('폼을 열면 검색 줄과 목록을 숨기고 제목에 포커스한다', async () => {
    await render(page([post({ title: '기존 글' })]))
    const form = await openCreateAndFill()
    expect(search()).toBeNull()
    expect(container.querySelector('article')).toBeNull()
    expect(buttonByText('등록')!.closest('form')).toBe(form)   // 머리의 등록 단추는 숨고 폼의 등록만 남는다
  })

  it('등록 뒤 다시 읽기가 실패하면 「등록했습니다. 목록을 다시 불러와 주세요.」 — 다시 등록하지 않는다', async () => {
    await render(page([post()]))
    mocks.prepareChangeUpload.mockResolvedValue({ ok: true, postId: '22222222-2222-4222-8222-222222222222', uploads: [] })
    mocks.createChangePost.mockResolvedValue({ ok: true, status: 'created', post: null })
    mocks.fetchChangePosts.mockResolvedValue({ ok: false, error: '변화관리 글을 불러오지 못했습니다.' })
    const form = await openCreateAndFill()
    await act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })
    expect(mocks.createChangePost).toHaveBeenCalledTimes(1)
    expect(container.querySelector('[role=status]')!.textContent).toBe('등록했습니다. 목록을 다시 불러와 주세요.')
    expect(mocks.createChangePost).toHaveBeenCalledTimes(1)
    expect(container.querySelector('form')).toBeNull()
  })

  it('등록에 성공하면 검색을 풀고 첫 쪽을 다시 읽어 「등록했습니다.」', async () => {
    vi.useFakeTimers()
    await render(page([post()]))
    mocks.fetchChangePosts.mockResolvedValueOnce(page([post({ title: '검색된 글' })]))
    await typeSearch('검색')
    await act(async () => { await vi.advanceTimersByTimeAsync(300) })
    mocks.prepareChangeUpload.mockResolvedValue({ ok: true, postId: '22222222-2222-4222-8222-222222222222', uploads: [] })
    mocks.createChangePost.mockResolvedValue({ ok: true, status: 'created', post: null })
    mocks.fetchChangePosts.mockResolvedValueOnce(page([post({ title: '새 기준' }), post({ title: '예전 글' })]))
    const form = await openCreateAndFill()
    await act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })
    expect(mocks.fetchChangePosts).toHaveBeenLastCalledWith(PR, '', null)
    expect(search().value).toBe('')
    expect(container.querySelector('article h2')!.textContent).toBe('새 기준')
    expect(container.querySelector('[role=status]')!.textContent).toBe('등록했습니다.')
    expect(document.activeElement?.textContent).toBe('등록')
  })

  it('취소하면 입력을 버리고 이전 검색어·목록을 그대로 둔다(다시 읽지 않는다), 등록 단추로 포커스', async () => {
    vi.useFakeTimers()
    await render(page([post()]))
    mocks.fetchChangePosts.mockResolvedValueOnce(page([post({ title: '배포 절차' })]))
    await typeSearch('배포')
    await act(async () => { await vi.advanceTimersByTimeAsync(300) })
    await openCreateAndFill()
    await click(buttonByText('취소'))
    expect(search().value).toBe('배포')
    expect(container.querySelector('article h2')!.textContent).toBe('배포 절차')
    expect(mocks.fetchChangePosts).toHaveBeenCalledTimes(1)
    expect(document.activeElement?.textContent).toBe('등록')
    await click(buttonByText('등록'))
    expect(container.querySelector<HTMLInputElement>('form input:not([type=file])')!.value).toBe('')
  })

  it('수정에 성공하면 그 글을 제자리에서 바꾸고 「수정했습니다.」, 그 글의 「수정」으로 포커스', async () => {
    const a = post({ title: '첫 글' })
    const b = post({ title: '둘째 글' })
    await render(page([a, b]))
    mocks.updateChangePost.mockResolvedValue({
      ok: true, status: 'updated',
      post: { ...b, title: '고친 둘째 글', version: 2, updatedAt: '2026-12-19T01:15:00+00:00', updatedByName: '정민호' },
    })
    await click(buttons().find(x => x.getAttribute('aria-label') === '둘째 글 수정'))
    const form = container.querySelector('form')!
    await act(async () => { setValue(form.querySelector('input:not([type=file])')!, '고친 둘째 글') })
    await act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })
    const titles = Array.from(container.querySelectorAll('article h2')).map(h => h.textContent)
    expect(titles).toEqual(['첫 글', '고친 둘째 글'])
    expect(text()).toContain('최종 수정 정민호')
    expect(container.querySelector('[role=status]')!.textContent).toBe('수정했습니다.')
    expect(document.activeElement?.getAttribute('aria-label')).toBe('고친 둘째 글 수정')
  })

  it('버전 충돌 뒤 취소하면 목록을 다시 읽어, 다시 「수정」할 때 새 버전을 싣는다', async () => {
    const a = post({ title: '첫 글', version: 3 })
    await render(page([a]))
    mocks.updateChangePost
      .mockResolvedValueOnce({ ok: false, error: '다른 사람이 먼저 고쳤습니다.', code: 'conflict' })
      .mockResolvedValueOnce({ ok: true, status: 'updated', post: { ...a, version: 5 } })
    mocks.fetchChangePosts.mockResolvedValue(page([{ ...a, title: '남이 고친 첫 글', version: 4 }]))
    await click(buttonByText('수정'))
    await act(async () => { container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })
    expect(mocks.updateChangePost.mock.calls[0][2]).toMatchObject({ expectedVersion: 3 })
    await click(buttonByText('취소'))
    expect(mocks.fetchChangePosts).toHaveBeenCalledWith(PR, '', null)
    expect(container.querySelector('article h2')!.textContent).toBe('남이 고친 첫 글')
    await click(buttonByText('수정'))
    expect(container.querySelector<HTMLInputElement>('form input:not([type=file])')!.value).toBe('남이 고친 첫 글')
    await act(async () => { container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })
    expect(mocks.updateChangePost.mock.calls[1][2]).toMatchObject({ expectedVersion: 4 })
  })

  it('충돌 뒤 다시 읽는 동안 「수정」은 눌리지 않고(옛 버전으로 다시 열리지 않게), 다 읽으면 그 글의 「수정」으로 포커스', async () => {
    const a = post({ title: '첫 글', version: 3 })
    await render(page([a]))
    mocks.updateChangePost.mockResolvedValueOnce({ ok: false, error: '다른 사람이 먼저 고쳤습니다.', code: 'conflict' })
    const reload = deferred<ChangeListResult>()
    mocks.fetchChangePosts.mockReturnValue(reload.promise)
    await click(buttonByText('수정'))
    await act(async () => { container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })
    await click(buttonByText('취소'))
    const edit = container.querySelector<HTMLButtonElement>('[data-edit-for]')!
    expect(edit.disabled).toBe(true)
    await click(edit)
    expect(container.querySelector('form')).toBeNull()   // 옛 스냅숏(version 3)으로 폼이 열리지 않는다
    await act(async () => { reload.resolve(page([{ ...a, title: '남이 고친 첫 글', version: 4 }])) })
    const fresh = container.querySelector<HTMLButtonElement>('[data-edit-for]')!
    expect(fresh.disabled).toBe(false)
    expect(document.activeElement).toBe(fresh)
  })

  it('충돌 뒤 다시 읽은 첫 쪽에 그 글이 없으면(둘째 쪽 이후 글) 검색칸으로 포커스', async () => {
    const first = post({ title: '첫 쪽 글' })
    const later = post({ title: '둘째 쪽 글', version: 2 })
    await render(page([first], 'c1'))
    mocks.fetchChangePosts.mockResolvedValueOnce(page([later], null))
    await click(buttonByText('더 보기'))
    mocks.updateChangePost.mockResolvedValueOnce({ ok: false, error: '다른 사람이 먼저 고쳤습니다.', code: 'conflict' })
    mocks.fetchChangePosts.mockResolvedValueOnce(page([first], 'c1'))
    await click(buttons().find(x => x.getAttribute('aria-label') === '둘째 쪽 글 수정'))
    await act(async () => { container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })
    await click(buttonByText('취소'))
    expect(Array.from(container.querySelectorAll('article h2')).map(h => h.textContent)).toEqual(['첫 쪽 글'])
    expect(document.activeElement).toBe(search())
  })

  it('충돌이 없던 취소는 다시 읽지 않는다', async () => {
    await render(page([post()]))
    await click(buttonByText('수정'))
    await click(buttonByText('취소'))
    expect(mocks.fetchChangePosts).not.toHaveBeenCalled()
  })

  it('바뀐 것이 없으면 「바뀐 내용이 없습니다.」', async () => {
    const a = post({ title: '첫 글' })
    await render(page([a]))
    mocks.updateChangePost.mockResolvedValue({ ok: true, status: 'unchanged', post: a })
    await click(buttonByText('수정'))
    await act(async () => { container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })
    expect(container.querySelector('[role=status]')!.textContent).toBe('바뀐 내용이 없습니다.')
  })
})

describe('삭제', () => {
  it('삭제 확인 모달에서 취소하면 deleteChangePost 를 부르지 않고 글을 남긴다', async () => {
    const a = post({ title: '유지할 글' })
    await render(page([a]))
    await click(container.querySelector('[data-delete-for]'))
    const dialog = document.querySelector('[role=dialog]')!
    expect(dialog.textContent).toContain('유지할 글')
    expect(dialog.textContent).toContain('되돌릴 수 없습니다')
    await click(dialog.querySelector('[data-delete-cancel]'))
    expect(document.querySelector('[role=dialog]')).toBeNull()
    expect(mocks.deleteChangePost).not.toHaveBeenCalled()
    expect(text()).toContain('유지할 글')
  })

  it('삭제를 확정하면 그 글만 목록에서 지우고 「삭제했습니다.」, 검색칸으로 포커스한다', async () => {
    const a = post({ title: '첫 글' })
    const b = post({ title: '지울 글' })
    await render(page([a, b]))
    mocks.deleteChangePost.mockResolvedValue({ ok: true, postId: b.id })
    await click(container.querySelector(`[data-delete-for="${b.id}"]`))
    await click(document.querySelector('[role=dialog] [data-delete-confirm]'))
    expect(mocks.deleteChangePost).toHaveBeenCalledWith(PR, b.id)
    expect(document.querySelector('[role=dialog]')).toBeNull()
    const titles = Array.from(container.querySelectorAll('article h2')).map(h => h.textContent)
    expect(titles).toEqual(['첫 글'])
    expect(container.querySelector('[role=status]')!.textContent).toBe('삭제했습니다.')
    expect(document.activeElement).toBe(search())
  })

  it('삭제에 실패하면 모달 안에 오류를 보이고 글을 목록에 남긴다', async () => {
    const a = post({ title: '남을 글' })
    await render(page([a]))
    mocks.deleteChangePost.mockResolvedValue({ ok: false, error: '권한이 없습니다.' })
    await click(container.querySelector('[data-delete-for]'))
    await click(document.querySelector('[role=dialog] [data-delete-confirm]'))
    const dialog = document.querySelector('[role=dialog]')!
    expect(dialog.querySelector('[role=alert]')!.textContent).toBe('권한이 없습니다.')
    expect(text()).toContain('남을 글')
  })

  it('삭제 요청이 예외를 던지면 기본 오류 문구를 보이고, 진행 중 중복 클릭을 막는다', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const a = post({ title: '진행 중 글' })
    await render(page([a]))
    const pending = deferred<{ ok: true; postId: string } | { ok: false; error: string }>()
    mocks.deleteChangePost.mockReturnValueOnce(pending.promise)
    await click(container.querySelector('[data-delete-for]'))
    const confirm = document.querySelector<HTMLButtonElement>('[role=dialog] [data-delete-confirm]')!
    await click(confirm)
    await click(confirm)
    expect(mocks.deleteChangePost).toHaveBeenCalledTimes(1)
    await act(async () => { pending.resolve({ ok: false, error: '임시 실패' }) })
    expect(document.querySelector('[role=dialog] [role=alert]')!.textContent).toBe('임시 실패')

    mocks.deleteChangePost.mockRejectedValueOnce(new Error('network'))
    await click(document.querySelector('[role=dialog] [data-delete-confirm]'))
    expect(document.querySelector('[role=dialog] [role=alert]')!.textContent).toBe('삭제하지 못했습니다. 다시 시도해 주세요.')
    spy.mockRestore()
  })
})

describe('첨부', () => {
  const IMG = { id: '33333333-3333-4333-8333-333333333333', name: '운영 배포 절차.png', size: 2048, mime: 'image/png', preview: true }
  const DOC = { id: '44444444-4444-4444-8444-444444444444', name: '표준용어 변경 안내.pdf', size: 10_240, mime: 'application/pdf', preview: false }

  it('미리보기 URL 을 한 번 받고, 이미지가 깨지면 내려받기 단추로 바꿔 그린다', async () => {
    mocks.getChangePreviewUrls.mockResolvedValue({ ok: true, urls: { [IMG.id]: 'https://storage.test/img.png' } })
    await render(page([post({ files: [IMG, DOC] })]))
    expect(mocks.getChangePreviewUrls).toHaveBeenCalledTimes(1)
    expect(mocks.getChangePreviewUrls).toHaveBeenCalledWith(PR, [IMG.id])
    const img = container.querySelector('img')!
    expect(img.getAttribute('src')).toBe('https://storage.test/img.png')
    expect(buttons().some(b => b.getAttribute('aria-label') === '운영 배포 절차.png 미리보기')).toBe(true)
    await act(async () => { img.dispatchEvent(new Event('error')) })
    expect(buttons().some(b => b.getAttribute('aria-label') === '운영 배포 절차.png 미리보기')).toBe(false)
    expect(container.querySelector('img')).toBeNull()
    const link = buttons().find(b => b.textContent?.includes('운영 배포 절차.png'))!
    mocks.getChangeFileUrl.mockResolvedValue({ ok: false, error: '파일 링크를 만들지 못했습니다.' })
    await click(link)
    expect(mocks.getChangeFileUrl).toHaveBeenCalledWith(PR, IMG.id, 'download')
    expect(text()).toContain('파일 링크를 만들지 못했습니다.')
  })

  it('미리보기 URL 은 읽은 쪽 전체를 한 번에 받고, 50초 안에 폼을 열고 닫아도 다시 받지 않는다', async () => {
    const IMG2 = { ...IMG, id: '33333333-3333-4333-8333-000000000002', name: '둘째.png' }
    mocks.getChangePreviewUrls.mockResolvedValue({ ok: true, urls: { [IMG.id]: 'https://storage.test/1.png', [IMG2.id]: 'https://storage.test/2.png' } })
    await render(page([post({ files: [IMG, DOC] }), post({ title: '둘째 글', files: [IMG2] })]))
    expect(mocks.getChangePreviewUrls).toHaveBeenCalledTimes(1)
    expect(mocks.getChangePreviewUrls).toHaveBeenCalledWith(PR, [IMG.id, IMG2.id])
    expect(container.querySelectorAll('article img').length).toBe(2)
    await click(buttonByText('등록'))
    await click(buttonByText('취소'))
    expect(mocks.getChangePreviewUrls).toHaveBeenCalledTimes(1)
    expect(container.querySelectorAll('article img').length).toBe(2)
  })

  it('50초가 지난 미리보기 URL 은 목록이 다시 그려질 때 새로 받는다', async () => {
    const now = vi.spyOn(Date, 'now')
    now.mockReturnValue(1_000_000)
    mocks.getChangePreviewUrls.mockResolvedValue({ ok: true, urls: { [IMG.id]: 'https://storage.test/old.png' } })
    await render(page([post({ files: [IMG] })]))
    await click(buttonByText('등록'))
    now.mockReturnValue(1_000_000 + 50_000)
    mocks.getChangePreviewUrls.mockResolvedValue({ ok: true, urls: { [IMG.id]: 'https://storage.test/new.png' } })
    await click(buttonByText('취소'))
    expect(mocks.getChangePreviewUrls).toHaveBeenCalledTimes(2)
    expect(container.querySelector('article img')!.getAttribute('src')).toBe('https://storage.test/new.png')
    now.mockRestore()
  })

  it('미리보기 URL 이 없는 이미지는 처음부터 내려받기 단추', async () => {
    mocks.getChangePreviewUrls.mockResolvedValue({ ok: true, urls: {} })
    await render(page([post({ files: [IMG] })]))
    expect(container.querySelector('img')).toBeNull()
    expect(buttons().some(b => b.getAttribute('aria-label') === '운영 배포 절차.png 미리보기')).toBe(false)
    expect(buttons().some(b => b.textContent?.includes('운영 배포 절차.png'))).toBe(true)
  })

  it('확대한 이미지가 깨지면 창 안에 파일 링크를 보이고, 닫으면 그 파일 칸의 단추로 포커스가 돌아온다', async () => {
    mocks.getChangePreviewUrls.mockResolvedValue({ ok: true, urls: { [IMG.id]: 'https://storage.test/batch.png' } })
    mocks.getChangeFileUrl.mockResolvedValue({ ok: true, url: 'https://storage.test/fresh.png' })
    await render(page([post({ files: [IMG] })]))
    const trigger = buttons().find(b => b.getAttribute('aria-label') === '운영 배포 절차.png 미리보기')!
    trigger.focus()
    await click(trigger)
    const dialog = document.querySelector('[role=dialog]')!
    await act(async () => { dialog.querySelector('img')!.dispatchEvent(new Event('error')) })
    expect(dialog.querySelector('img')).toBeNull()
    expect(Array.from(dialog.querySelectorAll('button')).some(b => b.textContent?.includes('운영 배포 절차.png'))).toBe(true)
    await click(Array.from(dialog.querySelectorAll('button')).find(b => b.getAttribute('aria-label') === '닫기' && b.tabIndex !== -1))
    expect(document.activeElement?.closest('[data-change-file]')?.getAttribute('data-change-file')).toBe(IMG.id)
  })

  it('확대 창의 URL 을 받는 동안 읽을 수 있는 상태 이름이 있다', async () => {
    mocks.getChangePreviewUrls.mockResolvedValue({ ok: true, urls: { [IMG.id]: 'https://storage.test/batch.png' } })
    mocks.getChangeFileUrl.mockReturnValue(new Promise(() => {}))
    await render(page([post({ files: [IMG] })]))
    await click(buttons().find(b => b.getAttribute('aria-label') === '운영 배포 절차.png 미리보기'))
    // aria-label 이 아니라 읽을 글자(sr-only)로 — status 영역은 내용 변화를 읽어 준다
    const status = document.querySelector('[role=dialog] [role=status]')!
    expect(status.textContent).toBe('미리보기를 불러오는 중')
    expect(status.querySelector('.sr-only')!.textContent).toBe('미리보기를 불러오는 중')
    expect(status.hasAttribute('aria-label')).toBe(false)
  })

  it('확대는 새 미리보기 URL 을 받아 그리고, 닫으면 미리보기 단추로 포커스가 돌아온다', async () => {
    mocks.getChangePreviewUrls.mockResolvedValue({ ok: true, urls: { [IMG.id]: 'https://storage.test/batch.png' } })
    mocks.getChangeFileUrl.mockResolvedValue({ ok: true, url: 'https://storage.test/fresh.png' })
    await render(page([post({ files: [IMG] })]))
    const trigger = buttons().find(b => b.getAttribute('aria-label') === '운영 배포 절차.png 미리보기')!
    trigger.focus()
    await click(trigger)
    expect(mocks.getChangeFileUrl).toHaveBeenCalledWith(PR, IMG.id, 'preview')
    const dialog = document.querySelector('[role=dialog]')!
    expect(dialog.textContent).toContain('운영 배포 절차.png')
    expect(dialog.querySelector('img')!.getAttribute('src')).toBe('https://storage.test/fresh.png')
    expect(dialog.textContent).toContain('원본 내려받기')
    await click(Array.from(dialog.querySelectorAll('button')).find(b => b.getAttribute('aria-label') === '닫기' && b.tabIndex !== -1))
    expect(document.querySelector('[role=dialog]')).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })
})
