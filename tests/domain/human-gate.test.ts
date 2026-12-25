// 결정 대기 알림(2026-12-25)의 순수 판정: 언제 새로 부르는가, 같은 부름인가, 무엇이라고 적는가.
import { describe, expect, it } from 'vitest'
import { GATE_NOTE_MAX, humanGateDetail, humanGateKey, isNewHumanGate } from '@/lib/domain/humanGate'

const working = { heartbeat_phase: 'build', heartbeat_note: null, last_heartbeat_at: '2026-12-25T01:00:00Z', updated_at: '2026-12-25T00:50:00Z' }
const waiting = { ...working, heartbeat_phase: 'blocked', heartbeat_note: '지울까요?' }

describe('isNewHumanGate', () => {
  it('일하다가 결정 대기로 바뀌면 부른다 — 신호가 한 번도 없던 주문도', () => {
    expect(isNewHumanGate(working, 'blocked', '지울까요?')).toBe(true)
    expect(isNewHumanGate(working, 'blocked', null)).toBe(true)
    expect(isNewHumanGate({}, 'blocked', null)).toBe(true)
  })
  it('같은 질문의 되풀이는 부르지 않고, 질문이 달라지면 다시 부른다', () => {
    expect(isNewHumanGate(waiting, 'blocked', '지울까요?')).toBe(false)
    expect(isNewHumanGate({ ...waiting, heartbeat_note: null }, 'blocked', null)).toBe(false)
    expect(isNewHumanGate(waiting, 'blocked', '배포할까요?')).toBe(true)
  })
  it('결정 대기가 아닌 신호는 부르지 않는다', () => {
    expect(isNewHumanGate(working, 'build', null)).toBe(false)
    expect(isNewHumanGate(waiting, null, null)).toBe(false)
  })
})

describe('humanGateKey', () => {
  it('직전 신호가 같으면 같은 열쇠, 그 뒤 신호가 있었으면 다른 열쇠', () => {
    expect(humanGateKey('o1', working)).toBe(`work.human_gate:o1:${Date.parse('2026-12-25T01:00:00Z')}`)
    expect(humanGateKey('o1', { ...working, last_heartbeat_at: '2026-12-25T02:00:00Z' })).not.toBe(humanGateKey('o1', working))
    expect(humanGateKey('o2', working)).not.toBe(humanGateKey('o1', working))
  })
  it('심박이 없던 주문은 착수·진행 보고가 올린 시각을 쓴다', () => {
    expect(humanGateKey('o1', { last_heartbeat_at: null, updated_at: '2026-12-25T00:50:00Z' })).toBe(`work.human_gate:o1:${Date.parse('2026-12-25T00:50:00Z')}`)
  })
})

describe('humanGateDetail', () => {
  it('누구의 어느 에이전트인지와 질문을 적는다', () => {
    expect(humanGateDetail({ agent: 'kim/mbp-1/w2', ownerName: '이점유' }, '옛 표를 지울까요? (A) 지움 / (B) 둠'))
      .toBe('결정 대기 — 이점유의 에이전트(kim/mbp-1/w2) · 옛 표를 지울까요? (A) 지움 / (B) 둠')
    expect(humanGateDetail({ agent: 'kim/mbp-1/w2', ownerName: null }, '지울까요?')).toBe('결정 대기 — kim/mbp-1/w2 · 지울까요?')
    expect(humanGateDetail({ agent: null, ownerName: null }, null)).toBe('결정 대기 — 작업 PC · 사람의 답을 기다리고 있습니다')
  })
  it('줄바꿈은 한 줄로 펴고, 긴 질문은 글자 단위로 자른다', () => {
    expect(humanGateDetail({ agent: 'a', ownerName: null }, '첫 줄\n  둘째 줄')).toBe('결정 대기 — a · 첫 줄 둘째 줄')
    expect(humanGateDetail({ agent: 'a', ownerName: null }, '😀'.repeat(GATE_NOTE_MAX))).toBe(`결정 대기 — a · ${'😀'.repeat(GATE_NOTE_MAX)}`)
    expect(humanGateDetail({ agent: 'a', ownerName: null }, '😀'.repeat(GATE_NOTE_MAX + 1))).toBe(`결정 대기 — a · ${'😀'.repeat(GATE_NOTE_MAX)}…`)
  })
})
