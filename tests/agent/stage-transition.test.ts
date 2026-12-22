import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AdminClient } from '@/lib/minutes/externalApi'

const mocks = vi.hoisted(() => ({
  emitNotification: vi.fn().mockResolvedValue({ ok: true }),
}))
vi.mock('@/lib/notify/emit', () => ({ emitNotification: mocks.emitNotification }))

import { notifySuccessorsOnReached } from '@/lib/agent/stageTransition'

type Resp = { data?: unknown; error?: { message: string } | null }

/**
 * 테이블별 큐 체이닝 mock — tests/agent/depends-gate.test.ts 의 useAdmin 패턴을 그대로 따른다.
 * from(table) 호출 시 해당 테이블 큐의 다음 응답을 소비하고, 체이닝 메서드는 자신을 반환하다가
 * maybeSingle()/then() 에서 그 응답을 반환한다. insert 페이로드는 별도로 기록한다.
 */
function useAdmin(queues: Record<string, Resp[]>) {
  const insertCalls: Array<{ table: string; payload: Record<string, unknown> }> = []
  const fromCalls: string[] = []
  const eqCalls: Array<[string, unknown]> = []
  const isCalls: Array<[string, unknown]> = []
  const admin = {
    from: vi.fn((table: string) => {
      fromCalls.push(table)
      const resp = (queues[table] ?? []).shift() ?? { data: null, error: null }
      const b: Record<string, unknown> = {}
      for (const k of ['select', 'update', 'in', 'contains', 'limit', 'order']) b[k] = () => b
      b.eq = (col: string, val: unknown) => { eqCalls.push([col, val]); return b }
      b.is = (col: string, val: unknown) => { isCalls.push([col, val]); return b }
      b.insert = (payload: Record<string, unknown>) => {
        insertCalls.push({ table, payload })
        return b
      }
      b.maybeSingle = async () => ({ data: resp.data ?? null, error: resp.error ?? null })
      b.then = (r: (v: unknown) => unknown) =>
        Promise.resolve({ data: resp.data ?? null, error: resp.error ?? null, count: (Array.isArray(resp.data) ? resp.data.length : 0) }).then(r)
      return b
    }),
  } as unknown as AdminClient
  return { admin, insertCalls, fromCalls, eqCalls, isCalls }
}

const ITEM_ID = '11111111-1111-4111-8111-111111111111'
const PROJECT_ID = '22222222-2222-4222-8222-222222222222'
const ACTOR = 'u-1'

beforeEach(() => {
  vi.clearAllMocks()
  mocks.emitNotification.mockResolvedValue({ ok: true })
})

describe('notifySuccessorsOnReached — 선행 실적 100 도 충족(스펙 2026-09-15 §3.7)', () => {
  it('다른 선행이 stage 없이 실적 100 이면 후행 담당자에게 unblocked 를 발행한다', async () => {
    const { admin } = useAdmin({
      wbs_items: [
        { data: [{ id: 'succ-1', name: '후행', assignee_member_id: 'm-1', depends: ['MES/A', 'MES/B'] }] },
        { data: [{ external_ref: 'MES/A', stage: 'im', actual_pct: 80 }, { external_ref: 'MES/B', stage: null, actual_pct: 100 }] },
      ],
    })
    await notifySuccessorsOnReached(admin, { id: ITEM_ID, project_id: PROJECT_ID, name: '항목', external_ref: 'MES/A' }, ACTOR)
    expect(mocks.emitNotification).toHaveBeenCalledWith(expect.objectContaining({ type: 'work.unblocked', entityId: 'succ-1' }))
  })
  it('다른 선행이 실적 99 에 stage 미달이면 발행하지 않는다', async () => {
    const { admin } = useAdmin({
      wbs_items: [
        { data: [{ id: 'succ-1', name: '후행', assignee_member_id: 'm-1', depends: ['MES/A', 'MES/B'] }] },
        { data: [{ external_ref: 'MES/A', stage: 'im', actual_pct: 80 }, { external_ref: 'MES/B', stage: 'ip', actual_pct: 99 }] },
      ],
    })
    await notifySuccessorsOnReached(admin, { id: ITEM_ID, project_id: PROJECT_ID, name: '항목', external_ref: 'MES/A' }, ACTOR)
    expect(mocks.emitNotification).not.toHaveBeenCalled()
  })
})

// 계약 v2.8 — 화면에서 그은 선후행 선도 착수를 막으므로, 그 선행이 끝났을 때의 "착수 가능" 알림도 같은 선을 따라간다.
// 웹에서 만든 항목은 external_ref 가 없어 종전에는 이 알림이 한 번도 나가지 않았다.
describe('notifySuccessorsOnReached — 화면에서 그은 선', () => {
  const SUCC = { id: 'succ-1', name: '3.1 통합', assignee_member_id: 'm-1', depends: null }
  const item = { id: ITEM_ID, project_id: PROJECT_ID, name: '2.3 타격 판정', external_ref: null }
  const row = (id: string, pct: number, parent: string | null = null) =>
    ({ id, parent_id: parent, name: id, external_ref: null, stage: null, actual_pct: pct, dev_workflow: false })

  it('external_ref 가 없는 선행이 끝나면 선으로 이어진 후행의 담당자에게 알린다', async () => {
    const tree = { data: [row(ITEM_ID, 100)] }
    const { admin } = useAdmin({
      wbs_items: [tree, { data: [SUCC] }, { data: [row(ITEM_ID, 100)] }, tree],
      task_dependencies: [
        { data: [{ successor_id: 'succ-1', predecessor_id: ITEM_ID }] },
        { data: [{ predecessor_id: ITEM_ID, dependency_type: 'FS' }] },
      ],
      agent_work_orders: [{ data: null }],
    })
    await notifySuccessorsOnReached(admin, item, ACTOR)
    expect(mocks.emitNotification).toHaveBeenCalledTimes(1)
    expect(mocks.emitNotification).toHaveBeenCalledWith(expect.objectContaining({
      type: 'work.unblocked', entityId: 'succ-1', recipientMemberIds: ['m-1'], dedupeKey: `unblocked:succ-1:${ITEM_ID}`,
    }))
  })

  it('후행의 다른 선행이 아직 남았으면 알리지 않는다', async () => {
    const tree = { data: [row(ITEM_ID, 100), row('other', 40)] }
    const { admin } = useAdmin({
      wbs_items: [tree, { data: [SUCC] }, { data: [row(ITEM_ID, 100), row('other', 40)] }, tree],
      task_dependencies: [
        { data: [{ successor_id: 'succ-1', predecessor_id: ITEM_ID }] },
        { data: [{ predecessor_id: ITEM_ID, dependency_type: 'FS' }, { predecessor_id: 'other', dependency_type: 'FS' }] },
      ],
      agent_work_orders: [{ data: null }, { data: null }],
    })
    await notifySuccessorsOnReached(admin, item, ACTOR)
    expect(mocks.emitNotification).not.toHaveBeenCalled()
  })

  it('묶음에 그은 선 — 묶음의 마지막 하위 작업이 끝나면 후행에 알린다', async () => {
    const tree = { data: [row('group', 0), row(ITEM_ID, 100, 'group'), row('sib', 100, 'group')] }
    const { admin } = useAdmin({
      wbs_items: [tree, { data: [SUCC] }, { data: [row('group', 0)] }, tree],
      task_dependencies: [
        { data: [{ successor_id: 'succ-1', predecessor_id: 'group' }] },
        { data: [{ predecessor_id: 'group', dependency_type: 'FS' }] },
      ],
    })
    await notifySuccessorsOnReached(admin, item, ACTOR)
    expect(mocks.emitNotification).toHaveBeenCalledWith(expect.objectContaining({ type: 'work.unblocked', entityId: 'succ-1' }))
  })

  it('depends 로 이어진 후행이라도 화면 선의 선행이 남았으면 "착수 가능" 을 알리지 않는다', async () => {
    const { admin } = useAdmin({
      wbs_items: [
        { data: [{ id: 'succ-1', name: '후행', assignee_member_id: 'm-1', depends: ['MES/A'] }] },
        { data: [{ id: 'a', external_ref: 'MES/A', stage: 'im', actual_pct: 80 }] },
        { data: [row('other', 40)] },
      ],
      task_dependencies: [{ data: [{ predecessor_id: 'other', dependency_type: 'FS' }] }],
      agent_work_orders: [{ data: null }],
    })
    await notifySuccessorsOnReached(admin, { ...item, external_ref: 'MES/A' }, ACTOR)
    expect(mocks.emitNotification).not.toHaveBeenCalled()
  })

  it('선을 읽지 못하면 알리지 않는다 — 거짓 "착수 가능" 을 내지 않는다', async () => {
    const { admin } = useAdmin({
      wbs_items: [{ data: [row(ITEM_ID, 100)] }],
      task_dependencies: [{ error: { message: 'boom' } }],
    })
    await notifySuccessorsOnReached(admin, item, ACTOR)
    expect(mocks.emitNotification).not.toHaveBeenCalled()
  })
})
