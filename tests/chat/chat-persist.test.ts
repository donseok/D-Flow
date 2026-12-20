// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  PERSIST_MAX_BYTES,
  PERSIST_MAX_MESSAGES,
  PERSIST_PREFIX,
  clearAllPersisted,
  clearPersisted,
  loadPersisted,
  persistKey,
  savePersisted,
  sessionStore,
} from '@/components/chat/chatPersist'
import type { Msg, SavedThread } from '@/components/chat/chatTypes'
import type { TurnRecord } from '@/lib/ai/agent/types'

/* 대화 유지(길잡이 2차 §7.1) — 지금 열린 대화 묶음을 탭의 sessionStorage 에 비추고, 새로 고침 뒤 한 번 되살린다.
   열쇠에 사용자 id 가 들어가 같은 탭의 다른 사용자는 앞 사람의 대화를 보지 못한다. 깨진 값·용량 초과는 버리고 경고만 남긴다. */

class MemoryStorage implements Storage {
  map = new Map<string, string>()
  get length() { return this.map.size }
  key(i: number) { return [...this.map.keys()][i] ?? null }
  getItem(k: string) { return this.map.has(k) ? this.map.get(k)! : null }
  setItem(k: string, v: string) { this.map.set(k, String(v)) }
  removeItem(k: string) { this.map.delete(k) }
  clear() { this.map.clear() }
}

const STATE = { version: 1 as const, lastEntities: [], lastDomains: [] }
const turn = (i: number): TurnRecord => ({ question: `q${i}`, messages: [], answer: `a${i}` })
const thread = (messages: Msg[], agentHistory: TurnRecord[] = []): SavedThread => ({ messages, state: STATE, agentHistory })
const TK = JSON.stringify([JSON.stringify(['ws-1']), null, ''])

let warn: ReturnType<typeof vi.spyOn>
beforeEach(() => { warn = vi.spyOn(console, 'warn').mockImplementation(() => {}) })
afterEach(() => { warn.mockRestore() })

describe('persistKey', () => {
  it('접두:사용자:대화 열쇠', () => {
    expect(PERSIST_PREFIX).toBe('dflow.chat.v1')
    expect(persistKey('u1', TK)).toBe(`dflow.chat.v1:u1:${TK}`)
  })
})

describe('savePersisted → loadPersisted', () => {
  it('왕복: at 은 Date, 그림 없음, pending → expired, ui 잠김, 할 일 칸 빠짐, 상태·이력 유지', () => {
    const s = new MemoryStorage()
    const at = new Date('2026-12-20T01:02:03.000Z')
    const key = persistKey('u1', TK)
    savePersisted(s, key, thread([
      { id: 1, kind: 'user', role: 'user', content: '안녕', at, images: [{ id: 'i1', name: 'a.png', url: 'data:image/png;base64,AAAA' }] },
      {
        id: 2, role: 'assistant', content: '', command: '설계 완료', proposalState: 'pending',
        proposal: { kind: 'disambiguate', targetQuery: '설계', candidates: [] },
      },
      { id: 3, role: 'assistant', content: '골라 주세요', ui: { type: 'confirm', text: '진행할까요?' } as unknown as Msg['ui'] },
      { id: 4, kind: 'tasks', role: 'assistant', content: '', tasks: { screenId: null, screenName: '작업 계획', items: [] } },
      { id: 5, role: 'assistant', content: '끝', proposalState: 'applied' },
    ], [turn(1)]))
    expect(s.getItem(key)).not.toContain('data:image')
    const back = loadPersisted(s, key)!
    expect(back).not.toBeNull()
    expect(back.messages.map(m => m.id)).toEqual([1, 2, 3, 5])
    expect(back.messages[0].at).toBeInstanceOf(Date)
    expect(back.messages[0].at!.toISOString()).toBe(at.toISOString())
    expect(back.messages[0].images).toBeUndefined()
    expect(back.messages[1].proposalState).toBe('expired')
    expect(back.messages[2].uiLocked).toBe(true)
    expect(back.messages[3].proposalState).toBe('applied')
    expect(back.state).toEqual(STATE)
    expect(back.agentHistory).toEqual([turn(1)])
    expect(warn).not.toHaveBeenCalled()
  })

  it('펼친 제안(bulk)의 pending 도 expired', () => {
    const s = new MemoryStorage()
    const key = persistKey('u1', TK)
    savePersisted(s, key, thread([{
      id: 1, role: 'assistant', content: '', command: '설계 모두 완료', proposalState: 'pending',
      proposal: { kind: 'bulk' } as unknown as Msg['proposal'],
    }]))
    expect(loadPersisted(s, key)!.messages[0].proposalState).toBe('expired')
  })

  it('메시지 31개 → 마지막 30개, AI 이력 12턴 → 마지막 10턴', () => {
    const s = new MemoryStorage()
    const key = persistKey('u1', TK)
    const msgs: Msg[] = Array.from({ length: 31 }, (_, i) => ({ id: i + 1, role: 'user', content: `m${i + 1}` }))
    savePersisted(s, key, thread(msgs, Array.from({ length: 12 }, (_, i) => turn(i + 1))))
    const back = loadPersisted(s, key)!
    expect(PERSIST_MAX_MESSAGES).toBe(30)
    expect(back.messages).toHaveLength(30)
    expect(back.messages[0].id).toBe(2)
    expect(back.messages.at(-1)!.id).toBe(31)
    expect(back.agentHistory.map(t => t.question)).toEqual(Array.from({ length: 10 }, (_, i) => `q${i + 3}`))
  })

  it('200,000바이트를 넘으면 앞 메시지부터 버려 크기 안으로 맞춘다', () => {
    const s = new MemoryStorage()
    const key = persistKey('u1', TK)
    const big = '가'.repeat(10_000)   // UTF-8 30,000바이트
    const msgs: Msg[] = Array.from({ length: 20 }, (_, i) => ({ id: i + 1, role: 'assistant', content: big }))
    savePersisted(s, key, thread(msgs))
    const raw = s.getItem(key)!
    expect(PERSIST_MAX_BYTES).toBe(200_000)
    expect(new TextEncoder().encode(raw).length).toBeLessThanOrEqual(PERSIST_MAX_BYTES)
    const back = loadPersisted(s, key)!
    expect(back.messages.length).toBeGreaterThan(0)
    expect(back.messages.length).toBeLessThan(20)
    expect(back.messages.at(-1)!.id).toBe(20)
  })

  it('메시지 하나도 들어가지 않으면 저장하지 않고 옛 값을 지운다', () => {
    const s = new MemoryStorage()
    const key = persistKey('u1', TK)
    savePersisted(s, key, thread([{ id: 1, role: 'user', content: '작은 것' }]))
    savePersisted(s, key, thread([{ id: 2, role: 'assistant', content: '가'.repeat(100_000) }]))
    expect(s.getItem(key)).toBeNull()
  })

  it('다른 사용자의 열쇠로는 아무것도 없다', () => {
    const s = new MemoryStorage()
    savePersisted(s, persistKey('u1', TK), thread([{ id: 1, role: 'user', content: '내 대화' }]))
    expect(loadPersisted(s, persistKey('u2', TK))).toBeNull()
    expect(warn).not.toHaveBeenCalled()
  })

  it('깨진 JSON → null + 열쇠 삭제 + 경고', () => {
    const s = new MemoryStorage()
    const key = persistKey('u1', TK)
    s.setItem(key, '{not json')
    expect(loadPersisted(s, key)).toBeNull()
    expect(s.getItem(key)).toBeNull()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('[chat-persist]'), expect.anything())
  })

  it('꼴이 맞지 않으면 → null + 열쇠 삭제 + 경고', () => {
    const s = new MemoryStorage()
    const key = persistKey('u1', TK)
    for (const bad of [
      '{"messages":"x"}',
      '[]',
      'null',
      JSON.stringify({ v: 1, messages: [{ id: 'a', role: 'user', content: 'x' }], state: STATE, agentHistory: [] }),
      JSON.stringify({ v: 1, messages: [{ id: 1, role: 'bot', content: 'x' }], state: STATE, agentHistory: [] }),
      JSON.stringify({ v: 1, messages: [], state: { version: 2 }, agentHistory: [] }),
      JSON.stringify({ v: 1, messages: [], state: STATE, agentHistory: {} }),
    ]) {
      s.setItem(key, bad)
      warn.mockClear()
      expect(loadPersisted(s, key)).toBeNull()
      expect(s.getItem(key)).toBeNull()
      expect(warn).toHaveBeenCalledTimes(1)
    }
  })

  it('setItem 이 QuotaExceededError 를 던져도 예외 없음 + 열쇠 삭제 + 경고', () => {
    const s = new MemoryStorage()
    const key = persistKey('u1', TK)
    s.setItem(key, 'old')
    vi.spyOn(s, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError') })
    expect(() => savePersisted(s, key, thread([{ id: 1, role: 'user', content: 'x' }]))).not.toThrow()
    expect(s.getItem(key)).toBeNull()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('[chat-persist]'), expect.anything())
  })

  it('직렬화가 던져도(JSON.stringify) 예외 없음 + 옛 열쇠 삭제 + 경고', () => {
    const s = new MemoryStorage()
    const key = persistKey('u1', TK)
    s.setItem(key, 'old')
    const bad = { ...thread([{ id: 1, role: 'user', content: 'x' }]), state: { ...STATE, lastEntities: [BigInt(10)] as unknown as [] } }
    expect(() => savePersisted(s, key, bad)).not.toThrow()
    expect(s.getItem(key)).toBeNull()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('[chat-persist]'), expect.anything())
  })

  it('getItem 이 던져도 예외 없음 → null + 경고', () => {
    const s = new MemoryStorage()
    vi.spyOn(s, 'getItem').mockImplementation(() => { throw new DOMException('denied', 'SecurityError') })
    expect(loadPersisted(s, persistKey('u1', TK))).toBeNull()
    expect(warn).toHaveBeenCalled()
  })
})

describe('clearPersisted', () => {
  it('그 사용자의 열쇠만 지운다', () => {
    const s = new MemoryStorage()
    const other = JSON.stringify([JSON.stringify(['ws-2']), null, ''])
    savePersisted(s, persistKey('u1', TK), thread([{ id: 1, role: 'user', content: 'a' }]))
    savePersisted(s, persistKey('u1', other), thread([{ id: 1, role: 'user', content: 'b' }]))
    savePersisted(s, persistKey('u10', TK), thread([{ id: 1, role: 'user', content: 'c' }]))
    savePersisted(s, persistKey('u2', TK), thread([{ id: 1, role: 'user', content: 'd' }]))
    s.setItem('dflow.ai.width', '400')
    clearPersisted(s, 'u1')
    expect([...s.map.keys()].sort()).toEqual([persistKey('u10', TK), persistKey('u2', TK), 'dflow.ai.width'].sort())
  })

  it('key() 가 던져도 예외 없음 + 경고', () => {
    const s = new MemoryStorage()
    s.setItem(persistKey('u1', TK), 'x')
    vi.spyOn(s, 'key').mockImplementation(() => { throw new Error('boom') })
    expect(() => clearPersisted(s, 'u1')).not.toThrow()
    expect(warn).toHaveBeenCalled()
  })
})

describe('clearAllPersisted', () => {
  it('모든 사용자의 대화 열쇠를 지우고 다른 열쇠는 남긴다(로그아웃)', () => {
    const s = new MemoryStorage()
    savePersisted(s, persistKey('u1', TK), thread([{ id: 1, role: 'user', content: 'a' }]))
    savePersisted(s, persistKey('u2', TK), thread([{ id: 1, role: 'user', content: 'b' }]))
    s.setItem('dflow.ai.width', '400')
    clearAllPersisted(s)
    expect([...s.map.keys()]).toEqual(['dflow.ai.width'])
  })

  it('key() 가 던져도 예외 없음 + 경고', () => {
    const s = new MemoryStorage()
    vi.spyOn(s, 'key').mockImplementation(() => { throw new Error('boom') })
    s.setItem(persistKey('u1', TK), 'x')
    expect(() => clearAllPersisted(s)).not.toThrow()
    expect(warn).toHaveBeenCalled()
  })
})

describe('sessionStore', () => {
  it('window.sessionStorage 를 읽다 던지면(SecurityError) null + 경고', () => {
    const spy = vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => { throw new DOMException('denied', 'SecurityError') })
    expect(sessionStore()).toBeNull()
    expect(warn).toHaveBeenCalled()
    spy.mockRestore()
  })

  it('보통은 sessionStorage', () => {
    expect(sessionStore()).toBe(window.sessionStorage)
  })
})
