import { describe, expect, it } from 'vitest'
import {
  buildHubRowPresenceMap,
  onlineHubUsers,
  parseHubActivity,
  type HubPresencePeer,
} from '@/lib/domain/hubPresence'

const peer = (over: Partial<HubPresencePeer>): HubPresencePeer => ({
  connKey: 'u:1',
  userId: 'u2',
  name: '김민수',
  itemId: 'a1',
  activity: 'prompt',
  ts: 100,
  ...over,
})

describe('parseHubActivity', () => {
  it('허용된 활동 종류만 통과하고 알 수 없는 값은 빈 문자열로 접는다', () => {
    expect(parseHubActivity('prompt')).toBe('prompt')
    expect(parseHubActivity('note')).toBe('note')
    expect(parseHubActivity('detail')).toBe('detail')
    expect(parseHubActivity('delegating')).toBe('delegating')
    expect(parseHubActivity('')).toBe('')
    expect(parseHubActivity('unknown')).toBe('')
    expect(parseHubActivity(42)).toBe('')
  })
})

describe('buildHubRowPresenceMap', () => {
  it('본인을 제외하고, 같은 사용자의 다중 탭은 최신(ts 최대) 위치 1건만 남긴다', () => {
    const map = buildHubRowPresenceMap([
      peer({ connKey: 'u1:a', userId: 'u1', name: '나', itemId: 'a1', ts: 300 }),
      peer({ connKey: 'u2:a', userId: 'u2', name: '김민수', itemId: 'a1', activity: 'prompt', ts: 100 }),
      peer({ connKey: 'u2:b', userId: 'u2', name: '김민수', itemId: 'a2', activity: 'note', ts: 200 }),
      peer({ connKey: 'u3:a', userId: 'u3', name: '박영희', itemId: 'a2', activity: 'detail', ts: 150 }),
      peer({ connKey: 'u4:a', userId: 'u4', name: '이철수', itemId: '', activity: '', ts: 400 }),
    ], 'u1')

    expect(map.has('a1')).toBe(false)
    expect(map.get('a2')?.map(p => `${p.userId}:${p.activity}`)).toEqual(['u2:note', 'u3:detail'])
  })

  it('한 행에 여러 명이 겹치면 도착 순서와 무관하게 이름 가나다순으로 고정한다', () => {
    const map = buildHubRowPresenceMap([
      peer({ connKey: 'u3:1', userId: 'u3', name: '홍길동', itemId: 'a1', ts: 10 }),
      peer({ connKey: 'u2:1', userId: 'u2', name: '강감찬', itemId: 'a1', ts: 20 }),
      peer({ connKey: 'u4:1', userId: 'u4', name: '박문수', itemId: 'a1', ts: 30 }),
    ], 'u1')
    expect(map.get('a1')?.map(p => p.name)).toEqual(['강감찬', '박문수', '홍길동'])
  })
})

describe('onlineHubUsers', () => {
  it('본인을 선두로 고정하고, 타 사용자는 userId 단위 dedupe + 가나다순으로 정렬한다', () => {
    const list = onlineHubUsers([
      peer({ connKey: 'u3:1', userId: 'u3', name: '홍길동' }),
      peer({ connKey: 'u1:1', userId: 'u1', name: '나' }),
      peer({ connKey: 'u2:1', userId: 'u2', name: '강감찬' }),
      peer({ connKey: 'u2:2', userId: 'u2', name: '강감찬' }),
    ], { id: 'u1', name: '나' })
    expect(list).toEqual([
      { userId: 'u1', name: '나' },
      { userId: 'u2', name: '강감찬' },
      { userId: 'u3', name: '홍길동' },
    ])
  })

  it('presence 동기화 전(빈 peers)에도 본인은 즉시 목록에 올라온다', () => {
    expect(onlineHubUsers([], { id: 'u1', name: '돈석' })).toEqual([{ userId: 'u1', name: '돈석' }])
    expect(onlineHubUsers([], null)).toEqual([])
  })
})
