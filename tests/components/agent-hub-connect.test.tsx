// tests/components/agent-hub-connect.test.tsx
// @vitest-environment jsdom
// 「내 PC 연결」 패널 — 진짜 LocaleProvider·진짜 Modal, 서버 액션 둘만 mock.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { renderToString } from 'react-dom/server'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const list = vi.fn(), create = vi.fn()
vi.mock('@/app/actions/agentTokens', () => ({
  listMyAgentTokens: (...a: unknown[]) => list(...(a as [])),
  createAgentToken: (...a: unknown[]) => create(...(a as [unknown])),
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
import { HubStatusBar } from '@/components/agent-hub/HubStatusBar'
import { LocaleProvider } from '@/components/providers/LocaleProvider'

const FAR = '2027-03-01T00:00:00Z'
const TOKEN = 'dflow_pat_SECRETSECRETSECRET0123456789'
const tree = (
  <LocaleProvider>
    <HubStatusBar projectId="p-1" workspaceId="w-1" timeZone="Asia/Seoul" registered enabled watchers={[]} isAdmin={false} />
  </LocaleProvider>
)
const key = (over: Record<string, unknown> = {}) => ({ name: '내 PC', token_prefix: 'OLD', project_ids: null, revoked_at: null, expires_at: FAR, last_seen_at: null, ...over })

let host: HTMLDivElement, root: Root
beforeEach(() => {
  list.mockReset(); create.mockReset()
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks() })

const q = (sel: string) => document.querySelector(sel)
const text = (sel: string) => q(sel)?.textContent ?? ''
const click = async (sel: string) => { await act(async () => { (q(sel) as HTMLElement).click() }) }
const input = (sel: string) => q(sel) as HTMLInputElement
const type = async (el: HTMLInputElement, v: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, v)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const openPanel = async () => { await act(async () => root.render(tree)); await click('[data-connect-open]') }

describe('내 PC 연결 패널', () => {
  it('키를 이 프로젝트에 한정해 두 권한으로 만들고 한 번 보여 준다', async () => {
    list.mockResolvedValue({ ok: true, tokens: [key()] })
    create.mockResolvedValue({ ok: true, token: TOKEN, prefix: 'AAAAAAAAAAAA' })
    await openPanel()
    expect(input('[data-connect-panel] input').value).toBe('내 PC 2')
    await click('[data-connect-create]')
    expect(create).toHaveBeenCalledTimes(1)
    expect(create).toHaveBeenCalledWith({ name: '내 PC 2', workspaceId: 'w-1', projectIds: ['p-1'], scopes: ['work:read', 'work:claim'], expiresDays: 90 })
    expect(text('[data-connect-key]')).toContain(TOKEN)
    expect(text('[data-connect-panel]')).toContain('이 창을 닫으면 다시 볼 수 없습니다')
  })

  it('워크스페이스를 모르면 workspaceId 를 빼고 보낸다', async () => {
    list.mockResolvedValue({ ok: true, tokens: [] })
    create.mockResolvedValue({ ok: true, token: TOKEN, prefix: 'AAAAAAAAAAAA' })
    await act(async () => root.render(<LocaleProvider><HubStatusBar projectId="p-1" workspaceId={null} timeZone="Asia/Seoul" registered enabled watchers={[]} isAdmin={false} /></LocaleProvider>))
    await click('[data-connect-open]')
    await click('[data-connect-create]')
    expect(create).toHaveBeenCalledWith({ name: '내 PC', projectIds: ['p-1'], scopes: ['work:read', 'work:claim'], expiresDays: 90 })
  })

  it('이름 칸을 고치면 고친 이름(앞뒤 공백 제외)으로 만든다', async () => {
    list.mockResolvedValue({ ok: true, tokens: [] })
    create.mockResolvedValue({ ok: true, token: TOKEN, prefix: 'AAAAAAAAAAAA' })
    await openPanel()
    await type(input('[data-connect-panel] input'), '  맥북  ')
    await click('[data-connect-create]')
    expect(create.mock.calls[0][0]).toMatchObject({ name: '맥북' })
  })

  it('키 복사 단추는 만든 키를 클립보드에 쓴다', async () => {
    list.mockResolvedValue({ ok: true, tokens: [] })
    create.mockResolvedValue({ ok: true, token: TOKEN, prefix: 'AAAAAAAAAAAA' })
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    await openPanel()
    await click('[data-connect-create]')
    const copyKey = [...document.querySelectorAll('[data-connect-panel] button')].find(b => b.textContent === '키 복사') as HTMLElement
    await act(async () => { copyKey.click() })
    expect(writeText).toHaveBeenCalledWith(TOKEN)
  })

  it('명령에 지금 주소와 프로젝트가 들어 있고, 서버 렌더에는 명령이 없다', async () => {
    list.mockResolvedValue({ ok: true, tokens: [] })
    expect(renderToString(tree)).not.toContain('connect.sh')
    await openPanel()
    expect(text('[data-connect-command]')).toContain(`${window.location.origin}/api/kit/connect.sh`)
    expect(text('[data-connect-command]')).toContain('--project p-1')
    expect(text('[data-connect-panel]')).toContain('Windows 는 Git Bash 또는 WSL 에서 실행합니다')
  })

  it('직접 설정하기에 서버 주소·프로젝트 ID·.env 예시가 있고 예시에는 키 자리표시만 있다', async () => {
    list.mockResolvedValue({ ok: true, tokens: [] })
    create.mockResolvedValue({ ok: true, token: TOKEN, prefix: 'AAAAAAAAAAAA' })
    await openPanel()
    await click('[data-connect-create]')
    const manual = text('[data-connect-manual]')
    expect(manual).toContain('직접 설정하기')
    expect(manual).toContain(window.location.origin)
    expect(manual).toContain('p-1')
    expect(manual).toContain('DFLOW_PATS=<연결 키>')
    expect(manual).not.toContain(TOKEN)
  })

  it('연결 확인은 이 프로젝트에 쓸 수 있는 키의 최근 접속으로 판정한다', async () => {
    list.mockResolvedValueOnce({ ok: true, tokens: [] })
      .mockResolvedValueOnce({ ok: true, tokens: [
        key({ name: '다른 프로젝트 키', token_prefix: 'X', project_ids: ['p-9'], last_seen_at: '2026-12-15T03:00:00Z' }),
        key({ name: '폐기한 키', token_prefix: 'Y', revoked_at: '2026-12-14T00:00:00Z', last_seen_at: '2026-12-15T04:00:00Z' })] })
      .mockResolvedValueOnce({ ok: true, tokens: [key({ name: '맥북', token_prefix: 'Z', project_ids: ['p-1'], last_seen_at: '2026-12-15T05:00:00Z' })] })
    await openPanel()
    expect(q('[data-connect-status]')).toBeNull()
    await click('[data-connect-check]')
    expect(text('[data-connect-status]')).toContain('아직 접속 기록이 없습니다')
    await click('[data-connect-check]')
    expect(text('[data-connect-status]')).toContain('「맥북」')
    expect(text('[data-connect-status]')).toContain('2026-12-15 14:00')   // 05:00Z = Asia/Seoul 14:00
    expect(text('[data-connect-status]')).not.toContain('아직 접속 기록이 없습니다')
  })

  it('연결 확인에서 키 목록을 못 읽으면 사유를 보이고 접속 기록 없음으로 위장하지 않는다', async () => {
    list.mockResolvedValueOnce({ ok: true, tokens: [] }).mockResolvedValueOnce({ ok: false, error: '서버가 응답하지 않습니다' })
    await openPanel()
    await click('[data-connect-check]')
    const s = text('[data-connect-status]')
    expect(s).toContain('내 키 목록을 불러오지 못했습니다')
    expect(s).toContain('서버가 응답하지 않습니다')
    expect(s).not.toContain('아직 접속 기록이 없습니다')
  })

  it('열 때 키 목록을 못 읽으면 사유를 보이되 이름 칸은 기본 이름으로 쓸 수 있다', async () => {
    list.mockResolvedValue({ ok: false, error: '로그인이 필요합니다' })
    create.mockResolvedValue({ ok: true, token: TOKEN, prefix: 'AAAAAAAAAAAA' })
    await openPanel()
    expect(text('[data-connect-panel]')).toContain('내 키 목록을 불러오지 못했습니다')
    expect(text('[data-connect-panel]')).toContain('로그인이 필요합니다')
    expect(input('[data-connect-panel] input').value).toBe('내 PC')
    await click('[data-connect-create]')
    expect(create.mock.calls[0][0]).toMatchObject({ name: '내 PC' })
  })

  it('만들기 실패 사유를 그대로 보이고 키는 없다', async () => {
    list.mockResolvedValue({ ok: true, tokens: [] })
    create.mockResolvedValue({ ok: false, error: '같은 이름의 키가 이미 있습니다(폐기된 키 포함). 다른 이름을 쓰세요.' })
    await openPanel()
    await click('[data-connect-create]')
    expect(text('[data-connect-panel]')).toContain('같은 이름의 키가 이미 있습니다')
    expect(q('[data-connect-key]')).toBeNull()
    // 다시 시도할 수 있다 — 단추가 살아 있다
    expect((q('[data-connect-create]') as HTMLButtonElement).disabled).toBe(false)
  })

  it('요청 자체가 던져지면 일반 실패 문구를 보이고 키는 없다', async () => {
    list.mockResolvedValue({ ok: true, tokens: [] })
    create.mockRejectedValue(new Error('network'))
    await openPanel()
    await click('[data-connect-create]')
    expect(q('[role="alert"]')).not.toBeNull()
    expect(q('[data-connect-key]')).toBeNull()
  })

  it('키는 닫으면 사라지고 콘솔·저장소·URL 어디에도 남지 않는다', async () => {
    list.mockResolvedValue({ ok: true, tokens: [] })
    create.mockResolvedValue({ ok: true, token: TOKEN, prefix: 'AAAAAAAAAAAA' })
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map(m => vi.spyOn(console, m).mockImplementation(() => {}))
    await openPanel()
    await click('[data-connect-create]')
    expect(text('[data-connect-key]')).toContain(TOKEN)
    // 보이는 키 글자와 복사 단추 밖의 속성에는 키가 없다
    const leaked = [...document.body.querySelectorAll('*')].filter(el => [...el.attributes].some(a => a.value.includes(TOKEN)))
    expect(leaked).toEqual([])
    expect(JSON.stringify({ ...localStorage })).not.toContain(TOKEN)
    expect(JSON.stringify({ ...sessionStorage })).not.toContain(TOKEN)
    expect(window.location.href).not.toContain(TOKEN)
    // 닫으면 사라지고, 다시 열어도 돌아오지 않는다
    await click('button[aria-label="닫기"]')
    expect(q('[data-connect-panel]')).toBeNull()
    expect(document.body.innerHTML).not.toContain(TOKEN)
    await click('[data-connect-open]')
    expect(q('[data-connect-key]')).toBeNull()
    expect(document.body.innerHTML).not.toContain(TOKEN)
    for (const s of spies) expect(JSON.stringify(s.mock.calls)).not.toContain(TOKEN)
  })

  it('화면에 번역 키가 그대로 보이지 않는다', async () => {
    list.mockResolvedValue({ ok: true, tokens: [] })
    create.mockResolvedValue({ ok: true, token: TOKEN, prefix: 'AAAAAAAAAAAA' })
    await openPanel()
    await click('[data-connect-check]')
    await click('[data-connect-create]')
    expect(document.body.textContent).not.toMatch(/\b(agentHub|account|agents)\.[a-zA-Z]+\.[a-zA-Z]/)
    expect(document.body.textContent).not.toMatch(/\{(name|time)\}/)
    expect(text('[data-connect-panel]')).toContain('연결 키 만들기')
  })
})
