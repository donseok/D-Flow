import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getOfficeHandoffs } from '@/app/actions/agentSeatmap'

const mock = vi.hoisted(() => ({ member: vi.fn(), from: vi.fn() }))
vi.mock('@/lib/authz', () => ({ requireProjectMember: mock.member }))
vi.mock('@/lib/supabase/server', () => ({ createServerClient: async () => ({ from: mock.from }) }))

const P = '11111111-1111-4111-8111-111111111111'
const O = '22222222-2222-4222-8222-222222222222'

type Step = { data?: unknown; error?: { message: string } | null }

/** 표별 select 열 문자열 — 모의 DB 는 열과 무관하게 응답하므로 판정 재료를 실제로 읽는지는 여기서 본다 */
let selects: Record<string, string[]> = {}
function queueFrom(queues: Record<string, Step[]>) {
  mock.from.mockImplementation((table: string) => {
    const step = (queues[table] ?? []).shift() ?? { data: [] }
    const chain: Record<string, unknown> = {
      select: vi.fn(function (this: unknown, cols: string) { (selects[table] ??= []).push(cols); return this }),
      limit: vi.fn().mockReturnThis(),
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
  selects = {}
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

  // 끝난 작업에 남은 착수 대기·취소 주문(2026-12-23 점검 4.1-②) — 결과를 바꾼 적이 없으므로 승인된 보고를 밀어내지 않는다.
  // 같은 규칙을 PC 가 받는 인수인계(src/lib/agent/depends.ts)도 쓴다.
  it('끝난 선행의 착수 대기·취소 주문은 지나쳐 승인된 보고를 보인다 — 작업 중이거나, 다시 열었거나, 손대다 중단된 주문이 있는 선행은 보이지 않는다', async () => {
    const pred = (n: number, stage: string | null, actual_pct: number | null) =>
      ({ id: `i-m${n}`, code: `T-${n}`, name: `선행 ${n}`, external_ref: `lunch/M${n}`, stage, actual_pct })
    const both = (n: number, status: string, trace: object = {}) => [
      { id: `ord-m${n}-new`, wbs_item_id: `i-m${n}`, status, last_heartbeat_at: null, agent_work_reports: [], ...trace },
      { id: `ord-m${n}`, wbs_item_id: `i-m${n}`, status: 'approved', last_heartbeat_at: null, agent_work_reports: [{ id: `rep-m${n}` }] },
    ]
    queueFrom({
      agent_work_orders: [
        { data: { id: O, wbs_item_id: 'target' } },
        { data: [
          ...both(1, 'ready'), ...both(2, 'cancelled'), ...both(3, 'claimed'), ...both(4, 'ready'),
          // 에이전트가 손댄 흔적(신호·보고)이 있는 취소 주문 — 옛 보고가 지금의 결과라고 말할 수 없다
          ...both(5, 'cancelled', { last_heartbeat_at: '2026-12-20T01:00:00Z' }), ...both(6, 'cancelled', { agent_work_reports: [{ id: 'rep-other' }] }),
        ] },
      ],
      wbs_items: [
        { data: { depends: [1, 2, 3, 4, 5, 6].map(n => `lunch/M${n}`) } },
        { data: [pred(1, 'xx', 100), pred(2, null, 100), pred(3, 'xx', 100), pred(4, 'ip', 30), pred(5, 'xx', 100), pred(6, 'xx', 100)] },
      ],
      agent_work_reports: [{
        data: [1, 2, 3, 4, 5, 6].map(n => ({
          id: `rep-m${n}`, work_order_id: `ord-m${n}`, created_at: '2026-12-14T08:00:00Z', summary: `보고 ${n}`, review_action: 'approve', evidence: {}, links: [],
        })),
      }],
    })
    const res = await getOfficeHandoffs(P, O)
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.totalDepends).toBe(6)
    expect(res.items.map(i => [i.ref, i.orderId])).toEqual([['lunch/M1', 'ord-m1'], ['lunch/M2', 'ord-m2']])
    // 판정 재료를 실제로 읽는다 — 끝남(단계·실적)과 손댄 흔적(신호 시각·보고)
    const cols = (s: string) => s.split(',').map(c => c.trim())
    expect(cols(selects.wbs_items[1])).toEqual(expect.arrayContaining(['stage', 'actual_pct']))
    expect(cols(selects.agent_work_orders[1])).toEqual(expect.arrayContaining(['status', 'last_heartbeat_at', 'agent_work_reports(id)']))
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
