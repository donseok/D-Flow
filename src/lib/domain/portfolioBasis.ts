/**
 * 아침 현황판(포트폴리오)의 판정일 — 설계 docs/superpowers/specs/2026-12-25-morning-board-design.md §3·§4.
 * 오늘로 판정하면 계획%에 오늘 하루치가 들어가는데 실적은 아직 없어, 어제까지 정상이던 작업이 아침마다 지연으로 뜬다.
 * 그래서 계획%·상태는 직전 근무일로 재고, 기한 비교(지남·임박)만 실제 오늘로 한다.
 */
import { nextWorkingDay, zonedMidnightUtc, type WorkCalendar } from './calendar'
import type { DayCal } from './progress'
import { computeNode } from './rollup'
import type { ComputedItem } from './types'

export interface BoardBasis {
  /** 계획%·상태를 재는 날 — 직전 근무일. 기준일을 고정한 프로젝트는 그 기준일 */
  judgeDay: string
  /** "직전 근무일 이후" 묶음의 시작일 — 실제 오늘의 직전 근무일(기준일 고정과 무관하다) */
  sinceDay: string
  /** sinceDay 0시(그 프로젝트 시간대)의 UTC 시각 — 새 이슈를 가른다 */
  sinceAt: string
  /** 다음 근무일 — 이슈로 등록할 때의 기본 기한 */
  nextDay: string
  /** 그 프로젝트 시간대의 실제 오늘 — 이슈 기한이 지났는지 가른다(기준일 고정과 무관하다) */
  realToday: string
  /** 기준일(base_date)을 고정했는가 — 오늘이 움직이지 않으므로 "새로 넘긴 작업"·계획 변화를 내지 않는다 */
  pinned: boolean
}

/** realToday 는 그 프로젝트 시간대의 실제 오늘. 근무일을 찾지 못하면 CalendarError — 호출부가 그 행을 집계 실패로 둔다 */
export function boardBasis(input: { baseDate: string | null; realToday: string; calendar: WorkCalendar }): BoardBasis {
  const { baseDate, realToday, calendar } = input
  const sinceDay = nextWorkingDay(realToday, calendar, { direction: -1 })
  return {
    judgeDay: baseDate ?? sinceDay,
    sinceDay,
    sinceAt: zonedMidnightUtc(sinceDay, calendar.timezone).toISOString(),
    nextDay: nextWorkingDay(realToday, calendar),
    realToday,
    pinned: baseDate != null,
  }
}

/** 이미 계산된 트리를 판정일로 다시 계산한다 — DB 를 다시 읽지 않는다(computeNode 는 계산된 트리에 다시 돌려도 안전하다) */
export function judgeItems(items: readonly ComputedItem[], judgeDay: string, calendar: DayCal): ComputedItem[] {
  return items.map((node) => computeNode(node, judgeDay, calendar))
}
