// @vitest-environment jsdom
// 토큰 발급 폼 — 에이전트 연결에 필요한 두 권한이 처음부터 모두 켜져 있고, 한 칸을 끄면 알려 준다(스펙 §6.4 b).
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const list = vi.fn(), create = vi.fn(), revoke = vi.fn()
vi.mock('@/app/actions/agentTokens', () => ({
  listMyAgentTokens: (...a: unknown[]) => list(...(a as [])),
  createAgentToken: (...a: unknown[]) => create(...(a as [unknown])),
  revokeAgentToken: (...a: unknown[]) => revoke(...(a as [unknown])),
}))
vi.mock('@/components/ui/Toast', () => ({ useToast: () => ({ toast: vi.fn() }) }))
import { MyTokensSection } from '@/components/account/MyTokensSection'
import { LocaleProvider } from '@/components/providers/LocaleProvider'

const WS = 'w-1'
const TOKEN = 'dflow_pat_SECRETSECRETSECRET0123456789'
let container: HTMLDivElement, root: Root
beforeEach(() => {
  list.mockReset(); create.mockReset(); revoke.mockReset()
  list.mockResolvedValue({ ok: true, tokens: [] })
  create.mockResolvedValue({ ok: true, token: TOKEN, prefix: 'AAAAAAAAAAAA' })
  container = document.createElement('div'); document.body.append(container); root = createRoot(container)
})
afterEach(async () => { await act(async () => root.unmount()); container.remove() })

const mount = async () => act(async () => root.render(
  <LocaleProvider><MyTokensSection projects={[{ id: 'p-1', name: 'Acme', workspace_id: WS }]} workspaces={[{ id: WS, name: 'W' }]} currentWorkspaceId={WS} /></LocaleProvider>,
))
const scopeBox = (scope: string) => [...container.querySelectorAll<HTMLLabelElement>('label')]
  .find(l => l.textContent?.includes(`(${scope})`))!.querySelector('input') as HTMLInputElement
const click = async (el: Element) => act(async () => { (el as HTMLElement).click() })
const setName = async (v: string) => act(async () => {
  const el = container.querySelector<HTMLInputElement>('input.app-input')!
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, v)
  el.dispatchEvent(new Event('input', { bubbles: true }))
})
const issueBtn = () => [...container.querySelectorAll('button')].find(b => b.textContent === '토큰 발급')!
const NEED_BOTH = '에이전트를 연결하려면 두 칸이 모두 필요합니다'

describe('MyTokensSection — 토큰 발급 기본값과 안내', () => {
  it('처음 그리면 두 스코프 칸이 모두 체크돼 있고 안내는 없다', async () => {
    await mount()
    expect(scopeBox('work:read').checked).toBe(true)
    expect(scopeBox('work:claim').checked).toBe(true)
    expect(container.textContent).not.toContain(NEED_BOTH)
  })

  it('한 칸을 끄면 두 칸이 모두 필요하다는 안내가 보이고 다시 켜면 사라진다', async () => {
    await mount()
    await click(scopeBox('work:claim'))
    expect(scopeBox('work:claim').checked).toBe(false)
    expect(container.textContent).toContain(NEED_BOTH)
    await click(scopeBox('work:claim'))
    expect(container.textContent).not.toContain(NEED_BOTH)
    await click(scopeBox('work:read'))
    expect(container.textContent).toContain(NEED_BOTH)
  })

  it('화면 어디에도 조회 포함 이라는 말이 없고 claim 설명은 조회가 따로 필요함을 말한다', async () => {
    await mount()
    expect(container.textContent).not.toContain('조회 포함')
    expect(container.textContent).toContain('「조회」 칸이 따로 필요합니다')
  })

  it('발급하면 기본 두 권한으로 만들고, 결과 아래에 내 PC 연결 안내 한 줄이 보인다', async () => {
    await mount()
    await setName('laptop')
    await click(issueBtn())
    expect(create).toHaveBeenCalledWith({ name: 'laptop', workspaceId: WS, projectIds: null, scopes: ['work:read', 'work:claim'], expiresDays: 90 })
    expect(container.textContent).toContain(TOKEN)
    const note = container.querySelector('[data-pat-next-step]')
    expect(note?.textContent).toContain('내 PC 연결')
  })

  it('발급 전에는 연결 안내가 없고, 발급 뒤 폼은 다시 두 칸 체크로 돌아간다', async () => {
    await mount()
    expect(container.querySelector('[data-pat-next-step]')).toBeNull()
    await click(scopeBox('work:claim'))   // 한 칸을 끈 채로 발급
    await setName('read-only')
    await click(issueBtn())
    expect(create.mock.calls[0][0].scopes).toEqual(['work:read'])
    expect(scopeBox('work:read').checked).toBe(true)
    expect(scopeBox('work:claim').checked).toBe(true)
    expect(container.textContent).not.toContain(NEED_BOTH)
  })
})
