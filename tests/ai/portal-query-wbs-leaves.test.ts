import { beforeEach, describe, expect, it, vi } from 'vitest'
// screen.portal('wbs', { mode: 'leaves' }) 가 읽기 도구 list_wbs_leaves 로 간다(어시스턴트 길잡이 Task 5).

const mocks = vi.hoisted(() => ({
  execute: vi.fn(),
  get: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/server', () => ({ createServerClient: async () => ({}) }))
vi.mock('@/lib/authz', () => ({ getActor: async () => ({ userId: 'u-1' }), requireProjectMember: vi.fn() }))
vi.mock('@/lib/authz/accessScope', () => ({
  createSupabaseAccessScopeResolver: () => ({
    resolve: async () => ({ ok: true, scope: {
      allowedProjectIds: ['p1'], workspaceIds: ['ws-1'], isSuperuser: false, capabilities: ['wbs:read'],
    } }),
  }),
}))
vi.mock('@/lib/calendar/viewZone', () => ({ viewTimezone: async () => ({ ok: true, timeZone: 'Asia/Seoul' }) }))
vi.mock('@/lib/ai/chat/default-registry', () => ({ createDefaultChatToolRegistry: () => ({}) }))
vi.mock('@/lib/ai/chat/tool-modules', () => ({
  gateChatTools: async () => ({ registry: { get: mocks.get }, capabilities: ['wbs:read'] }),
}))

import { executePortalQuery } from '@/lib/ai/agent/portal-query'

beforeEach(() => {
  vi.clearAllMocks()
  mocks.execute.mockResolvedValue({ ok: true, result: { facts: { projectFound: true, leafCount: 3 }, records: [] } })
  mocks.get.mockReturnValue({ name: 'list_wbs_leaves', execute: mocks.execute })
})

const base = { userId: 'u-1', workspaceId: 'ws-1', projectId: 'p1', action: 'wbs' as const }

describe("portal wbs mode 'leaves'", () => {
  it('itemId 를 list_wbs_leaves 도구로 넘기고 도구 결과를 그대로 돌려준다', async () => {
    const out = await executePortalQuery({ ...base, params: { mode: 'leaves', itemId: 'A' } })
    expect(mocks.get).toHaveBeenCalledWith('list_wbs_leaves')
    expect(mocks.execute).toHaveBeenCalledWith({ projectId: 'p1', itemId: 'A' }, expect.objectContaining({ userId: 'u-1', allowedProjectIds: ['p1'] }))
    expect(out).toMatchObject({ ok: true, action: 'wbs', data: { facts: { leafCount: 3 } } })
  })

  it('query 만 있으면 query 를 넘긴다', async () => {
    await executePortalQuery({ ...base, params: { mode: 'leaves', query: '기초 공사' } })
    expect(mocks.execute).toHaveBeenCalledWith({ projectId: 'p1', query: '기초 공사' }, expect.anything())
  })

  it('도구가 게이트에 막혀 없으면(모듈 꺼짐·권한 없음) 오류로 닫는다', async () => {
    mocks.get.mockReturnValueOnce(undefined)
    const out = await executePortalQuery({ ...base, params: { mode: 'leaves', itemId: 'A' } })
    expect(out.ok).toBe(false)
    expect(mocks.execute).not.toHaveBeenCalled()
  })

  it('도구 오류(접근 거부 등)는 그대로 오류로 낸다', async () => {
    mocks.execute.mockResolvedValueOnce({ ok: false, error: { code: 'ACCESS_DENIED', message: '요청한 프로젝트 데이터에 접근할 수 없습니다.' } })
    const out = await executePortalQuery({ ...base, params: { mode: 'leaves', itemId: 'A' } })
    expect(out).toMatchObject({ ok: false, error: '요청한 프로젝트 데이터에 접근할 수 없습니다.' })
  })
})
