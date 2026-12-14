import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getOfficeHandoffs } from '@/app/actions/agentSeatmap'

const mock = vi.hoisted(() => ({ member: vi.fn(), from: vi.fn() }))
vi.mock('@/lib/authz', () => ({ requireProjectMember: mock.member }))
vi.mock('@/lib/supabase/server', () => ({ createServerClient: async () => ({ from: mock.from }) }))

const P = '11111111-1111-4111-8111-111111111111'
const O = '22222222-2222-4222-8222-222222222222'

type Step = { data?: unknown; error?: { message: string } | null }

function queueFrom(queues: Record<string, Step[]>) {
  mock.from.mockImplementation((table: string) => {
    const step = (queues[table] ?? []).shift() ?? { data: [] }
    const chain: Record<string, unknown> = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      in: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue(step),
      then: (resolve: (v: unknown) => void) => Promise.resolve(step).then(resolve),
    }
    return chain
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  mock.member.mockResolvedValue({ ok: true })
})

describe('선행 작업 인수인계 조회(getOfficeHandoffs)', () => {
  it('비멤버나 잘못된 ID는 DB 를 조회하지 않고 거부한다', async () => {
    mock.member.mockResolvedValueOnce({ ok: false, error: 'denied' })
    expect((await getOfficeHandoffs(P, O)).ok).toBe(false)
    expect((await getOfficeHandoffs(P, 'bad')).ok).toBe(false)
    expect((await getOfficeHandoffs('bad', O)).ok).toBe(false)
    expect(mock.from).not.toHaveBeenCalled()
  })

  it('다른 프로젝트의 주문은 선행 조회 전에 거부한다', async () => {
    queueFrom({ agent_work_orders: [{ data: null }] })
    expect((await getOfficeHandoffs(P, O)).ok).toBe(false)
    expect(mock.from.mock.calls).toEqual([['agent_work_orders']])
  })

  it('중복 선행은 1회만, 재발행·반려·미검토는 제외하고 최신 승인 완료 보고만 순서대로 반환한다', async () => {
    queueFrom({
      agent_work_orders: [
        { data: { id: O, wbs_item_id: 'target' } },
        {
          data: [
            // m1: 최신 주문이 approved → 포함
            { id: 'ord-m1-new', wbs_item_id: 'i-m1', status: 'approved' },
            { id: 'ord-m1-old', wbs_item_id: 'i-m1', status: 'approved' },
            // m2: 과거 approved 뒤에 재발행 claimed → 최신이 approved 아니라 제외
            { id: 'ord-m2-reissue', wbs_item_id: 'i-m2', status: 'claimed' },
            { id: 'ord-m2-old', wbs_item_id: 'i-m2', status: 'approved' },
            // m3: 최신 주문이 approved 이나 보고가 reject → 제외
            { id: 'ord-m3', wbs_item_id: 'i-m3', status: 'approved' },
            // m4: 최신 주문이 approved + approve 보고 → 포함
            { id: 'ord-m4', wbs_item_id: 'i-m4', status: 'approved' },
          ],
        },
      ],
      wbs_items: [
        { data: { depends: ['lunch/M1', 'lunch/M2', 'lunch/M3', 'lunch/M4', 'lunch/M1'] } },
        {
          data: [
            { id: 'i-m1', code: 'TSK-01-01', name: '메뉴 모델', external_ref: 'lunch/M1' },
            { id: 'i-m2', code: 'TSK-01-02', name: '룰렛 휠', external_ref: 'lunch/M2' },
            { id: 'i-m3', code: 'TSK-01-03', name: '더치페이', external_ref: 'lunch/M3' },
            { id: 'i-m4', code: 'TSK-01-04', name: '기록 저장소', external_ref: 'lunch/M4' },
          ],
        },
      ],
      agent_work_reports: [
        {
          data: [
            {
              id: 'rep-m1-new', work_order_id: 'ord-m1-new', created_at: '2026-12-14T08:00:00Z',
              summary: '메뉴 타입 완료', review_action: 'approve',
              evidence: { branch: 'agent/m1', checks: [{ name: 'vitest', status: 'pass' }] },
              links: [{ label: 'PR', url: 'https://example.com/pr/1' }, { url: 'javascript:alert(1)' }],
            },
            {
              id: 'rep-m3', work_order_id: 'ord-m3', created_at: '2026-12-14T08:10:00Z',
              summary: '반려된 보고', review_action: 'reject', evidence: {}, links: [],
            },
            {
              id: 'rep-m4', work_order_id: 'ord-m4', created_at: '2026-12-14T08:20:00Z',
              summary: '스토리지 어댑터 완료', review_action: 'approve', evidence: {}, links: [],
            },
          ],
        },
      ],
    })
    const res = await getOfficeHandoffs(P, O)
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.totalDepends).toBe(4)
    expect(res.items.map(i => [i.ref, i.orderId, i.reportId, i.summary])).toEqual([
      ['lunch/M1', 'ord-m1-new', 'rep-m1-new', '메뉴 타입 완료'],
      ['lunch/M4', 'ord-m4', 'rep-m4', '스토리지 어댑터 완료'],
    ])
    expect(res.items[0].artifacts.links.map(l => l.url)).toEqual(['https://example.com/pr/1'])
  })

  it('DB 오류 시 실패 결과를 돌려주고 서버 로그를 남긴다', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      queueFrom({ agent_work_orders: [{ error: { message: 'db down' } }] })
      expect(await getOfficeHandoffs(P, O)).toEqual({ ok: false, error: '선행 작업 인수인계 자료를 불러오지 못했습니다.' })
      expect(errSpy).toHaveBeenCalledTimes(1)
    } finally {
      errSpy.mockRestore()
    }
  })
})
