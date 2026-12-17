// @vitest-environment jsdom
import { act } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from './_dom'
const h = vi.hoisted(() => ({ push: vi.fn(), toast: vi.fn(), pathname: '/p/p1/issues', search: 'view=board&q=x' }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: h.push }), usePathname: () => h.pathname, useSearchParams: () => new URLSearchParams(h.search) }))
vi.mock('@/components/providers/LocaleProvider', async () => (await import('../helpers/locale-mock')).movedKoLocale({ also: ['pages.accounts.projectsFailed', 'nav.project'] }))
vi.mock('@/components/ui/Toast', () => ({ useToast: () => ({ toast: h.toast }) }))
import { ProjectCrumbSwitcher, ProjectSwitcher } from '@/components/app/ProjectSwitcher'

const P = (id: string, name: string, status = 'active') => ({ id, name, status: status as 'active', isAdmin: false })
const projects = [P('p1', 'Apollo'), P('p2', 'Borealis'), P('p3', 'Cygnus', 'done')]
const fetchMock = () => global.fetch as unknown as ReturnType<typeof vi.fn>
beforeEach(() => { vi.clearAllMocks(); global.fetch = vi.fn() as never })

describe('ProjectSwitcher(★6, D41)', () => {
  it('combobox·listbox ARIA, 구획 즐겨찾기 → 전체(최근 방문 묶음은 없다), 입력으로 거른다', () => {
    render(<ProjectSwitcher currentProjectId="p1" projects={projects} favoriteIds={['p3']} />)
    const input = screen.getByRole('combobox') as HTMLInputElement
    fireEvent.focus(input); fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(input.getAttribute('aria-expanded')).toBe('true')
    expect(input.getAttribute('aria-controls')).toBe(screen.getByRole('listbox').id)
    const groups = screen.getAllByRole('group').map((g) => g.getAttribute('aria-label'))
    expect(groups).toEqual(['즐겨찾기', '전체'])
    fireEvent.change(input, { target: { value: 'bor' } })
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([expect.stringContaining('Borealis')])   // 최근 방문에 한 번 더 나오지 않는다
  })
  it('[추가 B] 항목에는 이름만 — 상태(준비·진행·완료·지연)를 보이지 않는다(셸 목록은 날짜만으로 판정해 프로젝트 목록·홈과 어긋났다)', () => {
    render(<ProjectSwitcher currentProjectId="p1" projects={[P('p1', 'Aurora', 'ready'), P('p2', 'Borealis', 'overdue')]} favoriteIds={[]} />)
    fireEvent.focus(screen.getByRole('combobox'))
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Aurora', 'Borealis'])
  })
  it('목록에 없는 즐겨찾기·최근 id 는 그리지 않는다(다른 워크스페이스·숨김 — W14)', () => {
    render(<ProjectSwitcher currentProjectId="p1" projects={projects} favoriteIds={['gone']} />)
    const input = screen.getByRole('combobox')
    fireEvent.focus(input)
    expect(screen.getAllByRole('group').map((g) => g.getAttribute('aria-label'))).toEqual(['전체'])
  })
  it('목록 조회 실패(projectsFailed)면 "일치하는 프로젝트가 없습니다" 대신 실패 문구(U2b-2 권한 리뷰 Y3)', () => {
    render(<ProjectSwitcher currentProjectId="p1" projects={[]} favoriteIds={['p1']} projectsFailed />)
    fireEvent.focus(screen.getByRole('combobox'))
    const box = screen.getByRole('listbox').textContent ?? ''
    expect(box).toContain('프로젝트 목록을 불러오지 못했습니다'); expect(box).not.toContain('일치하는 프로젝트가 없습니다')
  })
  it('스쳐 간 항목은 건너뛰고, 가리킨 항목의 전환 요청을 클릭에서 재사용한다', async () => {
    vi.useFakeTimers()
    try {
      fetchMock().mockResolvedValue({ ok: true, json: async () => ({ href: '/p/p2/issues', fallbackModule: null }) })
      render(<ProjectSwitcher currentProjectId="p1" projects={projects} favoriteIds={[]} />)
      fireEvent.focus(screen.getByRole('combobox'))
      const [first, second] = screen.getAllByRole('option')
      act(() => first.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })))
      act(() => first.dispatchEvent(new MouseEvent('mouseout', { bubbles: true })))
      await vi.advanceTimersByTimeAsync(200)
      expect(fetchMock()).not.toHaveBeenCalled()
      act(() => second.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })))
      await vi.advanceTimersByTimeAsync(150)
      expect(fetchMock()).toHaveBeenCalledTimes(1)
      expect(h.push).not.toHaveBeenCalled()
      fireEvent.mouseDown(second)
      await vi.advanceTimersByTimeAsync(0)
      expect(h.push).toHaveBeenCalledWith('/p/p2/issues')
      expect(fetchMock()).toHaveBeenCalledTimes(1)
    } finally { vi.useRealTimers() }
  })
  it('Enter — 전환 라우트 → push, 꺼진 모듈이면 토스트', async () => {
    fetchMock().mockResolvedValue({ ok: true, json: async () => ({ href: '/p/p2/dashboard', fallbackModule: 'issues' }) })
    render(<ProjectSwitcher currentProjectId="p1" projects={projects} favoriteIds={[]} />)
    const input = screen.getByRole('combobox') as HTMLInputElement
    fireEvent.focus(input); fireEvent.change(input, { target: { value: 'Bor' } }); fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(h.push).toHaveBeenCalledWith('/p/p2/dashboard'))
    expect(fetchMock().mock.calls[0][0]).toBe('/api/nav/switch-target?project=p2&path=%2Fp%2Fp1%2Fissues&query=%3Fview%3Dboard%26q%3Dx')
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: '이 프로젝트에서는 이슈를 사용하지 않아 개요를 열었습니다.' }))
  })
  it('같은 모듈이 켜져 있으면 토스트 없이 이동', async () => {
    fetchMock().mockResolvedValue({ ok: true, json: async () => ({ href: '/p/p2/issues?view=board', fallbackModule: null }) })
    render(<ProjectSwitcher currentProjectId="p1" projects={projects} favoriteIds={[]} />)
    const input = screen.getByRole('combobox') as HTMLInputElement
    fireEvent.focus(input); fireEvent.change(input, { target: { value: 'Bor' } }); fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(h.push).toHaveBeenCalledWith('/p/p2/issues?view=board'))
    expect(h.toast).not.toHaveBeenCalled()
  })
  it('라우트 실패·degraded — 개요로 가고 사유 토스트(위장 금지)', async () => {
    fetchMock().mockResolvedValue({ ok: false, status: 500, json: async () => ({}) })
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    render(<ProjectSwitcher currentProjectId="p1" projects={projects} favoriteIds={[]} />)
    const input = screen.getByRole('combobox') as HTMLInputElement
    fireEvent.focus(input); fireEvent.change(input, { target: { value: 'Bor' } }); fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(h.push).toHaveBeenCalledWith('/p/p2/dashboard'))
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: '설정을 불러오지 못해 개요를 열었습니다' }))
    expect(err).toHaveBeenCalled()
    err.mockRestore()
  })
  it('degraded 응답 — 개요로 가고 같은 사유 토스트', async () => {
    fetchMock().mockResolvedValue({ ok: true, json: async () => ({ href: '/p/p2/dashboard', fallbackModule: null, degraded: true }) })
    render(<ProjectSwitcher currentProjectId="p1" projects={projects} favoriteIds={[]} />)
    const input = screen.getByRole('combobox') as HTMLInputElement
    fireEvent.focus(input); fireEvent.change(input, { target: { value: 'Bor' } }); fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(h.push).toHaveBeenCalledWith('/p/p2/dashboard'))
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: '설정을 불러오지 못해 개요를 열었습니다' }))
  })
  it('Esc 는 목록을 닫는다, Home·End 는 처음·끝', () => {
    render(<ProjectSwitcher currentProjectId="p1" projects={projects} favoriteIds={[]} />)
    const input = screen.getByRole('combobox')
    fireEvent.focus(input); fireEvent.keyDown(input, { key: 'ArrowDown' }); fireEvent.keyDown(input, { key: 'End' })
    const last = screen.getAllByRole('option').at(-1)!
    expect(input.getAttribute('aria-activedescendant')).toBe(last.id)
    fireEvent.keyDown(input, { key: 'Home' })
    expect(input.getAttribute('aria-activedescendant')).toBe(screen.getAllByRole('option')[0].id)
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(input.getAttribute('aria-expanded')).toBe('false')
  })
  it('Z8 — 전환 라우트 404(숨김·워크스페이스 밖)면 이동하지 않고 "이 프로젝트를 열 수 없습니다", 401 이면 로그인으로', async () => {
    fetchMock().mockResolvedValue({ ok: false, status: 404, json: async () => ({}) })
    render(<ProjectSwitcher currentProjectId="p1" projects={projects} favoriteIds={[]} />)
    const input = screen.getByRole('combobox') as HTMLInputElement
    fireEvent.focus(input); fireEvent.change(input, { target: { value: 'Bor' } }); fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: '이 프로젝트를 열 수 없습니다' })))
    expect(h.push).not.toHaveBeenCalled()
    fetchMock().mockResolvedValue({ ok: false, status: 401, json: async () => ({}) })
    fireEvent.focus(input); fireEvent.change(input, { target: { value: 'Bo' } }); fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(h.push).toHaveBeenCalledWith('/login'))
  })
  it('Z11 — 닫힌 상태의 Enter 는 목록을 열기만 한다(보이지 않는 첫 후보로 전환하지 않는다)', () => {
    render(<ProjectSwitcher currentProjectId="p1" projects={projects} favoriteIds={['p3']} />)
    const input = screen.getByRole('combobox') as HTMLInputElement
    fireEvent.focus(input); fireEvent.keyDown(input, { key: 'Escape' })
    expect(input.getAttribute('aria-expanded')).toBe('false')
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(fetchMock()).not.toHaveBeenCalled(); expect(input.getAttribute('aria-expanded')).toBe('true')
  })
})

// AA1 — 1024~1279(레일 64px)·명시 접힘에서도 프로젝트 전환기에 닿게 브레드크럼의 프로젝트 칸에 둔다(워크스페이스 전환기와 같은 꼴)
describe('ProjectCrumbSwitcher(AA1)', () => {
  it('트리거는 현재 프로젝트 이름 + aria-haspopup·aria-expanded, 누르면 전환 대화상자 안 콤보박스에 초점', () => {
    render(<ProjectCrumbSwitcher currentName="Apollo" currentProjectId="p1" projects={projects} favoriteIds={[]} />)
    const trigger = document.querySelector('[data-project-switcher="crumb"]') as HTMLButtonElement
    expect(trigger.textContent).toContain('Apollo'); expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(trigger.getAttribute('aria-haspopup')).toBe('dialog')
    fireEvent.click(trigger)
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    const dialog = screen.getByRole('dialog')
    expect(dialog.getAttribute('aria-label')).toBe('프로젝트 전환')
    expect(document.activeElement).toBe(screen.getByRole('combobox'))
  })
  it('고르면 전환 라우트로 이동하고 대화상자를 닫는다, Esc 는 닫고 트리거로 초점', async () => {
    fetchMock().mockResolvedValue({ ok: true, json: async () => ({ href: '/p/p2/issues', fallbackModule: null }) })
    render(<ProjectCrumbSwitcher currentName="Apollo" currentProjectId="p1" projects={projects} favoriteIds={[]} />)
    const trigger = document.querySelector('[data-project-switcher="crumb"]') as HTMLButtonElement
    fireEvent.click(trigger)
    const input = screen.getByRole('combobox') as HTMLInputElement
    fireEvent.change(input, { target: { value: 'bor' } }); fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(h.push).toHaveBeenCalledWith('/p/p2/issues'))
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(trigger)
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull(); expect(document.activeElement).toBe(trigger)
  })
})
