// @vitest-environment jsdom
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, waitFor } from '../shell/_dom'

/* 「이 화면 할 일」·따라하기 연결(스펙 2026-12-20 §4.5·§5) — AssistantChat 안에서 목록 칸·보내기 길·따라하기 시작/끝이 이어지는지 본다.
   에이전트가 꺼진 문맥(옛 스트림 길)이라 보낸 요청 본문의 message·history 를 직접 읽는다. */
Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value: vi.fn() })
Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
const PROJECT_ID = '12345678-1234-1234-1234-123456789abc'
const h = vi.hoisted(() => ({ hints: [] as unknown[], path: '', hang: false, mode: null as null | 'doc' | 'archive' }))
vi.mock('next/navigation', () => ({
  usePathname: () => h.path,
  useSearchParams: () => new URLSearchParams(''),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}))
vi.mock('@/components/providers/LocaleProvider', async () => {
  const { t } = await import('@/lib/i18n/dict')
  const ko = (k: string) => t(k as Parameters<typeof t>[0])   // 렌더마다 같은 함수(effect 의존성 안정)
  return { useLocale: () => ({ t: ko }) }
})
vi.mock('@/app/actions/wbs', () => ({ updateActual: vi.fn(), updateWbsFields: vi.fn() }))
// 회의록 길(doc·archive)로 바뀐 경우만 흉내 낸다 — 나머지는 실제 판정 그대로
vi.mock('@/components/chat/useAssistantScope', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/components/chat/useAssistantScope')>()
  return {
    useAssistantScope: (...args: Parameters<typeof real.useAssistantScope>) => {
      const r = real.useAssistantScope(...args)
      return h.mode ? { ...r, mode: h.mode } : r
    },
  }
})
import { AssistantChat } from '@/components/chat/AssistantChat'
import { BotPageContextProvider } from '@/components/chat/BotPageContextProvider'
import { ShellScope, ShellScopeProvider } from '@/components/app/ShellScope'
import type { ScreenHint } from '@/lib/manual/hints'
import type { NavGroup } from '@/lib/nav/registry'

const GROUPS: NavGroup[] = [{ group: 'p.plan', items: [{ id: 'p.wbs', href: `/p/${PROJECT_ID}/wbs`, label: '작업 계획', icon: 'ListTree' }] }]
const WBS_HINT: ScreenHint = {
  id: 'p.wbs', chapter: 'wbs', desc: '설명', keywords: [], notFor: [], next: [], sections: [], terms: {},
  tasks: [
    { title: '보고 싶은 작업만 보기', ref: 'wbs#보고-싶은-작업만-보기' },
    { title: '방금 입력 되돌리기', ref: 'wbs#방금-입력-되돌리기' },
  ],
  // 짚을 곳 없는 단계 — 바로 말풍선이 뜬다
  guides: [{ task: '보고 싶은 작업만 보기', steps: [{ say: '보기 메뉴를 봅니다.', wait: 'next' }, { say: '끝입니다.', wait: 'next' }] }],
}

const fetchMock = vi.fn()
beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 })
  h.hints = [WBS_HINT]
  h.path = `/p/${PROJECT_ID}/wbs`
  h.hang = false
  h.mode = null
  fetchMock.mockReset()
  fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.startsWith('/api/chat/context')) return Response.json({ currentProject: null, totalProjects: 1, weekStartCount: 0, hints: h.hints })
    if (url === '/api/chat/v2/stream') {
      if (h.hang) return new Promise<Response>(() => {})   // 응답 중으로 남겨 둔다
      return new Response(`${JSON.stringify({ v: 1, requestId: 'r', type: 'delta', text: '네' })}\n${JSON.stringify({ v: 1, requestId: 'r', type: 'done', asOf: '2026-12-20T10:00:00+09:00', timezone: 'Asia/Seoul', tools: [], truncated: false })}\n`,
        { headers: { 'Content-Type': 'application/x-ndjson' } })
    }
    throw new Error(`unexpected fetch: ${url}`)
  })
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => { vi.unstubAllGlobals() })

const panel = () => document.querySelector('[role="dialog"]:not([data-guide-bubble])')
const tasksButton = () => document.querySelector<HTMLButtonElement>('[data-testid="chat-screen-tasks"]')
const card = () => document.querySelector<HTMLElement>('[data-testid="chat-screen-tasks-card"]')
const buttonIn = (el: ParentNode | null, text: string) =>
  [...(el?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find((b) => b.textContent?.trim() === text)
const row = (title: string) => document.querySelector(`[data-screen-task="${title}"]`)
const bubble = () => document.querySelector<HTMLElement>('[data-guide-bubble]')
const streamBodies = () => fetchMock.mock.calls
  .filter((c) => c[0] === '/api/chat/v2/stream')
  .map((c) => JSON.parse(String((c[1] as RequestInit).body)) as { message: string; history: { role: string; content: string }[] })

const tree = () => (
  <ShellScopeProvider>
    <ShellScope workspace={null} projectId={PROJECT_ID} projects={[{ id: PROJECT_ID, name: 'ERP' }]} groups={GROUPS} persist={false} />
    <BotPageContextProvider><AssistantChat /></BotPageContextProvider>
  </ShellScopeProvider>
)
function setTextarea(textarea: HTMLTextAreaElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, value)
  textarea.dispatchEvent(new Event('input', { bubbles: true }))
}

async function openChat() {
  const r = render(tree())
  await waitFor(() => expect(document.querySelector('button[aria-haspopup="dialog"]')).not.toBeNull())
  fireEvent.click(document.querySelector('button[aria-haspopup="dialog"]')!)
  await waitFor(() => expect(tasksButton()?.disabled).toBe(false))
  return r
}
const countOf = (text: string) => (document.body.textContent ?? '').split(text).length - 1

describe('AssistantChat — 「이 화면 할 일」', () => {
  it('지금 화면에 할 일이 없으면 단추가 흐리고 까닭을 title 로 보인다', async () => {
    h.hints = []
    render(
      <ShellScopeProvider>
        <ShellScope workspace={null} projectId={PROJECT_ID} projects={[{ id: PROJECT_ID, name: 'ERP' }]} groups={GROUPS} persist={false} />
        <BotPageContextProvider><AssistantChat /></BotPageContextProvider>
      </ShellScopeProvider>,
    )
    await waitFor(() => expect(document.querySelector('button[aria-haspopup="dialog"]')).not.toBeNull())
    fireEvent.click(document.querySelector('button[aria-haspopup="dialog"]')!)
    await waitFor(() => expect(fetchMock.mock.calls.some((c) => String(c[0]).startsWith('/api/chat/context?') && !String(c[0]).includes('probe'))).toBe(true))
    await act(async () => { await Promise.resolve() })
    expect(tasksButton()?.disabled).toBe(true)
    expect(tasksButton()?.title).toBe('이 화면에는 안내할 일이 아직 없습니다')
    expect(document.querySelector<HTMLButtonElement>('[data-testid="chat-screen-tasks-welcome"]')?.disabled).toBe(true)
  })

  // 390px 실제 브라우저 점검(2026-12-20) — 「이 화면 할 일」이 자리를 차지해 「생각」「자동」이 한 글자씩 줄바꿈됐다
  it('도구 줄 — 단추 글자는 줄바꿈하지 않고, 좁은 패널에서 「이 화면 할 일」은 아이콘만(이름은 aria-label·title 로 남는다)', async () => {
    await openChat()
    const btn = tasksButton()!
    expect(btn.getAttribute('aria-label')).toBe('이 화면 할 일')
    expect(btn.title).toBe('이 화면 할 일')
    // 폭은 도구 줄 자신의 폭(컨테이너 쿼리)이 고른다 — 반응형 display·상태 변형 display 와 섞지 않는다(CLAUDE.md CSS 규칙)
    const toolbar = btn.parentElement!
    expect(toolbar.className.split(/\s+/)).toContain('@container')
    const label = [...btn.querySelectorAll('span')].find((s) => s.textContent === '이 화면 할 일')!
    const cls = label.className.split(/\s+/)
    expect(cls).toContain('hidden')
    expect(cls.some((c) => /^@\[[^\]]+\]:inline$/.test(c))).toBe(true)
    expect(cls.some((c) => /^(sm|md|lg|xl|2xl|max-[a-z0-9]+):/.test(c))).toBe(false)
    for (const id of ['chat-thinking', 'chat-auto-run', 'chat-screen-tasks', 'chat-send']) {
      const b = document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!
      expect(b.className.split(/\s+/), id).toEqual(expect.arrayContaining(['whitespace-nowrap', 'shrink-0']))
    }
    // 빈 대화의 큰 단추는 글자를 그대로 보인다
    const big = document.querySelector<HTMLElement>('[data-testid="chat-screen-tasks-welcome"]')!
    expect([...big.querySelectorAll('span')].find((s) => s.textContent === '이 화면 할 일')?.className ?? '').not.toMatch(/(^|\s)hidden(\s|$)/)
  })

  it('누르면 AI 를 부르지 않고 목록 칸을 넣고, 그 칸은 AI 로 가는 이력에 들어가지 않는다', async () => {
    await openChat()
    // 빈 대화에서는 환영 글 아래에도 같은 단추가 있다
    expect(document.querySelector('[data-testid="chat-screen-tasks-welcome"]')).not.toBeNull()
    const before = fetchMock.mock.calls.length
    fireEvent.click(tasksButton()!)
    expect(card()?.textContent).toContain('「작업 계획」에서 할 수 있는 일')
    expect(fetchMock.mock.calls.length).toBe(before)

    await act(async () => { buttonIn(row('방금 입력 되돌리기'), '대신 해 줘')!.click(); await new Promise((r) => setTimeout(r, 0)) })
    await waitFor(() => expect(streamBodies()).toHaveLength(1))
    expect(streamBodies()[0].message).toBe('「방금 입력 되돌리기」 해 줘')
    expect(streamBodies()[0].history).toEqual([])
    await waitFor(() => expect(buttonIn(card(), '이 화면 설명해 줘')?.disabled).toBe(false))

    await act(async () => { buttonIn(card(), '이 화면 설명해 줘')!.click(); await new Promise((r) => setTimeout(r, 0)) })
    await waitFor(() => expect(streamBodies()).toHaveLength(2))
    expect(streamBodies()[1].message).toBe('이 화면 설명해 줘')
    expect(streamBodies()[1].history.map((m) => m.content)).toEqual(['「방금 입력 되돌리기」 해 줘', '네'])
  })

  it('[따라하기] 는 말풍선을 띄우고, [그만] 이면 채팅에 멈춤 한 줄을 남긴다', async () => {
    await openChat()
    fireEvent.click(tasksButton()!)
    fireEvent.click(buttonIn(row('보고 싶은 작업만 보기'), '따라하기')!)
    await waitFor(() => expect(bubble()?.textContent).toContain('보기 메뉴를 봅니다.'))
    expect(panel()).not.toBeNull()   // 넓은 화면은 패널을 그대로 둔다
    fireEvent.click(buttonIn(bubble(), '그만')!)
    await waitFor(() => expect(bubble()).toBeNull())
    expect(document.body.textContent).toContain('「보고 싶은 작업만 보기」 따라하기를 멈췄습니다.')
  })

  it('진행 중에 다시 시작하면 앞 것을 멈춘 것으로 끝내고 새로 시작한다', async () => {
    await openChat()
    fireEvent.click(tasksButton()!)
    fireEvent.click(buttonIn(row('보고 싶은 작업만 보기'), '따라하기')!)
    await waitFor(() => expect(bubble()).not.toBeNull())
    fireEvent.click(buttonIn(bubble(), '다음')!)
    await waitFor(() => expect(bubble()?.textContent).toContain('끝입니다.'))
    fireEvent.click(buttonIn(row('보고 싶은 작업만 보기'), '따라하기')!)
    await waitFor(() => expect(bubble()?.textContent).toContain('보기 메뉴를 봅니다.'))
    expect(document.querySelectorAll('[data-guide-bubble]')).toHaveLength(1)
    // 앞 것을 멈춘 줄은 정확히 한 번 — 내린 GuideTour 가 onEnd 로 한 줄을 더 남기지 않는다
    expect(countOf('「보고 싶은 작업만 보기」 따라하기를 멈췄습니다.')).toBe(1)
  })

  it('좁은 화면이면 따라하는 동안 패널을 접고, 마치면 다시 편다', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 500 })
    await openChat()
    fireEvent.click(tasksButton()!)
    fireEvent.click(buttonIn(row('보고 싶은 작업만 보기'), '따라하기')!)
    await waitFor(() => expect(bubble()).not.toBeNull())
    expect(tasksButton()).toBeNull()   // 패널이 접혔다
    fireEvent.click(buttonIn(bubble(), '다음')!)
    fireEvent.click(buttonIn(bubble(), '다음')!)
    await waitFor(() => expect(bubble()).toBeNull())
    await waitFor(() => expect(tasksButton()).not.toBeNull())
    expect(document.body.textContent).toContain('「보고 싶은 작업만 보기」 따라하기를 마쳤습니다.')
  })

  it('말풍선의 [대신 해 줘] 는 따라하기를 내리고 「<일>」 <n>단계부터 대신 해 줘 를 같은 보내기 길로 보낸다', async () => {
    await openChat()
    fireEvent.click(tasksButton()!)
    fireEvent.click(buttonIn(row('보고 싶은 작업만 보기'), '따라하기')!)
    await waitFor(() => expect(bubble()).not.toBeNull())
    fireEvent.click(buttonIn(bubble(), '다음')!)
    await act(async () => { buttonIn(bubble(), '대신 해 줘')!.click(); await new Promise((r) => setTimeout(r, 0)) })
    await waitFor(() => expect(streamBodies()).toHaveLength(1))
    expect(streamBodies()[0].message).toBe('「보고 싶은 작업만 보기」 2단계부터 대신 해 줘')
    expect(bubble()).toBeNull()
    expect(document.body.textContent).not.toContain('따라하기를 멈췄습니다')
  })

  it('응답 중에는 말풍선의 [대신 해 줘]가 막히고 따라하기는 이어진다', async () => {
    await openChat()
    fireEvent.click(tasksButton()!)
    fireEvent.click(buttonIn(row('보고 싶은 작업만 보기'), '따라하기')!)
    await waitFor(() => expect(bubble()).not.toBeNull())
    h.hang = true
    await act(async () => { setTextarea(document.querySelector('textarea')!, '진행률 알려줘') })
    await act(async () => { document.querySelector<HTMLButtonElement>('[data-testid="chat-send"]')!.click(); await new Promise((r) => setTimeout(r, 0)) })
    await waitFor(() => expect(buttonIn(bubble(), '대신 해 줘')?.disabled).toBe(true))
    fireEvent.click(buttonIn(bubble(), '대신 해 줘')!)
    expect(bubble()?.textContent).toContain('보기 메뉴를 봅니다.')
    expect(streamBodies().map((b) => b.message)).toEqual(['진행률 알려줘'])
  })

  it('길잡이가 업무 길이 아니면(회의록 길) 말풍선의 [대신 해 줘]가 막힌다 — 보내기가 회의록 길로 가지 않게', async () => {
    const r = await openChat()
    fireEvent.click(tasksButton()!)
    fireEvent.click(buttonIn(row('보고 싶은 작업만 보기'), '따라하기')!)
    await waitFor(() => expect(bubble()).not.toBeNull())
    expect(buttonIn(bubble(), '대신 해 줘')?.disabled).toBe(false)
    h.mode = 'doc'
    r.rerender(tree())
    await waitFor(() => expect(buttonIn(bubble(), '대신 해 줘')?.disabled).toBe(true))
    fireEvent.click(buttonIn(bubble(), '대신 해 줘')!)
    expect(streamBodies()).toEqual([])
  })

  it('다른 화면에서 만든 목록 칸은 단추가 모두 막히고 다시 누르라고 알린다', async () => {
    const r = await openChat()
    fireEvent.click(tasksButton()!)
    expect(card()?.hasAttribute('data-stale')).toBe(false)
    h.path = `/p/${PROJECT_ID}/issues`
    r.rerender(tree())
    await waitFor(() => expect(card()?.getAttribute('data-stale')).toBe('true'))
    const all = [...card()!.querySelectorAll<HTMLButtonElement>('button')]
    expect(all.length).toBe(4)
    for (const b of all) {
      expect(b.disabled).toBe(true)
      expect(b.title).toBe('다른 화면의 목록입니다 — 「이 화면 할 일」을 다시 눌러 주세요')
    }
    // 처음 화면으로 돌아오면 다시 쓸 수 있다
    h.path = `/p/${PROJECT_ID}/wbs`
    r.rerender(tree())
    await waitFor(() => expect(card()?.hasAttribute('data-stale')).toBe(false))
    expect(buttonIn(card(), '이 화면 설명해 줘')?.disabled).toBe(false)
  })
})
