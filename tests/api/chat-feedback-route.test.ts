import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  requireScopedSessionModule: vi.fn(),
  insert: vi.fn(),
}))

vi.mock('@/lib/auth', () => ({ getSession: mocks.getSession }))
vi.mock('@/lib/modules/scopedSession', () => ({ requireScopedSessionModule: mocks.requireScopedSessionModule }))
vi.mock('@/lib/supabase/server', () => ({
  createServerClient: async () => ({
    from: () => ({ insert: mocks.insert }),
  }),
}))

import { ERR_MODULE_DISABLED } from '@/lib/authz/errors'
import { POST } from '@/app/api/chat/feedback/route'

function req(body: unknown) {
  return new NextRequest('http://localhost/api/chat/feedback', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

beforeEach(() => {
  mocks.getSession.mockResolvedValue({ id: 'u-1' })
  mocks.requireScopedSessionModule.mockResolvedValue({ ok: true, workspaceId: 'ws-1' })
  mocks.insert.mockResolvedValue({ error: null })
})

afterEach(() => { vi.clearAllMocks() })

describe('/api/chat/feedback', () => {
  it('chatbot 모듈이 꺼진 범위에서는 404 ERR_MODULE_DISABLED 로 거부한다', async () => {
    mocks.requireScopedSessionModule.mockResolvedValueOnce({ ok: false, status: 404, error: ERR_MODULE_DISABLED })
    const res = await POST(req({ workspaceId: 'ws-1', turnId: 't1', score: 5, source: 'USER' }))
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: ERR_MODULE_DISABLED })
    expect(mocks.insert).not.toHaveBeenCalled()
  })

  it('4~5점은 대화 본문과 코멘트를 버리고 점수만 저장하며, 1~3점은 함께 저장한다', async () => {
    const high = await POST(req({
      workspaceId: 'ws-1', turnId: 't1', score: 5, source: 'USER',
      commentTxt: '무시되어야 함', convJson: '{"v":1}',
    }))
    expect(high.status).toBe(200)
    expect(await high.json()).toEqual({ saved: true, conversationSaved: false })
    expect(mocks.insert).toHaveBeenLastCalledWith(expect.objectContaining({
      user_id: 'u-1', workspace_id: 'ws-1', score: 5, comment_txt: null, conv_json: null,
    }))

    const low = await POST(req({
      workspaceId: 'ws-1', turnId: 't2', score: 2, source: 'ASKED',
      commentTxt: '필터가 안 맞았어요', convJson: '{"v":1,"items":[]}',
    }))
    expect(low.status).toBe(200)
    expect(await low.json()).toEqual({ saved: true, conversationSaved: true })
    expect(mocks.insert).toHaveBeenLastCalledWith(expect.objectContaining({
      score: 2, source: 'ASKED', comment_txt: '필터가 안 맞았어요', conv_json: { v: 1, items: [] },
    }))
  })

  it('범위 밖 점수·잘못된 source·잘못된 convJson 은 400 을 반환한다', async () => {
    expect((await POST(req({ workspaceId: 'ws-1', turnId: 't1', score: 6, source: 'USER' }))).status).toBe(400)
    expect((await POST(req({ workspaceId: 'ws-1', turnId: 't1', score: 3, source: 'BAD' }))).status).toBe(400)
    expect((await POST(req({ workspaceId: 'ws-1', turnId: 't1', score: 2, source: 'USER', convJson: 'not-json' }))).status).toBe(400)
  })
})
