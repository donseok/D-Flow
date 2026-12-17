// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { ArchiveChatPanel } from '@/components/minutes/ArchiveChatPanel'
import { withTeams } from '../fixtures/teams'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
vi.mock('@/components/providers/LocaleProvider', () => ({
  useLocale: () => ({ t: (k: string) => (k === 'min.grp.unassigned' ? '미지정' : k) }),
}))
Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value: vi.fn() })
vi.mock('next/navigation', () => ({ useRouter: () => ({}), usePathname: () => '/w/acme/minutes/m-1', useSearchParams: () => new URLSearchParams() }))
vi.mock('@/app/actions/wbs', () => ({ updateActual: vi.fn(), updateWbsFields: vi.fn() }))
import { BotPageContextProvider } from '@/components/chat/BotPageContextProvider'
import { AssistantChat } from '@/components/chat/AssistantChat'
import { ShellScope, ShellScopeProvider } from '@/components/app/ShellScope'
import { MinuteChatPanel } from '@/components/minutes/MinuteChatPanel'

function streamResponse(text: string): Response {
  const enc = new TextEncoder()
  const body = new ReadableStream<Uint8Array>({
    start(c) { c.enqueue(enc.encode(text)); c.close() },
  })
  return { ok: true, body } as unknown as Response
}

/** React 제어 input 에 값 주입 — native setter 로 써야 onChange 가 발화한다. */
function setInput(input: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
  setter.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

describe('회의록과 업무 통합 대화', () => {
  let container: HTMLDivElement, root: Root
  const fetchMock = vi.fn()

  beforeEach(() => {
    container = document.createElement('div'); document.body.appendChild(container)
    root = createRoot(container)
    fetchMock.mockReset()
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes('/chat/context')) return Response.json({ totalProjects: 0, agent: { enabled: true } })
      if (url === '/api/chat/agent/step') return Response.json({ text: '답변', toolCalls: [], finish: 'stop' })
      return streamResponse('답변')
    })
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals() })

  async function send(text: string) {
    await act(async () => { setInput(container.querySelector('textarea')!, text) })
    await act(async () => { container.querySelector<HTMLButtonElement>('button[aria-label="chat.send"]')!.click() })
    await act(async () => { await Promise.resolve() }) // 스트림 flush
  }
  function lastBody(): Record<string, unknown> {
    const call = fetchMock.mock.calls.at(-1) as [string, { body: string }]
    return JSON.parse(call[1].body) as Record<string, unknown>
  }
  async function mountPanel(model = '', archive = false) {
    await act(async () => root.render(
      <ShellScopeProvider>
        <ShellScope workspace={{ id: 'ws-9', name: 'Acme', slug: 'acme' }} projects={[]} projectId={null} persist={false} />
        <BotPageContextProvider>
          {withTeams(archive
            ? <ArchiveChatPanel workspaceId="ws-9" team="PMO" from="2026-01-01" to={null} />
            : <MinuteChatPanel minuteId="m-1" workspaceId="ws-9" />)}
          <AssistantChat model={model} />
        </BotPageContextProvider>
      </ShellScopeProvider>,
    ))
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="chat.open"]')!.click())
  }

  it('별도 탭 없이 현재 문서와 설정 모델을 통합 에이전트에 전달한다', async () => {
    await mountPanel('7')
    expect(container.querySelector('[role="tab"], select')).toBeNull()
    await send('이 회의록과 업무 현황을 비교해줘')
    const [url, init] = fetchMock.mock.calls.at(-1)!
    expect(url).toBe('/api/chat/agent/step')
    expect(init.headers['X-DFlow-Model']).toBe('7')
    expect(lastBody()).toMatchObject({ workspaceId: 'ws-9' })
    expect(JSON.parse(init.body).messages.at(-1).text).toContain('"minuteId":"m-1"')
  })

  it('목록에서 팀과 기간을 전달하고 문서 ID는 비운다', async () => {
    await mountPanel('', true)
    await send('이 목록을 정리해줘')
    const text = JSON.parse(fetchMock.mock.calls.at(-1)![1].body).messages.at(-1).text
    expect(text).toContain('"archiveFilters":{"team":"PMO","from":"2026-01-01","to":null}')
    expect(text).toContain('"minuteId":null')
  })

  it.each([false, true])('업무 모듈이 비활성이면 회의록 전용 접근을 유지한다 (목록 %s)', async archive => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes('probe=1')) return new Response(null, { status: 404 })
      if (JSON.parse(String(init?.body)).mode === 'models') return Response.json({ models: [] })
      return streamResponse('답변')
    })
    await mountPanel('', archive)
    await send('요약해줘')
    expect(fetchMock.mock.calls.at(-1)?.[0]).toBe('/api/minutes/chat')
    expect(lastBody()).toMatchObject(archive
      ? { mode: 'archive', workspaceId: 'ws-9', filters: { team: 'PMO', from: '2026-01-01', folderId: null } }
      : { mode: 'doc', minuteId: 'm-1' })
  })

  it('응답 중지 후 새 대화에 늦은 내용이 표시되지 않는다', async () => {
    await mountPanel()
    let finish!: (r: Response) => void
    fetchMock.mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve }))
    await send('첫 질문')
    const signal = fetchMock.mock.calls.at(-1)?.[1].signal
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="chat.stop"]')!.click())
    expect(signal.aborted).toBe(true)
    await act(async () => finish(streamResponse('폐기할 답변')))
    expect(container.textContent).not.toContain('폐기할 답변')
    await send('다음 질문')
    expect(container.textContent).toContain('답변')
  })

  it('선택 모델 철회 시 다른 모델로 재시도하지 않는다', async () => {
    await mountPanel('7')
    fetchMock.mockResolvedValueOnce(Response.json(
      { error: '선택한 모델을 사용할 수 없습니다.', code: 'MODEL_UNAVAILABLE' },
      { status: 409 },
    ))
    await send('기획 실적 80으로 올려줘')
    expect(fetchMock.mock.calls.at(-1)?.[0]).toBe('/api/chat/agent/step')
    expect(fetchMock.mock.calls.filter(c => c[0] === '/api/chat/v2/stream')).toHaveLength(0)
    expect(container.textContent).toContain('선택한 모델을 사용할 수 없습니다.')
  })
})
