// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { AssistantModelSelect } from '@/components/settings/AssistantModelSelect'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
const { save, refresh } = vi.hoisted(() => ({ save: vi.fn(), refresh: vi.fn() }))
vi.mock('@/app/actions/preferences', () => ({ saveUiPrefs: save }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))

it('설정에서 모델을 저장하고 철회된 모델을 기본값으로 복구하며 저장 실패를 표시한다', async () => {
  const host = document.createElement('div')
  const root = createRoot(host)
  const models = [{ id: 7, name: 'Claude', model: 'sonnet' }]
  const change = async (value: string) => {
    const select = host.querySelector('select')!
    expect(select.disabled).toBe(false)
    await act(async () => {
      select.value = value
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
  }
  try {
    await act(async () => root.render(<AssistantModelSelect models={models} current={null} unavailable={false} />))
    save.mockResolvedValueOnce({ ok: true })
    await change('7')
    expect(save).toHaveBeenCalledWith({ chatModelId: 7 })
    expect(refresh).toHaveBeenCalledTimes(1)

    await act(async () => root.render(<AssistantModelSelect models={[]} current={7} unavailable={false} />))
    expect(host.querySelector<HTMLOptionElement>('option[value="7"]')?.disabled).toBe(true)
    save.mockResolvedValueOnce({ ok: false })
    await change('')
    expect(save).toHaveBeenLastCalledWith({ chatModelId: null })
    expect(host.querySelector('[role="alert"]')).toBeTruthy()
    expect(refresh).toHaveBeenCalledTimes(1)
    save.mockResolvedValueOnce({ ok: true })
    await change('')
    expect(refresh).toHaveBeenCalledTimes(2)
    expect(host.querySelector('[role="alert"]')).toBeNull()
  } finally {
    act(() => root.unmount())
  }
})
