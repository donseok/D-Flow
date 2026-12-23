import { describe, it, expect } from 'vitest'
import { buildOfficeBrief } from '@/lib/domain/officeBrief'
import type { Seat, Seatmap } from '@/lib/domain/seatmap'
import { makeSeat } from '../fixtures/seat'

const map = (...groups: Seat[][]): Seatmap => ({
  scope: 'mine', fetchedAt: '2026-12-14T15:04:00Z', attention: [],
  counters: { active: 0, standby: 0, idle: 0, offline: 0 },
  floors: groups.map((seats, i) => ({
    id: 'p' + i, name: '프로젝트' + i, seatCount: seats.length, doneCount: 0, watchers: [],
    zones: [{ key: 'z', code: 'Z', name: '작업', seats, summary: { work: 0, wait: 0, ready: 0, done: 0 } }],
  })),
})
const waiting = (id: string, refs: string[]) => makeSeat({
  itemId: id, orderId: id,
  waitReason: { kind: 'dependency', label: '', text: '', unmet: refs.map(ref => ({ ref, found: ref !== 'missing' })) },
})

describe('오피스 브리핑', () => {
  it('시간대 경계와 승인 완료 시각을 구분하고 주문별 마지막 보고만 표시한다', () => {
    const data = map([
      makeSeat({ state: 'ACTIVE', orderId: 'old', lastReport: { kind: 'progress', at: '2026-12-14T14:59:59Z', summary: '어제' } }),
      makeSeat({ state: 'DONE', orderId: 'done', completionReportedAt: '2026-12-14T15:00:00Z', completionSummary: '메뉴 모델 테스트 통과' }),
      makeSeat({ state: 'ACTIVE', orderId: 'new', completionReportedAt: '2026-12-14T15:01:00Z', lastReport: { kind: 'progress', at: '2026-12-14T15:03:00Z', summary: '수정' } }),
    ])
    const brief = buildOfficeBrief(data, 'Asia/Seoul')
    expect(brief.stamp).toBe('2026-12-15 00:04')
    expect(brief.updates.map(r => [r.seat.orderId, r.kind, r.summary])).toEqual([
      ['new', 'progress', '수정'],
      ['done', 'completion', '메뉴 모델 테스트 통과'],
    ])
    expect(buildOfficeBrief(data, 'UTC').updates).toHaveLength(3)
  })
  it('선행 참조의 중복과 프로젝트를 구분하고 후속 작업을 한 번만 센다', () => {
    const data = map([waiting('integration', ['menu', 'wheel', 'bill', 'history', 'menu']), waiting('other', ['wheel'])],
      [waiting('integration', ['menu', 'missing'])])
    const brief = buildOfficeBrief(data, 'Asia/Seoul')
    expect(brief.waitingCount).toBe(3)
    expect(brief.barriers).toHaveLength(6)
    expect(brief.barriers[0].dependency.ref).toBe('wheel')
    expect(brief.barriers[0].waiting).toHaveLength(2)
    expect(brief.barriers.filter(b => b.dependency.ref === 'menu').map(b => b.waiting.length)).toEqual([1, 1])
  })
  it('감시자 없음과 착수 후보, 바쁜 상태를 구분하고 빈 범위도 처리한다', () => {
    const brief = buildOfficeBrief(map([
      makeSeat({ state: 'BLOCKED' }), makeSeat({ state: 'STALE' }), makeSeat({ state: 'WAIT' }),
      makeSeat({ waitReason: { kind: 'agent_off', label: '', text: '' } }),
      makeSeat({ waitReason: { kind: 'agents_busy', label: '', text: '' } }),
      makeSeat({ waitReason: { kind: 'pickup', label: '', text: '' } }),
    ]), 'UTC')
    expect(brief.attention).toHaveLength(3)
    expect(brief.next).toHaveLength(1)
    expect(buildOfficeBrief(map(), 'UTC')).toMatchObject({ attention: [], next: [], updates: [], waitingCount: 0 })
  })
  it('담당자 없는 위임 작업은 점검 항목이고 착수 후보가 아니다 — 아무도 집어가지 않는다', () => {
    const brief = buildOfficeBrief(map([makeSeat({ waitReason: { kind: 'unassigned', label: '', text: '' } })]), 'UTC')
    expect(brief.attention).toHaveLength(1)
    expect(brief.next).toHaveLength(0)
  })
})
