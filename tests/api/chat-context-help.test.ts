import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

// /api/chat/context 의 도움말 분기(스펙 2026-12-18 §5.3·§5.4) — ?help= 만이면 옛 경로(searchManual hits) 그대로,
// ?help=&helpKind=find|read 면 { text }, help 가 없는 일반 응답에는 hints. 등급은 manualViewer(getActorViewState) 하나로 정한다.
// 관문·문맥·모델 목록은 흉내 내고 매뉴얼(장·힌트·검색)은 실제 모듈을 태운다.
const mocks = vi.hoisted(() => ({
  getActorViewState: vi.fn(),
  requireScopedSessionModule: vi.fn(),
  moduleSetFor: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth', () => ({ getSession: vi.fn(async () => ({ id: 'u1' })) }))
vi.mock('@/lib/authz', () => ({ getActorViewState: mocks.getActorViewState }))
vi.mock('@/lib/ai/legacyChatGate', () => ({ legacyChatProjectGate: vi.fn(async () => null) }))
vi.mock('@/lib/modules/scopedSession', () => ({ requireScopedSessionModule: mocks.requireScopedSessionModule }))
vi.mock('@/lib/ai/knowledge', () => ({ buildBotContext: vi.fn(async () => ({ currentProject: null, totalProjects: 1 })) }))
vi.mock('@/lib/modules/gate', async (orig) => {
  const real = await orig<typeof import('@/lib/modules/gate')>()
  mocks.moduleSetFor.mockImplementation(real.moduleSetFor)
  return { ...real, moduleSetFor: mocks.moduleSetFor }
})
vi.mock('@/lib/ai/llm-override', async (orig) => ({ ...(await orig<typeof import('@/lib/ai/llm-override')>()), listChatModels: vi.fn(async () => []) }))

import { GET } from '@/app/api/chat/context/route'
import { manualChapter } from '@/lib/manual/chapters'
import { HELP_READ_NONE } from '@/lib/manual/helpServer'
import { makeActor, makeAdminActor } from '../fixtures/actor'

const get = (qs: string) => GET(new NextRequest(`http://l/api/chat/context?${qs}`))

beforeEach(() => {
  mocks.getActorViewState.mockResolvedValue({ actor: makeActor(), degraded: false })
  mocks.requireScopedSessionModule.mockResolvedValue({ ok: true, workspaceId: 'ws-1' })
})
afterEach(() => { vi.clearAllMocks() })

describe('/api/chat/context — 도움말', () => {
  it('?help=간트&helpKind=find → 200 { text } (help find 글)', async () => {
    const res = await get('workspaceId=ws-1&help=간트&helpKind=find')
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    const body = await res.json()
    expect(Object.keys(body)).toEqual(['text'])
    expect(body.text).toMatch(/^p\.wbs\t작업 계획\t/m)
  })

  it('?help=간트(helpKind 없음) → 옛 경로 그대로 { hits }', async () => {
    const res = await get('workspaceId=ws-1&help=간트')
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(Object.keys(body)).toEqual(['hits'])
    expect(Array.isArray(body.hits)).toBe(true)
    expect(body.hits.length).toBeGreaterThan(0)
    expect(body.hits[0]).toHaveProperty('excerpt')
  })

  it('helpKind=read → 볼 수 있는 절은 [도움말: …] 로 시작, 관리자 장은 멤버에게 없는 절과 같은 답', async () => {
    const wbs = manualChapter('wbs')!.sections[0]
    const ok = await (await get(`workspaceId=ws-1&help=${encodeURIComponent(`wbs#${wbs.id}`)}&helpKind=read`)).json()
    expect(ok.text).toMatch(/^\[도움말: WBS와 간트 > /)
    const admin = manualChapter('project-admin')!.sections[0]
    const q = `workspaceId=ws-1&help=${encodeURIComponent(`project-admin#${admin.id}`)}&helpKind=read`
    expect((await (await get(q)).json()).text).toBe(HELP_READ_NONE)
    mocks.getActorViewState.mockResolvedValue({ actor: makeAdminActor('p1'), degraded: false })
    expect((await (await get(q)).json()).text).toMatch(/^\[도움말: 프로젝트 관리자 > /)
  })

  it('권한 판독이 열화되면(uncertain) 멤버 등급으로 좁힌다 — 관리자 장을 읽지 못한다', async () => {
    mocks.getActorViewState.mockResolvedValue({ actor: null, degraded: true })
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const admin = manualChapter('project-admin')!.sections[0]
    const res = await get(`workspaceId=ws-1&help=${encodeURIComponent(`project-admin#${admin.id}`)}&helpKind=read`)
    expect((await res.json()).text).toBe(HELP_READ_NONE)
    const find = await (await get('workspaceId=ws-1&help=주 시작 요일&helpKind=find')).json()
    expect(find.text).not.toContain('project-admin#')
    spy.mockRestore()
  })

  it('모르는 helpKind → 400', async () => {
    const res = await get('workspaceId=ws-1&help=간트&helpKind=card')
    expect(res.status).toBe(400)
  })

  it('일반 응답에 hints 배열 — 프로젝트 밖이면 p.* 에 projectOnly, 본문은 없다', async () => {
    const res = await get('workspaceId=ws-1')
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(Array.isArray(body.hints)).toBe(true)
    const wbs = body.hints.find((h: { id: string }) => h.id === 'p.wbs')
    expect(wbs).toMatchObject({ id: 'p.wbs', chapter: 'wbs', projectOnly: true })
    expect(wbs.tasks[0]).toEqual({ title: expect.any(String), ref: expect.stringMatching(/^wbs#/) })
    expect(body).toHaveProperty('agent')
    expect(body).toHaveProperty('minutesEnabled')
  })

  it('워크스페이스 모듈 목록을 못 읽으면 닫고(core 화면만) 그 사실을 로그로 남긴다', async () => {
    mocks.moduleSetFor.mockRejectedValueOnce(new Error('db down'))
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await get('workspaceId=ws-1')
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.minutesEnabled).toBe(false)
    expect(body.hints.some((h: { id: string }) => h.id === 'p.wiki')).toBe(false)   // 비core 모듈 화면은 내지 않는다
    expect(body.hints.some((h: { id: string }) => h.id === 'p.wbs')).toBe(true)
    expect(spy).toHaveBeenCalledWith(expect.stringContaining('[assistant] /api/chat/context 워크스페이스 모듈'), expect.any(Error))
    spy.mockRestore()
  })

  it('일반 응답의 viewerId 는 actor 의 userId — 대화 유지 열쇠(길잡이 2차 §7.1)', async () => {
    mocks.getActorViewState.mockResolvedValue({ actor: { ...makeActor(), userId: 'viewer-7' }, degraded: false })
    const body = await (await get('workspaceId=ws-1')).json()
    expect(body.viewerId).toBe('viewer-7')
  })

  it('actor 를 못 읽으면 viewerId 는 null — 저장·복원하지 않는다', async () => {
    mocks.getActorViewState.mockResolvedValue({ actor: null, degraded: true })
    const body = await (await get('workspaceId=ws-1')).json()
    expect(body).toHaveProperty('viewerId', null)
  })

  it('프로젝트 안이면 projectOnly 없음', async () => {
    const res = await get('projectId=p1&workspaceId=ws-1')
    const body = await res.json()
    expect(body.hints.find((h: { id: string }) => h.id === 'p.wbs')?.projectOnly).toBeUndefined()
  })
})
