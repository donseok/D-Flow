// @vitest-environment jsdom
// 설정 도움말의 그림(스펙 2026-12-16 §4) — 편집 중인 값을 따라가고, 비거나 틀린 값에서도 깨지지 않고 고칠 점을 말한다.
import type { ReactElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render as mount } from '../shell/_dom'
import { LocaleProvider } from '@/components/providers/LocaleProvider'
import { TimezonePicture, WeekStartPicture, WorkingDaysPicture } from '@/components/settings/help/CalendarPictures'
import { ToastProvider } from '@/components/ui/Toast'
import { CalendarSettingsPanel } from '@/components/settings/CalendarSettingsPanel'
import { TeamPicture } from '@/components/settings/help/TeamPicture'
import type { IsoDow } from '@/lib/domain/calendar'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock('@/app/actions/settings', () => ({ updateProjectSettings: vi.fn(), updateWorkspaceSettings: vi.fn(), getSettingsCommandOutcome: vi.fn() }))
vi.mock('@/app/actions/settingsPreview', () => ({ previewWeekStartChange: vi.fn() }))

const draw = (ui: ReactElement) => {
  const { container } = mount(<LocaleProvider>{ui}</LocaleProvider>)
  const figure = container.querySelector('[data-help-picture]')!
  // 그림 자체는 보조기기에서 숨기고 뜻은 글 한 줄로 전한다
  expect(figure.querySelector('[aria-hidden]')).not.toBeNull()
  expect(figure.querySelector('figcaption')!.closest('[aria-hidden]')).toBeNull()
  expect(figure.querySelector('[id]')).toBeNull()               // 칸과 펼침 상자에 같이 그려질 수 있다
  return { caption: figure.querySelector('figcaption')!.textContent, cells: [...figure.querySelectorAll('[data-cell]')].map((c) => `${c.textContent}:${c.getAttribute('data-cell')}`), text: figure.textContent ?? '' }
}

describe('주 시작', () => {
  it('고른 요일에서 시작하는 이레를 그린다', () => {
    const monday = draw(<WeekStartPicture day="monday" />)
    expect(monday.caption).toBe('한 주는 월요일에 시작해 일요일에 끝납니다.')
    expect(monday.cells[0]).toBe('월:on')
    const sunday = draw(<WeekStartPicture day="sunday" />)
    expect(sunday.caption).toBe('한 주는 일요일에 시작해 토요일에 끝납니다.')
    expect(sunday.cells.map((c) => c[0]).join('')).toBe('일월화수목금토')
  })
  it('고른 요일이 없으면(저장값 손상) 고르라고 한다', () => {
    expect(draw(<WeekStartPicture day="" />).caption).toBe('요일을 고르면 한 주의 모습이 보입니다.')
  })
})

describe('근무 요일 — 금요일에 시작한 3일짜리 작업', () => {
  it('쉬는 날을 건너뛴다', () => {
    const r = draw(<WorkingDaysPicture days={[1, 2, 3, 4, 5]} />)
    expect(r.caption).toBe('3일짜리 작업을 금요일에 시작하면 화요일에 끝납니다. 빗금 친 날은 건너뜁니다.')
    expect(r.cells).toEqual(['금:on', '토:off', '일:off', '월:on', '화:on', '수:work', '목:work'])
  })
  it('쉬는 날이 없으면 건너뛴다는 말도 없다', () => {
    expect(draw(<WorkingDaysPicture days={[1, 2, 3, 4, 5, 6, 7]} />).caption).toBe('3일짜리 작업을 금요일에 시작하면 일요일에 끝납니다.')
  })
  it('금요일이 쉬는 날이면 다음 근무일에 시작한다', () => {
    expect(draw(<WorkingDaysPicture days={[1, 2, 3, 4]} />).caption).toBe('금요일이 쉬는 날이면 3일짜리 작업은 월요일에 시작해 수요일에 끝납니다.')
  })
  it('일주일 안에 끝나지 않으면 걸리는 날수를 말한다', () => {
    expect(draw(<WorkingDaysPicture days={[5]} />).caption).toBe('3일짜리 작업을 금요일에 시작하면 끝나기까지 15일이 걸립니다.')
  })
  it('하나도 고르지 않으면 고칠 점을 말한다', () => {
    expect(draw(<WorkingDaysPicture days={[] as IsoDow[]} />).caption).toBe('근무 요일을 하나 이상 골라야 합니다.')
  })
})

describe('시간대 — 이 컴퓨터의 시각으로', () => {
  const now = new Date('2026-12-16T03:00:00Z')
  const pic = (timezone: string, here: string) => draw(<TimezonePicture timezone={timezone} here={here} now={now} />)
  const SEOUL = ['Asia', 'Seoul'].join('/')
  it('같은 시간대면 자정에 바뀐다', () => {
    const r = pic(SEOUL, SEOUL)
    expect(r.caption).toBe('이 컴퓨터의 시각으로 자정에 날짜가 바뀝니다.')
    expect(r.cells).toEqual(['오늘:on'])
  })
  it('늦는 시간대면 그 시각까지 어제다', () => {
    const r = pic('UTC', SEOUL)
    expect(r.caption).toBe('이 컴퓨터의 시각으로 오전 9시에 날짜가 바뀝니다. 그 전까지는 어제로 봅니다.')
    expect(r.cells).toEqual(['어제:off', '오늘:on'])
  })
  it('이른 시간대면 그 시각부터 내일이다', () => {
    const r = pic('Pacific/Auckland', SEOUL)
    expect(r.caption).toBe('이 컴퓨터의 시각으로 오후 8시에 날짜가 바뀝니다. 그때부터는 내일로 봅니다.')
    expect(r.cells).toEqual(['오늘:on', '내일:off'])
  })
  it('30분 단위 시간대도 맞다', () => {
    expect(pic('Asia/Kolkata', 'UTC').caption).toBe('이 컴퓨터의 시각으로 오후 6시 30분에 날짜가 바뀝니다. 그때부터는 내일로 봅니다.')
  })
  it('비었거나 모르는 시간대면 안내만 한다', () => {
    for (const bad of ['', 'Asia/Seo', '+09']) expect(pic(bad, SEOUL).caption).toBe('목록에 있는 시간대를 고르면 날짜가 바뀌는 시각이 보입니다.')
  })
})

describe('달력 편집기 — 저장하기 전 값을 그린다', () => {
  const field = <V,>(value: V) => ({ value, source: 'set' as const })
  const panel = (scope: { projectId: string } | { workspaceId: string }) => {
    const { container } = mount(<LocaleProvider><ToastProvider><CalendarSettingsPanel scope={scope} revision={1} todayIso="2026-12-16" canEdit
      timezone={field('UTC')} workingDays={field<IsoDow[]>([1, 2, 3, 4, 5])} weekStart={field([{ from: null, day: 'monday' as const }])} /></ToastProvider></LocaleProvider>)
    return container
  }
  it('체크를 바꾸면 그림이 바로 따라온다', () => {
    const c = panel({ projectId: 'p1' })
    const f = c.querySelector('[data-field="calendar.working_days"]')!
    fireEvent.click(f.querySelector('[data-help-button]')!)
    expect(f.querySelector('figcaption')!.textContent).toContain('화요일에 끝납니다')
    fireEvent.click(f.querySelector('input[value="6"]')!)
    expect(f.querySelector('figcaption')!.textContent).toContain('월요일에 끝납니다')
  })
  it('두 범위의 설명이 다르고 입력이 설명을 가리킨다', () => {
    for (const [scope, id] of [[{ projectId: 'p1' }, 'help-project-'], [{ workspaceId: 'w1' }, 'help-workspace-']] as const) {
      const c = panel(scope)
      for (const [sel, topic] of [['[role="radiogroup"]', 'week-start'], ['[id="calendar-working-days"]', 'working-days'], ['input[id="calendar-timezone"]', 'timezone']]) {
        expect(c.querySelector(sel)!.getAttribute('aria-describedby')).toBe(id + topic)
        expect(c.querySelector(`[id="${id}${topic}"]`)!.textContent).not.toBe('')
      }
    }
  })
})

describe('팀', () => {
  it('쓰는 팀 앞의 둘을 이름과 색으로 그린다', () => {
    const r = draw(<TeamPicture teams={[{ name: '설계팀', color: '#12A150' }, { name: '시공팀', color: '#D97706' }, { name: '품질팀', color: '#2456E6' }]} />)
    expect(r.text).toContain('설계팀'); expect(r.text).toContain('시공팀'); expect(r.text).not.toContain('품질팀')
    expect(r.caption).toBe('작업 목록에서 팀이 이 이름과 색으로 보입니다.')
  })
  it('팀이 없으면 보기 팀이라고 밝힌다', () => {
    const r = draw(<TeamPicture teams={[]} />)
    expect(r.text).toContain('기획팀')
    expect(r.caption).toBe('보기입니다. 팀을 만들면 작업 목록에 그 이름과 색으로 보입니다.')
  })
})
