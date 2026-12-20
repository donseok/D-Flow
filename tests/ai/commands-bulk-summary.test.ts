// 펼친 제안의 건수·AI 에게 돌려줄 결과 글(길잡이 2차 §6.1) — 카드와 에이전트 길이 같은 셈을 쓴다.
import { describe, it, expect, vi } from 'vitest'
import { t } from '@/lib/i18n/dict'
import { agentBulkOutcome, blockedCounts, bulkAgentSummary, bulkFailText, disambiguateAgentMessage, pickLeafAgentMessage } from '@/lib/ai/commands/bulk-summary'
import type { BulkProposal, CommandCandidate } from '@/lib/ai/commands/types'

const cand = (id: string, name: string): CommandCandidate => ({
  id, name, phaseName: '설계', ownersText: 'A', currentActual: 0, displayActual: 0, plannedStart: null, plannedEnd: null,
})

const P: BulkProposal = {
  kind: 'bulk', action: 'complete', parent: { id: 'p', name: '설계', leafCount: 7 }, actualPct: 100,
  rows: [{ ...cand('a', '화면 설계'), after: 100 }, { ...cand('b', '표 설계'), after: 100 }],
  unchanged: 2,
  blocked: [
    { id: 'x', name: '남1', reason: 'not_owner' },
    { id: 'y', name: '남2', reason: 'not_owner' },
    { id: 'z', name: '잠김', reason: 'locked' },
  ],
}

describe('blockedCounts', () => {
  it('까닭별로 센다', () => {
    expect(blockedCounts(P.blocked)).toEqual({ notOwner: 2, locked: 1 })
    expect(blockedCounts([])).toEqual({ notOwner: 0, locked: 0 })
  })
})

describe('bulkAgentSummary', () => {
  it('적용·실패(이름: 까닭)·이미 같은 값·바꿀 수 없음', () => {
    const s = bulkAgentSummary(P, {
      applied: [{ id: 'a', name: '화면 설계' }],
      failed: [{ id: 'b', name: '표 설계', conflict: true }],
    }, t)
    expect(s).toBe('설계: 적용 1건, 실패 1건(표 설계: 그새 다른 사람이 바꿨습니다), 이미 같은 값 2건, 바꿀 수 없음 3건')
  })

  it('실패가 없으면 괄호를 붙이지 않는다', () => {
    const s = bulkAgentSummary(P, { applied: [{ id: 'a', name: '화면 설계' }, { id: 'b', name: '표 설계' }], failed: [] }, t)
    expect(s).toBe('설계: 적용 2건, 실패 0건, 이미 같은 값 2건, 바꿀 수 없음 3건')
  })

  it('실패 줄이 많으면 10개까지 적고 나머지는 "외 N건"', () => {
    const failed = Array.from({ length: 13 }, (_, i) => ({ id: `f${i}`, name: `작업${i}`, error: '오류' }))
    const s = bulkAgentSummary(P, { applied: [], failed }, t)
    expect(s).toContain('작업9: 오류')
    expect(s).not.toContain('작업10: 오류')
    expect(s).toContain('외 3건')
  })
})

describe('bulkFailText — 실패 줄의 까닭(문구는 사전, 결과에는 충돌 표시·서버 까닭만)', () => {
  it('충돌 표시면 사전의 충돌 문구, 서버 까닭이 있으면 그대로, 둘 다 없으면 사전의 저장 실패 문구', () => {
    expect(bulkFailText({ conflict: true }, t)).toBe('그새 다른 사람이 바꿨습니다')
    expect(bulkFailText({ error: '권한이 없습니다' }, t)).toBe('권한이 없습니다')
    expect(bulkFailText({}, t)).toBe('저장하지 못했습니다')
  })

  it('AI 에게 가는 요약도 같은 문구를 쓴다', () => {
    const s = bulkAgentSummary(P, { applied: [], failed: [{ id: 'a', name: '화면 설계' }] }, t)
    expect(s).toContain('(화면 설계: 저장하지 못했습니다)')
  })
})

describe('pickLeafAgentMessage', () => {
  it('최하위 이름과 날짜(시작~종료)를 늘어놓고, leafCount 가 더 많으면 "외 N개"', () => {
    const m = pickLeafAgentMessage({ id: 'p', name: '설계', leafCount: 25 }, [
      { ...cand('a', '화면 설계'), plannedStart: '2026-07-01', plannedEnd: '2026-07-31' },
      cand('b', '표 설계'),
    ], t)
    expect(m).toContain('「설계」')
    expect(m).toContain('화면 설계 (2026-07-01~2026-07-31), 표 설계 (미정~미정)')
    expect(m).toContain('외 23개')
  })

  it('다 실었으면 "외" 를 붙이지 않는다', () => {
    const m = pickLeafAgentMessage({ id: 'p', name: '설계', leafCount: 2 }, [cand('a', '화면 설계'), cand('b', '표 설계')], t)
    expect(m).not.toContain('외 ')
  })
})

describe('disambiguateAgentMessage — wbsCommand 후보가 여럿일 때 AI 에게', () => {
  it('후보마다 이름 · 단계, 상위면 · 하위 N개 — 다시 고르게 한다', () => {
    const m = disambiguateAgentMessage('설계', [
      { ...cand('p', '설계'), phaseName: '설계', leafCount: 4 },
      cand('a', '화면 설계'),
    ], t)
    expect(m).toContain('"설계"')
    expect(m).toContain('설계 · 설계 · 하위 4개, 화면 설계 · 설계')
    expect(m).toContain('정확한 이름으로 다시')
  })
})

describe('agentBulkOutcome — 에이전트 길의 결과(사용자의 선택 뒤)', () => {
  it('취소(null) → 적용하지 않고 ok:false', async () => {
    const apply = vi.fn()
    const o = await agentBulkOutcome(P, null, apply, t)
    expect(apply).not.toHaveBeenCalled()
    expect(o.result).toBeUndefined()
    expect(o.out).toEqual({ ok: false, message: '설계: 사용자가 펼친 적용을 취소했습니다' })
  })

  it('바꿀 줄이 없으면 적용하지 않고 건수만 ok:false 로 알린다', async () => {
    const apply = vi.fn()
    const o = await agentBulkOutcome({ ...P, rows: [] }, [], apply, t)
    expect(apply).not.toHaveBeenCalled()
    expect(o.out.ok).toBe(false)
    expect(o.out.message).toBe('설계: 적용 0건, 실패 0건, 이미 같은 값 2건, 바꿀 수 없음 3건')
  })

  it('고른 줄로 적용하고, 적용된 줄만 changes 에 싣는다(ok:true)', async () => {
    const apply = vi.fn(async () => ({
      applied: [{ id: 'a', name: '화면 설계' }],
      failed: [{ id: 'b', name: '표 설계', error: '권한 없음' }],
    }))
    const o = await agentBulkOutcome(P, ['a', 'b'], apply, t)
    expect(apply).toHaveBeenCalledWith(['a', 'b'])
    expect(o.out.ok).toBe(true)
    expect(o.out.message).toBe('설계: 적용 1건, 실패 1건(표 설계: 권한 없음), 이미 같은 값 2건, 바꿀 수 없음 3건')
    expect(o.out.changes).toEqual([{ label: '화면 설계 · 실적', before: '0%', after: '100%', fixed: true }])
    expect(o.result?.applied).toHaveLength(1)
  })

  it('하나도 적용되지 않았으면 ok:false(결과는 카드에 남긴다)', async () => {
    const apply = vi.fn(async () => ({ applied: [], failed: [{ id: 'a', name: '화면 설계', error: '오류' }] }))
    const o = await agentBulkOutcome(P, ['a'], apply, t)
    expect(o.out.ok).toBe(false)
    expect(o.out.changes).toBeUndefined()
    expect(o.result?.failed).toHaveLength(1)
  })
})
