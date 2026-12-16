// @vitest-environment jsdom
// 설정 도움말의 부품과 '지금 보는 설정' 판정(스펙 2026-12-16 §2) — 칸이 보이는지(폭)는 CSS 라 tests/css/settings-help-layout.test.ts 가 글자로 본다.
import { act, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render as mount, screen } from '../shell/_dom'
import { LocaleProvider } from '@/components/providers/LocaleProvider'
import { SettingsShell } from '@/components/settings/SettingsShell'
import { HelpBox, HelpButton, HelpField } from '@/components/settings/help/HelpTopic'
import { SectionCard } from '@/components/ui/SectionCard'
import { t } from '@/lib/i18n/dict'

const inKo = (ui: ReactElement) => <LocaleProvider>{ui}</LocaleProvider>   // 사전 밖에서는 t 가 키를 그대로 돌려준다
const render = (ui: ReactElement) => { const r = mount(inKo(ui)); return { ...r, rerender: (next: ReactElement) => r.rerender(inKo(next)) } }
const items = [{ id: 'team', label: '팀' }, { id: 'calendar', label: '달력' }]
const body = (key = 'k') => <>
  <div id="team"><SectionCard title="팀 관리" help="project.teams" searchText="project.teams"><HelpBox /><button type="button">팀 추가</button></SectionCard></div>
  <div id="calendar"><SectionCard title="달력" searchText="calendar">
    <HelpField key={key} topic="project.week-start"><HelpButton /><input id="week" /><HelpBox><p>그림-주</p></HelpBox></HelpField>
    <HelpField topic="project.timezone"><HelpButton /><input id="tz" /><HelpBox /></HelpField>
  </SectionCard></div>
</>
const panel = () => document.querySelector<HTMLElement>('[data-help-panel]')!
const el = (sel: string) => document.querySelector<HTMLElement>(sel)!
const move = (target: Element, x: number, y: number) =>
  act(() => { target.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: x, clientY: y })) })
const qButton = (topic: string) => el(`[data-help-topic="${topic}"] [data-help-button]`)

describe('물음표와 펼침 상자', () => {
  it('누르면 그 설정 아래에 설명·그림·매뉴얼 링크가 열리고 다시 누르면 닫힌다', () => {
    render(<SettingsShell items={items}>{body()}</SettingsShell>)
    const button = qButton('project.week-start')
    expect(button.getAttribute('aria-label')).toBe('주 시작 도움말')
    expect(button.getAttribute('aria-expanded')).toBe('false')
    expect(document.querySelector('[data-help-inline]')).toBeNull()
    fireEvent.click(button)
    expect(button.getAttribute('aria-expanded')).toBe('true')
    const box = el('[data-help-topic="project.week-start"] [data-help-inline]')
    expect(box.textContent).toContain(t('settings.help.project.week-start'))
    expect(box.textContent).toContain('그림-주')
    const link = box.querySelector('a')!
    expect(decodeURIComponent(link.getAttribute('href')!)).toBe('/help/project-admin#주-시작근무-요일시간대')
    expect(link.target).toBe('_blank')
    fireEvent.click(button)
    expect(document.querySelector('[data-help-inline]')).toBeNull()
  })
  it('여러 개를 함께 펼칠 수 있다', () => {
    render(<SettingsShell items={items}>{body()}</SettingsShell>)
    fireEvent.click(qButton('project.week-start')); fireEvent.click(qButton('project.timezone'))
    expect(document.querySelectorAll('[data-help-inline]').length).toBe(2)
  })
  it('설명은 접혀 있어도 DOM 에 있어 입력이 설명으로 가리킬 수 있다', () => {
    render(<SettingsShell items={items}>{body()}</SettingsShell>)
    expect(document.getElementById('help-project-week-start')?.textContent).toBe(t('settings.help.project.week-start'))
  })
  it('카드 단위 — 물음표는 제목(h3) 밖에 있고 제목이 설명을 가리킨다', () => {
    render(<SettingsShell items={items}>{body()}</SettingsShell>)
    const card = el('section[data-help-topic="project.teams"]')
    const h3 = card.querySelector('h3')!
    expect(h3.textContent).toBe('팀 관리')
    expect(h3.getAttribute('aria-describedby')).toBe('help-project-teams')
    expect(card.querySelector('[data-help-button]')).not.toBeNull()
  })
  it('껍데기·주제 밖에서 그려도 오류 없이 아무것도 그리지 않는다', () => {
    expect(renderToStaticMarkup(<><HelpButton /><HelpBox><p>그림</p></HelpBox></>)).toBe('')
  })
  it('도움말을 주지 않은 카드에는 도움말 흔적이 없다', () => {
    expect(renderToStaticMarkup(<SectionCard title="x">y</SectionCard>)).not.toMatch(/help|describedby|relative/)
  })
})

describe('옆 도움말 칸 — 지금 보는 설정을 따라간다', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers(); window.location.hash = '' })

  it('처음에는 첫 설정을 보인다', () => {
    render(<SettingsShell items={items}>{body()}</SettingsShell>)
    expect(panel().textContent).toContain(t('settings.help.project.teams'))
    expect(el('[data-help-topic="project.teams"] [data-help-marker]')).not.toBeNull()
  })
  it('초점이 가면 바로 바뀌고 그림도 따라온다', () => {
    render(<SettingsShell items={items}>{body()}</SettingsShell>)
    fireEvent.focus(el('#week'))
    expect(panel().textContent).toContain(t('settings.help.project.week-start'))
    expect(panel().textContent).toContain('그림-주')
    expect(panel().textContent).not.toContain(t('settings.help.project.teams'))
    expect(document.querySelectorAll('[data-help-marker]').length).toBe(1)
  })
  it('마우스는 잠깐 머물러야 바뀐다 — 스쳐 지나가면 바뀌지 않는다', () => {
    render(<SettingsShell items={items}>{body()}</SettingsShell>)
    move(el('#week'), 9, 9)                                    // 첫 이벤트는 기준점
    move(el('#week'), 10, 10)
    act(() => { vi.advanceTimersByTime(60) })
    move(el('#tz'), 10, 40)
    act(() => { vi.advanceTimersByTime(60) })
    expect(panel().textContent).toContain(t('settings.help.project.teams'))
    act(() => { vi.advanceTimersByTime(80) })
    expect(panel().textContent).toContain(t('settings.help.project.timezone'))
  })
  it('마우스가 그 자리인데 화면만 움직인 것은 무시한다', () => {
    render(<SettingsShell items={items}>{body()}</SettingsShell>)
    move(el('#tz'), 9, 9); move(el('#tz'), 10, 10); act(() => { vi.advanceTimersByTime(200) })
    expect(panel().textContent).toContain(t('settings.help.project.timezone'))
    fireEvent.focus(el('#week'))
    move(el('#tz'), 10, 10); act(() => { vi.advanceTimersByTime(200) })
    expect(panel().textContent).toContain(t('settings.help.project.week-start'))
  })
  it('화면이 열릴 때 멈춰 있던 마우스는 기준점일 뿐이다', () => {
    render(<SettingsShell items={items}>{body()}</SettingsShell>)
    move(el('#tz'), 10, 10); act(() => { vi.advanceTimersByTime(200) })
    expect(panel().textContent).toContain(t('settings.help.project.teams'))
  })
  it('도움말이 없는 곳으로 가면 그대로 둔다', () => {
    render(<SettingsShell items={items}>{body()}</SettingsShell>)
    fireEvent.focus(el('#tz'))
    move(el('#calendar h3'), 4, 4); move(el('#calendar h3'), 5, 5); act(() => { vi.advanceTimersByTime(200) })
    expect(panel().textContent).toContain(t('settings.help.project.timezone'))
  })
  it('목차를 누르면 그 범주의 첫 설정을 보인다', () => {
    render(<SettingsShell items={items}>{body()}</SettingsShell>)
    fireEvent.click(screen.getByRole('link', { name: '달력' }))
    expect(panel().textContent).toContain(t('settings.help.project.week-start'))
  })
  it('검색으로 범주의 첫 설정이 숨었으면 목차는 그 범주에서 보이는 첫 설정을 보인다', () => {
    render(<SettingsShell items={items}>
      <div id="team"><SectionCard title="팀 공통" help="project.teams" searchText="공통"><HelpBox /></SectionCard></div>
      <div id="calendar">
        <SectionCard title="주 시작" help="project.week-start" searchText=""><HelpBox /></SectionCard>
        <SectionCard title="시간대 공통" help="project.timezone" searchText="공통"><HelpBox /></SectionCard>
      </div>
    </SettingsShell>)
    fireEvent.change(el('#settings-search') as HTMLInputElement, { target: { value: '공통' } })
    expect(el('section[data-help-topic="project.week-start"]').hidden).toBe(true)
    expect(panel().textContent).toContain(t('settings.help.project.teams'))
    fireEvent.click(screen.getByRole('link', { name: '달력' }))
    expect(panel().textContent).toContain(t('settings.help.project.timezone'))
  })
  it('접힌 도움말 글도 설정 검색에 걸리고, 숨은 설정을 가리키지 않는다', () => {
    render(<SettingsShell items={items}>{body()}</SettingsShell>)
    const search = el('#settings-search') as HTMLInputElement
    fireEvent.change(search, { target: { value: '이미 쓴 주간보고가' } })
    expect(el('section[data-help-topic="project.teams"]').hidden).toBe(true)
    expect(panel().textContent).toContain(t('settings.help.project.week-start'))
    fireEvent.change(search, { target: { value: '어디에도 없는 말' } })
    expect(panel().textContent).toContain(t('settings.help.project.week-start'))
  })
  it('가리키던 설정이 화면 밖으로 나가면 보이는 첫 설정으로 옮긴다', () => {
    render(<SettingsShell items={items}>{body()}</SettingsShell>)
    const rect = (top: number) => () => ({ top, bottom: top + 100, height: 100, width: 100, left: 0, right: 100, x: 0, y: top, toJSON: () => ({}) })
    el('[data-help-topic="project.teams"]').getBoundingClientRect = rect(-300)
    el('[data-help-topic="project.week-start"]').getBoundingClientRect = rect(-150)
    el('[data-help-topic="project.timezone"]').getBoundingClientRect = rect(100)
    act(() => { document.dispatchEvent(new Event('scroll')); vi.advanceTimersByTime(300) })
    expect(panel().textContent).toContain(t('settings.help.project.timezone'))
  })
  it('꼬리만 남은 설정보다 이름이 위쪽에 보이는 설정을 고른다 — 화면 아래에서 막 올라오는 설정은 아직 고르지 않는다', () => {
    render(<SettingsShell items={items}>{body()}</SettingsShell>)
    const rect = (top: number, height: number) => () => ({ top, bottom: top + height, height, width: 100, left: 0, right: 100, x: 0, y: top, toJSON: () => ({}) })
    const place = (teams: number, week: number, tz: number) => {
      el('[data-help-topic="project.teams"]').getBoundingClientRect = rect(teams, 100)
      el('[data-help-topic="project.week-start"]').getBoundingClientRect = rect(week, 600)
      el('[data-help-topic="project.timezone"]').getBoundingClientRect = rect(tz, 100)
      act(() => { document.dispatchEvent(new Event('scroll')); vi.advanceTimersByTime(300) })
    }
    place(-700, -560, window.innerHeight - 50)
    expect(panel().textContent).toContain(t('settings.help.project.week-start'))
    fireEvent.focus(el('#team button') ?? el('[data-help-topic="project.teams"] [data-help-button]'))
    place(-700, -560, 150)
    expect(panel().textContent).toContain(t('settings.help.project.timezone'))
  })
  it('저장 뒤 편집기가 다시 붙어도 칸이 비지 않는다', () => {
    const r = render(<SettingsShell items={items}>{body('a')}</SettingsShell>)
    fireEvent.focus(el('#week'))
    r.rerender(<SettingsShell items={items}>{body('b')}</SettingsShell>)
    expect(panel().textContent).toContain(t('settings.help.project.week-start'))
  })
  it('도움말이 하나도 없는 화면에서도 돈다', () => {
    render(<SettingsShell items={items}><section id="team">본문</section></SettingsShell>)
    expect(panel().textContent).toBe('')
  })
})
