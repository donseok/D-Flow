// @vitest-environment jsdom
// 설정 도움말의 그림(스펙 2026-12-16 §4) — 편집 중인 값을 따라가고, 비거나 틀린 값에서도 깨지지 않고 고칠 점을 말한다.
import type { ReactElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render as mount } from '../shell/_dom'
import { LocaleProvider } from '@/components/providers/LocaleProvider'
import { TimezonePicture, WeekStartPicture, WorkingDaysPicture } from '@/components/settings/help/CalendarPictures'
import { ToastProvider } from '@/components/ui/Toast'
import { CalendarSettingsPanel } from '@/components/settings/CalendarSettingsPanel'
import {
  ApprovalPicture, AutoFilePicture, FormsPicture, IssueCodePicture, IssueStatusPicture, LevelsPicture, MilestonePicture, PredecessorPicture, ThresholdsPicture, ViewsPicture,
  WeeklyAreasPicture, WeeklyColumnsPicture,
} from '@/components/settings/help/ProjectPictures'
import { StageLabelsProvider } from '@/components/wbs/StageLabelsProvider'
import { codeExample, DEFAULT_ID_POLICY, type IdPolicy } from '@/lib/issues/idPolicy'
import { InviteDomainsPicture, MailFromPicture } from '@/components/settings/help/WorkspacePictures'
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

describe('프로젝트 그림', () => {
  it('업무영역 — 쓰는 영역 앞의 셋이 주간보고 표의 줄 머리다', () => {
    const r = draw(<WeeklyAreasPicture areas={['설계', '구매', '시공', '시운전']} />)
    expect(r.cells).toEqual(['설계:work', '구매:work', '시공:work'])
    expect(r.caption).toBe('주간보고 표에 영역마다 한 줄씩 생깁니다.')
    expect(draw(<WeeklyAreasPicture areas={[]} />).caption).toBe('보기입니다. 영역을 저장하면 주간보고 표에 한 줄씩 생깁니다.')
  })
  it('WBS 단계 — 적는 중인 이름으로 들여 쓰고, 넷을 넘으면 나머지 수를 말한다', () => {
    const r = draw(<LevelsPicture labels={['단계', '작업 묶음', '작업']} />)
    expect(r.cells).toEqual(['단계:on', '작업 묶음:work', '작업:work'])
    expect(r.caption).toBe('작업을 3단까지 나눌 수 있습니다.')
    const deep = draw(<LevelsPicture labels={['가', '나', '다', '라', '마', '바']} />)
    expect(deep.cells).toHaveLength(4); expect(deep.caption).toBe('작업을 6단까지 나눌 수 있습니다. 그림에는 위의 4단만 그렸습니다.')
    expect(draw(<LevelsPicture labels={['단계', '작업', ' 작업 ']} />).caption).toBe('이름이 같은 단계가 있습니다. 서로 다르게 적어야 저장됩니다.')
    expect(draw(<LevelsPicture labels={['단계', ' ']} />).caption).toBe('이름이 빈 단계가 있습니다. 이름을 적어야 저장됩니다.')
  })
  it('마일스톤 — 첫 낱말이 든 작업이 이정표가 된다', () => {
    const r = draw(<MilestonePicture keywords={['준공', '착공']} />)
    expect(r.cells).toEqual(['준공:on']); expect(r.caption).toBe('작업 이름에 「준공」 글자가 들어 있으면 이정표(◆)로 보입니다.')
    expect(draw(<MilestonePicture keywords={[]} />).caption).toBe('낱말을 적으면 그 낱말이 든 작업이 이정표(◆)로 보입니다.')
  })
  it('대시보드 판정 — 두 숫자를 따라간다', () => {
    const r = draw(<ThresholdsPicture days={7} red={4} />)
    expect(r.caption).toBe('마감 7일 전부터 「임박」, 지연 4건부터 「위험」입니다. 가장 큰 단계가 늦으면 한 칸 올라갑니다.')
    expect(r.text).toContain('1~3건'); expect(r.text).toContain('4건~')
    // 1건부터 위험이면 '주의' 구간이 없다
    expect(draw(<ThresholdsPicture days={7} red={1} />).text).not.toContain('주의')
    expect(draw(<ThresholdsPicture days={7} red={2} />).text).toContain('주의1건')
    for (const [d, n] of [[null, 4], [7, null]] as const) expect(draw(<ThresholdsPicture days={d} red={n} />).caption).toBe('두 칸에 숫자를 적으면 달라지는 모습이 보입니다.')
  })
  it('기본 보기 — 고른 보기를 강조한다', () => {
    const r = draw(<ViewsPicture view="timeline" />)
    expect(r.cells).toEqual(['표:work', '간트:on', '보드:work']); expect(r.caption).toBe('작업 계획을 처음 열면 「간트」 보기가 나옵니다.')
  })
  it('이슈 번호 — 조각을 이으면 실제 예시와 같다', () => {
    const cases: IdPolicy[] = [DEFAULT_ID_POLICY, { prefix: 'BUG', pattern: '{prefix}-{area}/{yy}.{seq:4}', counter_scope: 'area', reset: 'yearly' }, { prefix: '', pattern: 'A{yyyy}_{prefix}{seq:2}', counter_scope: 'project', reset: 'never' }]
    for (const policy of cases) {
      const code = codeExample(policy, { areaCode: 'MEC', year: 2026 })
      const r = draw(<IssueCodePicture policy={policy} areaCode="MEC" year={2026} />)
      expect(r.cells.map((c) => c.replace(/:\w+$/, '')).join('')).toBe(code)
      expect(r.caption.startsWith(`예: ${code}. `)).toBe(true)
    }
    // 번호를 세는 범위와 해마다 초기화 — 고른 대로 말한다
    const said = (counter_scope: IdPolicy['counter_scope'], reset: IdPolicy['reset']) =>
      draw(<IssueCodePicture policy={{ prefix: 'B', pattern: '{area}{yy}-{seq:2}', counter_scope, reset }} areaCode="MEC" year={2026} />).caption
    expect(said('project', 'never')).toBe('예: MEC26-01. 번호는 이슈마다 하나씩 올라갑니다.')
    expect(said('area', 'never')).toBe('예: MEC26-01. 번호는 영역마다 따로 올라갑니다.')
    expect(said('project', 'yearly')).toBe('예: MEC26-01. 번호는 이슈마다 하나씩 올라가고, 해가 바뀌면 1부터 다시 셉니다.')
    expect(said('area', 'yearly')).toBe('예: MEC26-01. 번호는 영역마다 따로 올라가고, 해가 바뀌면 1부터 다시 셉니다.')
    expect(draw(<IssueCodePicture policy={{ ...DEFAULT_ID_POLICY, pattern: '{prefix}' }} areaCode={null} year={2026} />).caption).toBe('번호 규칙을 바르게 적으면 만들어질 번호가 보입니다.')
  })
  it('폴더 자동 정리 — 켜면 보낸 폴더, 끄면 담당 팀 폴더', () => {
    // 켜도 담당 팀 폴더가 앞에 붙고, 담당 팀이 없으면 미분류다(folders.ts normalizeFolderPath·no_team_root)
    const on = draw(<AutoFilePicture on />)
    expect(on.caption).toBe('담당 팀 폴더 아래에 보낸 폴더대로 들어갑니다. 담당 팀이 없으면 미분류에 남습니다.')
    expect(on.cells).toEqual(['설계 / 주간회의:work', '담당 팀 폴더:on', '설계 / 주간회의:on'])
    const off = draw(<AutoFilePicture on={false} />)
    expect(off.caption).toBe('보낸 폴더를 따르지 않고 담당 팀 폴더에 들어갑니다. 담당 팀이 없으면 미분류에 남습니다.')
    expect(off.cells).toEqual(['설계 / 주간회의:off', '담당 팀 폴더:on'])
  })
  it('보고서 양식', () => { expect(draw(<FormsPicture />).caption).toBe('양식에 마련된 자리에 작성한 내용이 들어가 보고서가 됩니다.') })
  it('주간보고 항목 — 이월을 켠 항목만 넘어온다', () => {
    const col = (label: string, carryOver: boolean) => ({ id: label || 'x', label, carryOver })
    const some = draw(<WeeklyColumnsPicture columns={[col('내용', true), col('이슈', false)]} />)
    expect(some.cells).toEqual(['내용:work', '내용:on', '이슈:work', '이슈:off'])
    expect(some.caption).toBe('이월을 켠 항목만 이번 주 실적으로 넘어옵니다.')
    expect(draw(<WeeklyColumnsPicture columns={[col('내용', false)]} />).caption).toBe('이월을 켠 항목이 없어 이번 주 금주 실적은 빈 칸으로 시작합니다.')
    const blank = draw(<WeeklyColumnsPicture columns={[col('', true)]} />)
    expect(blank.cells[0]).toBe('…:work'); expect(blank.caption).toBe('이름이 빈 항목이 있습니다. 이름을 적어야 저장됩니다.')
    expect(draw(<WeeklyColumnsPicture columns={[col('내용', true), col('내용 ', false)]} />).caption).toBe('이름이 같은 항목이 있습니다. 서로 다르게 적어야 저장됩니다.')
    const four = draw(<WeeklyColumnsPicture columns={[col('가', false), col('나', false), col('다', false), col('라', true)]} />)
    expect(four.cells).toHaveLength(6); expect(four.caption).toBe('이월을 켠 항목만 이번 주 실적으로 넘어옵니다. 그림에는 앞의 3개만 그렸습니다.')
  })
  it('이슈 상태 — 네 묶음에 나눠 담고 많으면 수를 말한다', () => {
    const st = (label: string, category: string, active = true) => ({ label, category, active })
    const r = draw(<IssueStatusPicture statuses={[st('접수', 'open'), st('분석', 'in_progress'), st('조치', 'in_progress'), st('검증', 'in_progress'), st('완료', 'resolved'), st('옛것', 'open', false)]} />)
    expect(r.cells).toEqual(['접수:on', '분석:on', '조치:on', '완료:on']); expect(r.text).toContain('+1'); expect(r.text).not.toContain('옛것')
    expect(r.caption).toBe('상태마다 네 묶음 가운데 하나에 들어갑니다.')
    expect(draw(<IssueStatusPicture statuses={[st('접수', 'open')]} />).caption).toBe('「해결」 묶음에 쓰는 상태가 하나는 있어야 합니다.')
    expect(draw(<IssueStatusPicture statuses={[]} />).caption).toBe('「열림」 묶음에 쓰는 상태가 하나는 있어야 합니다.')
  })
  it('승인 단계 — 편집 중인 단계와 승인자', () => {
    const r = draw(<ApprovalPicture steps={[{ label: '1차 검토', approver: 'subtree_or_admin' }, { label: '', approver: 'admin' }]} />)
    expect(r.cells).toEqual(['검수 대기:work', '1차 검토:on', '2번째 승인:on', '완료:work'])
    expect(r.caption).toBe('2번 모두 승인해야 완료됩니다.')
    const one = draw(<ApprovalPicture steps={[{ label: '', approver: 'subtree_or_admin' }]} />)
    expect(one.cells[1]).toBe('승인:on'); expect(one.caption).toBe('한 번 승인하면 완료됩니다.')
  })
  it('선행 작업 — 에이전트가 뒤 작업을 맡는 지점', () => {
    expect(draw(<PredecessorPicture gate="reached" />)).toMatchObject({ caption: '앞 작업이 「검수 대기」 단계가 되면 에이전트가 뒤 작업을 맡을 수 있습니다.', cells: ['작업 중:off', '검수 대기:on', '완료:on'] })
    expect(draw(<PredecessorPicture gate="final" />)).toMatchObject({ caption: '앞 작업이 「완료」 단계가 되어야 에이전트가 뒤 작업을 맡을 수 있습니다.', cells: ['작업 중:off', '검수 대기:off', '완료:on'] })
  })
})

describe('워크스페이스 그림', () => {
  it('메일 발신 이름 — 비우면 제품 이름을 쓴다', () => {
    const named = draw(<MailFromPicture fromName=" 현장 알림 " productName="업무판" />)
    expect(named.text).toContain('현장 알림'); expect(named.caption).toBe('받는 사람의 메일함에 「현장 알림」에서 온 메일로 보입니다.')
    expect(draw(<MailFromPicture fromName="  " productName="업무판" />).caption).toBe('비워 두어서 제품 이름 「업무판」에서 온 메일로 보입니다.')
    expect(draw(<MailFromPicture fromName="" productName=" " />).caption).toBe('제품 이름이나 발신 이름을 적으면 메일함에 보일 이름이 나옵니다.')
  })
  it('초대 도메인 — 적은 도메인만 가능, 비우면 모두 불가, * 이면 모두 가능', () => {
    const own = draw(<InviteDomainsPicture domains={['Example.COM']} />)
    expect(own.cells).toEqual(['가능:on', '불가:off']); expect(own.text).toContain('kim@example.com')
    expect(own.caption).toBe('적은 주소를 쓰는 사람만 초대할 수 있습니다.')
    const none = draw(<InviteDomainsPicture domains={[]} />)
    expect(none.cells).toEqual(['불가:off', '불가:off']); expect(none.caption).toBe('비어 있어서 아무도 초대할 수 없습니다.')
    const any = draw(<InviteDomainsPicture domains={['*']} />)
    expect(any.cells).toEqual(['가능:on', '가능:on']); expect(any.caption).toBe('어떤 주소를 쓰는 사람이든 초대할 수 있습니다.')
    // 보기로 쓰는 다른 주소와 같은 도메인을 적어도 '불가' 줄이 남는다
    expect(draw(<InviteDomainsPicture domains={['example.net', 'example.org']} />).cells).toEqual(['가능:on', '불가:off'])
    for (const bad of [['회사 메일'], ['*', 'example.com']]) expect(draw(<InviteDomainsPicture domains={bad} />).caption).toBe('저장할 수 없는 줄이 있습니다. 한 줄에 도메인 하나씩만 적어 주세요.')
  })
})

describe('검토에서 드러난 어긋남', () => {
  it('근무 요일 — 금요일이 쉬는 날이고 일주일을 넘기면 금요일에 시작한다고 말하지 않는다', () => {
    expect(draw(<WorkingDaysPicture days={[1, 2]} />).caption).toBe('금요일이 쉬는 날이면 3일짜리 작업은 월요일에 시작해 끝나기까지 8일이 걸립니다.')
  })
})

describe('단계 이름을 바꾼 프로젝트', () => {
  const named = (ui: ReactElement) => draw(<StageLabelsProvider labels={{ ip: '개발', im: '확인 요청', xx: '종료' }}>{ui}</StageLabelsProvider>)
  it('승인·선행 그림이 바꾼 이름을 쓴다', () => {
    expect(named(<ApprovalPicture steps={[{ label: '검토', approver: 'admin' }]} />).cells).toEqual(['확인 요청:work', '검토:on', '종료:work'])
    expect(named(<PredecessorPicture gate="reached" />)).toMatchObject({ cells: ['개발:off', '확인 요청:on', '종료:on'], caption: '앞 작업이 「확인 요청」 단계가 되면 에이전트가 뒤 작업을 맡을 수 있습니다.' })
    expect(named(<PredecessorPicture gate="final" />).caption).toBe('앞 작업이 「종료」 단계가 되어야 에이전트가 뒤 작업을 맡을 수 있습니다.')
  })
})
