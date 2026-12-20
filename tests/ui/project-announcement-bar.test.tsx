// @vitest-environment jsdom
// 프로젝트 화면 위 '새 공지' 알림 줄 — 안읽음(배지와 같은 정의)이 있을 때만 한 줄로 알리고, 「보기」는 공지 화면의 그 공지(?focus=)로,
// 「확인」은 가장 최근 안읽음의 created_at 까지 읽음 처리하고 줄을 내린다. 공지 화면·모듈 꺼짐·조회 실패에는 그리지 않는다.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, fireEvent, waitFor } from '../shell/_dom'

const h = vi.hoisted(() => ({
  pathname: '/p/p1/dashboard',
  badge: 2 as number | null,
  refresh: vi.fn(),
  preview: vi.fn(),
  seen: vi.fn(),
}))
vi.mock('next/navigation', () => ({ usePathname: () => h.pathname }))
vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }))
vi.mock('@/components/providers/LocaleProvider', async () => (await import('../helpers/locale-mock')).koLocale())
vi.mock('@/components/app/ShellStateProvider', () => ({
  useShellBadges: () => ({ myWorkReview: null, projectApprovals: null, projectUnreadAnnouncements: h.badge }),
  useShellState: () => ({ refresh: h.refresh }),
}))
vi.mock('@/app/actions/announcements', () => ({ getUnreadAnnouncementPreview: h.preview, markAnnouncementsSeen: h.seen }))

import { ProjectAnnouncementBar } from '@/components/announcements/ProjectAnnouncementBar'

const NEWEST = { id: 'a2', title: '12월 정기 점검 안내', category: 'important' as const, isPinned: true, createdAt: '2026-12-20T01:02:03.123456+00:00', publishFrom: '2026-12-20' }
const bar = () => document.querySelector<HTMLElement>('[data-announcement-bar]')
const button = (name: string) => [...document.querySelectorAll<HTMLElement>('button, a')].find((e) => e.textContent?.trim() === name)
const flush = () => waitFor(() => {})
const mount = (props: { projectId?: string; enabled?: boolean } = {}) =>
  render(<ProjectAnnouncementBar projectId={props.projectId ?? 'p1'} enabled={props.enabled ?? true} />)

beforeEach(() => {
  vi.clearAllMocks()
  h.pathname = '/p/p1/dashboard'
  h.badge = 2
  h.preview.mockResolvedValue({ ok: true, newest: NEWEST, count: 3 })
  h.seen.mockResolvedValue({ ok: true })
})

describe('ProjectAnnouncementBar', () => {
  it('안읽음이 있으면 최신 1건의 분류·고정·제목·게시일과 「외 N건」을 한 줄로 보인다', async () => {
    mount()
    await waitFor(() => expect(bar()).not.toBeNull())
    expect(h.preview).toHaveBeenCalledWith('p1')
    const text = bar()!.textContent ?? ''
    expect(text).toContain('새 공지')
    expect(text).toContain('중요')
    expect(text).toContain('12월 정기 점검 안내')
    expect(text).toContain('2026-12-20')
    expect(text).toContain('외 2건')
    expect(bar()!.querySelector('[data-announcement-pin]')).not.toBeNull()
  })

  it('1건뿐이면 「외 N건」이 없고, 고정이 아니면 핀도 없다', async () => {
    h.preview.mockResolvedValue({ ok: true, newest: { ...NEWEST, isPinned: false }, count: 1 })
    mount()
    await waitFor(() => expect(bar()).not.toBeNull())
    expect(bar()!.textContent).not.toMatch(/외 \d+건/)
    expect(bar()!.querySelector('[data-announcement-pin]')).toBeNull()
  })

  it('「보기」는 공지 화면의 그 공지를 여는 딥링크(?focus=)다', async () => {
    mount()
    await waitFor(() => expect(bar()).not.toBeNull())
    expect(button('보기')!.getAttribute('href')).toBe('/p/p1/announcements?focus=a2')
  })

  it('「확인」은 가장 최근 안읽음의 created_at 으로 읽음 처리하고 줄을 내린 뒤 셸 배지를 새로 읽는다', async () => {
    mount()
    await waitFor(() => expect(bar()).not.toBeNull())
    fireEvent.click(button('확인')!)
    expect(h.seen).toHaveBeenCalledWith('p1', NEWEST.createdAt)
    expect(bar()).toBeNull()
    await waitFor(() => expect(h.refresh).toHaveBeenCalled())
  })

  it('「확인」 저장이 실패하면 줄을 되살린다(읽지 않은 공지를 읽었다고 주장하지 않는다)', async () => {
    h.seen.mockResolvedValue({ ok: false, error: 'boom' })
    mount()
    await waitFor(() => expect(bar()).not.toBeNull())
    fireEvent.click(button('확인')!)
    await waitFor(() => expect(bar()).not.toBeNull())
    expect(h.refresh).not.toHaveBeenCalled()
  })

  it('공지 화면(방문이 곧 읽음 처리)에서는 그리지도, 조회하지도 않는다', async () => {
    h.pathname = '/p/p1/announcements'
    mount()
    await flush()
    expect(bar()).toBeNull()
    expect(h.preview).not.toHaveBeenCalled()
  })

  it('공지 화면을 다녀오면 새로 조회한다 — 그사이 읽음 처리됐으면 줄이 없다', async () => {
    const r = mount()
    await waitFor(() => expect(bar()).not.toBeNull())
    h.pathname = '/p/p1/announcements'
    r.rerender(<ProjectAnnouncementBar projectId="p1" enabled />)
    expect(bar()).toBeNull()
    h.preview.mockResolvedValue({ ok: true, newest: null, count: 0 })
    h.pathname = '/p/p1/wbs'
    r.rerender(<ProjectAnnouncementBar projectId="p1" enabled />)
    await flush()
    expect(h.preview).toHaveBeenCalledTimes(2)
    expect(bar()).toBeNull()
  })

  it('모듈이 꺼진 프로젝트(내비에 공지 없음)는 그리지도, 조회하지도 않는다', async () => {
    mount({ enabled: false })
    await flush()
    expect(bar()).toBeNull()
    expect(h.preview).not.toHaveBeenCalled()
  })

  it('서버가 빈 값(모듈 꺼짐·안읽음 없음)을 주면 그리지 않는다', async () => {
    h.preview.mockResolvedValue({ ok: true, newest: null, count: 0 })
    mount()
    await flush()
    expect(bar()).toBeNull()
  })

  it('조회 실패({ ok:false }·예외)는 그리지 않는다 — 예외는 로그한다', async () => {
    h.preview.mockResolvedValue({ ok: false })
    const r = mount()
    await flush()
    expect(bar()).toBeNull()
    r.unmount()
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    h.preview.mockRejectedValue(new Error('network'))
    mount()
    await waitFor(() => expect(err).toHaveBeenCalled())
    expect(bar()).toBeNull()
    err.mockRestore()
  })

  it('셸 배지 값이 바뀌면 다시 조회하고, 배지가 0 이면 조회 없이 내린다', async () => {
    const r = mount()
    await waitFor(() => expect(bar()).not.toBeNull())
    expect(h.preview).toHaveBeenCalledTimes(1)
    h.badge = 3
    h.preview.mockResolvedValue({ ok: true, newest: { ...NEWEST, id: 'a3', title: '두 번째 공지' }, count: 4 })
    r.rerender(<ProjectAnnouncementBar projectId="p1" enabled />)
    await waitFor(() => expect(bar()?.textContent).toContain('두 번째 공지'))
    expect(h.preview).toHaveBeenCalledTimes(2)
    h.badge = 0
    r.rerender(<ProjectAnnouncementBar projectId="p1" enabled />)
    await flush()
    expect(bar()).toBeNull()
    expect(h.preview).toHaveBeenCalledTimes(2)
  })

  it('프로젝트가 바뀌면 그 프로젝트로 다시 조회한다', async () => {
    const r = mount()
    await waitFor(() => expect(bar()).not.toBeNull())
    h.pathname = '/p/p2/dashboard'
    r.rerender(<ProjectAnnouncementBar projectId="p2" enabled />)
    await flush()
    expect(h.preview).toHaveBeenLastCalledWith('p2')
  })
})
