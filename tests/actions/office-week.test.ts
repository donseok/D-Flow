import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getOfficeWeek } from '@/app/actions/agentSeatmap'
import { weekTasks, type WeekReportRow } from '@/lib/domain/officeWeek'

const db = vi.hoisted(() => ({ from: vi.fn(), member: vi.fn() }))
vi.mock('@/lib/authz', () => ({ requireProjectMember: db.member }))
vi.mock('@/lib/supabase/server', () => ({ createServerClient: async () => ({ from: db.from }) }))
vi.mock('@/lib/settings/projectConfig', () => ({ getProjectConfig: async () => ({
  calendar: { timezone: 'Asia/Seoul', weekStart: [{ day: 'monday', from: null }] },
}) }))
vi.mock('@/lib/agent/assignee', () => ({ myMemberIds: async () => ['m'] }))

const query = {
  eq: vi.fn().mockReturnThis(), neq: vi.fn().mockReturnThis(), select: vi.fn().mockReturnThis(),
  order: vi.fn().mockReturnThis(), gte: vi.fn().mockReturnThis(), lt: vi.fn().mockReturnThis(), limit: vi.fn(),
}
const project = '11111111-1111-4111-8111-111111111111'
const row = (id: string, over: Partial<WeekReportRow> = {}): WeekReportRow => ({
  kind: 'completion', percent: 100, summary: id, review_action: 'approve',
  agent_work_orders: { status: 'approved', claimed_by_user_id: 'u', wbs_items: { id, code: id, name: id, assignee_member_id: null } },
  ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  db.member.mockResolvedValue({ ok: true, actor: { userId: 'u' } })
  db.from.mockReturnValue(query)
})

describe('에이전트 주간보고', () => {
  it('프로젝트 달력의 시작 시각은 포함하고 다음 주 시작은 제외한다', async () => {
    const other = row('other')
    other.agent_work_orders.claimed_by_user_id = 'user2'
    const mine = row('mine')
    mine.agent_work_orders.claimed_by_user_id = 'user2'
    mine.agent_work_orders.wbs_items.assignee_member_id = 'm'
    query.limit.mockResolvedValue({ data: [other, mine, row('self')] })
    const week = await getOfficeWeek(project, '2026-12-16', 'mine')
    expect(week).toMatchObject({ ok: true, start: '2026-12-14', end: '2026-12-20', truncated: false })
    expect(week.ok && week.tasks.map(t => t.itemId)).toEqual(['mine', 'self'])
    expect(query.eq).toHaveBeenCalledWith('agent_work_orders.project_id', project)
    expect(query.eq).toHaveBeenCalledWith('agent_work_orders.wbs_items.project_id', project)
    expect(query.gte).toHaveBeenCalledWith('created_at', '2026-12-13T15:00:00.000Z')
    expect(query.lt).toHaveBeenCalledWith('created_at', '2026-12-20T15:00:00.000Z')
  })
  it('진행과 완료 제출, 재작업, 승인 완료를 구분하고 한 작업당 마지막 보고 한 건을 쓴다', () => {
    const rows = [row('1', { kind: 'progress', percent: 40 }), row('1'), row('2', { review_action: null }),
      row('3', { review_action: 'reject' }), row('4'), row('5')]
    rows[5].agent_work_orders.status = 'cancelled'
    expect(weekTasks(rows).map(t => t.result)).toEqual(['progress', 'submitted', 'rework', 'approved'])
  })
  it('500건을 넘기면 일부 결과임을 알리고 비정상 날짜와 권한 거절은 조회하지 않는다', async () => {
    query.limit.mockResolvedValue({ data: Array(501).fill(row('1')) })
    expect(await getOfficeWeek(project, '2026-12-16', 'all')).toMatchObject({ truncated: true })
    db.member.mockResolvedValueOnce({ ok: false, error: 'denied' })
    expect((await getOfficeWeek(project, '2026-12-16', 'all')).ok).toBe(false)
    expect((await getOfficeWeek(project, '2026-02-30', 'all')).ok).toBe(false)
    expect(db.from).toHaveBeenCalledTimes(1)
  })
})
