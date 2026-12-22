// tests/components/agent-hub-connect.test.tsx
// @vitest-environment jsdom
// 「내 PC 연결」 패널 — 진짜 LocaleProvider·진짜 Modal, 서버 액션 둘만 mock.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { renderToString } from 'react-dom/server'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const checkPcs = vi.fn()
vi.mock('@/app/actions/agentHub', () => ({ getAgentPcChecks: (project: string) => checkPcs(project) }))
const list = vi.fn(), create = vi.fn(), pair = vi.fn()
vi.mock('@/app/actions/agentTokens', () => ({
  pairAgentPc: (...a: unknown[]) => pair(...a),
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
    // Windows 는 실제 PC 에서 확인하기 전이라 '확인 중'으로 적는다(2026-12-22)
    expect(text('[data-connect-panel]')).toContain('Windows 는 Git Bash 에서 실행합니다(확인 중).')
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

it('새로 만든 키로 연결을 확인할 때 이전 PC 기록은 제외한다', async () => {
  list.mockResolvedValue({ ok: true, tokens: [key({ last_seen_at: '2026-12-15T04:00:00Z' })] })
  create.mockResolvedValue({ ok: true, token: TOKEN, prefix: 'NEW' })
  await openPanel()
  await click('[data-connect-create]')
  await click('[data-connect-check]')
  expect(text('[data-connect-status]')).toContain('아직 접속 기록이 없습니다')
})

it('같은 브라우저의 PC 연결 요청만 명시적으로 등록하고 URL과 일회용 값을 지운다', async () => {
  const nonce = 'a'.repeat(32), prefix = '123456789abc', hash = 'b'.repeat(64)
  localStorage.setItem('dflow:pair:p-1', nonce + '.' + Date.now())
  history.replaceState(null, '', '#dflow-pair=' + [nonce, prefix, hash].join('.'))
  pair.mockResolvedValue({ ok: true })
  await act(async () => root.render(tree))
  expect(location.hash).toBe('')
  expect(pair).not.toHaveBeenCalled()
  const button = [...document.querySelectorAll('button')].find(b => b.textContent === '이 PC의 연결 허용')
  await act(async () => button!.click())
  expect(pair).toHaveBeenCalledWith({ name: '내 PC ' + prefix, projectId: 'p-1', workspaceId: 'w-1', prefix, hash })
  expect(localStorage.getItem('dflow:pair:p-1')).toBeNull()
})

it('연결 요청에 저장소 폴더 이름이 있으면 허용 전에 보여 준다', async () => {
  const nonce = 'a'.repeat(32), prefix = '123456789abc', hash = 'b'.repeat(64)
  const repo = Buffer.from('iron-knuckle', 'utf8').toString('base64url')
  localStorage.setItem('dflow:pair:p-1', nonce + '.' + Date.now())
  history.replaceState(null, '', '#dflow-pair=' + [nonce, prefix, hash, repo].join('.'))
  await act(async () => root.render(tree))
  expect(q('[data-pair-repo]')?.textContent).toContain('iron-knuckle')
  expect(q('[data-pair-repo]')?.textContent).toContain('이 프로젝트의 저장소가 맞는지 확인하세요')
  expect(document.body.textContent).not.toMatch(/agentStart\.[a-zA-Z]+/)
})

it('첫 화면은 AI 설정 요청 한 번으로 시작하며 키는 발급하지 않는다', async () => {
  list.mockResolvedValue({ ok: true, tokens: [] })
  const writeText = vi.fn<(value: string) => Promise<void>>().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  await openPanel()
  const button = [...document.querySelectorAll('button')].find(b => b.textContent === 'AI에게 보낼 설정 요청 복사')
  await act(async () => button!.click())
  expect(writeText.mock.calls[0][0]).toContain('/api/kit/agent.mjs')
  expect(writeText.mock.calls[0][0]).toContain('--guided')
  expect(writeText.mock.calls[0][0]).not.toContain('dflow_pat_')
  expect(create).not.toHaveBeenCalled()
  expect(q('[data-connect-create]')?.closest('details')?.open).toBe(false)
})

it('관리자만 담당자별 점검 기록을 열고 임의 구성으로 연습한다', async () => {
  const find = (label: string) => [...document.querySelectorAll('button')].find(b => b.textContent === label)
  await act(async () => root.render(tree))
  expect(find('PC 점검·테스트')).toBeUndefined()
  const pc = { state: 'ready', os: 'macos', checkedAt: '2026-12-01T00:00:00Z', running: 1, owner: 'u1', missing: [] }
  checkPcs.mockResolvedValue({ ok: true, pcs: [{ ...pc, name: '집' }, { ...pc, name: '연구실' }] })
  const members = ['가','나'].map((name,i) => ({ name, active: true, userId: 'u' + (i+1) }))
  await act(async () => root.render(<LocaleProvider>
    <HubStatusBar projectId="p-1" timeZone="Asia/Seoul" workspaceId="w-1" registered enabled watchers={[]} isAdmin
      members={members as import('@/lib/domain/types').ProjectMember[]} />
  </LocaleProvider>))
  const press = (label: string) => act(async () => find(label)!.click())
  await press('PC 점검·테스트')
  expect(checkPcs).toHaveBeenCalledWith('p-1')
  expect(document.body.textContent).toContain('가 · 2대')
  expect(document.body.textContent).toContain('나 · 점검 기록 없음')
  await press('가상 테스트')
  await press('팀 구성 불러오기')
  expect(input('#pc-counts').value).toBe('2,1')
  await type(input('#pc-counts'), '1,2,3,1,2')
  await press('테스트 시작')
  expect(document.body.textContent).toContain('가상 PC 9대 중 9대 통과')
  await type(input('#pc-counts'), '0')
  expect(find('테스트 시작')!.disabled).toBe(true)
  expect(document.body.textContent).not.toContain('9대 통과')
})
