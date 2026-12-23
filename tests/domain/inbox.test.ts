import { describe, it, expect } from 'vitest'
import {
  NOTIFICATION_CATALOG, categoryOf, isTypeEnabled, normalizeRecipientUserIds,
} from '@/lib/domain/inbox'

describe('notification catalog', () => {
  it('전 타입이 5개 카테고리 안에 있다', () => {
    const cats = new Set(Object.values(NOTIFICATION_CATALOG).map(c => c.category))
    for (const c of cats) expect(['work', 'issue', 'meeting', 'announce', 'system']).toContain(c)
  })
  // SP5b(의도적 수정 표): 다단계 승인의 중간 단계 통과(work.approval_step)도 다음 단계 승인 요청이다
  it('REQUIRED 는 승인 요청류 셋뿐이다', () => {
    const required = Object.entries(NOTIFICATION_CATALOG).filter(([, c]) => c.required).map(([t]) => t)
    expect(required.sort()).toEqual(['work.approval_step', 'work.rejected', 'work.reported'])
  })
  it('categoryOf — issue.assigned 는 issue', () => {
    expect(categoryOf('issue.assigned')).toBe('issue')
  })
})

describe('isTypeEnabled — 조회 시점 필터', () => {
  it('prefs 없으면 카탈로그 기본값', () => {
    expect(isTypeEnabled(undefined, 'issue.assigned')).toBe(true)
    expect(isTypeEnabled(undefined, 'work.progress')).toBe(false)
  })
  it('prefs 가 기본값을 뒤집는다', () => {
    expect(isTypeEnabled({ 'issue.assigned': false }, 'issue.assigned')).toBe(false)
    expect(isTypeEnabled({ 'work.progress': true }, 'work.progress')).toBe(true)
  })
  it('REQUIRED 는 끌 수 없다', () => {
    expect(isTypeEnabled({ 'work.reported': false }, 'work.reported')).toBe(true)
  })
  // 2026-12-23 끊김 알림 — 카탈로그에 없으면 알림함이 fail-closed 로 숨긴다(만들어도 보이지 않는다)
  it('끊김 알림(work.offline)은 기본으로 보이고 각자 끌 수 있다', () => {
    const type = 'work.offline' as import('@/lib/domain/inbox').NotificationType
    expect(isTypeEnabled(undefined, type)).toBe(true)
    expect(isTypeEnabled({ 'work.offline': false }, type)).toBe(false)
  })
  it('카탈로그 밖 타입은 false — throw 없이 fail-closed', () => {
    const unknown = 'meeting.unknown' as unknown as import('@/lib/domain/inbox').NotificationType
    expect(() => isTypeEnabled(undefined, unknown)).not.toThrow()
    expect(isTypeEnabled(undefined, unknown)).toBe(false)
  })
})

describe('normalizeRecipientUserIds', () => {
  it('중복·null 제거, 행위자 제외', () => {
    expect(normalizeRecipientUserIds(['u1', 'u1', null, 'u2', 'u3'], 'u2')).toEqual(['u1', 'u3'])
  })
  it('행위자 없으면 전원 유지', () => {
    expect(normalizeRecipientUserIds(['u1', 'u2'], null)).toEqual(['u1', 'u2'])
  })
})
