'use client'
// 달력 설정의 그림 셋 — 편집 중인(저장 전) 값을 그린다. 프로젝트·워크스페이스가 같이 쓴다.
import { useLocale } from '@/components/providers/LocaleProvider'
import { parseTimezone, type IsoDow, type WeekStartDay } from '@/lib/domain/calendar'
import type { DictKey } from '@/lib/i18n/dict'
import { fill } from '@/lib/i18n/translate'
import { Cell, PictureFrame, type CellTone } from './PictureFrame'

const DAY: Readonly<Record<IsoDow, DictKey>> = { 1: 'att.weekday.mon', 2: 'att.weekday.tue', 3: 'att.weekday.wed', 4: 'att.weekday.thu', 5: 'att.weekday.fri', 6: 'att.weekday.sat', 7: 'att.weekday.sun' }
/** 시작 요일에서 n일 뒤의 요일 */
const after = (start: IsoDow, n: number) => (((start - 1 + n) % 7) + 1) as IsoDow
const WEEK = [0, 1, 2, 3, 4, 5, 6] as const

export function WeekStartPicture({ day }: { day: WeekStartDay | '' }) {
  const { t } = useLocale()
  const start: IsoDow = day === 'sunday' ? 7 : 1
  return (
    <PictureFrame caption={day === '' ? t('settings.help.pic.weekStart.none')
      : fill(t('settings.help.pic.weekStart.caption'), { start: t(DAY[start]), end: t(DAY[after(start, 6)]) })}>
      <div className="grid grid-cols-7 gap-1">
        {WEEK.map((n) => <Cell key={n} tone={n === 0 && day !== '' ? 'on' : 'work'}>{t(DAY[after(start, n)])}</Cell>)}
      </div>
    </PictureFrame>
  )
}

const TASK_DAYS = 3
const FRIDAY: IsoDow = 5

export function WorkingDaysPicture({ days }: { days: readonly IsoDow[] }) {
  const { t } = useLocale()
  const works = (n: number) => days.includes(after(FRIDAY, n))
  // 근무 요일이 하나만 있어도 석 주 안에 끝난다
  const task = days.length === 0 ? [] : Array.from({ length: 7 * TASK_DAYS }, (_, n) => n).filter(works).slice(0, TASK_DAYS)
  const first = task[0], last = task[TASK_DAYS - 1]
  const tone = (n: number): CellTone => (task.includes(n) ? 'on' : works(n) ? 'work' : 'off')
  let caption = t('settings.help.pic.workingDays.none')
  if (last !== undefined) {
    const vars = { start: t(DAY[after(FRIDAY, first)]), end: t(DAY[after(FRIDAY, last)]), n: last - first + 1 }
    caption = last > 6 ? fill(t(first > 0 ? 'settings.help.pic.workingDays.friOffLong' : 'settings.help.pic.workingDays.long'), vars)
      : first > 0 ? fill(t('settings.help.pic.workingDays.friOff'), vars)
      : fill(t('settings.help.pic.workingDays.caption'), vars) + (last > TASK_DAYS - 1 ? ` ${t('settings.help.pic.workingDays.skip')}` : '')
  }
  return (
    <PictureFrame caption={caption}>
      <div className="grid grid-cols-7 gap-1">{WEEK.map((n) => <Cell key={n} tone={tone(n)}>{t(DAY[after(FRIDAY, n)])}</Cell>)}</div>
    </PictureFrame>
  )
}

/** 그 시간대의 시계가 UTC 보다 몇 분 앞서는가(now 시점 — 서머타임 반영) */
function offsetMinutes(timeZone: string, now: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(now)
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value)
  return Math.round((Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute')) - Math.floor(now.getTime() / 60_000) * 60_000) / 60_000)
}
const DAY_MINUTES = 24 * 60

/** here = 이 컴퓨터의 시간대. 그림은 칸이나 상자가 열렸을 때만 그려지므로(서버 렌더 없음) 기본값을 바로 읽는다 */
export function TimezonePicture({ timezone, here = Intl.DateTimeFormat().resolvedOptions().timeZone, now = new Date() }: { timezone: string; here?: string; now?: Date }) {
  const { t } = useLocale()
  const parsed = parseTimezone(timezone)
  if (!parsed.ok) return <PictureFrame caption={t('settings.help.pic.timezone.invalid')}><Cell tone="off">?</Cell></PictureFrame>
  const behind = offsetMinutes(here, now) - offsetMinutes(parsed.value, now)     // 양수 = 이 컴퓨터보다 늦은 시간대
  const at = ((behind % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES                 // 이 컴퓨터의 시계로 날짜가 바뀌는 시각
  const hour = Math.floor(at / 60), minute = at % 60
  const clock = fill(t(hour < 12 ? 'settings.help.pic.timezone.am' : 'settings.help.pic.timezone.pm'), { h: hour % 12 || 12 })
    + (minute ? fill(t('settings.help.pic.timezone.minute'), { m: minute }) : '')
  const width = { width: `${(at / DAY_MINUTES) * 100}%` }
  return (
    <PictureFrame caption={at === 0 ? t('settings.help.pic.timezone.midnight')
      : fill(t(behind > 0 ? 'settings.help.pic.timezone.behind' : 'settings.help.pic.timezone.ahead'), { at: clock })}>
      <div className="flex overflow-hidden rounded-sm">
        {at === 0 ? <Cell tone="on" className="flex-1">{t('settings.help.pic.timezone.today')}</Cell>
          : behind > 0 ? <><Cell tone="off" style={width}>{t('settings.help.pic.timezone.yesterday')}</Cell><Cell tone="on" className="flex-1">{t('settings.help.pic.timezone.today')}</Cell></>
          : <><Cell tone="on" style={width}>{t('settings.help.pic.timezone.today')}</Cell><Cell tone="off" className="flex-1">{t('settings.help.pic.timezone.tomorrow')}</Cell></>}
      </div>
      <div className="mt-1 flex justify-between text-meta text-fg-muted"><span>{t('settings.help.pic.timezone.h0')}</span><span>{t('settings.help.pic.timezone.h12')}</span><span>{t('settings.help.pic.timezone.h24')}</span></div>
    </PictureFrame>
  )
}
