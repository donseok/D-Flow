// 프로젝트 화면 위 '새 공지' 알림 줄의 읽기 액션 — 배지(getUnreadAnnouncementCount)와 같은 관문·워터마크·게시중 조건을 같은 조회로 쓰고,
// 가장 최근 안읽음 1건 + 안읽음 수를 돌려준다. 실패는 { ok:false } + 로그(없다고 주장하지 않는다), 세션 없음·모듈 꺼짐은 빈 값(정상).
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  getSession: vi.fn(), requireModule: vi.fn(), getProjectConfig: vi.fn(), seen: vi.fn(), rows: vi.fn(),
  calls: [] as Array<[string, unknown[]]>,
}))
vi.mock('@/lib/auth', () => ({ getSession: m.getSession }))
vi.mock('@/lib/modules/gate', () => ({ requireModule: m.requireModule }))
vi.mock('@/lib/settings/projectConfig', async (orig) => ({ ...(await orig<Record<string, unknown>>()), getProjectConfig: m.getProjectConfig }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({
  createServerClient: async () => ({
    from: (table: string) => {
      if (table === 'announcement_seen') {
        const b = { select: () => b, eq: () => b, maybeSingle: () => m.seen() }
        return b
      }
      const q: Record<string, unknown> = {}
      for (const k of ['select', 'eq', 'or', 'gt', 'order', 'limit']) q[k] = (...args: unknown[]) => { m.calls.push([k, args]); return q }
      ;(q as { then: (r: (v: unknown) => void) => void }).then = (r) => r(m.rows())
      return q
    },
  }),
}))

import { getUnreadAnnouncementPreview } from '@/app/actions/announcements'
import { makeProjectConfig } from '../helpers/projectConfigFixture'

const ROW = { id: 'a2', title: '정기 점검 안내', category: 'important', is_pinned: true, created_at: '2026-12-20T01:02:03.123456+00:00', publish_from: '2026-12-20' }

beforeEach(() => {
  vi.clearAllMocks()
  m.calls.length = 0
  m.getSession.mockResolvedValue({ id: 'u1' })
  m.requireModule.mockResolvedValue({ ok: true })
  m.getProjectConfig.mockResolvedValue(makeProjectConfig({ 'calendar.timezone': 'Asia/Seoul' }))
  m.seen.mockResolvedValue({ data: { last_seen_at: '2026-12-19T00:00:00+00:00' }, error: null })
  m.rows.mockReturnValue({ data: [ROW], count: 3, error: null })
})

describe('getUnreadAnnouncementPreview', () => {
  it('가장 최근 안읽음 1건과 안읽음 수를 돌려준다(카멜 표기)', async () => {
    expect(await getUnreadAnnouncementPreview('p1')).toEqual({
      ok: true, count: 3,
      newest: { id: 'a2', title: '정기 점검 안내', category: 'important', isPinned: true, createdAt: ROW.created_at, publishFrom: '2026-12-20' },
    })
  })
  it('배지와 같은 조건 — 프로젝트·게시중 두 경계·워터마크 이후, 최신순 1건·정확한 수', async () => {
    await getUnreadAnnouncementPreview('p1')
    const by = (k: string) => m.calls.filter(([n]) => n === k).map(([, a]) => a)
    expect(by('eq')).toContainEqual(['project_id', 'p1'])
    expect(by('or').map((a) => String(a[0]))).toEqual([
      expect.stringMatching(/^publish_from\.is\.null,publish_from\.lte\.\d{4}-\d{2}-\d{2}$/),
      expect.stringMatching(/^publish_to\.is\.null,publish_to\.gte\.\d{4}-\d{2}-\d{2}$/),
    ])
    expect(by('gt')).toContainEqual(['created_at', '2026-12-19T00:00:00+00:00'])
    expect(by('order')).toContainEqual(['created_at', { ascending: false }])
    expect(by('limit')).toContainEqual([1])
    expect(by('select')[0][1]).toEqual({ count: 'exact' })
  })
  it('워터마크가 없으면 전부 안읽음 — created_at 하한을 걸지 않는다', async () => {
    m.seen.mockResolvedValue({ data: null, error: null })
    await getUnreadAnnouncementPreview('p1')
    expect(m.calls.some(([n]) => n === 'gt')).toBe(false)
  })
  it('안읽음이 없으면 newest null·count 0', async () => {
    m.rows.mockReturnValue({ data: [], count: 0, error: null })
    expect(await getUnreadAnnouncementPreview('p1')).toEqual({ ok: true, newest: null, count: 0 })
  })
  it('세션 없음·모듈 꺼짐은 빈 값(정상 — 볼 공지가 없다), 조회하지 않는다', async () => {
    m.getSession.mockResolvedValueOnce(null)
    expect(await getUnreadAnnouncementPreview('p1')).toEqual({ ok: true, newest: null, count: 0 })
    m.requireModule.mockResolvedValueOnce({ ok: false, error: 'ERR_MODULE_DISABLED' })
    expect(await getUnreadAnnouncementPreview('p1')).toEqual({ ok: true, newest: null, count: 0 })
    expect(m.seen).not.toHaveBeenCalled()
    expect(m.calls).toHaveLength(0)
  })
  it('워터마크 조회 실패는 { ok:false } + 로그', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    m.seen.mockResolvedValue({ data: null, error: { message: 'seen boom' } })
    expect(await getUnreadAnnouncementPreview('p1')).toEqual({ ok: false })
    expect(err).toHaveBeenCalledWith(expect.stringContaining('워터마크'), expect.objectContaining({ projectId: 'p1' }))
    err.mockRestore()
  })
  it('공지 조회 실패는 { ok:false } + 로그', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    m.rows.mockReturnValue({ data: null, count: null, error: { message: 'relation boom' } })
    expect(await getUnreadAnnouncementPreview('p1')).toEqual({ ok: false })
    expect(err).toHaveBeenCalledWith(expect.stringContaining('알림 줄'), expect.objectContaining({ cause: 'relation boom' }))
    err.mockRestore()
  })
  it('달력 손상은 { ok:false }(오늘을 모르면 게시중을 판정하지 못한다)', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    m.getProjectConfig.mockResolvedValue(makeProjectConfig({ 'calendar.timezone': 'Asia/Seol' }))
    expect(await getUnreadAnnouncementPreview('p1')).toEqual({ ok: false })
    err.mockRestore()
  })
})
