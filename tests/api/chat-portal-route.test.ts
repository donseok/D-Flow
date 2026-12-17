import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  requireScopedSessionModule: vi.fn(),
  executePortalQuery: vi.fn(),
}))

vi.mock('@/lib/auth', () => ({ getSession: mocks.getSession }))
vi.mock('@/lib/modules/scopedSession', () => ({ requireScopedSessionModule: mocks.requireScopedSessionModule }))
vi.mock('@/lib/ai/agent/portal-query', async () => {
  const actual = await vi.importActual<typeof import('@/lib/ai/agent/portal-query')>('@/lib/ai/agent/portal-query')
  return { ...actual, executePortalQuery: mocks.executePortalQuery }
})

import { ERR_MODULE_DISABLED } from '@/lib/authz/errors'
import { POST } from '@/app/api/chat/agent/portal/route'

function req(body: unknown) {
  return new NextRequest('http://localhost/api/chat/agent/portal', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.getSession.mockResolvedValue({ id: 'u-1', email: 'u@test.local' })
  mocks.requireScopedSessionModule.mockResolvedValue({ ok: true, workspaceId: 'ws-1' })
  mocks.executePortalQuery.mockResolvedValue({ ok: true, action: 'overview', data: { projects: [] } })
})

describe('/api/chat/agent/portal', () => {
  it('비인증 요청은 401 로 거절한다', async () => {
    mocks.getSession.mockResolvedValueOnce(null)
    const res = await POST(req({ workspaceId: 'ws-1', action: 'overview' }))
    expect(res.status).toBe(401)
  })

  it('chatbot 모듈이 꺼진 범위에서는 404 ERR_MODULE_DISABLED 로 거부한다', async () => {
    mocks.requireScopedSessionModule.mockResolvedValueOnce({ ok: false, status: 404, error: ERR_MODULE_DISABLED })
    const res = await POST(req({ workspaceId: 'ws-1', action: 'overview' }))
    expect(res.status).toBe(404)
    expect((await res.json()).error).toBe(ERR_MODULE_DISABLED)
    expect(mocks.executePortalQuery).not.toHaveBeenCalled()
  })

  it('알 수 없는 액션은 400 으로 거절한다', async () => {
    const res = await POST(req({ workspaceId: 'ws-1', action: 'drop_table' }))
    expect(res.status).toBe(400)
    expect(mocks.executePortalQuery).not.toHaveBeenCalled()
  })

  it('유효한 액션은 범위 검증된 workspaceId·projectId 로 포털 조회기에 전달한다', async () => {
    mocks.executePortalQuery.mockResolvedValueOnce({
      ok: true,
      action: 'minutes_search',
      data: { query: '결제', vectorMatches: [], keywordMatches: [{ minuteId: 'm-1', title: '결제 회의' }] },
    })
    const res = await POST(req({ workspaceId: 'ws-1', projectId: 'p-1', action: 'minutes_search', params: { query: '결제' } }))
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ok: true, action: 'minutes_search' })
    expect(mocks.executePortalQuery).toHaveBeenCalledWith({
      userId: 'u-1',
      workspaceId: 'ws-1',
      projectId: 'p-1',
      action: 'minutes_search',
      params: { query: '결제' },
    })
  })
})
