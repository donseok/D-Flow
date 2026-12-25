// createIssueFromRisk — 현황판의 위험을 이슈로(설계 2026-12-25 §5). 연결은 담당자 저장(알림 발송) 앞에서 넣고, 실패하면 이슈를 되돌린다.
import { beforeEach, describe, expect, it, vi } from 'vitest'
const h = vi.hoisted(() => ({
  log: [] as string[], open: { data: [] as unknown[], error: null as null | { message: string } }, linkError: null as null | { code: string; message: string },
  assignError: null as null | { code: string; message: string }, link: undefined as unknown, guard: vi.fn(), emit: vi.fn(),
}))
vi.mock('@/lib/issues/context', async () => ({ loadIssueEntryContext: vi.fn(async () => ({ ok: true, value: (await import('../fixtures/issue-areas')).ACTION_ENTRY_CONTEXT })) }))
vi.mock('@/lib/auth', () => ({ getSession: async () => ({ id: 'user', email: 'user@example.com', user_metadata: {} }) }))
vi.mock('@/lib/authz', () => ({ requireProjectMember: h.guard, requireProjectAdmin: vi.fn(), resolveProjectId: vi.fn(), getActor: vi.fn() }))
vi.mock('@/lib/notify/emit', () => ({ emitNotification: async () => { h.log.push('notify') } }))
vi.mock('@/lib/ai/index/enqueueChange', () => ({ enqueueIndexChange: vi.fn() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createServerClient: async () => ({ from: (table: string) => {
  let op = 'select'
  const q: Record<string, unknown> = {}
  for (const m of ['eq', 'neq', 'in', 'limit', 'order']) q[m] = () => q
  q.select = () => q
  q.insert = (v: unknown) => { op = 'insert'; if (table === 'issue_risk_links') h.link = v; return q }
  q.delete = () => { op = 'delete'; return q }
  const result = () => {
    h.log.push(`${op}:${table}`)
    if (table === 'issue_risk_links') return op === 'insert' ? { error: h.linkError } : h.open
    if (table === 'project_members') return { data: [{ id: M }], error: null }
    if (table === 'issue_assignees' && op === 'insert') return { error: h.assignError }
    if (table === 'issues' && op === 'insert') return { data: { id: 'i1', code: 'IS-1' }, error: null }
    return { data: [], error: null }
  }
  q.single = async () => result()
  q.then = (r: (v: unknown) => unknown) => Promise.resolve(result()).then(r)
  return q
} }) }))
import { createIssueFromRisk } from '@/app/actions/issues'
import { requireModule } from '@/lib/modules/gate'
import { makeMemberActor } from '../fixtures/actor'

const M = '00000000-0000-0000-7e57-0000000000e1'
const input = (over: Record<string, unknown> = {}) => ({ title: '지연 만회', body: '', severity: 'high' as const, startDate: null, dueDate: '2026-12-28', assigneeMemberIds: [M], areaId: null, analysis: null, ...over })
const risk = (over: Record<string, unknown> = {}) => ({ key: 'overdue_accumulation', title: '기한 지난 작업 3건', detail: '가장 오래된 것 12일 지남', ...over })
beforeEach(() => {
  h.log.length = 0; h.open = { data: [], error: null }; h.linkError = null; h.assignError = null; h.link = undefined
  h.guard.mockReset().mockResolvedValue({ ok: true, actor: makeMemberActor('p1', [], { userId: 'user' }) })
})

describe('createIssueFromRisk', () => {
  it('이슈 → 연결 → 담당자 → 알림 순서로 저장하고, 등록 당시의 위험을 남긴다', async () => {
    expect(await createIssueFromRisk('p1', input(), risk())).toEqual({ ok: true, id: 'i1', code: 'IS-1' })
    expect(h.link).toEqual({ issue_id: 'i1', project_id: 'p1', risk_key: 'overdue_accumulation', title_snapshot: '기한 지난 작업 3건', detail_snapshot: '가장 오래된 것 12일 지남' })
    const at = (s: string) => h.log.indexOf(s)
    expect(at('insert:issues')).toBeLessThan(at('insert:issue_risk_links'))
    expect(at('insert:issue_risk_links')).toBeLessThan(at('insert:issue_assignees'))
    expect(at('insert:issue_assignees')).toBeLessThan(at('notify'))
  })
  it('연결을 저장하지 못하면 이슈를 되돌리고 알림을 보내지 않는다', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    h.linkError = { code: '42501', message: 'permission denied for table issue_risk_links' }
    const r = await createIssueFromRisk('p1', input(), risk())
    expect(r.ok).toBe(false)
    expect(r.error).not.toContain('issue_risk_links')
    expect(h.log).toContain('delete:issues')
    expect(h.log).not.toContain('notify')
    log.mockRestore()
  })
  it('담당자를 저장하지 못해도 되돌린다', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    h.assignError = { code: 'XX000', message: 'x' }
    expect((await createIssueFromRisk('p1', input(), risk())).ok).toBe(false)
    expect(h.log).toContain('delete:issues')
    log.mockRestore()
  })
  it('같은 위험에 해결되지 않은 이슈가 있으면 만들지 않고 그 코드를 알린다', async () => {
    h.open = { data: [{ issues: { code: 'IS-7' } }], error: null }
    const r = await createIssueFromRisk('p1', input(), risk())
    expect(r.ok).toBe(false)
    expect(r.error).toContain('IS-7')
    expect(h.log).not.toContain('insert:issues')
  })
  it('기존 이슈를 확인하지 못하면 만들지 않는다', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    h.open = { data: null as never, error: { message: 'boom' } }
    expect((await createIssueFromRisk('p1', input(), risk())).ok).toBe(false)
    expect(h.log).not.toContain('insert:issues')
    log.mockRestore()
  })
  it.each([['모르는 열쇠', { key: 'owner_overload' }], ['긴 제목', { title: 'x'.repeat(301) }], ['빈 제목', { title: ' ' }], ['긴 설명', { detail: 'x'.repeat(1001) }], ['문자열이 아님', { key: 3 }]])('%s 은 거부한다', async (_n, over) => {
    expect((await createIssueFromRisk('p1', input(), risk(over) as never)).ok).toBe(false)
    expect(h.log).toEqual([])
  })
  it('권한 → 모듈 → 입력 순서로 막는다', async () => {
    h.guard.mockResolvedValue({ ok: false, error: '권한 없음' })
    expect(await createIssueFromRisk('p1', {} as never, null as never)).toEqual({ ok: false, error: '권한 없음' })
    h.guard.mockResolvedValue({ ok: true, actor: makeMemberActor('p1', [], { userId: 'user' }) })
    vi.mocked(requireModule).mockResolvedValueOnce({ ok: false, error: '모듈 꺼짐' } as never)
    expect(await createIssueFromRisk('p1', {} as never, null as never)).toEqual({ ok: false, error: '모듈 꺼짐' })
    expect(h.log).toEqual([])
  })
})
