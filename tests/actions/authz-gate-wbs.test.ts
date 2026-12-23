import { describe, it, expect, vi, beforeEach } from 'vitest'

// WBS·프로젝트 액션의 권한 게이트만 검증한다(본문 로직은 다루지 않는다).
// 핵심 불변식 셋:
//  ① 가드가 거부하면 그 문구 그대로 반환하고 DB 클라이언트를 만들지 않는다.
//  ② projectId 를 인자로 받지 않는 액션은 resolveProjectId 로 읽은 project_id 로 판정한다.
//  ③ resolveProjectId 가 실패하면(조회 실패·대상 없음) 가드를 부르지도 않고 쓰기를 중단한다.

// 게이트 통과 전 DB 접근이 있으면 즉시 실패시키는 기본값 — 각 테스트가 state.client 를 지정해야 통과한다.
const state = vi.hoisted(() => ({ client: undefined as unknown }))
const { createServerClient } = vi.hoisted(() => ({
  createServerClient: vi.fn(async () => {
    if (state.client === undefined) throw new Error('게이트 통과 전 createServerClient 호출 금지')
    return state.client
  }),
}))
const { requireProjectMember, requireProjectAdmin, requireWorkspaceAdmin, resolveProjectId } = vi.hoisted(() => ({
  requireProjectMember: vi.fn(), requireProjectAdmin: vi.fn(), requireWorkspaceAdmin: vi.fn(), resolveProjectId: vi.fn(),
}))
const { getSession } = vi.hoisted(() => ({ getSession: vi.fn() }))

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
// after() 는 요청 스코프 밖에서 throw — NextResponse 는 라우트가 실제로 쓰므로 원본을 유지한다.
vi.mock('next/server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/server')>()
  return { ...actual, after: vi.fn() }
})
vi.mock('@/lib/authz', () => ({
  requireProjectMember, requireProjectAdmin, requireWorkspaceAdmin, resolveProjectId, getActor: vi.fn(),
}))
vi.mock('@/lib/auth', () => ({ getSession, getDisplayName: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createServerClient }))
vi.mock('@/lib/data/snapshots', () => ({ recordProgressSnapshot: vi.fn() }))
vi.mock('@/lib/ai/ingest', () => ({ ingestProject: vi.fn(async () => ({ count: 0 })) }))

import {
  updateActual, updateWeight, updateDeliverable, addWbsItem, addSubAct,
  updateWbsFields, deleteWbsItem, moveWbsItem, addTaskDependency, removeTaskDependency,
  getChangeLogs,
} from '@/app/actions/wbs'
import { makeMemberActor } from '../fixtures/actor'
import { createProject, updateProject, setBaseDate, addHoliday, removeHoliday } from '@/app/actions/project'

const DENIED = { ok: false as const, error: '권한 없음' }
const ANON = { ok: false as const, error: '로그인 필요' }
const LOOKUP_FAILED = { ok: false as const, error: '권한을 확인할 수 없어 중단했습니다.' }
const MISSING = { ok: false as const, error: '대상을 찾을 수 없습니다.' }

beforeEach(() => {
  state.client = undefined
  createServerClient.mockClear()
  resolveProjectId.mockReset()
  requireProjectMember.mockReset()
  requireProjectAdmin.mockReset()
  requireWorkspaceAdmin.mockReset()
  getSession.mockReset()
  // 기본값: 대상 행은 p1 프로젝트에 있다. 가드 결과는 각 테스트가 정한다.
  resolveProjectId.mockResolvedValue({ ok: true, projectId: 'p1' })
})

describe('멤버 가드 — 조회 전용 사용자는 실적·산출물 입력 거부 + DB 무접근', () => {
  it.each([
    ['updateActual', () => updateActual('i1', 50)],
    ['updateDeliverable', () => updateDeliverable('i1', '설계서')],
  ] as const)('%s: 거부 문구 그대로 반환', async (_name, run) => {
    requireProjectMember.mockResolvedValue(DENIED)
    const res = await run()
    expect(res).toEqual({ ok: false, error: '권한 없음' })
    expect(createServerClient).not.toHaveBeenCalled()
    expect(requireProjectMember).toHaveBeenCalledWith('p1')
  })

  it('비로그인은 로그인 필요 문구를 그대로 전달한다', async () => {
    requireProjectMember.mockResolvedValue(ANON)
    expect(await updateActual('i1', 50)).toEqual({ ok: false, error: '로그인 필요' })
    expect(createServerClient).not.toHaveBeenCalled()
  })
})

// 담당자 본인(*_assignee_actual) — 서버는 자기가 읽은 담당자 열로 다시 판정한다. 화면이 보낸 값은 쓰지 않는다.
describe('담당 판정 — 멤버는 담당자가 나이거나 내 팀이 맡은 작업만 쓴다', () => {
  type Reply = { data: unknown; error: { message: string; code?: string } | null }
  /** 표마다 차례로 답하고, 물은 열과 쓴 값을 적어 둔다 */
  function client(replies: Record<string, Reply[]>) {
    const asked: string[] = []
    const writes: Array<{ table: string; payload: unknown }> = []
    const from = (table: string) => {
      const reply = replies[table]?.shift() ?? { data: null, error: null }
      const b: Record<string, unknown> = {}
      for (const k of ['eq', 'in', 'limit']) b[k] = () => b
      b.select = (cols: string) => { asked.push(`${table}:${cols}`); return b }
      for (const k of ['update', 'insert']) b[k] = (payload: unknown) => { writes.push({ table, payload }); return b }
      b.single = b.maybeSingle = async () => reply
      b.then = (ok: (v: Reply) => unknown) => Promise.resolve(reply).then(ok)
      return b
    }
    state.client = { from }
    return { asked, writes }
  }
  const row = (assignee: string | null) => ({ data: { id: 'i1', project_id: 'p1', actual_pct: 0, deliverable: null, assignee_member_id: assignee }, error: null })
  const none: Reply = { data: null, error: null }
  const saved: Reply = { data: [{ id: 'i1' }], error: null }
  const wrote = (f: { writes: Array<{ table: string; payload: unknown }> }) => f.writes.filter(w => w.table === 'wbs_items').map(w => w.payload)
  const NO_TEAM = { ok: true, actor: makeMemberActor('p1') }   // 명단 줄 m-p1, 팀 없음
  const WITH_TEAM = { ok: true, actor: makeMemberActor('p1', ['QA']) }

  it('updateActual: 담당자가 나면 팀이 없어도 저장하고 담당 팀은 묻지 않는다', async () => {
    requireProjectMember.mockResolvedValue(NO_TEAM)
    const f = client({ wbs_items: [row('m-p1'), none, saved] })
    expect(await updateActual('i1', 50)).toEqual({ ok: true })
    expect(wrote(f)).toEqual([expect.objectContaining({ actual_pct: 50 })])
    expect(f.asked.some(a => a.startsWith('item_owners'))).toBe(false)
    expect(f.asked[0]).toContain('assignee_member_id')
  })
  it('updateActual: 담당자가 남이거나 비었으면 쓰지 않는다 — 팀이 있어도 그 팀이 안 맡았으면 거부', async () => {
    for (const [who, assignee] of [[NO_TEAM, 'm-other'], [NO_TEAM, null], [WITH_TEAM, 'm-other'], [WITH_TEAM, null]] as const) {
      requireProjectMember.mockResolvedValue(who)
      const f = client({ wbs_items: [row(assignee), none], item_owners: [none] })
      expect(await updateActual('i1', 50)).toEqual({ ok: false, error: '담당 작업이 아님' })
      expect(f.writes).toEqual([])
    }
  })
  it('updateActual: 담당자여도 하위가 있으면 거부한다', async () => {
    requireProjectMember.mockResolvedValue(NO_TEAM)
    const f = client({ wbs_items: [row('m-p1'), { data: { id: 'c1' }, error: null }] })
    expect((await updateActual('i1', 50)).ok).toBe(false)
    expect(f.writes).toEqual([])
  })
  it('updateDeliverable: 같은 규칙 — 담당자는 저장, 남의 작업은 거부', async () => {
    requireProjectMember.mockResolvedValue(NO_TEAM)
    const mine = client({ wbs_items: [row('m-p1'), none] })
    expect(await updateDeliverable('i1', '설계서')).toEqual({ ok: true })
    expect(wrote(mine)).toEqual([expect.objectContaining({ deliverable: '설계서' })])
    const others = client({ wbs_items: [row('m-other')] })
    expect(await updateDeliverable('i1', '설계서')).toEqual({ ok: false, error: '담당 작업이 아닙니다.' })
    expect(others.writes).toEqual([])
  })
  it('작업 행을 못 읽으면 담당자로 짐작하지 않고 멈춘다', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    requireProjectMember.mockResolvedValue(NO_TEAM)
    for (const run of [() => updateActual('i1', 50), () => updateDeliverable('i1', '설계서')]) {
      const f = client({ wbs_items: [{ data: null, error: { message: 'boom', code: 'XX000' } }] })
      expect((await run()).ok).toBe(false)
      expect(f.writes).toEqual([])
    }
    spy.mockRestore()
  })
})

describe('관리자 가드 — 멤버(관리자 아님)는 구조·일정·가중치 변경 거부 + DB 무접근', () => {
  it.each([
    ['updateWeight', () => updateWeight('i1', 3)],
    ['updateWbsFields', () => updateWbsFields('i1', { name: '새 이름' })],
    ['addSubAct', () => addSubAct('a1', 'PMO', 'primary')],
    ['deleteWbsItem', () => deleteWbsItem('i1')],
    ['moveWbsItem', () => moveWbsItem('i1', 'up')],
    ['removeTaskDependency', () => removeTaskDependency('d1')],
    ['addWbsItem', () => addWbsItem('p1', null, '신규')],
    ['addTaskDependency', () => addTaskDependency('p1', 'i1', 'i2', 'FS', 0)],
  ] as const)('%s: 거부', async (_name, run) => {
    requireProjectAdmin.mockResolvedValue(DENIED)
    const res = await run()
    expect(res).toMatchObject({ ok: false, error: '권한 없음' })
    expect(createServerClient).not.toHaveBeenCalled()
    expect(requireProjectAdmin).toHaveBeenCalledWith('p1')
  })

  it('updateWeight: 가중치 형식 검증은 가드보다 먼저 — 잘못된 값은 가드 호출 없이 거부', async () => {
    expect(await updateWeight('i1', -1)).toEqual({ ok: false, error: '가중치는 0 이상이어야 함' })
    expect(requireProjectAdmin).not.toHaveBeenCalled()
  })

  it('projectId 를 인자로 받는 액션은 resolveProjectId 를 쓰지 않는다', async () => {
    requireProjectAdmin.mockResolvedValue(DENIED)
    await addWbsItem('p1', null, '신규')
    await addTaskDependency('p1', 'i1', 'i2', 'FS', 0)
    expect(resolveProjectId).not.toHaveBeenCalled()
  })

  it('대상 행에서 project_id 를 읽는 액션은 그 값으로 판정한다', async () => {
    requireProjectAdmin.mockResolvedValue(DENIED)
    resolveProjectId.mockResolvedValue({ ok: true, projectId: 'p9' })
    await deleteWbsItem('i1')
    expect(resolveProjectId).toHaveBeenCalledWith('wbs_items', 'i1')
    expect(requireProjectAdmin).toHaveBeenCalledWith('p9')

    resolveProjectId.mockClear()
    await removeTaskDependency('d1')
    expect(resolveProjectId).toHaveBeenCalledWith('task_dependencies', 'd1')
  })
})

describe('resolveProjectId 실패 — 판정 불가는 쓰기 중단(가드도 부르지 않는다)', () => {
  it.each([
    ['조회 실패', LOOKUP_FAILED],
    ['대상 없음', MISSING],
  ] as const)('updateActual: %s → 그 문구로 중단', async (_name, failure) => {
    resolveProjectId.mockResolvedValue(failure)
    expect(await updateActual('i1', 50)).toEqual({ ok: false, error: failure.error })
    expect(requireProjectMember).not.toHaveBeenCalled()
    expect(createServerClient).not.toHaveBeenCalled()
  })

  it('updateWeight: 조회 실패 → 중단', async () => {
    resolveProjectId.mockResolvedValue(LOOKUP_FAILED)
    expect(await updateWeight('i1', 3)).toEqual({ ok: false, error: LOOKUP_FAILED.error })
    expect(requireProjectAdmin).not.toHaveBeenCalled()
    expect(createServerClient).not.toHaveBeenCalled()
  })
})

describe('프로젝트 액션', () => {
  it('createProject: 워크스페이스 관리자가 아니면 거부 결과 + DB 무접근', async () => {
    requireWorkspaceAdmin.mockResolvedValue(DENIED)
    expect(await createProject({ workspaceId: 'ws-1', name: '신규', startDate: null, endDate: null, description: null, levelLabels: ['단계'], commandId: '00000000-0000-4000-8000-000000000001' }))
      .toEqual({ ok: false, code: '권한 없음', error: '권한 없음' })
    expect(requireWorkspaceAdmin).toHaveBeenCalledWith('ws-1')
    expect(createServerClient).not.toHaveBeenCalled()
  })

  it.each([
    ['updateProject', () => updateProject('p1', { name: '이름' })],
    ['setBaseDate', () => setBaseDate('p1', '2026-07-30')],
  ] as const)('%s: 관리자 아니면 ok:false + DB 무접근', async (_name, run) => {
    requireProjectAdmin.mockResolvedValue(DENIED)
    expect(await run()).toEqual({ ok: false, error: '권한 없음' })
    expect(createServerClient).not.toHaveBeenCalled()
    expect(requireProjectAdmin).toHaveBeenCalledWith('p1')
  })

  it.each([
    ['addHoliday', () => addHoliday('p1', '2026-10-05', '창립기념일', 'off')],
    ['removeHoliday', () => removeHoliday('p1', '2026-10-05')],
  ] as const)('%s: 관리자 아니면 ok:false(결과형 — SP5 과제 25) + DB 무접근', async (_name, run) => {
    requireProjectAdmin.mockResolvedValue(DENIED)
    expect(await run()).toEqual({ ok: false, error: '권한 없음' })
    expect(createServerClient).not.toHaveBeenCalled()
  })

  it('getChangeLogs: 비로그인은 DB 조회 없이 빈 목록', async () => {
    getSession.mockResolvedValue(null)
    expect(await getChangeLogs('i1')).toEqual([])
    expect(createServerClient).not.toHaveBeenCalled()
  })
})
