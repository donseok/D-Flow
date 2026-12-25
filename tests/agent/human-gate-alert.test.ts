// 결정 대기 알림 발행(alertHumanGate) — 명단에서 받을 사람을 고르고 한 번 알린다. 발행(emitNotification)은 경계라 넘긴 입력을 본다.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ emit: vi.fn(), admin: { current: null as unknown } }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => h.admin.current }))
vi.mock('@/lib/notify/emit', () => ({ emitNotification: h.emit }))

import { alertHumanGate } from '@/lib/agent/humanGateAlert'

type Reply = { rows: unknown[] } | { error: string }
function use(tables: Record<string, Reply>) {
  const asked: string[] = []
  h.admin.current = {
    from: (table: string) => {
      asked.push(table)
      const r = tables[table] ?? { rows: [] }
      const error = 'error' in r ? { message: r.error } : null
      const rows = 'rows' in r ? r.rows : null
      const b: Record<string, unknown> = {}
      for (const k of ['select', 'eq', 'in', 'gt', 'order', 'limit']) b[k] = () => b
      b.maybeSingle = async () => ({ data: rows?.[0] ?? null, error })
      b.then = (res: (v: unknown) => unknown) => Promise.resolve({ data: rows, error, count: rows?.length ?? null }).then(res)
      return b
    },
  }
  return asked
}
const member = (id: string, userId: string | null, role: string | null) =>
  ({ id, project_id: 'p1', access_role: role, people: { user_id: userId, active: true, display_name: `이름-${id}` } })
const ROSTER = { rows: [member('m-admin', 'u-admin', 'admin'), member('m-assignee', 'u-assignee', 'member'), member('m-claimer', 'u-claimer', 'member'), member('m-other', 'u-other', 'member')] }
const ITEM = { rows: [{ name: '도서 검색 화면', assignee_member_id: 'm-assignee' }] }
const ORDER = {
  id: 'o1', project_id: 'p1', wbs_item_id: 'i1' as string | null, claimed_by_user_id: 'u-claimer',
  heartbeat_phase: 'build', heartbeat_note: null, last_heartbeat_at: '2026-12-25T01:00:00Z', updated_at: '2026-12-25T01:00:00Z',
}
const SIGNAL = { agent: 'kim/mbp-1/w2', note: '옛 표를 지울까요?' }

beforeEach(() => { vi.clearAllMocks(); h.emit.mockResolvedValue({ ok: true, recipients: 3 }) })

describe('alertHumanGate', () => {
  it('담당자·점유자·프로젝트 관리자에게 작업 이름과 질문을 알린다 — 점유한 계정도 받는다', async () => {
    use({ project_members: ROSTER, wbs_items: ITEM })
    await alertHumanGate(ORDER, SIGNAL)
    expect(h.emit).toHaveBeenCalledTimes(1)
    const input = h.emit.mock.calls[0][0]
    expect(input).toMatchObject({
      type: 'work.human_gate', projectId: 'p1', includeActor: true, entityType: 'agent_order', entityId: 'o1',
      payload: { title: '도서 검색 화면', detail: '결정 대기 — 이름-m-claimer의 에이전트(kim/mbp-1/w2) · 옛 표를 지울까요?', href: '/p/p1/agents/office' },
      dedupeKey: `work.human_gate:o1:${Date.parse('2026-12-25T01:00:00Z')}`,
    })
    expect([...input.recipientUserIds].sort()).toEqual(['u-admin', 'u-assignee', 'u-claimer'])
  })
  it('작업이 연결되지 않은 주문도 알린다(항목은 읽지 않는다)', async () => {
    const asked = use({ project_members: ROSTER })
    await alertHumanGate({ ...ORDER, wbs_item_id: null }, SIGNAL)
    expect(asked).not.toContain('wbs_items')
    expect(h.emit.mock.calls[0][0].payload.title).toBe('작업')
  })
  it('받을 계정이 없으면 만들지 않는다', async () => {
    use({ project_members: { rows: [member('m-admin', null, 'admin'), member('m-other', 'u-other', 'member')] }, wbs_items: ITEM })
    await alertHumanGate(ORDER, SIGNAL)
    expect(h.emit).not.toHaveBeenCalled()
  })
  it('명단이나 작업을 읽지 못하면 던진다 — 일부에게만 알리지 않는다', async () => {
    use({ project_members: { error: 'down' }, wbs_items: ITEM })
    await expect(alertHumanGate(ORDER, SIGNAL)).rejects.toThrow('down')
    use({ project_members: ROSTER, wbs_items: { error: 'down' } })
    await expect(alertHumanGate(ORDER, SIGNAL)).rejects.toThrow('down')
    expect(h.emit).not.toHaveBeenCalled()
  })
})
