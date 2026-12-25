// 잡 progress-snapshots — 근무일마다 프로젝트의 진척 기록을 한 줄 남긴다(설계 2026-12-25 §4). 현황판의 "직전 근무일 이후" 비교가 비지 않게 한다.
import { beforeEach, describe, expect, it, vi } from 'vitest'
const m = vi.hoisted(() => ({ createAdminClient: vi.fn(), archived: vi.fn(), config: vi.fn(), record: vi.fn(), projects: { data: [] as unknown[], error: null as null | { message: string } } }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: m.createAdminClient }))
vi.mock('@/lib/workspace/archived', () => ({ archivedWorkspaceIds: m.archived }))
vi.mock('@/lib/settings/projectConfig', () => ({ getProjectConfig: m.config }))
vi.mock('@/lib/calendar/load', () => ({ requireCalendar: (c: { calendar: unknown }) => { if (!c.calendar) throw new Error('달력 손상'); return c.calendar } }))
vi.mock('@/lib/data/snapshots', () => ({ recordProgressSnapshot: m.record }))
import { GET } from '@/app/api/cron/progress-snapshots/route'
import { calSeoulMon } from '../helpers/calendarFixture'

const client = { from: () => { const q: Record<string, unknown> = {}
  for (const k of ['select', 'order']) q[k] = () => q
  q.range = async () => ({ ...m.projects, count: m.projects.data.length })
  return q } }
const run = (auth = 'Bearer s') => GET(new Request('http://localhost/api/cron/progress-snapshots', { headers: { authorization: auth } }))
const FRI = new Date('2026-12-25T14:30:00Z')   // 금 23:30 KST
const SAT = new Date('2026-12-26T14:30:00Z')
const at = async (now: Date) => { vi.useFakeTimers({ now, toFake: ['Date'] }); try { return await run() } finally { vi.useRealTimers() } }

beforeEach(() => {
  vi.clearAllMocks(); vi.stubEnv('CRON_SECRET', 's')
  m.createAdminClient.mockReturnValue(client)
  m.archived.mockResolvedValue(new Set())
  m.config.mockResolvedValue({ calendar: calSeoulMon })
  m.record.mockResolvedValue('saved')
  m.projects = { data: [{ id: 'p1', workspace_id: 'w1' }, { id: 'p2', workspace_id: 'w2' }], error: null }
})

describe('GET /api/cron/progress-snapshots', () => {
  it('시크릿이 다르면 401 — 아무것도 읽지 않는다', async () => {
    expect((await run('Bearer no')).status).toBe(401)
    expect(m.createAdminClient).not.toHaveBeenCalled()
  })
  it('근무일이면 프로젝트마다 남기고 수량만 돌려준다', async () => {
    m.record.mockResolvedValueOnce('saved').mockResolvedValueOnce('empty')
    const res = await at(FRI)
    expect(await res.json()).toEqual({ ok: true, projects: 2, recorded: 1, skipped: 1, failed: 0 })
    // 판정한 시각을 그대로 넘긴다 — 자정을 넘겨 도는 사이 다음 날(주말)로 적히지 않게
    expect(m.record.mock.calls).toEqual([['p1', client, undefined, FRI], ['p2', client, undefined, FRI]])
  })
  it('그 프로젝트의 휴무일에는 남기지 않는다 — 주말 기록이 "SPI 연속 하락"을 끊는다', async () => {
    expect(await (await at(SAT)).json()).toMatchObject({ ok: true, recorded: 0, skipped: 2 })
    expect(m.record).not.toHaveBeenCalled()
  })
  it('보관된 워크스페이스의 프로젝트는 건너뛴다', async () => {
    m.archived.mockResolvedValue(new Set(['w1']))
    expect(await (await at(FRI)).json()).toMatchObject({ projects: 1, recorded: 1 })
    expect(m.record.mock.calls.map((c) => c[0])).toEqual(['p2'])
  })
  it('보관 목록이나 프로젝트 목록을 못 읽으면 아무것도 남기지 않고 500', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    m.archived.mockRejectedValueOnce(new Error('x'))
    expect((await at(FRI)).status).toBe(500)
    m.projects = { data: [], error: { message: 'y' } }
    expect((await at(FRI)).status).toBe(500)
    expect(m.record).not.toHaveBeenCalled()
    log.mockRestore()
  })
  it('한 프로젝트의 실패가 나머지를 막지 않고, 실패는 500 으로 알린다', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    m.config.mockResolvedValueOnce({ calendar: null })
    const res = await at(FRI)
    expect(res.status).toBe(500)
    expect(await res.json()).toMatchObject({ recorded: 1, failed: 1 })
    m.record.mockResolvedValue('failed')
    expect((await at(FRI)).status).toBe(500)
    log.mockRestore()
  })
})
