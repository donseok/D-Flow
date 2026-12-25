// 아침 현황판 로더 — 위험(getPortfolioInputs → buildPortfolio)에 이슈 연결·새 이슈·이름을 붙인다(설계 2026-12-25 §5).
// 읽지 못한 것은 "없음"이 되지 않는다: 이슈 모듈 판정 실패·연결 조회 실패·새 이슈 조회 실패·이름 조회 실패를 따로 본다.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ inputs: vi.fn(), many: vi.fn(), tables: {} as Record<string, { data: unknown[]; error: { message: string } | null }>, calls: [] as { table: string; method: string; args: unknown[] }[] }))
vi.mock('@/lib/data/portfolio', () => ({ getPortfolioInputs: h.inputs }))
vi.mock('@/lib/modules/effectiveMany', () => ({ effectiveModulesMany: h.many }))
vi.mock('@/lib/supabase/server', () => ({ createServerClient: async () => ({ from: (table: string) => {
  const q: Record<string, unknown> = {}
  let after = false
  for (const m of ['select', 'in', 'eq', 'gte', 'or', 'order', 'limit', 'gt']) q[m] = (...args: unknown[]) => { if (m === 'gt') after = true; h.calls.push({ table, method: m, args }); return q }
  q.then = (r: (v: unknown) => unknown) => {
    const t = h.tables[table] ?? { data: [], error: null }
    return Promise.resolve({ data: after ? [] : t.data, error: t.error, count: t.data.length }).then(r)
  }
  return q
} }) }))

import { loadPortfolioBoard } from '@/lib/data/portfolioBoard'
import { judgeItems, boardBasis } from '@/lib/domain/portfolioBasis'
import { calUtcSun } from '../helpers/calendarFixture'
import { computeTree } from '@/lib/domain/rollup'
import type { WbsRow } from '@/lib/domain/types'

const wbs = [{ id: 't1', parentId: null, code: '1', sortOrder: 1, name: '설계', biz: null, deliverable: null, plannedStart: '2026-08-03', plannedEnd: '2026-08-17', weight: null, actualPct: 50, owners: [], assigneeMemberId: 'm1' }] as unknown as WbsRow[]
const input = (projectId: string) => {
  const basis = boardBasis({ baseDate: null, realToday: '2026-08-18', calendar: calUtcSun })
  return { projectId, name: projectId.toUpperCase(), isPrivate: false, startDate: '2026-08-01', endDate: '2026-12-31', baseDate: null, today: '2026-08-18', basis,
    items: judgeItems(computeTree(wbs, '2026-08-18', calUtcSun, { subActTeamOrder: new Map() }), basis.judgeDay, calUtcSun), milestoneKeywords: [], leaders: [], snapshots: [], teams: [], realToday: '2026-08-18' }
}
const linkRow = (over = {}) => ({ id: 'l1', project_id: 'p1', risk_key: 'overdue_accumulation', title_snapshot: '기한 지난 작업 3건', created_at: '2026-08-17T01:00:00Z',
  issues: { id: 'i1', code: 'IS-1', title: '만회', status: 'open', due_date: '2026-08-19', issue_assignees: [{ member_id: 'm2' }] }, ...over })

beforeEach(() => {
  h.calls.length = 0
  h.tables = { issue_risk_links: { data: [linkRow()], error: null }, issues: { data: [], error: null },
    project_members: { data: [{ id: 'm1', people: { display_name: '가나' } }, { id: 'm2', people: [{ display_name: '다라' }] }], error: null } }
  h.inputs.mockResolvedValue({ inputs: [input('p1')], leadersDegraded: false, listDegraded: false, snapshotsDegraded: false })
  h.many.mockResolvedValue({ sets: new Map([['p1', new Set(['issues'])]]), failed: [] })
})
const load = () => loadPortfolioBoard('ws', '2026-08-18')
const quiet = () => vi.spyOn(console, 'error').mockImplementation(() => {})

describe('loadPortfolioBoard', () => {
  it('등록된 이슈가 그 위험 줄에 담당자 이름과 함께 붙고, 근거 작업의 담당자 이름도 나온다', async () => {
    const r = await load()
    const line = r.board.groups[0].lines.find((l) => l.key === 'overdue_accumulation')!
    expect(line).toMatchObject({ state: 'open', issues: [{ code: 'IS-1', assignees: ['다라'], titleAt: '기한 지난 작업 3건' }] })
    expect(line.tasks[0].assignee).toBe('가나')
    expect(r).toMatchObject({ issuesFailed: false, judgeDay: '2026-08-17' })
  })
  it('새 이슈는 이슈 모듈이 켜진 프로젝트에서만 읽는다', async () => {
    h.inputs.mockResolvedValue({ inputs: [input('p1'), input('p2')], leadersDegraded: false, listDegraded: false, snapshotsDegraded: false })
    h.many.mockResolvedValue({ sets: new Map([['p1', new Set(['issues'])], ['p2', new Set()]]), failed: [] })
    h.tables.issues.data = [{ id: 'n1', project_id: 'p1', code: 'IS-2', title: '새것', severity: 'high', status: 'open', created_at: '2026-08-17T03:00:00+00:00' }]
    const r = await load()
    expect(r.since.issues!.map((i) => i.code)).toEqual(['IS-2'])
    expect(h.calls.filter((c) => c.method === 'in' && c.args[0] === 'project_id').every((c) => JSON.stringify(c.args[1]) === '["p1"]')).toBe(true)
    expect(r.board.groups.find((g) => g.projectId === 'p2')!.lines[0].state).toBe('off')
  })
  it('연결을 읽지 못하면 미등록이 아니라 확인 불가다 — 등록 초안도 없다', async () => {
    const log = quiet()
    h.tables.issue_risk_links = { data: [], error: { message: 'boom' } }
    const r = await load()
    expect(r.issuesFailed).toBe(true)
    expect(r.board.groups[0].lines.every((l) => l.state === 'unknown' && l.draft === null)).toBe(true)
    expect(log).toHaveBeenCalled(); log.mockRestore()
  })
  it('모듈을 판정하지 못한 프로젝트는 꺼짐이 아니라 확인 불가다', async () => {
    h.many.mockResolvedValue({ sets: new Map(), failed: ['p1'] })
    const r = await load()
    expect(r.board.groups[0].lines[0].state).toBe('unknown')
    expect(r.since.issues).toBeNull()
  })
  it('모듈 판정이 통째로 던져도 위험은 보인다', async () => {
    const log = quiet()
    h.many.mockRejectedValue(new Error('settings down'))
    const r = await load()
    expect(r.board.groups[0].lines[0].state).toBe('unknown')
    log.mockRestore()
  })
  it('새 이슈·이름 조회 실패는 각자의 자리만 확인 불가로 둔다', async () => {
    const log = quiet()
    h.tables.issues = { data: [], error: { message: 'x' } }
    h.tables.project_members = { data: [], error: { message: 'y' } }
    const r = await load()
    expect(r.since.issues).toBeNull()
    expect(r.board.groups[0].lines.find((l) => l.key === 'overdue_accumulation')!.issues[0].assignees).toEqual([null])
    log.mockRestore()
  })
})
