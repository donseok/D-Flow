// /api/chat/command 의 chatbot 관문(과제 20) — 프로젝트 화면 전용 명령. 꺼지면 404 이고 WBS 를 읽지 않는다.
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const m = vi.hoisted(() => ({ getSession: vi.fn(), getComputedWbs: vi.fn(), run: vi.fn(), getActor: vi.fn(), listProjectsWithState: vi.fn() }))
// 볼 수 있는 프로젝트 목록(RLS + 비공개 명단) — 명단 밖 비공개 프로젝트는 없다(U2b-5 리뷰 수정 CC6, legacyChatProjectGate)
vi.mock('@/app/actions/project', () => ({ listProjectsWithState: m.listProjectsWithState }))
vi.mock('@/lib/auth', () => ({ getSession: m.getSession }))
vi.mock('@/lib/authz', () => ({ getActor: m.getActor }))
vi.mock('@/lib/data/wbs', () => ({ getComputedWbs: m.getComputedWbs }))
vi.mock('@/lib/ai/commands/pipeline', () => ({ runCommandPipeline: m.run }))
import { POST } from '@/app/api/chat/command/route'
import { ERR_MISSING, ERR_MODULE_DISABLED } from '@/lib/authz/errors'
import { makeActor } from '../fixtures/actor'
import { moduleState, projectsWithModule, requireModule, requireSessionModule, workspacesWithModule } from '@/lib/modules/gate'

const post = (body: unknown) => new NextRequest('http://l/api/chat/command', { method: 'POST', body: JSON.stringify(body) })
beforeEach(() => {
  vi.clearAllMocks()
  m.getSession.mockResolvedValue({ id: 'u1' }); m.getComputedWbs.mockResolvedValue({ items: [], calendar: { timezone: 'UTC' } }); m.run.mockResolvedValue({ kind: 'noop' })
  m.listProjectsWithState.mockResolvedValue({ projects: [{ id: 'p1' }], degraded: false })
})
// 관문 mock 값을 바꾸는 파일 — 전역 통과 구현으로 되돌린다(공통 규칙)
afterEach(() => { for (const f of [requireModule, requireSessionModule, moduleState, projectsWithModule, workspacesWithModule]) vi.mocked(f).mockReset() })

describe('/api/chat/command — chatbot 관문', () => {
  it('꺼지면 404 이고 WBS·파이프라인을 부르지 않는다', async () => {
    vi.mocked(requireModule).mockResolvedValueOnce({ ok: false, error: ERR_MODULE_DISABLED })
    const res = await POST(post({ projectId: 'p1', message: '실적 80' }))
    expect(res.status).toBe(404)
    expect(await res.json()).toMatchObject({ error: ERR_MODULE_DISABLED })
    expect(requireModule).toHaveBeenCalledWith({ projectId: 'p1' }, 'chatbot')
    expect(m.getComputedWbs).not.toHaveBeenCalled(); expect(m.run).not.toHaveBeenCalled()
  })
  it('켜지면 기존 흐름, 프로젝트 없으면 관문 전에 안내문(기존 계약)', async () => {
    expect((await POST(post({ projectId: 'p1', message: '실적 80' }))).status).toBe(200)
    expect(m.getComputedWbs).toHaveBeenCalledWith('p1')
    vi.mocked(requireModule).mockClear()
    const none = await (await POST(post({ message: '실적 80' }))).json()
    expect(none).toMatchObject({ kind: 'error' })
    expect(requireModule).not.toHaveBeenCalled()
  })
  it('비로그인은 관문 전에 401', async () => {
    m.getSession.mockResolvedValue(null)
    expect((await POST(post({ projectId: 'p1', message: '실적 80' }))).status).toBe(401)
    expect(requireModule).not.toHaveBeenCalled()
  })
  it('적대 — 프로젝트와 다른 워크스페이스를 함께 실으면 404, 형식 밖도 404 — WBS·파이프라인을 부르지 않는다(과제 34)', async () => {
    m.getActor.mockResolvedValue(makeActor({ workspaceRoles: new Map([['ws-a', 'member'], ['ws-b', 'member']]), projectWorkspace: new Map([['p1', 'ws-a']]) }))
    for (const workspaceId of ['ws-b', 'ws-a\n', 7]) {
      const res = await POST(post({ projectId: 'p1', workspaceId, message: '실적 80' }))
      expect(res.status, String(workspaceId)).toBe(404)
      expect(await res.json()).toEqual({ error: ERR_MISSING })
    }
    expect(requireModule).not.toHaveBeenCalled()
    expect(m.getComputedWbs).not.toHaveBeenCalled(); expect(m.run).not.toHaveBeenCalled()
    expect((await POST(post({ projectId: 'p1', workspaceId: 'ws-a', message: '실적 80' }))).status).toBe(200)
  })
  it('명단 밖 비공개 프로젝트(볼 수 없는 프로젝트)는 404 — 그 작업 이름이 후보로 나가지 않는다, 관문·WBS 없음(CC6)', async () => {
    const res = await POST(post({ projectId: 'p-priv', message: '실적 80' }))
    expect(res.status).toBe(404)
    expect(requireModule).not.toHaveBeenCalled()
    expect(m.getComputedWbs).not.toHaveBeenCalled(); expect(m.run).not.toHaveBeenCalled()
  })
  it('프로젝트 목록을 못 읽었으면 500 — 없는 프로젝트로 위장하지 않고 WBS 를 읽지 않는다(CC6)', async () => {
    m.listProjectsWithState.mockResolvedValue({ projects: [], degraded: true })
    expect((await POST(post({ projectId: 'p1', message: '실적 80' }))).status).toBe(500)
    expect(m.getComputedWbs).not.toHaveBeenCalled()
  })
})

describe('/api/chat/command — 상위 작업 펼침 판정(길잡이 2차 §6.1)', () => {
  const leaf = (owners: { team: string; kind: 'primary' }[]) => ({ id: 'l', children: [], owners, devWorkflow: false, agentDelegated: false, stage: null })
  it('행위자로 만든 판정을 파이프라인에 넘긴다 — 멤버는 남의 팀 작업이 not_owner', async () => {
    m.getActor.mockResolvedValue(makeActor({ projectWorkspace: new Map([['p1', 'ws-1']]), projectRoles: new Map([['p1', 'member']]), rosterTeams: new Map([['p1', { teamIds: ['t-A'], teamCodes: ['A'] }]]) }))
    expect((await POST(post({ projectId: 'p1', message: '설계 완료 처리해줘' }))).status).toBe(200)
    const judge = m.run.mock.calls[0][3] as (l: unknown, pct: number) => string | null
    expect(judge(leaf([{ team: 'A', kind: 'primary' }]), 100)).toBeNull()
    expect(judge(leaf([{ team: 'B', kind: 'primary' }]), 100)).toBe('not_owner')
  })
  it('행위자를 못 읽으면 500 이 아니라 error 안내 — WBS·파이프라인을 부르지 않는다(fail-closed)', async () => {
    m.getActor.mockRejectedValueOnce(new Error('db down'))
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await POST(post({ projectId: 'p1', message: '설계 완료 처리해줘' }))
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ kind: 'error' })
    expect(m.getComputedWbs).not.toHaveBeenCalled(); expect(m.run).not.toHaveBeenCalled()
    expect(err).toHaveBeenCalled()
    err.mockRestore()
  })
})
