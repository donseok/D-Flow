// @vitest-environment jsdom
// 프로젝트 화면 위 '새 공지' 알림 줄 — 셸 상태(공지 안읽음 수 + 최신 1건)만 읽어 안읽음이 있을 때 한 줄로 알린다(따로 조회하지 않는다).
// 「보기」는 공지 화면의 그 공지(?focus=)로, 「확인」은 최신 안읽음의 created_at 까지 읽음 처리하고 줄을 내리며 초점을 본문으로 옮긴다.
// 공지 화면·모듈 꺼짐·셸 모름(null)에는 그리지 않는다. 개요의 공지 띠는 줄이 보이는 동안 숨는다.
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, fireEvent, waitFor } from '../shell/_dom'

type Newest = { projectId: string; id: string; title: string; category: 'general' | 'important' | 'event'; isPinned: boolean; createdAt: string; publishFrom: string | null }
const h = vi.hoisted(() => ({
  pathname: '/p/p1/dashboard',
  badges: { myWorkReview: null, projectApprovals: null, projectUnreadAnnouncements: 3 as number | null, projectAnnouncementNewest: null as unknown },
  refresh: vi.fn(),
  seen: vi.fn(),
}))
vi.mock('next/navigation', () => ({ usePathname: () => h.pathname }))
vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }))
vi.mock('@/components/providers/LocaleProvider', async () => (await import('../helpers/locale-mock')).koLocale())
vi.mock('@/components/app/ShellStateProvider', () => ({
  useShellBadges: () => h.badges,
  useShellState: () => ({ refresh: h.refresh }),
}))
vi.mock('@/app/actions/announcements', () => ({ markAnnouncementsSeen: h.seen }))

import { ProjectAnnouncementBar, HideWhileAnnouncementBar } from '@/components/announcements/ProjectAnnouncementBar'
import { resetAnnouncementAcks } from '@/components/announcements/announcementBarState'

const NEWEST: Newest = { projectId: 'p1', id: 'a2', title: '12월 정기 점검 안내', category: 'important', isPinned: true, createdAt: '2026-12-20T01:02:03.123456+00:00', publishFrom: '2026-12-20' }
const NEWER: Newest = { ...NEWEST, id: 'a3', title: '두 번째 공지', isPinned: false, createdAt: '2026-12-20T02:00:00.000001+00:00' }
const bar = () => document.querySelector<HTMLElement>('[data-announcement-bar]')
const strip = () => document.querySelector('[data-strip]')
const control = (name: string) => [...document.querySelectorAll<HTMLElement>('button, a')].find((e) => e.textContent?.trim() === name)
const setShell = (count: number | null, newest: Newest | null) => { h.badges = { ...h.badges, projectUnreadAnnouncements: count, projectAnnouncementNewest: newest } }
const ui = (props: { projectId?: string; enabled?: boolean } = {}) => (
  <main id="main-content" tabIndex={-1}>
    <ProjectAnnouncementBar projectId={props.projectId ?? 'p1'} enabled={props.enabled ?? true} />
    <HideWhileAnnouncementBar projectId={props.projectId ?? 'p1'}><div data-strip>대표 공지</div></HideWhileAnnouncementBar>
  </main>
)
const mount = (props?: { projectId?: string; enabled?: boolean }) => render(ui(props))

beforeEach(() => {
  vi.clearAllMocks()
  act(() => resetAnnouncementAcks())
  h.pathname = '/p/p1/dashboard'
  setShell(3, NEWEST)
  h.seen.mockResolvedValue({ ok: true })
})
afterEach(() => { vi.restoreAllMocks() })

describe('ProjectAnnouncementBar — 셸 상태만 읽는다', () => {
  it('안읽음이 있으면 최신 1건의 분류·제목·게시일과 「외 N건」을 한 줄(이름 붙은 구역)로 보이고, 핀은 장식(aria-hidden)이다', () => {
    mount()
    const el = bar()!
    expect(el.tagName).toBe('SECTION')
    expect(el.getAttribute('aria-label')).toBe('새 공지')
    expect(el.getAttribute('role')).toBeNull()
    const text = el.textContent ?? ''
    for (const s of ['중요', '12월 정기 점검 안내', '2026-12-20', '외 2건']) expect(text).toContain(s)
    expect(el.querySelector('[data-announcement-pin]')!.getAttribute('aria-hidden')).toBe('true')
  })

  it('셸이 아직 모르면(null — 첫 조회 전·실패) 그리지 않는다, 안읽음 0 도 그리지 않는다', () => {
    setShell(null, null)
    const r = mount()
    expect(bar()).toBeNull()
    setShell(0, null)
    r.rerender(ui())
    expect(bar()).toBeNull()
  })

  it('1건이면 「외 N건」·핀이 없고, 게시 시작일이 없으면 등록 날짜를 쓴다', () => {
    setShell(1, { ...NEWEST, isPinned: false, publishFrom: null })
    mount()
    expect(bar()!.textContent).not.toMatch(/외 \d+건/)
    expect(bar()!.querySelector('[data-announcement-pin]')).toBeNull()
    expect(bar()!.textContent).toMatch(/2026-12-2[01]/)
  })

  it('「보기」는 공지 화면의 그 공지를 여는 딥링크(?focus=)다', () => {
    mount()
    expect(control('보기')!.getAttribute('href')).toBe('/p/p1/announcements?focus=a2')
  })

  it('「확인」 이름 — 여러 건이면 모두 읽음, 1건이면 읽음(보이는 글자로 시작)', () => {
    const r = mount()
    expect(control('확인')!.getAttribute('aria-label')).toBe('확인 — 새 공지 3건을 모두 읽음으로 표시')
    setShell(1, NEWEST)
    r.rerender(ui())
    expect(control('확인')!.getAttribute('aria-label')).toBe('확인 — 새 공지를 읽음으로 표시')
  })

  it('「확인」은 최신 created_at 으로 읽음 처리하고, 줄을 바로 내리며 초점을 본문으로 옮기고, 셸을 다시 읽는다', async () => {
    mount()
    fireEvent.click(control('확인')!)
    expect(h.seen).toHaveBeenCalledWith('p1', NEWEST.createdAt)
    expect(bar()).toBeNull()
    expect(document.activeElement?.id).toBe('main-content')
    await waitFor(() => expect(h.refresh).toHaveBeenCalledTimes(1))
  })

  it('「확인」 뒤 셸이 아직 옛 값을 실어도 줄은 숨은 채이고, 그보다 새 공지가 실리면 다시 보인다', async () => {
    const r = mount()
    fireEvent.click(control('확인')!)
    await waitFor(() => expect(h.refresh).toHaveBeenCalled())
    r.rerender(ui())
    expect(bar()).toBeNull()
    setShell(1, NEWER)
    r.rerender(ui())
    expect(bar()!.textContent).toContain('두 번째 공지')
  })

  it('「확인」 저장이 실패하면 줄을 되살리고 초점을 「확인」으로 돌려놓으며 로그한다(throw 도 같다)', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    h.seen.mockResolvedValueOnce({ ok: false, error: 'boom' })
    mount()
    fireEvent.click(control('확인')!)
    await waitFor(() => expect(bar()).not.toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(control('확인')))
    expect(err).toHaveBeenCalledWith(expect.stringContaining('확인 저장 실패'), expect.objectContaining({ cause: 'boom' }))
    expect(h.refresh).not.toHaveBeenCalled()
    h.seen.mockRejectedValueOnce(new Error('network'))
    fireEvent.click(control('확인')!)
    await waitFor(() => expect(bar()).not.toBeNull())
    expect(err).toHaveBeenCalledWith(expect.stringContaining('확인 저장 실패'), expect.objectContaining({ cause: 'network' }))
  })

  it('공지 화면(방문이 곧 읽음 처리)에서는 그리지 않고, 다른 화면으로 돌아오면 셸이 따라오기 전에도 같은 공지로는 다시 뜨지 않는다', () => {
    h.pathname = '/p/p1/announcements'
    const r = mount()
    expect(bar()).toBeNull()
    h.pathname = '/p/p1/wbs'
    r.rerender(ui())
    expect(bar()).toBeNull()
    setShell(4, NEWER)
    r.rerender(ui())
    expect(bar()).not.toBeNull()
  })

  it('모듈이 꺼진 프로젝트(내비에 공지 없음)는 그리지 않는다', () => {
    mount({ enabled: false })
    expect(bar()).toBeNull()
  })

  it('읽음 처리는 프로젝트별이다 — 다른 프로젝트의 확인이 이 프로젝트 줄을 가리지 않는다', async () => {
    const r = mount()
    fireEvent.click(control('확인')!)
    await waitFor(() => expect(h.refresh).toHaveBeenCalled())
    h.pathname = '/p/p2/dashboard'
    setShell(2, { ...NEWEST, projectId: 'p2', id: 'b1' })
    r.rerender(ui({ projectId: 'p2' }))
    expect(bar()).not.toBeNull()
  })

  it('프로젝트를 바꾼 직후 셸에 남은 다른 프로젝트의 최신 공지는 그리지 않고, 띠도 숨기지 않으며, 「확인」을 부를 수 없다', () => {
    h.pathname = '/p/p2/dashboard'
    setShell(3, NEWEST)                                   // p1 의 값이 아직 남아 있다
    mount({ projectId: 'p2' })
    expect(bar()).toBeNull()
    expect(strip()).not.toBeNull()
    expect(control('확인')).toBeUndefined()
    expect(h.seen).not.toHaveBeenCalled()
  })
})

describe('개요의 공지 띠 — 공지 줄은 하나만', () => {
  it('알림 줄이 보이는 동안 띠는 숨고, 「확인」하면 새로고침 없이 곧바로 띠가 돌아온다', () => {
    mount()
    expect(bar()).not.toBeNull()
    expect(strip()).toBeNull()
    fireEvent.click(control('확인')!)
    expect(bar()).toBeNull()
    expect(strip()).not.toBeNull()
  })
  it('안읽음이 없거나 셸이 모르면 띠는 그대로 보인다', () => {
    setShell(0, null)
    const r = mount()
    expect(strip()).not.toBeNull()
    setShell(null, null)
    r.rerender(ui())
    expect(strip()).not.toBeNull()
  })
})
