// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value: vi.fn() })

const pushMock = vi.fn()
vi.mock('next/navigation', () => ({
  usePathname: () => '/p/12345678-1234-1234-1234-123456789abc/issues',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ refresh: vi.fn(), push: pushMock }),
}))
vi.mock('@/components/providers/LocaleProvider', async () => {
  const { t } = await import('@/lib/i18n/dict')
  const ko = (k: string) => t(k as Parameters<typeof t>[0])
  return { useLocale: () => ({ t: ko }) }
})
vi.mock('@/app/actions/wbs', () => ({
  updateActual: vi.fn(),
  updateWbsFields: vi.fn(),
}))

import { AssistantChat } from '@/components/chat/AssistantChat'
import { BotPageContextProvider } from '@/components/chat/BotPageContextProvider'
import { ShellScope, ShellScopeProvider } from '@/components/app/ShellScope'
import type { NavGroup } from '@/lib/nav/registry'

const PROJECT_ID = '12345678-1234-1234-1234-123456789abc'
const PROJECT_ID_2 = '22345678-1234-1234-1234-123456789abc'
const GROUPS: NavGroup[] = [{
  group: 'p.plan',
  items: [
    { id: 'p.issues', href: `/p/${PROJECT_ID}/issues`, label: '이슈', icon: 'CircleAlert' },
    { id: 'p.wbs', href: `/p/${PROJECT_ID}/wbs`, label: '작업 계획', icon: 'ListTree' },
  ],
}]

function setTextarea(textarea: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
  setter.call(textarea, value)
  textarea.dispatchEvent(new Event('input', { bubbles: true }))
}

describe('통합 AI 도우미 UI(dmes-standard 동등 기능)', () => {
  let container: HTMLDivElement
  let root: Root
  const fetchMock = vi.fn()

  beforeEach(() => {
    localStorage.clear()
    pushMock.mockReset()
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    // 가짜 Web Speech API 주입 → 마이크 버튼 표시 검증
    ;(window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition = class {
      lang = ''
      interimResults = false
      continuous = false
      maxAlternatives = 1
      onstart = null
      onresult = null
      onerror = null
      onend = null
      start() {}
      stop() {}
      abort() {}
    }
    fetchMock.mockReset()
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('probe=1')) return Response.json({ ok: true })
      if (url.startsWith('/api/chat/context')) {
        return Response.json({
          currentProject: null,
          totalProjects: 1,
          weekStartCount: 0,
          models: [{ id: 1, name: 'Claude', model: 'claude-sonnet' }],
          minutesEnabled: true,
          agent: { enabled: true, thinkingSelectable: true, imageInput: true, feedbackRate: 0 },
        })
      }
      if (url.startsWith('/api/minutes/filters')) {
        return Response.json({ teams: ['공통'], folders: ['정기회의'] })
      }
      if (url === '/api/minutes/chat') {
        const encoder = new TextEncoder()
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode('data: {"delta":"회의록 아카이브 답변입니다."}\n\n'))
            controller.enqueue(encoder.encode('data: {"done":true}\n\n'))
            controller.close()
          },
        })
        return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } })
      }
      if (url === '/api/chat/agent/step') {
        const callIndex = fetchMock.mock.calls.filter(c => c[0] === '/api/chat/agent/step').length
        if (callIndex === 1) {
          return Response.json({
            text: '이슈 요약입니다.\n<<<FOLLOWUPS>>>["지연 이슈만 보기"]',
            toolCalls: [],
            finish: 'stop',
            thinking: true,
            modelLabel: 'claude-sonnet',
            remainingToday: 499,
          })
        }
        return Response.json({
          text: '표로 정리했습니다.',
          toolCalls: [{
            id: 'ui_1',
            name: 'show_ui',
            input: {
              ui: {
                kind: 'ResultTable',
                title: '이슈 집계',
                columns: [{ key: 'status', label: '상태' }, { key: 'cnt', label: '건수', sum: true }],
                rows: [{ status: '열림', cnt: 3 }, { status: '진행', cnt: 2 }],
              },
            },
          }],
          finish: 'tool',
          thinking: false,
          modelLabel: 'claude-sonnet',
          remainingToday: 498,
        })
      }
      if (url === '/api/chat/feedback') {
        return Response.json({ saved: true, conversationSaved: true })
      }
      throw new Error(`unexpected fetch: ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    delete (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition
    vi.unstubAllGlobals()
  })

  it('내려받기·새 대화·생각·자동·마이크·모델 선택·추천 질문·A2UI 표·만족도 평가가 동작한다', async () => {
    await act(async () => {
      root.render(
        <ShellScopeProvider>
          <ShellScope
            workspace={{ id: 'ws-1', slug: 'acme', name: 'Acme' }}
            projectId={PROJECT_ID}
            groups={GROUPS}
            projects={[{ id: PROJECT_ID, name: 'D-Flow' }]}
            persist={false}
          />
          <BotPageContextProvider>
            <AssistantChat />
          </BotPageContextProvider>
        </ShellScopeProvider>,
      )
    })

    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="AI 어시스턴트 열기"]')!.click())

    // 헤더: 화면 부제, 내려받기, 새 대화
    expect(container.textContent).toContain('화면: 이슈')
    expect(container.querySelector('[data-testid="chat-download"]')).toBeTruthy()
    expect(container.querySelector('[data-testid="chat-new"]')).toBeTruthy()
    expect(container.querySelector('[data-testid="chat-voice"]')).toBeTruthy()

    // [생각]·[자동] 토글 & 모델 선택
    const thinkBtn = container.querySelector<HTMLButtonElement>('[data-testid="chat-thinking"]')!
    const autoBtn = container.querySelector<HTMLButtonElement>('[data-testid="chat-auto-run"]')!
    await act(async () => { thinkBtn.click(); autoBtn.click() })
    expect(thinkBtn.getAttribute('aria-pressed')).toBe('true')
    expect(autoBtn.getAttribute('aria-pressed')).toBe('true')

    const select = container.querySelector<HTMLSelectElement>('[aria-label="답변 모델"]')!
    await act(async () => {
      select.value = '1'
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })

    // 질문 전송 → /api/chat/agent/step 호출(모델·생각 헤더 전달) + 추천 질문 칩 표시
    await act(async () => { setTextarea(container.querySelector('textarea')!, '이슈 현황 요약해줘') })
    await act(async () => { container.querySelector<HTMLButtonElement>('[data-testid="chat-send"]')!.click() })

    const agentCall = fetchMock.mock.calls.find(c => c[0] === '/api/chat/agent/step')
    expect(agentCall).toBeTruthy()
    expect(agentCall![1].headers['X-DFlow-Model']).toBe('1')
    expect(agentCall![1].headers['X-DFlow-Thinking']).toBe('1')
    expect(container.textContent).toContain('이슈 요약입니다.')
    expect(container.querySelector('[data-testid="chat-suggestions"]')?.textContent).toContain('지연 이슈만 보기')

    // 추천 질문 칩 클릭 → A2UI ResultTable(합계 행 5 포함) 렌더
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="chat-suggestions"] button')!.click()
    })
    const table = container.querySelector('[data-testid="chat-a2ui-table"]')
    expect(table?.textContent).toContain('이슈 집계')
    expect(table?.textContent).toContain('합계')
    expect(table?.textContent).toContain('5')

    // 의견(피드백) 2점 + 코멘트 전송 → /api/chat/feedback 호출
    await act(async () => { container.querySelector<HTMLButtonElement>('[data-testid="chat-feedback-open"]')!.click() })
    await act(async () => { container.querySelector<HTMLButtonElement>('[aria-label="2점"]')!.click() })
    await act(async () => { container.querySelector<HTMLButtonElement>('[data-testid="chat-feedback-send"]')!.click() })
    expect(fetchMock.mock.calls.some(c => c[0] === '/api/chat/feedback')).toBe(true)
    expect(container.querySelector('[data-testid="chat-feedback-sent"]')).toBeTruthy()
  })

  it('포털 전역에서 전체 회의록 탭을 쓸 수 있고, 같은 워크스페이스 이동 시 대화가 유지되며 워크스페이스 변경 시 초기화된다', async () => {
    const renderWith = async (wsId: string, projectId: string) => {
      await act(async () => {
        root.render(
          <ShellScopeProvider>
            <ShellScope
              workspace={{ id: wsId, slug: wsId === 'ws-1' ? 'acme' : 'beta', name: wsId === 'ws-1' ? 'Acme' : 'Beta' }}
              projectId={projectId}
              groups={GROUPS}
              projects={[{ id: PROJECT_ID, name: 'D-Flow' }, { id: PROJECT_ID_2, name: 'ERP' }]}
              persist={false}
            />
            <BotPageContextProvider>
              <AssistantChat />
            </BotPageContextProvider>
          </ShellScopeProvider>,
        )
      })
    }

    await renderWith('ws-1', PROJECT_ID)
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="AI 어시스턴트 열기"]')!.click())

    // 회의록 페이지가 아니어도 minutesEnabled=true 면 [포털 전체] + [전체 회의록] 탭이 노출된다
    const tabs = [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
    expect(tabs.map(t => t.textContent?.trim())).toEqual(['포털 전체', '전체 회의록'])
    expect(tabs[0].getAttribute('aria-selected')).toBe('true')

    // 포털 전체에서 대화 진행
    await act(async () => { setTextarea(container.querySelector('textarea')!, '프로젝트 현황 알려줘') })
    await act(async () => { container.querySelector<HTMLButtonElement>('[data-testid="chat-send"]')!.click() })
    expect(container.textContent).toContain('이슈 요약입니다.')

    // 같은 워크스페이스 내 다른 프로젝트로 이동해도 대화가 유지된다
    await renderWith('ws-1', PROJECT_ID_2)
    expect(container.textContent).toContain('이슈 요약입니다.')

    // 전체 회의록 탭 전환 후 질문 → /api/minutes/chat (mode: archive) 호출
    const archiveTab = [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(t => t.textContent?.includes('전체 회의록'))!
    await act(async () => { archiveTab.click() })
    expect(archiveTab.getAttribute('aria-selected')).toBe('true')
    await act(async () => { setTextarea(container.querySelector('textarea')!, '결제 결정사항 찾아줘') })
    await act(async () => { container.querySelector<HTMLButtonElement>('[data-testid="chat-send"]')!.click() })
    const archiveCall = fetchMock.mock.calls.find(c => c[0] === '/api/minutes/chat')
    expect(archiveCall).toBeTruthy()
    expect(JSON.parse(String(archiveCall![1].body))).toMatchObject({ mode: 'archive', workspaceId: 'ws-1' })
    expect(container.textContent).toContain('회의록 아카이브 답변입니다.')

    // 다른 워크스페이스로 전환하면 테넌트 격리를 위해 대화가 초기화된다
    await renderWith('ws-2', PROJECT_ID)
    expect(container.textContent).not.toContain('이슈 요약입니다.')
    expect(container.textContent).not.toContain('회의록 아카이브 답변입니다.')
  })
})
