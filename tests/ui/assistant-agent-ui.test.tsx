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
    { id: 'p.agents', href: `/p/${PROJECT_ID}/agents/office`, label: '에이전트', icon: 'Bot' },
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

  it('내려받기·새 대화·생각·자동·마이크·설정 모델 적용·추천 질문·A2UI 표·만족도 평가가 동작한다', async () => {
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
            <AssistantChat model="1" />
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

    // [생각]·[자동] 토글 & 설정 모델 적용
    const thinkBtn = container.querySelector<HTMLButtonElement>('[data-testid="chat-thinking"]')!
    const autoBtn = container.querySelector<HTMLButtonElement>('[data-testid="chat-auto-run"]')!
    await act(async () => { thinkBtn.click(); autoBtn.click() })
    expect(thinkBtn.getAttribute('aria-pressed')).toBe('true')
    expect(autoBtn.getAttribute('aria-pressed')).toBe('true')

    expect(container.querySelector('[aria-label="답변 모델"]')).toBeNull()

    await act(async () => { setTextarea(container.querySelector('textarea')!, '에이전트 메뉴로 넘어가줘.') })
    await act(async () => { container.querySelector<HTMLButtonElement>('[data-testid="chat-send"]')!.click() })
    expect(pushMock).toHaveBeenCalledWith(`/p/${PROJECT_ID}/agents/office`)
    expect(fetchMock.mock.calls.some(c => c[0] === '/api/chat/agent/step')).toBe(false)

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

  it('별도 탭 없이 회의록을 질문하고, 같은 워크스페이스 이동 시 대화가 유지되며 워크스페이스 변경 시 초기화된다', async () => {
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

    expect(container.querySelector('[role="tab"]')).toBeNull()

    // 포털 전체에서 대화 진행
    await act(async () => { setTextarea(container.querySelector('textarea')!, '프로젝트 현황 알려줘') })
    await act(async () => { container.querySelector<HTMLButtonElement>('[data-testid="chat-send"]')!.click() })
    expect(container.textContent).toContain('이슈 요약입니다.')

    // 같은 워크스페이스 내 다른 프로젝트로 이동해도 대화가 유지된다
    await renderWith('ws-1', PROJECT_ID_2)
    expect(container.textContent).toContain('이슈 요약입니다.')

    await act(async () => { setTextarea(container.querySelector('textarea')!, '결제 결정사항 찾아줘') })
    await act(async () => { container.querySelector<HTMLButtonElement>('[data-testid="chat-send"]')!.click() })
    const turns = fetchMock.mock.calls.filter(c => c[0] === '/api/chat/agent/step')
    expect(turns).toHaveLength(2)
    const body = JSON.parse(turns[1][1].body)
    expect(body.messages.at(-1).text).toContain('결제 결정사항 찾아줘')
    expect(body.messages[0].text).toContain('프로젝트 현황 알려줘')
    expect(fetchMock.mock.calls.some(c => c[0] === '/api/minutes/chat')).toBe(false)

    // 다른 워크스페이스로 전환하면 테넌트 격리를 위해 대화가 초기화된다
    await renderWith('ws-2', PROJECT_ID)
    expect(container.textContent).not.toContain('이슈 요약입니다.')
    expect(container.textContent).not.toContain('결제 결정사항 찾아줘')
  })

  it('context 의 화면 힌트를 질문에 [화면 목록]·[지금 화면 안내]로 싣고, 찾는 말 지름길과 도움말 실패를 처리한다', async () => {
    const hints = [
      { id: 'p.issues', chapter: 'issues', desc: '이슈를 등록하고 처리합니다', keywords: ['문제'], notFor: [], next: [], tasks: [], sections: [], terms: {} },
      { id: 'p.wbs', chapter: 'wbs', desc: '작업을 표·간트로 봅니다', keywords: ['간트'], notFor: [], next: [], tasks: [], sections: [], terms: {} },
    ]
    let stepNo = 0
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('probe=1')) return Response.json({ ok: true })
      if (url.startsWith('/api/chat/context') && url.includes('help=')) return new Response('boom', { status: 500 })
      if (url.startsWith('/api/chat/context')) {
        return Response.json({
          currentProject: null, totalProjects: 1, weekStartCount: 0,
          models: [{ id: 1, name: 'Claude', model: 'claude-sonnet' }],
          agent: { enabled: true, thinkingSelectable: true, imageInput: true, feedbackRate: 0 },
          hints,
        })
      }
      if (url === '/api/chat/agent/step') {
        stepNo += 1
        if (stepNo === 1) {
          return Response.json({
            text: '', finish: 'tool', thinking: false, modelLabel: 'claude-sonnet', remainingToday: 9,
            toolCalls: [{ id: 'h1', name: 'menu_cli', input: { command: 'help read issues#이슈-등록하기' } }],
          })
        }
        return Response.json({ text: '매뉴얼을 읽지 못했습니다.', toolCalls: [], finish: 'stop', thinking: false, modelLabel: 'claude-sonnet', remainingToday: 8 })
      }
      throw new Error(`unexpected fetch: ${url}`)
    })

    await act(async () => {
      root.render(
        <ShellScopeProvider>
          <ShellScope workspace={{ id: 'ws-1', slug: 'acme', name: 'Acme' }} projectId={PROJECT_ID} groups={GROUPS}
            projects={[{ id: PROJECT_ID, name: 'D-Flow' }]} persist={false} />
          <BotPageContextProvider>
            <AssistantChat model="1" />
          </BotPageContextProvider>
        </ShellScopeProvider>,
      )
    })
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="AI 어시스턴트 열기"]')!.click())

    // 찾는 말 지름길 — AI 호출 없이 작업 계획으로
    await act(async () => { setTextarea(container.querySelector('textarea')!, '간트 열어줘') })
    await act(async () => { container.querySelector<HTMLButtonElement>('[data-testid="chat-send"]')!.click() })
    expect(pushMock).toHaveBeenCalledWith(`/p/${PROJECT_ID}/wbs`)
    expect(fetchMock.mock.calls.some(c => c[0] === '/api/chat/agent/step')).toBe(false)

    await act(async () => { setTextarea(container.querySelector('textarea')!, '이슈 등록은 어떻게 해?') })
    await act(async () => { container.querySelector<HTMLButtonElement>('[data-testid="chat-send"]')!.click() })
    const steps = fetchMock.mock.calls.filter(c => c[0] === '/api/chat/agent/step')
    expect(steps).toHaveLength(2)
    const asked = JSON.parse(steps[0][1].body).messages.at(-1).text as string
    const [question, screen] = asked.split('\n\n[화면 설명]\n')
    expect(question).toBe('이슈 등록은 어떻게 해?')
    expect(screen.startsWith('[화면 목록]')).toBe(true)
    expect(screen).toContain('p.wbs 작업 계획 — 작업을 표·간트로 봅니다 (찾는 말: 간트)')
    expect(screen).toContain('[지금 화면 안내]\n# 이슈 (p.issues)')

    // 도움말 서버 실패는 도구 오류로 — 성공처럼 보이는 글이 아니다
    const toolMsg = JSON.parse(steps[1][1].body).messages.at(-1)
    expect(toolMsg.toolResults[0]).toMatchObject({ content: '매뉴얼을 불러오는 중 오류가 발생했습니다.', error: true })
  })
})
