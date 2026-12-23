import { describe, expect, it, vi } from 'vitest'

/**
 * SP5b W1 — 승인 판정 재료 로더(진짜 모듈 — 전역 셋업의 mock 을 vi.importActual 로 우회한다). 판정 규칙은 RPC 와 같고(judgePendingApproval),
 * 조회 실패·설정 손상은 결과로 돌려준다(fail-closed). 설정은 getProjectConfig 를 mock 한다.
 */
const cfg = vi.hoisted(() => ({ steps: null as unknown, fail: false }))
vi.mock('@/lib/settings/projectConfig', () => ({ getProjectConfig: vi.fn(async () => ({ projectId: 'p' })) }))
vi.mock('@/lib/settings/registry', () => ({
  valueOf: vi.fn((_cfg: unknown, key: string) => { if (cfg.fail) throw new Error('CONFIG_INVALID'); return key === 'workflow.approval_distinct_approvers' ? true : cfg.steps }),
}))

const { loadApprovalState, loadQueueApprovals, ERR_APPROVAL_CONFIG, ERR_APPROVAL_STATE } =
  await vi.importActual<typeof import('@/lib/agent/approvalState')>('@/lib/agent/approvalState')

type Resp = { data?: unknown; error?: { message: string } | null }
function fakeAdmin(queues: Record<string, Resp[]>) {
  const calls: string[] = []
  const admin = {
    from: (table: string) => {
      calls.push(table)
      const resp = (queues[table] ?? []).shift() ?? { data: null, error: null }
      const b: Record<string, unknown> = {}
      for (const k of ['select', 'eq', 'is']) b[k] = () => b
      b.maybeSingle = async () => ({ data: resp.data ?? null, error: resp.error ?? null })
      b.then = (r: (v: unknown) => unknown) => Promise.resolve({ data: resp.data ?? null, error: resp.error ?? null }).then(r)
      return b
    },
  }
  return { admin: admin as never, calls }
}
const TWO = [{ code: 'internal', label: 'a', approver: 'subtree_or_admin' }, { code: 'client', label: 'b', approver: 'admin' }]

describe('loadApprovalState', () => {
  it('열린 라운드 — 원장의 미철회 승인 다음 단계와 그 승인자', async () => {
    cfg.steps = TWO; cfg.fail = false
    const { admin, calls } = fakeAdmin({
      wbs_items: [{ data: { stage: 'im', review_round: 2, review_steps: ['internal', 'client'] } }],
      wbs_stage_approvals: [{ data: [{ step_code: 'internal' }] }],
    })
    expect(await loadApprovalState(admin, 'i', 'p')).toEqual({
      ok: true, stage: 'im', steps: TWO, pending: { step: 'client', index: 2, total: 2, approver: 'admin' },
    })
    expect(calls).toEqual(['wbs_items', 'wbs_stage_approvals'])
  })
  it('스냅샷 없는 항목 — 원장을 읽지 않고 현재 설정의 첫 단계', async () => {
    cfg.steps = TWO; cfg.fail = false
    const { admin, calls } = fakeAdmin({ wbs_items: [{ data: { stage: 'ip', review_round: 0, review_steps: null } }] })
    expect(await loadApprovalState(admin, 'i', 'p')).toMatchObject({ ok: true, pending: { step: 'internal', total: 2 } })
    expect(calls).toEqual(['wbs_items'])
  })
  it('조회 실패·설정 손상·항목 없음 → 결과로 거부', async () => {
    cfg.steps = TWO; cfg.fail = false
    expect(await loadApprovalState(fakeAdmin({ wbs_items: [{ error: { message: 'x' } }] }).admin, 'i', 'p')).toEqual({ ok: false, error: ERR_APPROVAL_STATE })
    expect(await loadApprovalState(fakeAdmin({ wbs_items: [{ data: null }] }).admin, 'i', 'p')).toEqual({ ok: false, error: '항목 없음' })
    expect(await loadApprovalState(fakeAdmin({
      wbs_items: [{ data: { stage: 'im', review_round: 1, review_steps: ['internal', 'client'] } }], wbs_stage_approvals: [{ error: { message: 'x' } }],
    }).admin, 'i', 'p')).toEqual({ ok: false, error: ERR_APPROVAL_STATE })
    cfg.fail = true
    expect(await loadApprovalState(fakeAdmin({ wbs_items: [{ data: { stage: 'ip', review_round: 0, review_steps: null } }] }).admin, 'i', 'p'))
      .toEqual({ ok: false, error: ERR_APPROVAL_CONFIG })
  })
})

// 2026-12-23 — 결재 대기 항목 id 를 한 주소에 다 실으면 게이트웨이가 거부한다(로컬 8,177자·운영 2만 4천 자 남짓). 이 로더는 판독 실패를
// 빈 맵으로 돌려주므로, 그 경우 카드의 단계 표시와 승인 버튼의 대기 단계가 통째로 빠졌다(승인 단계가 둘 이상인 프로젝트에서 버튼이 다시 실패한다).
describe('loadQueueApprovals — 결재 대기가 많은 프로젝트', () => {
  const pad = (i: number) => String(i).padStart(3, '0')
  const ids = Array.from({ length: 250 }, (_, i) => `i${pad(i)}`)
  type Ask = { table: string; list: string[] }
  /** 요청을 보고 답하는 가짜 DB — 두 표의 묶음이 나란히 돌아도 큐 순서에 기대지 않는다 */
  function replying(reply: (ask: Ask) => unknown[] | { error: string }, asks: Ask[] = []) {
    return {
      from: (table: string) => {
        const ask: Ask = { table, list: [] }
        asks.push(ask)
        const b: Record<string, unknown> = {}
        for (const k of ['select', 'eq', 'is']) b[k] = () => b
        b.in = (_col: string, list: string[]) => { ask.list = list; return b }
        b.then = (r: (v: unknown) => unknown) => {
          const out = reply(ask)
          return Promise.resolve(Array.isArray(out) ? { data: out, error: null } : { data: null, error: { message: out.error } }).then(r)
        }
        return b
      },
    } as never
  }
  // 모든 항목이 1회차 검수 대기이고, 마지막 묶음의 i249 만 1단계 승인을 받았다
  const reply = (ask: Ask) => (ask.table === 'wbs_items'
    ? ask.list.map(id => ({ id, stage: 'im', review_round: 1, review_steps: ['internal', 'client'] }))
    : ask.list.filter(id => id === 'i249').map(id => ({ wbs_item_id: id, round: 1, step_code: 'internal', approved_by: 'u1' })))

  it('항목과 승인 기록을 100개씩 나눠 읽고 합친다 — 뒤 묶음의 승인 기록도 반영된다', async () => {
    cfg.steps = TWO; cfg.fail = false
    const asks: Ask[] = []
    const out = await loadQueueApprovals(replying(reply, asks), 'p', ids)
    for (const table of ['wbs_items', 'wbs_stage_approvals']) {
      const lists = asks.filter(a => a.table === table).map(a => a.list)
      expect(lists.map(l => l.length)).toEqual([100, 100, 50])
      expect(lists.flat()).toEqual(ids)
    }
    expect(out.size).toBe(250)
    expect(out.get('i000')).toMatchObject({ step: 'internal', index: 1, total: 2, approvedBy: [] })
    expect(out.get('i249')).toMatchObject({ step: 'client', index: 2, total: 2, approvedBy: ['u1'], distinct: true })
  })
  it('한 묶음이라도 읽지 못하면 로그를 남기고 빈 맵 — 읽은 묶음만으로 단계를 말하지 않는다', async () => {
    cfg.steps = TWO; cfg.fail = false
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const failing = (ask: Ask) => (ask.table === 'wbs_stage_approvals' && ask.list[0] === 'i100' ? { error: 'down' } : reply(ask))
    expect((await loadQueueApprovals(replying(failing), 'p', ids)).size).toBe(0)
    expect(err).toHaveBeenCalledWith('[approvalState] 결재 대기열 단계 판독 실패:', 'down')
    err.mockRestore()
  })
  it('항목이 없으면 아무것도 읽지 않는다', async () => {
    const asks: Ask[] = []
    expect((await loadQueueApprovals(replying(reply, asks), 'p', [])).size).toBe(0)
    expect(asks).toEqual([])
  })
})
