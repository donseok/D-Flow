// @vitest-environment jsdom
// 사용자가 사이드바를 직접 접고 펴면 "고른 값"(dflow-sidebar-chosen)과 지금 상태(dflow-sidebar)를 함께 적고 서버에 저장한다.
// 서버 값을 화면에 적용하는 길(dispatchSidebarToggle)은 지금 상태만 적는다 — PrefsSync 의 백필은 고른 값만 본다(2026-12-17).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
const mocks = vi.hoisted(() => ({ queueUiPref: vi.fn() }))
vi.mock('@/lib/prefs/debouncedSave', () => ({ queueUiPref: mocks.queueUiPref }))

import { dispatchSidebarToggle, SIDEBAR_CHOSEN_KEY, SIDEBAR_STORAGE_KEY, useSidebarCollapsed } from '@/components/app/sidebarState'

let container: HTMLDivElement
let root: Root
let set: ((v: boolean) => void) | null = null
function Probe() { const [, s] = useSidebarCollapsed(null); set = s; return null }
beforeEach(() => { localStorage.clear(); mocks.queueUiPref.mockClear(); container = document.createElement('div'); document.body.append(container); root = createRoot(container) })
afterEach(() => { act(() => root.unmount()); container.remove() })

describe('사이드바 고른 값', () => {
  it('사용자 조작은 고른 값·지금 상태를 적고 서버에 저장한다', async () => {
    await act(async () => root.render(<Probe />))
    act(() => set!(false))
    expect(localStorage.getItem(SIDEBAR_CHOSEN_KEY)).toBe('0')
    expect(localStorage.getItem(SIDEBAR_STORAGE_KEY)).toBe('0')
    expect(mocks.queueUiPref).toHaveBeenCalledWith({ sidebarCollapsed: false })
  })
  it('적용(dispatchSidebarToggle)은 지금 상태만 적는다', () => {
    dispatchSidebarToggle(true)
    expect(localStorage.getItem(SIDEBAR_STORAGE_KEY)).toBe('1')
    expect(localStorage.getItem(SIDEBAR_CHOSEN_KEY)).toBeNull()
  })
})
