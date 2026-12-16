// @vitest-environment jsdom
// 좁은 월 달력(폰)의 점 요약(2026-12-17 반응형 점검) — 회의·근태 달력의 날짜 칸은 항목이 있으면 점 요약 단추를 하나 더 그린다.
// 보이고 숨는 것은 격자 자신의 폭을 보는 CSS 모듈(monthGrid.module.css 의 @container)이 정하고, 이 테스트는 DOM 계약을 본다:
//   · 항목이 있는 날에만 단추가 있고, 이름(aria-label)에 날짜와 건수가 든다
//   · 점은 셋까지, 넘으면 점 둘 + '+N'
//   · 누르면 그날 항목을 모두 담은 목록(DayPopover)이 열린다 — 칸에 다 못 그린 항목까지
//   · 표시 전환을 CSS 모듈이 맡는 요소(점 요약·항목 묶음)에는 Tailwind display 유틸을 달지 않는다(CLAUDE.md 「반응형 안전망」)
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AttendanceRecord, MeetingOccurrence } from '@/lib/domain/types'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('@/components/providers/LocaleProvider', () => ({ useLocale: () => ({ t: (k: string) => k }) }))
vi.mock('@/components/chat/BotPageContextProvider', () => ({ useBotPageContext: vi.fn() }))
vi.mock('@/app/actions/attendance', () => ({ upsertAttendance: vi.fn(async () => ({ ok: true })), removeAttendance: vi.fn(async () => ({ ok: true })) }))

import { MeetingCalendar } from '@/components/meetings/MeetingCalendar'
import { AttendanceView } from '@/components/attendance/AttendanceView'
import { withTeams } from '../fixtures/teams'
import { makeRosterMember } from '../fixtures/rosterMember'
import { SUNDAY_CAL } from '../fixtures/calendarView'
import { ANY_CATS, ATT_TYPES } from '../fixtures/vocab'

let container: HTMLDivElement
let root: Root
beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container) })
afterEach(() => { act(() => root.unmount()); container.remove() })

const TODAY = '2026-10-07'
const BUSY = '2026-10-14'   // 다섯 건
const ONE = '2026-10-20'    // 한 건

function occ(date: string, i: number): MeetingOccurrence {
  return {
    occurrenceId: `m${date}-${i}:${date}`, seriesId: `m${date}-${i}`, occurrenceDate: date, projectId: 'p1',
    title: `회의 ${date} ${i}`, startTime: `${String(9 + i).padStart(2, '0')}:00`, endTime: null, location: null,
    category: 'general', isRecurring: false, attendeeCount: 0,
  }
}
const OCCS = [...[0, 1, 2, 3, 4].map(i => occ(BUSY, i)), occ(ONE, 0)]

const summaryOf = (date: string) => container.querySelector<HTMLButtonElement>(`[data-date="${date}"] [data-cal-summary]`)
/** className 에 Tailwind display 유틸이 낱말로 들어 있는가 — 변형(sm: 등) 없는 것만 본다 */
const DISPLAY = /(^|\s)(flex|hidden|block|grid|inline|inline-flex|inline-block|contents|table)(\s|$)/

describe('회의 달력 — 점 요약', () => {
  it('항목이 있는 날에만 단추가 있고, 이름에 날짜와 건수 문구가 든다', async () => {
    await act(async () => {
      root.render(<MeetingCalendar year={2026} month0={9} todayIso={TODAY} occurrences={OCCS} onSelectOccurrence={() => {}} calendar={SUNDAY_CAL} categories={ANY_CATS} />)
    })
    expect(container.querySelectorAll('[data-cal-summary]')).toHaveLength(2)
    expect(summaryOf('2026-10-15')).toBeNull()
    const busy = summaryOf(BUSY)!
    expect(busy.getAttribute('aria-label')).toContain(BUSY)
    expect(busy.getAttribute('aria-label')).toContain('meet.dayCount')
    expect(busy.title).toBe(busy.getAttribute('aria-label'))
  })

  it('점은 셋까지 — 다섯 건이면 점 둘 + "+3", 한 건이면 점 하나', async () => {
    await act(async () => {
      root.render(<MeetingCalendar year={2026} month0={9} todayIso={TODAY} occurrences={OCCS} onSelectOccurrence={() => {}} calendar={SUNDAY_CAL} categories={ANY_CATS} />)
    })
    const busy = summaryOf(BUSY)!
    expect(busy.querySelectorAll('span.rounded-full')).toHaveLength(2)
    expect(busy.textContent).toBe('+3')
    const one = summaryOf(ONE)!
    expect(one.querySelectorAll('span.rounded-full')).toHaveLength(1)
    expect(one.textContent).toBe('')
  })

  it('누르면 그날 회의를 모두 담은 목록이 열리고, 목록의 회의를 누르면 그 회의가 선택된다', async () => {
    const onSelect = vi.fn()
    await act(async () => {
      root.render(<MeetingCalendar year={2026} month0={9} todayIso={TODAY} occurrences={OCCS} onSelectOccurrence={onSelect} calendar={SUNDAY_CAL} categories={ANY_CATS} />)
    })
    await act(async () => { summaryOf(BUSY)!.click() })
    // 팝오버는 격자 밖(카드 안의 형제)이다 — 격자 칸의 칩과 갈라 센다
    const grid = container.querySelector('[data-cal-grid]')!
    const listed = [...container.querySelectorAll<HTMLButtonElement>('button[title]')].filter(b => !grid.contains(b))
    expect(listed.map(b => b.textContent)).toEqual([0, 1, 2, 3, 4].map(i => `${String(9 + i).padStart(2, '0')}:00회의 ${BUSY} ${i}`))
    await act(async () => { listed[3].click() })
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ seriesId: `m${BUSY}-3` }))
  })

  it('표시 전환은 CSS 모듈이 맡는다 — 점 요약·항목 묶음·칩의 시각에 Tailwind display 유틸이 없다', async () => {
    await act(async () => {
      root.render(<MeetingCalendar year={2026} month0={9} todayIso={TODAY} occurrences={OCCS} onSelectOccurrence={() => {}} calendar={SUNDAY_CAL} categories={ANY_CATS} />)
    })
    const cell = container.querySelector<HTMLElement>(`[data-date="${BUSY}"]`)!
    const items = summaryOf(BUSY)!.previousElementSibling as HTMLElement
    expect(summaryOf(BUSY)!.className).not.toMatch(DISPLAY)
    expect(items.className).not.toMatch(DISPLAY)
    const timeSpan = cell.querySelector('[data-cal-item] > span.tabular-nums')
    if (timeSpan) expect(timeSpan.className).not.toMatch(DISPLAY)
  })
})

describe('근태 달력 — 점 요약', () => {
  const members = [makeRosterMember({ id: 'a', name: '가나다' }), makeRosterMember({ id: 'b', name: '라마바' })]
  const rec = (id: string, memberId: string, date: string): AttendanceRecord =>
    ({ id, projectId: 'p1', memberId, date, type: 'annual', note: null })

  it('기록이 있는 날에만 단추가 있고, 누르면 그날 기록을 모두 담은 목록이 열린다', async () => {
    await act(async () => {
      root.render(withTeams(
        <AttendanceView projectId="p1" records={[rec('r1', 'a', BUSY), rec('r2', 'b', BUSY)]} members={members} initialDate={TODAY}
          canEdit={false} calendar={SUNDAY_CAL} types={ATT_TYPES} />))
    })
    expect(container.querySelectorAll('[data-cal-summary]')).toHaveLength(1)
    const busy = summaryOf(BUSY)!
    expect(busy.getAttribute('aria-label')).toContain('att.dayCount')
    expect(busy.className).not.toMatch(DISPLAY)
    await act(async () => { busy.click() })
    const grid = container.querySelector('[data-cal-grid]')!
    const listed = [...container.querySelectorAll<HTMLElement>('[data-cal-item][title]')].filter(el => !grid.contains(el))
    expect(listed.map(el => el.title.split(' · ')[0])).toEqual(['가나다', '라마바'])
  })
})
