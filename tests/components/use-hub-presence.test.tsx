// @vitest-environment jsdom
// useHubPresence — 위임·승인 프레즌스 private 채널(0007 정책 허용 토픽 project-<pid>-presence-agents) 검증.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { HubActivityKind, HubPresencePeer } from '@/lib/domain/hubPresence'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

type SubscribeCb = (status: string) => void

const h = vi.hoisted(() => ({
  session: { user: { id: 'u1' } } as { user: { id: string } } | null,
  calls: [] as string[],
  channelName: '' as string,
  channelOpts: null as unknown,
  subscribeCb: null as SubscribeCb | null,
  syncCb: null as (() => void) | null,
  state: {} as Record<string, { userId: string; name: string; itemId?: string; activity?: string; ts?: number }[]>,
  track: vi.fn(),
  removeChannel: vi.fn(),
}))

vi.mock('@/lib/supabase/client', () => ({
  createBrowserClient: () => {
    const channel = {
      on: (_type: string, _filter: unknown, cb: () => void) => { h.syncCb = cb; return channel },
      subscribe: (cb: SubscribeCb) => { h.subscribeCb = cb; return channel },
      presenceState: () => h.state,
      track: h.track,
    }
    return {
      auth: { getSession: async () => ({ data: { session: h.session } }) },
      realtime: { setAuth: () => { h.calls.push('setAuth') } },
      channel: (name: string, opts: unknown) => {
        h.calls.push('channel')
        h.channelName = name
        h.channelOpts = opts
        return channel
      },
      removeChannel: h.removeChannel,
    }
  },
}))

const { useHubPresence } = await import('@/components/agent-hub/useHubPresence')

const PID = 'a1b2c3d4-0000-4000-8000-000000000001'
const ME = { id: 'u1', name: 'alice' }
let peers: HubPresencePeer[] = []

function Probe(props: { projectId: string; me: { id: string; name: string } | null; itemId: string | null; activity: HubActivityKind; enabled: boolean }) {
  peers = useHubPresence(props)
  return null
}

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  vi.useFakeTimers()
  h.session = { user: { id: 'u1' } }
  h.calls = []
  h.channelName = ''
  h.channelOpts = null
  h.subscribeCb = null
  h.syncCb = null
  h.state = {}
  h.track.mockClear()
  h.removeChannel.mockClear()
  peers = []
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.useRealTimers()
})

async function mount(props: Partial<{ projectId: string; me: { id: string; name: string } | null; itemId: string | null; activity: HubActivityKind; enabled: boolean }> = {}) {
  await act(async () => { root.render(<Probe projectId={PID} me={ME} itemId={null} activity="" enabled {...props} />) })
}

describe('useHubPresence', () => {
  it('위임·승인 presence 토픽(project-<pid>-presence-agents)을 private 로 setAuth 뒤에 연다', async () => {
    await mount()
    expect(h.channelName).toBe(`project-${PID}-presence-agents`)
    expect(h.channelOpts).toMatchObject({ config: { private: true, presence: { key: expect.stringMatching(/^u1:/) } } })
    expect(h.calls).toEqual(['setAuth', 'channel'])
  })

  it('SUBSCRIBED 에서 초기 신원·활동을 track 하고, 편집 대상 변경 시 채널 재구독 없이 디바운스 재track 한다', async () => {
    await mount()
    act(() => h.subscribeCb?.('SUBSCRIBED'))
    expect(h.track).toHaveBeenCalledTimes(1)
    expect(h.track).toHaveBeenLastCalledWith(expect.objectContaining({ userId: 'u1', name: 'alice', itemId: '', activity: '' }))

    await mount({ itemId: 'row-1', activity: 'prompt' })
    expect(h.calls).toEqual(['setAuth', 'channel']) // 재구독 없음
    await act(async () => { vi.advanceTimersByTime(150) })
    expect(h.track).toHaveBeenLastCalledWith(expect.objectContaining({ userId: 'u1', name: 'alice', itemId: 'row-1', activity: 'prompt' }))
  })

  it('sync 상태에서 타 사용자의 행·활동을 해석해 돌려준다', async () => {
    await mount()
    h.state = {
      'u2:tab1': [{ userId: 'u2', name: 'bob', itemId: 'row-9', activity: 'prompt', ts: 500 }],
      'u3:tab1': [{ userId: 'u3', name: 'carol', itemId: 'row-9', activity: 'bogus', ts: 600 }],
    }
    act(() => h.syncCb?.())
    expect(peers).toEqual([
      { connKey: 'u2:tab1', userId: 'u2', name: 'bob', itemId: 'row-9', activity: 'prompt', ts: 500 },
      { connKey: 'u3:tab1', userId: 'u3', name: 'carol', itemId: 'row-9', activity: '', ts: 600 },
    ])
  })

  it('언마운트에서 removeChannel', async () => {
    await mount()
    act(() => root.unmount())
    expect(h.removeChannel).toHaveBeenCalledTimes(1)
    root = createRoot(container)
  })

  it.each([
    ['enabled=false', { enabled: false }],
    ['me=null', { me: null }],
    ['잘못된 pid', { projectId: 'not-a-uuid' }],
  ])('%s 면 채널을 만들지 않는다', async (_label, props) => {
    await mount(props)
    expect(h.calls).not.toContain('channel')
    expect(peers).toEqual([])
  })
})
