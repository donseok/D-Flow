// @vitest-environment jsdom
// PrefsSync 배선 — 제품이 라이트 전용이 된 뒤(2026-10-10) 옛 테마 선호가 어디에 남아 있어도(서버 행·localStorage·쿠키·OS 설정)
// 화면을 어둡게 만들거나 서버로 되돌아가지 않는지를 실제 마운트로 본다. computePrefsSync 단위 테스트는 이 배선을 보지 못한다.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
const mocks = vi.hoisted(() => ({ queueUiPref: vi.fn() }))
vi.mock('@/lib/prefs/debouncedSave', () => ({ queueUiPref: mocks.queueUiPref }))

import { PrefsSync } from '@/components/app/PrefsSync'
import type { UiPrefs } from '@/lib/domain/types'

let container: HTMLDivElement
let root: Root
beforeEach(() => {
  localStorage.clear(); document.cookie = 'dflow-theme=; max-age=0; path=/'; document.documentElement.className = ''
  mocks.queueUiPref.mockClear()
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container)
})
afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals() })
const mount = async (server: UiPrefs) => { await act(async () => root.render(<PrefsSync server={server} />)) }
const sentKeys = () => mocks.queueUiPref.mock.calls.flatMap(([p]) => Object.keys(p ?? {}))

describe('PrefsSync 마운트 — 옛 테마 선호는 읽지도 쓰지도 않는다', () => {
  it('서버 행에 theme: dark 가 남아 있어도 <html> 에 dark 를 달지 않고 서버로 theme 을 보내지 않는다', async () => {
    await mount({ theme: 'dark' } as unknown as UiPrefs)
    expect(document.documentElement.classList.contains('dark')).toBe(false)
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false)
    expect(sentKeys()).not.toContain('theme')
  })
  it('옛 탭이 남긴 localStorage·쿠키의 dark 와 OS 다크가 겹쳐도 같다', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('dark'), media: q, addEventListener() {}, removeEventListener() {} }))
    localStorage.setItem('dflow-theme', 'dark'); document.cookie = 'dflow-theme=dark; path=/'
    await mount({})
    expect(document.documentElement.classList.contains('dark')).toBe(false)
    expect(sentKeys()).not.toContain('theme')
  })
  it('사이드바 접힘은 로컬에서 고른 값만 백필한다(남은 동기화 키)', async () => {
    localStorage.setItem('dflow-sidebar-chosen', '1')
    await mount({})
    expect(mocks.queueUiPref).toHaveBeenCalledWith({ sidebarCollapsed: true })
  })
  // 2026-12-17: 서버 값을 화면에 적용할 때도 'dflow-sidebar'(지금 상태 — 레일 폭 계산용)에 적었다. 그래서 버그로 서버에 저장된 "펼침"을
  // 운영에서 지워도 그 브라우저가 '0' 을 다시 백필했다. 백필은 사용자가 직접 고른 값('dflow-sidebar-chosen')만 한다
  it('서버 값을 적용한 흔적(dflow-sidebar)만 있으면 백필하지 않고, 서버에도 값이 없으면 그 흔적을 지운다', async () => {
    localStorage.setItem('dflow-sidebar', '0')
    await mount({})
    expect(sentKeys()).not.toContain('sidebarCollapsed')
    expect(localStorage.getItem('dflow-sidebar')).toBeNull()
  })
  it('서버 값이 이 브라우저의 고른 값과 다르면 고른 값을 지운다 — 다른 기기에서 바꾼 뒤 서버 값이 지워져도 옛 선택을 백필하지 않게(서버가 이긴다)', async () => {
    localStorage.setItem('dflow-sidebar-chosen', '1'); localStorage.setItem('dflow-sidebar', '1')
    await mount({ sidebarCollapsed: false } as UiPrefs)
    expect(localStorage.getItem('dflow-sidebar-chosen')).toBeNull()
    expect(localStorage.getItem('dflow-sidebar')).toBe('0')
  })
  it('서버 값을 적용하면 지금 상태만 적고 "고른 값"으로 적지 않는다', async () => {
    await mount({ sidebarCollapsed: false } as UiPrefs)
    expect(localStorage.getItem('dflow-sidebar')).toBe('0')
    expect(localStorage.getItem('dflow-sidebar-chosen')).toBeNull()
    expect(sentKeys()).not.toContain('sidebarCollapsed')
  })
  it('고른 적이 없으면 백필하지 않는다 — 1280 아래로 줄이면 접히는 자동 상태가 남는다', async () => {
    await mount({})
    expect(sentKeys()).not.toContain('sidebarCollapsed')
  })
})
