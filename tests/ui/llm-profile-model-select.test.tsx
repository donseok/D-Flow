// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { LlmProfilesModal } from '@/components/admin/LlmProfilesModal'
import type { LlmProfileMasked } from '@/app/actions/llmConfig'
import { LocaleProvider } from '@/components/providers/LocaleProvider'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
const actions = vi.hoisted(() => ({
  createLlmProfile: vi.fn(),
  updateLlmProfile: vi.fn(),
  deleteLlmProfile: vi.fn(),
  listLlmProfiles: vi.fn(),
  testLlmConnection: vi.fn(),
}))
vi.mock('@/app/actions/llmConfig', () => actions)

let cleanup: (() => void) | null = null
afterEach(() => { cleanup?.(); cleanup = null; vi.clearAllMocks() })

async function mount(profiles: LlmProfileMasked[] = []) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  cleanup = () => { act(() => root.unmount()); host.remove() }
  await act(async () => root.render(
    <LocaleProvider>
      <LlmProfilesModal open onClose={() => {}} profiles={profiles} onProfilesChange={() => {}} startInCreate />
    </LocaleProvider>,
  ))
}

const modelSelect = () => {
  const s = [...document.querySelectorAll('select')].find((el) => el.querySelector('option[value="gemini-3.8-flash"]'))
  if (!s) throw new Error('모델 선택 목록이 없다')
  return s
}
async function setValue(el: HTMLSelectElement | HTMLInputElement, value: string) {
  await act(async () => {
    const proto = Object.getPrototypeOf(el)
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value)
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }))
  })
}
const nameInput = () => document.querySelector<HTMLInputElement>('input[placeholder="예) 사내 Gemini"]')!
const customInput = () => document.querySelector<HTMLInputElement>('input[placeholder="모델 ID (예: gemini-3.8-flash)"]')
const submit = async () => {
  const btn = [...document.querySelectorAll('button')].find((b) => b.textContent === '프로필 만들기')!
  await act(async () => { btn.click() })
}

it('Gemini 새 프로필은 모델 목록에서 3.8 Flash 가 기본으로 골라져 있고 고른 모델로 저장한다', async () => {
  actions.createLlmProfile.mockResolvedValue({ profile: { id: 1 } })
  actions.listLlmProfiles.mockResolvedValue({ profiles: [] })
  await mount()

  expect(modelSelect().value).toBe('gemini-3.8-flash')
  expect(customInput()).toBeNull()

  await setValue(nameInput(), '무료 Gemini')
  await setValue(modelSelect(), 'gemini-3.5-flash-lite')
  await submit()
  expect(actions.createLlmProfile).toHaveBeenCalledWith(expect.objectContaining({ provider: 'gemini', model: 'gemini-3.5-flash-lite' }))
})

it('직접 입력을 고르면 모델 ID 입력 칸이 열리고 그 값으로 저장한다', async () => {
  actions.createLlmProfile.mockResolvedValue({ profile: { id: 1 } })
  actions.listLlmProfiles.mockResolvedValue({ profiles: [] })
  await mount()

  await setValue(nameInput(), '실험')
  await setValue(modelSelect(), '__custom__')
  expect(customInput()).not.toBeNull()
  await setValue(customInput()!, 'gemini-9-test')
  expect(modelSelect().value).toBe('__custom__')
  await submit()
  expect(actions.createLlmProfile).toHaveBeenCalledWith(expect.objectContaining({ model: 'gemini-9-test' }))
})

it('Claude 전환 시 다른 키를 비우고 공식 모델 ID로 새 프로필을 만든다', async () => {
  actions.createLlmProfile.mockResolvedValue({ profile: { id: 2 } })
  await mount()
  const key = () => document.querySelector<HTMLInputElement>('input[type=password]')!
  const preset = (label: string) => [...document.querySelectorAll('button')].find(b => b.textContent?.includes(label))!
  await setValue(nameInput(), 'Claude')
  await setValue(key(), 'previous')
  await act(async () => preset('Anthropic Claude').click())
  expect(key().value).toBe('')
  await setValue(key(), 'new-key')
  await submit()
  expect(actions.createLlmProfile).toHaveBeenCalledWith(expect.objectContaining({
    provider: 'anthropic', preset_id: 'anthropic', model: 'claude-opus-5-5', auth_token: 'new-key',
  }))
  expect(actions.updateLlmProfile).not.toHaveBeenCalled()
})

it('기존 Gemini 편집에서는 Claude 프리셋으로 덮어쓸 수 없다', async () => {
  await mount([{
    id: 7, name: 'Gemini', provider: 'gemini', preset_id: 'gemini', model: 'gemini-3.8-flash',
    base_url: null, has_token: true, auth_token_masked: 'masked', max_input_tokens: null, max_output_tokens: null,
  }])
  const button = (label: string) => [...document.querySelectorAll('button')].find(b => b.textContent?.includes(label))!
  await act(async () => button('목록으로').click())
  await act(async () => button('편집').click())
  expect(button('Anthropic Claude').disabled).toBe(true)
  expect(modelSelect().value).toBe('gemini-3.8-flash')
  expect(document.querySelector<HTMLInputElement>('input[type=password]')!.value).toBe('')
})

it('최대 출력 5토큰의 위험을 알리고 기본값으로 되돌릴 수 있다', async () => {
  await mount()
  const limit = document.querySelector<HTMLInputElement>('input[type=number]')!
  await setValue(limit, '5')
  expect(document.querySelector('[role=alert]')?.textContent).toContain('5토큰')
  await act(async () => document.querySelector<HTMLButtonElement>('[role=alert] button')!.click())
  expect(limit.value).toBe('')
  expect(document.querySelector('[role=alert]')).toBeNull()
})

it('프리셋을 바꾸면 앞 프리셋에 적던 최대 출력도 비운다', async () => {
  await mount()
  const limit = document.querySelector<HTMLInputElement>('input[type=number]')!
  await setValue(limit, '5')
  const preset = (label: string) => [...document.querySelectorAll('button')].find(b => b.textContent?.includes(label))!
  await act(async () => preset('Anthropic Claude').click())
  expect(limit.value).toBe('')
  expect(document.querySelector('[role=alert]')).toBeNull()
})
