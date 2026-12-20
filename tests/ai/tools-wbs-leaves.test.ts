import { describe, expect, it, vi } from 'vitest'
// 포털 조회 leaves(어시스턴트 길잡이 Task 5) — 고른 작업 아래의 모든 최하위 작업을 접힌 줄과 무관하게 서버 스냅샷 전체에서 읽는다.
import { calWithOff } from '../helpers/calendarFixture'
import { fixedToolTeams } from '../helpers/tool-team-source'
import { createListWbsLeavesTool, WBS_LEAF_LIMIT, type WbsLeafRecord } from '@/lib/ai/tools/wbs'
import type { ToolExecutionContext } from '@/lib/ai/tools/types'
import { repositoryOk, type WbsProjectSnapshot, type WbsRepository } from '@/lib/repositories/types'

const context: ToolExecutionContext = {
  userId: 'user-1', capabilities: ['wbs:read'], allowedProjectIds: ['p1'],
  pageContext: null, now: '2026-07-20T09:00:00+09:00', timezone: 'Asia/Seoul',
}

type Row = WbsProjectSnapshot['items'][number]
const row = (id: string, parentId: string | null, code: string, name: string, over: Partial<Row> = {}): Row => ({
  id, projectId: 'p1', parentId, code, sortOrder: 1, name, biz: null, deliverable: null,
  plannedStart: '2026-07-20', plannedEnd: '2026-07-31', weight: null, actualPct: 0,
  owners: [], isOwnerSplit: false, updatedAt: '2026-07-20T01:00:00Z', custom: {}, ...over,
})
const snapshot = (items: Row[]): WbsProjectSnapshot => ({
  projectId: 'p1', baseDate: '2026-07-20', holidays: [], calendar: calWithOff([]), dependencies: [], items,
})
const repo = (snap: WbsProjectSnapshot) => ({ getProjectSnapshot: vi.fn(async () => repositoryOk(snap)) }) satisfies WbsRepository
const tool = (snap: WbsProjectSnapshot, teams = fixedToolTeams(['PMO', 'QA'])) =>
  ({ t: createListWbsLeavesTool(repo(snap), teams), teams })

// 단계 A > 작업 A1(하위 A1-1·A1-2) · 작업 A2
const TREE = snapshot([
  row('A', null, 'A', '설계 단계'),
  row('A1', 'A', 'A1', '기초 공사'),
  row('A11', 'A1', 'A1-1', '기초 공사 검측', { owners: [{ team: 'PMO', kind: 'primary' }] as Row['owners'], actualPct: 40 }),
  row('A12', 'A1', 'A1-2', '배근', { actualPct: 100 }),
  row('A2', 'A', 'A2', '마감'),
])

async function run(snap: WbsProjectSnapshot, args: Record<string, unknown>) {
  const { t } = tool(snap)
  const r = await t.execute({ projectId: 'p1', ...args }, context)
  if (!r.ok) throw new Error(`도구 실패: ${r.error.code}`)
  return r.result
}

describe('list_wbs_leaves', () => {
  it('itemId=A → 모든 최하위 3건(A1-1·A1-2·A2), truncated false', async () => {
    const result = await run(TREE, { itemId: 'A' })
    const records = result.records as WbsLeafRecord[]
    expect(records.map(r => r.id)).toEqual(['A11', 'A12', 'A2'])
    expect(result.facts).toMatchObject({ projectFound: true, targetId: 'A', targetName: '설계 단계', leafCount: 3, returned: 3 })
    expect(result.truncated).toBe(false)
    expect(records[0]).toMatchObject({
      id: 'A11', code: 'A1-1', name: '기초 공사 검측', path: 'A 설계 단계 > A1 기초 공사 > A1-1 기초 공사 검측',
      status: expect.any(String), actualPct: 40, plannedStart: '2026-07-20', plannedEnd: '2026-07-31', owners: ['PMO'],
    })
    expect(records[1].actualPct).toBe(100)
    expect(result.sources).toHaveLength(3)
  })

  it('itemId=A2(최하위) → 자기 하나', async () => {
    const result = await run(TREE, { itemId: 'A2' })
    expect((result.records as WbsLeafRecord[]).map(r => r.id)).toEqual(['A2'])
    expect(result.facts).toMatchObject({ targetId: 'A2', leafCount: 1, returned: 1 })
  })

  it('query 가 코드·이름으로 하나만 가리키면 그 작업의 최하위를 돌려준다', async () => {
    const result = await run(TREE, { query: '마감' })
    expect((result.records as WbsLeafRecord[]).map(r => r.id)).toEqual(['A2'])
  })

  it('query 가 A1 과 A1-1 둘에 부분 일치로만 걸리면 ambiguous + candidates(records 없음)', async () => {
    const result = await run(TREE, { query: '기초' })
    // A1(이름), A1-1(이름) 둘만 — 자손이라는 이유로 A1-2 까지 후보가 되지 않는다
    expect(result.records).toEqual([])
    expect(result.facts).toMatchObject({ projectFound: true, ambiguous: true })
    expect(result.facts.candidates).toEqual([
      { id: 'A1', code: 'A1', name: '기초 공사', leafCount: 2 },
      { id: 'A11', code: 'A1-1', name: '기초 공사 검측', leafCount: 1 },
    ])
  })

  it('이름이 검색어와 꼭 같은 작업이 하나면 부분 일치가 여럿이어도 그 작업 — 「설계」(하위 화면설계·상세설계)', async () => {
    const DESIGN = snapshot([
      row('D', null, 'D', '설계'),
      row('D1', 'D', 'D1', '화면설계'),
      row('D2', 'D', 'D2', '상세설계'),
    ])
    const result = await run(DESIGN, { query: ' 설계 ' })
    expect(result.facts.ambiguous).toBeUndefined()
    expect(result.facts).toMatchObject({ targetId: 'D', leafCount: 2 })
    expect((result.records as WbsLeafRecord[]).map(r => r.id)).toEqual(['D1', 'D2'])
  })

  it('코드나 "코드 이름" 제목이 꼭 같은 작업 하나도 그 작업으로 간다', async () => {
    const byCode = await run(TREE, { query: 'A1' })
    expect(byCode.facts).toMatchObject({ targetId: 'A1', leafCount: 2 })
    const byTitle = await run(TREE, { query: 'A1 기초 공사' })
    expect(byTitle.facts).toMatchObject({ targetId: 'A1', leafCount: 2 })
    // 이름이 꼭 같은 A1 — 「기초 공사 검측」(A1-1)도 부분 일치지만 되묻지 않는다
    const byName = await run(TREE, { query: '기초 공사' })
    expect(byName.facts).toMatchObject({ targetId: 'A1', leafCount: 2 })
  })

  it('꼭 같은 작업이 둘이면 여전히 되묻는다', async () => {
    const TWIN = snapshot([
      row('R', null, 'R', '루트'),
      row('X1', 'R', 'X1', '검토'),
      row('X2', 'R', 'X2', '검토'),
    ])
    const result = await run(TWIN, { query: '검토' })
    expect(result.facts).toMatchObject({ ambiguous: true })
    expect((result.facts.candidates as unknown as { id: string }[]).map(c => c.id)).toEqual(['X1', 'X2'])
  })

  it('후보는 최대 10개', async () => {
    const items = [row('R', null, 'R', '루트'), ...Array.from({ length: 12 }, (_, i) => row(`s${i}`, 'R', `S${i}`, `공통 작업 ${i}`))]
    const result = await run(snapshot(items), { query: '공통 작업' })
    expect((result.facts.candidates as unknown as unknown[]).length).toBe(10)
    expect(result.facts.ambiguous).toBe(true)
  })

  it('최하위 201건 → 200건만 returned, truncated true, leafCount 201', async () => {
    const items = [row('R', null, 'R', '루트'), ...Array.from({ length: 201 }, (_, i) => row(`l${i}`, 'R', `L${i}`, `작업 ${i}`))]
    const result = await run(snapshot(items), { itemId: 'R' })
    expect(WBS_LEAF_LIMIT).toBe(200)
    expect(result.records).toHaveLength(200)
    expect(result.facts).toMatchObject({ leafCount: 201, returned: 200 })
    expect(result.truncated).toBe(true)
    expect(result.status).toBe('partial')
    expect(result.warnings.length).toBe(1)
  })

  it('itemId 가 이 프로젝트에 없으면 빈 결과(projectFound true, leafCount 0) — 다른 작업으로 대체하지 않는다', async () => {
    const result = await run(TREE, { itemId: 'nope' })
    expect(result.records).toEqual([])
    expect(result.facts).toMatchObject({ projectFound: true, leafCount: 0, returned: 0 })
    expect(result.facts.targetId).toBeUndefined()
  })

  it('itemId·query 둘 다 없으면 INVALID_ARGUMENT', async () => {
    const { t } = tool(TREE)
    await expect(t.execute({ projectId: 'p1' }, context)).resolves.toMatchObject({ ok: false, error: { code: 'INVALID_ARGUMENT' } })
  })

  it('볼 수 없는 프로젝트는 find_wbs_items 와 같은 ACCESS_DENIED — 저장소·팀 목록에 닿기 전에', async () => {
    const { t, teams } = tool(TREE)
    await expect(t.execute({ projectId: 'p-other', itemId: 'A' }, context)).resolves.toMatchObject({ ok: false, error: { code: 'ACCESS_DENIED' } })
    expect(teams.calls).toEqual([])
  })

  it('wbs:read 역량이 없으면 ACCESS_DENIED', async () => {
    const { t } = tool(TREE)
    await expect(t.execute({ projectId: 'p1', itemId: 'A' }, { ...context, capabilities: [] })).resolves.toMatchObject({ ok: false, error: { code: 'ACCESS_DENIED' } })
  })
})
