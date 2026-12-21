// @vitest-environment jsdom
// 「플랫폼 운영」 묶음 접기(2026-12-21 메뉴 정리) — 플랫폼 관리자에게만 보이는 네 항목을 머리 단추 뒤에 접어 둔다.
// 표시 전환은 D17 대로다: 명시 펼침은 hidden 속성, 선호 없음은 정적 래퍼(1280 미만 아이콘 레일에는 머리 단추가 없어 항목을 그대로 둔다).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render } from './_dom'
vi.mock('@/components/providers/LocaleProvider', async () => (await import('../helpers/locale-mock')).movedKoLocale())
import { NavList } from '@/components/app/NavList'
import type { NavGroup } from '@/lib/nav/registry'

const groups: NavGroup[] = [
  { group: 'ws.main', items: [{ id: 'ws.home', href: '/w/acme', label: '홈', icon: 'LayoutGrid' }] },
  { group: 'ws.platform', items: [
    { id: 'ws.workspaces', href: '/admin/workspaces', label: '워크스페이스 관리', icon: 'LayoutDashboard' },
    { id: 'ws.llm', href: '/admin/llm-config', label: 'LLM 설정', icon: 'Cpu' },
  ] },
]
vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })))
afterEach(() => { document.body.innerHTML = '' })
const head = () => document.querySelector<HTMLButtonElement>('button[aria-controls]')
const item = (id: string) => document.querySelector(`[data-nav-item="${id}"]`)

describe('NavList — 플랫폼 운영 묶음 접기', () => {
  it('명시 펼침 — 처음에는 접혀 있고 머리 단추로 펼친다(다른 묶음은 그대로, 항목은 DOM 에 남는다)', () => {
    render(<NavList groups={groups} activeId="ws.home" collapsed={false} />)
    const box = () => document.getElementById(head()!.getAttribute('aria-controls')!)!
    expect(item('ws.home')!.closest('[hidden]')).toBeNull()
    expect(box().hidden).toBe(true)
    expect(box().contains(item('ws.workspaces'))).toBe(true)
    expect(head()!.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(head()!)
    expect(head()!.getAttribute('aria-expanded')).toBe('true')
    expect(box().hidden).toBe(false); expect(box().contains(item('ws.llm'))).toBe(true)
    fireEvent.click(head()!)
    expect(box().hidden).toBe(true)
  })
  it('지금 화면이 그 묶음 안이면 접지 않는다 — 머리는 단추가 아니고 항목이 보인다', () => {
    render(<NavList groups={groups} activeId="ws.llm" collapsed={false} />)
    expect(head()).toBeNull()
    expect(item('ws.llm')!.getAttribute('aria-current')).toBe('page')
    expect(item('ws.workspaces')).not.toBeNull()
  })
  it('아이콘 레일(명시 접힘)에는 머리가 없어 항목을 그대로 둔다', () => {
    render(<NavList groups={groups} activeId="ws.home" collapsed />)
    expect(head()).toBeNull()
    expect(item('ws.workspaces')).not.toBeNull()
  })
  it('선호 없음 — 항목은 그리되 1280 이상에서만 숨기는 정적 래퍼에 넣고, 펼치면 래퍼의 숨김이 빠진다', () => {
    render(<NavList groups={groups} activeId="ws.home" collapsed={null} />)
    const box = () => document.getElementById(head()!.getAttribute('aria-controls')!)!
    expect(item('ws.workspaces')).not.toBeNull()
    expect(box().className).toBe('space-y-0.5 xl:hidden')
    expect(head()!.className).toContain('hidden xl:block')
    fireEvent.click(head()!)
    expect(box().className).toBe('space-y-0.5')
  })
})
