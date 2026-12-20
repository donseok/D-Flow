// @vitest-environment jsdom
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, waitFor } from '../shell/_dom'

/* 대화 유지 연결(길잡이 2차 §7.1) — AssistantChat 이 지금 열린 대화 묶음을 sessionStorage 에 비추고, 다시 마운트(새로 고침) 뒤
   /api/chat/context 의 viewerId 가 오면 한 번 되살린다. 다른 사용자는 앞 사람의 대화를 보지 못하고, 깨진 값은 버린다. */
Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value: vi.fn() })
Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
const PROJECT_ID = '12345678-1234-1234-1234-123456789abc'
const PROJECT_2 = '22345678-1234-1234-1234-123456789abc'
const h = vi.hoisted(() => ({ viewer: 'u1' as string | null, hang: false, reply: '네', path: '' }))
vi.mock('next/navigation', () => ({
  usePathname: () => h.path,
  useSearchParams: () => new URLSearchParams(''),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}))
vi.mock('@/components/providers/LocaleProvider', async () => {
  const { t } = await import('@/lib/i18n/dict')
  const ko = (k: string) => t(k as Parameters<typeof t>[0])
  return { useLocale: () => ({ t: ko }) }
})
vi.mock('@/app/actions/wbs', () => ({ updateActual: vi.fn(), updateWbsFields: vi.fn() }))
import { AssistantChat } from '@/components/chat/AssistantChat'
import { BotPageContextProvider } from '@/components/chat/BotPageContextProvider'
import { ShellScope, ShellScopeProvider } from '@/components/app/ShellScope'
import type { NavGroup } from '@/lib/nav/registry'

const GROUPS: NavGroup[] = [{ group: 'p.plan', items: [{ id: 'p.wbs', href: `/p/${PROJECT_ID}/wbs`, label: '작업 계획', icon: 'ListTree' }] }]

const fetchMock = vi.fn()
let warn: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 })
  window.sessionStorage.clear()
  h.viewer = 'u1'
  h.hang = false
  h.reply = '네'
  h.path = `/p/${PROJECT_ID}/wbs`
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  fetchMock.mockReset()
  fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.startsWith('/api/chat/context')) return Response.json({ currentProject: null, totalProjects: 1, weekStartCount: 0, hints: [], viewerId: h.viewer })
    if (url === '/api/chat/v2/stream') {
      if (h.hang) return new Promise<Response>(() => {})
      return new Response(`${JSON.stringify({ v: 1, requestId: 'r', type: 'delta', text: h.reply })}\n${JSON.stringify({ v: 1, requestId: 'r', type: 'done', asOf: '2026-12-20T10:00:00+09:00', timezone: 'Asia/Seoul', tools: [], truncated: false })}\n`,
        { headers: { 'Content-Type': 'application/x-ndjson' } })
    }
    throw new Error(`unexpected fetch: ${url}`)
  })
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => { vi.unstubAllGlobals(); warn.mockRestore() })

const ws = (id: string) => ({ id, slug: id, name: id })
const tree = (workspace: { id: string; slug: string; name: string } | null = null, projectId = PROJECT_ID) => (
  <ShellScopeProvider>
    <ShellScope workspace={workspace} projectId={projectId} projects={[{ id: PROJECT_ID, name: 'ERP' }, { id: PROJECT_2, name: 'MES' }]} groups={GROUPS} persist={false} />
    <BotPageContextProvider><AssistantChat /></BotPageContextProvider>
  </ShellScopeProvider>
)
const panel = () => document.querySelector('[role="dialog"]:not([data-guide-bubble])')
const persistedKeys = () => Object.keys(window.sessionStorage).filter(k => k.startsWith('dflow.chat.v1:'))
const contextCalls = () => fetchMock.mock.calls.filter(c => String(c[0]).startsWith('/api/chat/context?') && !String(c[0]).includes('probe'))
const contextLoaded = () => contextCalls().length > 0
const tick = () => act(async () => { await new Promise(res => setTimeout(res, 0)) })
const streamBodies = () => fetchMock.mock.calls
  .filter(c => c[0] === '/api/chat/v2/stream')
  .map(c => JSON.parse(String((c[1] as RequestInit).body)) as { message: string; history: { role: string; content: string }[] })

async function openChat(ui = tree()) {
  const r = render(ui)
  await waitFor(() => expect(document.querySelector('button[aria-haspopup="dialog"]')).not.toBeNull())
  fireEvent.click(document.querySelector('button[aria-haspopup="dialog"]')!)
  await waitFor(() => expect(contextLoaded()).toBe(true))
  await act(async () => { await new Promise(res => setTimeout(res, 0)) })
  return r
}
async function send(text: string) {
  const textarea = document.querySelector<HTMLTextAreaElement>('textarea')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, text)
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => {
    document.querySelector<HTMLButtonElement>('button[aria-label="전송"]')!.click()
    await new Promise(res => setTimeout(res, 0))
  })
}

describe('AssistantChat — 대화 유지', () => {
  it('보낸 대화가 다시 마운트(새로 고침) 뒤 되살아나고, AI 로 가는 이력도 이어진다', async () => {
    const first = await openChat()
    await send('첫 질문')
    await waitFor(() => expect(panel()?.textContent).toContain('네'))
    await waitFor(() => expect(persistedKeys()).toHaveLength(1))
    expect(persistedKeys()[0].startsWith('dflow.chat.v1:u1:')).toBe(true)
    first.unmount()

    h.reply = '두 번째 답'
    await openChat()
    await waitFor(() => expect(panel()?.textContent).toContain('첫 질문'))
    await send('두 번째 질문')
    await waitFor(() => expect(streamBodies()).toHaveLength(2))
    expect(streamBodies()[1].history.map(m => m.content)).toEqual(['첫 질문', '네'])
    await waitFor(() => expect(panel()?.textContent).toContain('두 번째 답'))
    expect(warn).not.toHaveBeenCalled()
  })

  it('같은 탭에서 다른 사용자로 들어오면 앞 사람의 대화가 보이지 않는다', async () => {
    const first = await openChat()
    await send('u1 의 비밀 질문')
    await waitFor(() => expect(persistedKeys()).toHaveLength(1))
    first.unmount()

    const u1Key = persistedKeys()[0]
    first.unmount()

    h.viewer = 'u2'
    fetchMock.mockClear()
    await openChat()
    // u2 의 컨텍스트 응답(viewerId)이 들어온 뒤에 본다 — 그 전이면 되살리기가 아직 일어나지 않았을 수도 있다
    await waitFor(() => expect(contextCalls()).toHaveLength(1))
    await tick()
    expect(panel()?.textContent).not.toContain('u1 의 비밀 질문')
    expect(window.sessionStorage.getItem(u1Key)).toContain('u1 의 비밀 질문')
  })

  it('한 탭에 마운트된 채 사용자가 바뀌면(u1 → u2) 메모리 대화를 비우고, u1 의 대화를 u2 열쇠로 쓰지 않는다', async () => {
    const r = await openChat()
    await send('u1 메모리 질문')
    await waitFor(() => expect(persistedKeys()).toHaveLength(1))
    const u1Key = persistedKeys()[0]

    // 같은 워크스페이스의 다른 프로젝트로 이동 → 컨텍스트를 다시 받는데 이번엔 u2
    h.viewer = 'u2'
    h.path = `/p/${PROJECT_2}/wbs`
    r.rerender(tree(null, PROJECT_2))
    await waitFor(() => expect(contextCalls()).toHaveLength(2))
    await tick()
    expect(panel()?.textContent).not.toContain('u1 메모리 질문')
    expect(persistedKeys().filter(k => k.startsWith('dflow.chat.v1:u2:'))).toEqual([])
    expect(window.sessionStorage.getItem(u1Key)).toContain('u1 메모리 질문')

    h.reply = 'u2 답'
    await send('u2 질문')
    await waitFor(() => expect(panel()?.textContent).toContain('u2 답'))
    expect(streamBodies().at(-1)!.history).toEqual([])
    await waitFor(() => expect(persistedKeys().filter(k => k.startsWith('dflow.chat.v1:u2:'))).toHaveLength(1))
    const u2Raw = window.sessionStorage.getItem(persistedKeys().find(k => k.startsWith('dflow.chat.v1:u2:'))!)!
    expect(u2Raw).toContain('u2 질문')
    expect(u2Raw).not.toContain('u1 메모리 질문')
  })

  it('사용자 id 가 잠깐 비었다가(u1 → 없음 → u2) 다른 사용자로 오면 그래도 메모리 대화를 비운다', async () => {
    const r = await openChat()
    await send('u1 사이 질문')
    await waitFor(() => expect(persistedKeys()).toHaveLength(1))

    // 다른 프로젝트 — 컨텍스트 응답에 사용자 id 가 없다
    h.viewer = null
    h.path = `/p/${PROJECT_2}/wbs`
    r.rerender(tree(null, PROJECT_2))
    await waitFor(() => expect(contextCalls()).toHaveLength(2))
    await tick()

    // 처음 프로젝트로 돌아오며 u2 — 메모리에 보관된 u1 의 묶음을 되살리지 않는다
    h.viewer = 'u2'
    h.path = `/p/${PROJECT_ID}/wbs`
    r.rerender(tree(null, PROJECT_ID))
    await waitFor(() => expect(contextCalls()).toHaveLength(3))
    await tick()
    expect(panel()?.textContent).not.toContain('u1 사이 질문')
    expect(persistedKeys().filter(k => k.startsWith('dflow.chat.v1:u2:'))).toEqual([])
  })

  it('워크스페이스를 바꾸면 앞 워크스페이스의 저장본이 지워진다', async () => {
    const r = await openChat(tree(ws('ws-1')))
    await send('ws-1 질문')
    await waitFor(() => expect(persistedKeys()).toHaveLength(1))
    const oldKey = persistedKeys()[0]
    expect(oldKey).toContain('ws-1')

    r.rerender(tree(ws('ws-2')))
    await waitFor(() => expect(window.sessionStorage.getItem(oldKey)).toBeNull())
    expect(persistedKeys()).toEqual([])
    expect(panel()?.textContent ?? '').not.toContain('ws-1 질문')
  })

  it('viewerId 가 없으면 아무것도 저장하지 않는다', async () => {
    h.viewer = null
    await openChat()
    await send('저장되면 안 됨')
    await waitFor(() => expect(panel()?.textContent).toContain('네'))
    expect(persistedKeys()).toEqual([])
  })

  it('답을 기다리는 동안(loading)은 저장하지 않는다', async () => {
    h.hang = true
    await openChat()
    await send('기다리는 질문')
    expect(panel()?.textContent).toContain('기다리는 질문')
    expect(persistedKeys()).toEqual([])
  })

  it('[새 대화] 는 지금 열쇠를 지운다', async () => {
    await openChat()
    await send('지울 질문')
    await waitFor(() => expect(persistedKeys()).toHaveLength(1))
    await waitFor(() => expect(document.querySelector<HTMLButtonElement>('[data-testid="chat-new"]')?.disabled).toBe(false))
    fireEvent.click(document.querySelector('[data-testid="chat-new"]')!)
    expect(persistedKeys()).toEqual([])
  })

  it('저장된 값이 깨져 있으면 앱은 그대로 열리고, 그 열쇠를 버린 뒤 경고만 남긴다', async () => {
    const first = await openChat()
    await send('곧 깨질 질문')
    await waitFor(() => expect(persistedKeys()).toHaveLength(1))
    const key = persistedKeys()[0]
    first.unmount()
    window.sessionStorage.setItem(key, '{broken')

    await openChat()
    expect(panel()).not.toBeNull()
    expect(panel()?.textContent).not.toContain('곧 깨질 질문')
    expect(window.sessionStorage.getItem(key)).toBeNull()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('[chat-persist]'), expect.anything())
  })
})
