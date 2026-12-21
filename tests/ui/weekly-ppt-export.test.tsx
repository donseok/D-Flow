// @vitest-environment jsdom
import { act } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { render } from '../shell/_dom'
import { WeeklyPptExport } from '@/components/weekly/WeeklyPptExport'

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }))
vi.mock('@/components/ui/Toast', () => ({ useToast: () => ({ toast }) }))
vi.mock('@/components/providers/LocaleProvider', async () => (await import('../helpers/locale-mock')).movedKoLocale())
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks() })

it('선택한 주는 저장 후 week를 보내고 이번 주 저장본은 편집 상태와 관계없이 요청한다', async () => {
  const save = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  const fetch = vi.fn().mockRejectedValue(new Error('offline'))
  vi.stubGlobal('fetch', fetch)
  const draw = (disabled: boolean) => <WeeklyPptExport projectId="p1" weekStart="2026-12-14" disabled={disabled} onBeforeExport={save} />
  const { container, rerender } = render(draw(false))
  const choose = async (selected: boolean) => {
    act(() => container.querySelector('button')!.click())
    const buttons = document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button.btn')
    expect(buttons).toHaveLength(2)
    if (!selected) expect(buttons[0].disabled).toBe(true)
    await act(async () => buttons[selected ? 0 : 1].click())
  }
  await choose(true)
  expect(fetch).not.toHaveBeenCalled()
  await choose(true)
  expect(fetch).toHaveBeenCalledWith('/api/report?projectId=p1&format=pptx&week=2026-12-14')
  rerender(draw(true))
  await choose(false)
  expect(fetch).toHaveBeenLastCalledWith('/api/report?projectId=p1&format=pptx')
  expect(save).toHaveBeenCalledTimes(2)
  expect(toast).toHaveBeenCalledTimes(2)
})
