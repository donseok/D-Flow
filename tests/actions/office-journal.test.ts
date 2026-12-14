import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getOfficeJournal } from '@/app/actions/agentSeatmap'

const mock = vi.hoisted(() => ({ member: vi.fn(), from: vi.fn() }))
vi.mock('@/lib/authz', () => ({ requireProjectMember: mock.member }))
vi.mock('@/lib/supabase/server', () => ({ createServerClient: async () => ({ from: mock.from }) }))

const project = '11111111-1111-4111-8111-111111111111'
const order = '22222222-2222-4222-8222-222222222222'
const query = {
  select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn(),
  order: vi.fn().mockReturnThis(), limit: vi.fn(),
}

beforeEach(() => {
  vi.clearAllMocks()
  mock.member.mockResolvedValue({ ok: true })
  mock.from.mockReturnValue(query)
  query.maybeSingle.mockResolvedValue({ data: { id: order } })
  query.limit.mockResolvedValue({ data: [] })
})

describe('업무 일지 조회', () => {
  it('멤버가 아니거나 주문 ID가 잘못되면 조회하지 않는다', async () => {
    mock.member.mockResolvedValueOnce({ ok: false, error: 'denied' })
    expect((await getOfficeJournal(project, order)).ok).toBe(false)
    expect((await getOfficeJournal(project, 'bad')).ok).toBe(false)
    expect(mock.from).not.toHaveBeenCalled()
  })
  it('다른 프로젝트의 주문은 보고를 읽기 전에 거부한다', async () => {
    query.maybeSingle.mockResolvedValueOnce({ data: null })
    expect((await getOfficeJournal(project, order)).ok).toBe(false)
    expect(query.eq.mock.calls).toEqual([['project_id', project], ['id', order]])
    expect(mock.from.mock.calls).toEqual([['agent_work_orders']])
  })
  it('주문 하나에서 최근 20건을 읽고 동시각에는 id로 순서를 정한다', async () => {
    const rows = Array.from({ length: 21 }, (_, i) => ({ id: String(21 - i) }))
    query.limit.mockResolvedValueOnce({ data: rows })
    expect(await getOfficeJournal(project, order)).toEqual({ ok: true, entries: rows.slice(0, 20).map(row => ({ ...row, artifacts: { links: [], checks: [] } })), hasMore: true })
    expect(query.eq).toHaveBeenLastCalledWith('work_order_id', order)
    expect(query.order.mock.calls).toEqual([['created_at', { ascending: false }], ['id', { ascending: false }]])
    expect(query.limit).toHaveBeenCalledWith(21)
  })
  it('빈 응답과 조회 실패를 구분하고 DB 오류는 서버 로그를 남긴다', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(await getOfficeJournal(project, order)).toEqual({ ok: true, entries: [], hasMore: false })
      query.maybeSingle.mockResolvedValueOnce({ error: { message: 'order-boom' } })
      expect(await getOfficeJournal(project, order)).toEqual({ ok: false, error: '업무 일지를 불러오지 못했습니다.' })
      query.limit.mockResolvedValueOnce({ error: { message: 'internal' } })
      expect(await getOfficeJournal(project, order)).toEqual({ ok: false, error: '업무 일지를 불러오지 못했습니다.' })
      expect(errSpy).toHaveBeenCalledTimes(2)
    } finally {
      errSpy.mockRestore()
    }
  })
})
