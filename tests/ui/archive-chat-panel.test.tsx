// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { BotPageContextProvider } from '@/components/chat/BotPageContextProvider'
import { AssistantChat } from '@/components/chat/AssistantChat'
import { ArchiveChatPanel } from '@/components/minutes/ArchiveChatPanel'
import { ShellScope, ShellScopeProvider } from '@/components/app/ShellScope'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value: vi.fn() })
vi.mock('next/navigation', () => ({ useRouter: () => ({}), usePathname: () => '/w/acme/minutes', useSearchParams: () => new URLSearchParams() }))
vi.mock('@/app/actions/wbs', () => ({ updateActual: vi.fn(), updateWbsFields: vi.fn() }))
vi.mock('@/components/providers/LocaleProvider', () => ({ useLocale: () => ({ t: (k: string) => k }) }))
afterEach(() => { vi.unstubAllGlobals() })

describe('보관함과 통합 어시스턴트', () => {
  it.each([200, 404])('업무 탐침 %s 에서 보관함 질문은 같은 창을 사용하고 원래 팀·기간을 지킨다', async status => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const fetcher = vi.fn(async (url: string, opts?: RequestInit) => {
      if (url.includes('probe')) return new Response(null, { status })
      if (url.includes('/chat/context') || JSON.parse(String(opts?.body)).mode === 'models') {
        return Response.json({ agent: { enabled: true }, models: [{ id: 9, name: 'Test', model: 'test' }] })
      }
      if (url === '/api/chat/agent/step') return Response.json({
        text: '/minutes/12345678-1234-1234-1234-123456789abc', toolCalls: [], finish: 'stop',
      })
      return new Response('/minutes/12345678-1234-1234-1234-123456789abc')
    })
    vi.stubGlobal('fetch', fetcher)
    try {
      await act(async () => root.render(
        <ShellScopeProvider>
          <ShellScope workspace={{ id: 'ws-1', name: 'Acme', slug: 'acme' }} projects={[]} projectId={null} persist={false} />
          <BotPageContextProvider>
            <ArchiveChatPanel workspaceId="ws-1" team="QA" from="2026-11-01" to="2026-11-30" />
            <AssistantChat />
          </BotPageContextProvider>
        </ShellScopeProvider>,
      ))
      const button = (key: string) => [...host.querySelectorAll('button')].find(b => b.textContent === key)!
      await act(async () => button('min.chat.archive.title').click())
      expect(host.querySelectorAll('[role="dialog"]')).toHaveLength(1)
      expect(host.querySelector('[aria-label="chat.model"]')).toBeNull()
      expect(button('chat.scope.work')).toBeUndefined()
      await act(async () => button('chat.suggestion.archive').click())
      const [url, options] = fetcher.mock.calls.at(-1)!
      const body = JSON.parse(String(options?.body))
      const filters = { team: 'QA', from: '2026-11-01', to: '2026-11-30' }
      expect(body.workspaceId).toBe('ws-1')
      if (status === 200) {
        expect(url).toBe('/api/chat/agent/step')
        expect(body.messages.at(-1).text).toContain(JSON.stringify(filters))
      } else {
        expect(url).toBe('/api/minutes/chat')
        expect(body).toMatchObject({ mode: 'archive', filters })
      }
      expect(host.querySelector('a[href^="/minutes/"]')).toBeTruthy()
      await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
      expect(host.querySelector('[role="dialog"]')).toBeNull()
    } finally {
      act(() => root.unmount())
      host.remove()
    }
  })
})
