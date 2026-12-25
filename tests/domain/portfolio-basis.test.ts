// 아침 현황판의 판정일(설계 2026-12-25 §3·§4) — 아침에 오늘 계획을 못 채운 것으로 읽지 않는다.
import { describe, expect, it } from 'vitest'
import { calendarOf } from '@/lib/domain/calendar'
import { computeTree } from '@/lib/domain/rollup'
import { boardBasis, judgeItems } from '@/lib/domain/portfolioBasis'
import type { WbsRow } from '@/lib/domain/types'

const cal = (holidays: { date: string; kind: 'off' | 'work' }[] = [], timezone = 'Asia/Seoul') =>
  calendarOf({ timezone, workingDays: [1, 2, 3, 4, 5], weekStart: [{ day: 'sunday', from: null }], holidays })

const row = (over: Partial<WbsRow>): WbsRow => ({
  id: 'a', parentId: null, code: '1', sortOrder: 1, name: '작업', biz: null, deliverable: null,
  plannedStart: null, plannedEnd: null, weight: null, actualPct: null, owners: [], isOwnerSplit: false, ...over,
})

describe('boardBasis — 판정일', () => {
  it('평일 아침은 어제로 판정한다', () => {
    const b = boardBasis({ baseDate: null, realToday: '2026-12-25', calendar: cal() })   // 금
    expect(b).toMatchObject({ judgeDay: '2026-12-24', sinceDay: '2026-12-24', nextDay: '2026-12-28', pinned: false })
  })
  it('월요일은 금요일로 판정한다', () => {
    expect(boardBasis({ baseDate: null, realToday: '2026-12-28', calendar: cal() }).judgeDay).toBe('2026-12-25')
  })
  it('휴무 다음 날은 휴무 앞 근무일로 판정한다', () => {
    const b = boardBasis({ baseDate: null, realToday: '2026-12-28', calendar: cal([{ date: '2026-12-25', kind: 'off' }]) })
    expect(b.judgeDay).toBe('2026-12-24')
  })
  it('기준일을 고정한 프로젝트는 그 날로 판정하고, 변화의 시작점은 실제 직전 근무일이다', () => {
    const b = boardBasis({ baseDate: '2026-11-30', realToday: '2026-12-25', calendar: cal() })
    expect(b).toMatchObject({ judgeDay: '2026-11-30', sinceDay: '2026-12-24', pinned: true })
  })
  it('새 이슈의 시작 시각은 그 프로젝트 시간대의 0시다', () => {
    expect(boardBasis({ baseDate: null, realToday: '2026-12-25', calendar: cal() }).sinceAt).toBe('2026-12-23T15:00:00.000Z')
    expect(boardBasis({ baseDate: null, realToday: '2026-12-25', calendar: cal([], 'UTC') }).sinceAt).toBe('2026-12-24T00:00:00.000Z')
  })
})

describe('judgeItems — 판정일로 다시 계산', () => {
  it('어제까지 계획을 채운 작업은 오늘 아침 지연이 아니다', () => {
    // 월~금 5일 작업, 목요일까지 80% 를 채웠다. 금요일 아침 오늘 기준이면 계획 100% 라 지연이다.
    const rows = [row({ plannedStart: '2026-12-21', plannedEnd: '2026-12-25', actualPct: 80 })]
    const today = computeTree(rows, '2026-12-25', cal(), { subActTeamOrder: new Map() })
    expect(today[0].status).toBe('delayed')
    const judged = judgeItems(today, '2026-12-24', cal())
    expect(judged[0]).toMatchObject({ plannedPct: 80, status: 'in_progress' })
  })
  it('상위 롤업도 함께 다시 계산하고, 입력을 바꾸지 않는다', () => {
    const rows = [row({ id: 'p' }), row({ id: 'c', parentId: 'p', plannedStart: '2026-12-21', plannedEnd: '2026-12-25', actualPct: 80, assigneeMemberId: 'm1' })]
    const today = computeTree(rows, '2026-12-25', cal(), { subActTeamOrder: new Map() })
    const judged = judgeItems(today, '2026-12-24', cal())
    expect(judged[0].plannedPct).toBe(80)
    expect(judged[0].children[0].assigneeMemberId).toBe('m1')
    expect(today[0].plannedPct).toBe(100)
  })
})
