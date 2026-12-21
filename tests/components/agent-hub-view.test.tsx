// tests/components/agent-hub-view.test.tsx
// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { AgentHub } from '@/lib/domain/agentHub'
import type { ComputedItem } from '@/lib/domain/types'
import type { HubWbsBundle } from '@/components/agent-hub/AgentHubView'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const refresh = vi.fn(), apply = vi.fn()
vi.mock('@/app/actions/agentHub', () => ({ refreshAgentHub: (...a: unknown[]) => refresh(...(a as [])), applyHubDelegations: (...a: unknown[]) => apply(...(a as [])), runHubProcessOp: vi.fn() }))
vi.mock('@/app/actions/wbsSpec', () => ({ setAgentDelegation: vi.fn(), updateAgentPrompt: vi.fn() }))
const tokens = vi.hoisted(() => ({ list: vi.fn(), create: vi.fn() }))
vi.mock('@/app/actions/agentTokens', () => ({ listMyAgentTokens: (...a: unknown[]) => tokens.list(...(a as [])), createAgentToken: (...a: unknown[]) => tokens.create(...(a as [unknown])) }))
vi.mock('@/app/actions/agentWork', () => ({ approveAgentCompletion: vi.fn(), rejectAgentCompletion: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }), usePathname: () => '/p/p1/agents' }))
// 실시간 구독(0098) + 프레즌스 구독(0007) — broadcast 와 presence 콜백을 구분해 붙잡는다.
const rt = vi.hoisted(() => ({
  broadcast: null as ((m: { payload?: unknown }) => void) | null,
  presenceSync: null as (() => void) | null,
  presenceSubscribe: null as ((st: string) => void) | null,
  presenceState: {} as Record<string, { userId: string; name: string; itemId?: string; activity?: string; ts?: number }[]>,
  track: vi.fn(),
  channels: [] as string[],
}))
vi.mock('@/lib/supabase/client', () => ({
  createBrowserClient: () => ({
    auth: { getSession: async () => ({ data: { session: { user: { id: 'u1' } } } }) },
    realtime: { setAuth: vi.fn() },
    channel: (name: string) => {
      rt.channels.push(name)
      const ch = {
        on: (type: string, _f: unknown, cb: (m?: { payload?: unknown }) => void) => {
          if (type === 'broadcast') rt.broadcast = cb as (m: { payload?: unknown }) => void
          if (type === 'presence') rt.presenceSync = cb as () => void
          return ch
        },
        subscribe: (cb?: (st: string) => void) => {
          if (name.includes('-presence-')) rt.presenceSubscribe = cb ?? null
          return ch
        },
        presenceState: () => rt.presenceState,
        track: rt.track,
      }
      return ch
    },
    removeChannel: vi.fn(),
  }),
}))
vi.mock('@/components/ui/Toast', () => ({ useToast: () => ({ toast: vi.fn() }) }))
// 화면 문구는 진짜 ko 사전으로 읽는다 — 한국어 단언이 사전 이전 뒤에도 같은 글자를 본다
vi.mock('@/components/providers/LocaleProvider', async () => {
  const { t } = await import('@/lib/i18n/dict')
  const ko = (k: string) => t(k as Parameters<typeof t>[0])   // 렌더마다 같은 함수(effect 의존성 안정)
  return { useLocale: () => ({ t: ko }) }
})
// 상세 패널은 WBS 편집 전체 표면(무거운 의존성)이라 스텁으로 대체 — 여기서는 "열림/닫힘·대상 항목"만 검증한다.
vi.mock('@/components/wbs/RowDetailPanel', () => ({
  RowDetailPanel: ({ item, onClose }: { item: { id: string; name: string; rolledActualPct?: number }; onClose: () => void }) => (
    <div data-detail-panel={item.id} data-detail-actual={item.rolledActualPct}>
      {item.name}<button data-detail-close onClick={onClose} />
    </div>
  ),
}))
import { AgentHubView } from '@/components/agent-hub/AgentHubView'
import { calInputUtcMon } from '../helpers/calendarFixture'
import { t as translate } from '@/lib/i18n/dict'
import { settingKeyLabel } from '@/lib/settings/keyLabel'

const NOW = Date.parse('2026-09-14T09:00:00Z')
const hub = (over: Partial<AgentHub> = {}): AgentHub => ({
  projectId: 'p1', projectName: 'proj-a', registered: true, enabled: true,
  counters: { delegated: 1, ready: 0, working: 1, waiting: 0, stuck: 0 }, watchers: [],
  rows: [{ itemId: 'a1', code: 'TSK-A-01', name: '리프1', depth: 0, parentId: null, sortOrder: 0, isLeaf: true, milestone: false, done: false, assigneeName: '장', assigneeMine: true, canManage: false, canApprove: false, delegated: true, devWorkflow: true, stage: 'im', stageLocked: true, order: { id: 'o1', status: 'claimed', state: 'ACTIVE', agent: 'hong', lastSignalAt: new Date(NOW - 1000).toISOString(), reportId: null }, prompt: null, canToggle: true, waitReason: null }],
  queue: [], fetchedAt: new Date(NOW).toISOString(), viewer: { isAdmin: false, memberIds: ['m1'] }, ...over,
})
// 상세 패널 데이터 — 스텁은 id·name 만 읽고, AgentHubView 는 일정 계산에 plannedStart/End·rolledActualPct 를 쓴다.
const citem = (over: Partial<ComputedItem> = {}): ComputedItem =>
  ({ id: 'a1', name: '리프1', children: [], plannedStart: null, plannedEnd: null, rolledActualPct: 0, ...over }) as unknown as ComputedItem
const wbs = (over: Partial<HubWbsBundle> = {}): HubWbsBundle =>
  ({ items: [citem()], dependencies: [], unresolvedDepends: {}, calendar: calInputUtcMon, today: '2026-09-14', levelLabels: [], levelsError: null, calendarError: null, maxDepth: null, members: [], membersError: null, actorView: null, ...over })

let host: HTMLDivElement, root: Root
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(NOW); refresh.mockReset(); apply.mockReset()
  rt.broadcast = null; rt.presenceSync = null; rt.presenceSubscribe = null; rt.presenceState = {}; rt.track.mockReset(); rt.channels = []
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove(); vi.useRealTimers() })

describe('AgentHubView', () => {
  it('상태 줄·표·큐가 그려지고 멤버 기본 필터는 mine, 관리자는 all', () => {
    act(() => root.render(<AgentHubView initial={hub()} wbs={wbs()} timeZone="Asia/Seoul" />))
    expect(host.querySelector('[data-hero-tile="working"]')?.textContent).toBe('1')
    expect(host.querySelector('[data-hub-row="a1"]')).not.toBeNull()
    expect(host.textContent).toContain('승인 대기 없음')
    expect((host.querySelector('[data-hub-filter="mine"]') as HTMLButtonElement).getAttribute('aria-pressed')).toBe('true')
    // 기본 필터는 마운트 시점 초기값이라 새 루트로 다시 그린다.
    act(() => root.unmount()); root = createRoot(host)
    act(() => root.render(<AgentHubView initial={hub({ viewer: { isAdmin: true, memberIds: [] } })} wbs={wbs()} timeZone="Asia/Seoul" />))
    expect((host.querySelector('[data-hub-filter="all"]') as HTMLButtonElement).getAttribute('aria-pressed')).toBe('true')
  })
  it('갱신 실패는 마지막 데이터를 유지하고 상단에 실패 시각·문구', async () => {
    refresh.mockResolvedValueOnce({ ok: false, error: '에이전트 현황 재조회에 실패했습니다.' })
    act(() => root.render(<AgentHubView initial={hub()} wbs={wbs()} timeZone="Asia/Seoul" />))
    await act(async () => { (host.querySelector('[data-hub-refresh]') as HTMLButtonElement).click() })
    expect(host.querySelector('[data-hub-row="a1"]')).not.toBeNull()
    expect((host.querySelector('[data-hub-stamp]') as HTMLElement).textContent).toContain('갱신 실패')
    expect((host.querySelector('[data-hub-stamp]') as HTMLElement).textContent).toContain('재조회에 실패')
  })
  it('위임 체크 → 묶음 저장 응답의 허브로 교체하고 refreshAgentHub 는 부르지 않는다(2026-09-14 체크 지연 개선)', async () => {
    apply.mockResolvedValueOnce({ ok: true, hub: hub({ rows: [], counters: { delegated: 0, ready: 0, working: 0, waiting: 0, stuck: 0 } }), failed: [], warnings: [] })
    act(() => root.render(<AgentHubView initial={hub()} wbs={wbs()} timeZone="Asia/Seoul" />))
    const box = host.querySelector('[data-hub-row="a1"] input[data-hub-toggle]') as HTMLInputElement
    await act(async () => { box.click() })
    expect(box.checked).toBe(false); expect(box.disabled).toBe(false)
    expect(apply).not.toHaveBeenCalled()
    await act(async () => { await vi.advanceTimersByTimeAsync(1500) })
    expect(apply).toHaveBeenCalledWith('p1', [{ itemId: 'a1', delegated: false }])
    expect(host.querySelector('[data-hub-row="a1"]')).toBeNull()
    expect(host.querySelector('[data-hero-tile="working"]')?.textContent).toBe('0')
    expect(refresh).not.toHaveBeenCalled()
  })
  it('갱신 성공은 새 데이터로 교체', async () => {
    refresh.mockResolvedValueOnce({ ok: true, hub: hub({ rows: [], counters: { delegated: 0, ready: 0, working: 0, waiting: 0, stuck: 0 } }) })
    act(() => root.render(<AgentHubView initial={hub()} wbs={wbs()} timeZone="Asia/Seoul" />))
    await act(async () => { (host.querySelector('[data-hub-refresh]') as HTMLButtonElement).click() })
    expect(host.querySelector('[data-hub-row="a1"]')).toBeNull()
    expect(refresh).toHaveBeenCalledWith('p1')
  })
  it('명단 조회 실패는 표 위에 사유를 띄운다 — 상세 패널의 담당자 목록이 비어도 0명으로 읽히지 않게(3원칙 ①)', () => {
    act(() => root.render(<AgentHubView initial={hub()} wbs={wbs({ membersError: '명단을 불러오지 못했습니다.' })} timeZone="Asia/Seoul" />))
    const alert = host.querySelector('[role="alert"][data-roster-load-error]')
    expect(alert?.textContent).toContain('명단을 불러오지 못했습니다.')
    expect(host.querySelector('[data-hub-row="a1"]')).not.toBeNull()
    act(() => root.render(<AgentHubView initial={hub()} wbs={wbs()} timeZone="Asia/Seoul" />))
    expect(host.querySelector('[data-roster-load-error]')).toBeNull()
  })
  it('좌석 층 섹션이 없다 — 층은 /agents/office 가 그린다(스튜디오 분리 스펙 §6-2)', () => {
    act(() => root.render(<AgentHubView initial={hub()} wbs={wbs()} timeZone="Asia/Seoul" />))
    expect(host.querySelector('section[aria-label="좌석"]')).toBeNull()
    expect(host.querySelector('[data-panel]')).toBeNull()
  })
  it('이름을 누르면 그 항목의 WBS 상세 패널이 이 화면 위에 열리고, 닫으면 닫히며 허브를 1회 재조회한다(WBS 페이지 이동 없음)', async () => {
    refresh.mockResolvedValueOnce({ ok: true, hub: hub() }) // 닫을 때 표를 맞추는 재조회(패널 편집이 이름을 바꿨을 수 있다)
    act(() => root.render(<AgentHubView initial={hub()} wbs={wbs()} timeZone="Asia/Seoul" />))
    expect(host.querySelector('[data-detail-panel]')).toBeNull()
    await act(async () => { (host.querySelector('[data-hub-row="a1"] [data-hub-open="a1"]') as HTMLButtonElement).click() })
    expect(host.querySelector('[data-detail-panel="a1"]')).not.toBeNull()
    expect(host.querySelector('[data-detail-panel="a1"]')?.textContent).toContain('리프1')
    await act(async () => { (host.querySelector('[data-detail-close]') as HTMLButtonElement).click() })
    expect(host.querySelector('[data-detail-panel]')).toBeNull()
    expect(refresh).toHaveBeenCalledWith('p1')
  })
  it('단계 이름이 손상(levelLabels null)이면 상태 줄·표·큐는 그리고, 이름을 누르면 패널 자리에 사유만 뜬다(FN-8)', async () => {
    const levelsError = { error: '설정 값이 올바르지 않습니다. (core.level_labels)', key: 'core.level_labels' }
    act(() => root.render(<AgentHubView initial={hub({ viewer: { isAdmin: true, memberIds: [] } })} wbs={wbs({ levelLabels: null, levelsError })} timeZone="Asia/Seoul" />))
    expect(host.querySelector('section[aria-label="에이전트 상태"]')).not.toBeNull()      // 킬스위치 줄
    expect(host.querySelector('[data-hub-row="a1"]')).not.toBeNull()
    expect(host.textContent).toContain('승인 대기 없음')
    expect(host.querySelector('[data-config-load-error]')).toBeNull()                   // 누르기 전에는 허브만
    await act(async () => { (host.querySelector('[data-hub-row="a1"] [data-hub-open="a1"]') as HTMLButtonElement).click() })
    expect(host.querySelector('[data-detail-panel]')).toBeNull()
    const notice = host.querySelector('[data-hub-detail-unavailable] [data-config-load-error]')
    expect(notice?.textContent).toContain(settingKeyLabel('core.level_labels'))   // 보이는 글자는 설정 이름, 원시 키는 title 로만
    expect(notice?.textContent).not.toContain('core.level_labels')
    expect(notice?.querySelector('[title="core.level_labels"]')).not.toBeNull()
    expect(host.querySelector('section[aria-label="에이전트 상태"]')).not.toBeNull()
  })
  it('달력이 손상(calendarError)이면 허브(킬스위치·표·큐)는 그리고, 이름을 누르면 패널 자리에 그 키 사유 — 갱신 시각은 기준 tz 를 적는다(A-4 리뷰 N3)', async () => {
    const calendarError = { error: '설정 값이 올바르지 않습니다. (calendar.timezone)', key: 'calendar.timezone' }
    act(() => root.render(<AgentHubView initial={hub({ viewer: { isAdmin: true, memberIds: [] } })} wbs={wbs({ items: [], calendarError })} timeZone="UTC" showTimeZone />))
    expect(host.querySelector('section[aria-label="에이전트 상태"]')).not.toBeNull()
    expect(host.querySelector('[data-hub-row="a1"]')).not.toBeNull()
    expect((host.querySelector('[data-hub-stamp]') as HTMLElement).textContent).toContain('(UTC)')
    expect(host.querySelector('[data-config-load-error]')).toBeNull()
    await act(async () => { (host.querySelector('[data-hub-row="a1"] [data-hub-open="a1"]') as HTMLButtonElement).click() })
    expect(host.querySelector('[data-detail-panel]')).toBeNull()
    const calNotice = host.querySelector('[data-hub-detail-unavailable] [data-config-load-error]')
    expect(calNotice?.textContent).toContain(settingKeyLabel('calendar.timezone'))   // 보이는 글자는 설정 이름, 원시 키는 title 로만
    expect(calNotice?.textContent).not.toContain('calendar.timezone')
    expect(calNotice?.querySelector('[title="calendar.timezone"]')).not.toBeNull()
  })
  it('실시간 신호를 받으면 허브를 재조회한다 — 연속 신호는 1회로 접는다', async () => {
    // 승인 대기 카드는 주문 상태·보고 본문·서브트리 관리자 판정으로 조립된다. 트리거 페이로드
    // {id, stage, actual_pct} 만으로는 **새 카드를 만들 수 없다** — 그래서 부분 패치가 아니라
    // 이미 있는 refreshAgentHub 1회로 추가·갱신·제거를 한꺼번에 덮는다(router.refresh 아님, §7).
    refresh.mockResolvedValue({ ok: true, hub: hub() })
    await act(async () => { root.render(<AgentHubView initial={hub()} wbs={wbs()} timeZone="Asia/Seoul" />) })
    expect(rt.broadcast).not.toBeNull()

    await act(async () => {
      for (let n = 1; n <= 5; n++) {
        rt.broadcast!({ payload: {
          id: `a${n}`, project_id: 'p1', stage: 'im', actual_pct: 80,
          updated_at: `2026-09-14T0${n}:00:00.000Z`,
        } })
        vi.advanceTimersByTime(200)
      }
    })
    expect(refresh).not.toHaveBeenCalled() // 마지막 신호로부터 아직 조용하지 않다

    await act(async () => { vi.advanceTimersByTime(8_000) }) // delay+maxWait+jitter 상한을 넘긴다
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(refresh).toHaveBeenCalledWith('p1')
  })

  it('WBS 구조·메타 변경 신호(kind: structure)를 받으면 허브를 재조회하되 열린 상세 패널 수치는 덮어쓰지 않는다', async () => {
    refresh.mockResolvedValue({
      ok: true,
      hub: hub({
        rows: [
          ...hub().rows,
          { itemId: 'a2', code: 'TSK-A-02', name: '새 작업', depth: 0, parentId: null, sortOrder: 0, isLeaf: true, milestone: false, done: false, assigneeName: '장', assigneeMine: true, canManage: false, canApprove: false, delegated: false, devWorkflow: false, stage: null, stageLocked: false, order: null, prompt: null, canToggle: true, waitReason: null },
        ],
      }),
    })
    await act(async () => { root.render(<AgentHubView initial={hub()} wbs={wbs({ items: [citem({ rolledActualPct: 40 })] })} timeZone="Asia/Seoul" />) })
    await act(async () => { (host.querySelector('[data-hub-open="a1"]') as HTMLButtonElement).click() })
    expect(host.querySelector('[data-detail-panel="a1"]')?.getAttribute('data-detail-actual')).toBe('40')

    await act(async () => {
      rt.broadcast!({
        payload: {
          id: '00000000-0000-0000-0000-000000000000',
          project_id: 'p1',
          stage: null,
          actual_pct: null,
          updated_at: '2026-09-14T10:00:00.000Z',
          kind: 'structure',
        },
      })
    })
    // 상세 패널 실적%는 structure 신호의 actual_pct: null 로 덮이지 않는다
    expect(host.querySelector('[data-detail-panel="a1"]')?.getAttribute('data-detail-actual')).toBe('40')

    await act(async () => { vi.advanceTimersByTime(8_000) })
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(refresh).toHaveBeenCalledWith('p1')
    expect(host.querySelector('[data-hub-row="a2"]')).not.toBeNull()
  })

  it('허브에서 연 상세 패널도 실시간으로 따라온다', async () => {
    // 이 화면의 상세 패널 데이터(wbs.items)는 서버 페이지가 실어 준 값이라 refreshAgentHub 로는
    // 갱신되지 않는다. 허브만 바뀌고 패널이 낡으면 같은 화면이 서로 다른 숫자를 보여준다.
    refresh.mockResolvedValue({ ok: true, hub: hub() })
    await act(async () => { root.render(<AgentHubView initial={hub()} wbs={wbs()} timeZone="Asia/Seoul" />) })
    await act(async () => { (host.querySelector('[data-hub-open="a1"]') as HTMLButtonElement).click() })
    expect(host.querySelector('[data-detail-panel="a1"]')?.getAttribute('data-detail-actual')).toBe('0')

    await act(async () => {
      rt.broadcast!({ payload: {
        id: 'a1', project_id: 'p1', stage: 'xx', actual_pct: 100,
        updated_at: '2026-09-14T10:00:00.000Z',
      } })
    })
    expect(host.querySelector('[data-detail-panel="a1"]')?.getAttribute('data-detail-actual')).toBe('100')
  })

  it('형태가 어긋난 실시간 페이로드는 재조회를 부르지 않는다', async () => {
    await act(async () => { root.render(<AgentHubView initial={hub()} wbs={wbs()} timeZone="Asia/Seoul" />) })
    await act(async () => { rt.broadcast!({ payload: { nope: true } }) })
    await act(async () => { vi.advanceTimersByTime(30_000) })
    expect(refresh).not.toHaveBeenCalled()
  })

  it('WBS 와 같은 채움형 프레임(data-frame="fill")을 써서 페이지 전체가 아닌 표 영역만 스크롤된다', () => {
    act(() => root.render(<AgentHubView initial={hub()} wbs={wbs()} timeZone="Asia/Seoul" />))
    expect(host.querySelector('[data-frame="fill"]')).not.toBeNull()
    expect(host.querySelector('[data-frame="document"]')).toBeNull()
  })
  it('허브 컴포넌트는 router.refresh 를 쓰지 않는다(스펙 §7)', () => {
    // §7 의 금지는 허브 자체 흐름(잦은 위임 토글이 WBS 전체를 다시 그리지 못하게 하는 성능 예산)에 대한 것이다.
    // 이 검사는 agent-hub 소유 컴포넌트만 훑는다. 이름 클릭으로 여는 RowDetailPanel 은 components/wbs 소속이라
    // 여기 걸리지 않으며, 그 패널은 명시적 WBS 편집 때만 router.refresh 를 부른다(§7 아래 "범위 밖"으로 인정된 계열).
    const dir = join(process.cwd(), 'src/components/agent-hub')
    for (const f of readdirSync(dir)) expect(readFileSync(join(dir, f), 'utf8')).not.toContain('router.refresh')
  })
})

describe('[RF5] 허브 상세 — 근무일을 찾지 못하면 그 사유를 보인다(A-3 리뷰 P3, M5)', () => {
  it('일정 계산이 CALENDAR_NO_WORKDAY 면 상세 패널 옆에 근무일 없음 문구(간트와 같은 wbs.noWorkday)', async () => {
    // 2026-01-05(월) 뒤 3,700일이 전부 휴무 — 후행 시작 탐색이 상한에 닿는다
    const off = Array.from({ length: 3700 }, (_, i) => new Date(Date.UTC(2026, 0, 6 + i)).toISOString().slice(0, 10))
    const items = [citem({ id: 'a1', plannedStart: '2026-01-05', plannedEnd: '2026-01-05' }), citem({ id: 'b1', name: '리프2', plannedStart: '2026-01-05', plannedEnd: '2026-01-05' })]
    const dependencies = [{ id: 'ab', projectId: 'p1', predecessorId: 'a1', successorId: 'b1', type: 'FS', lagDays: 0, origin: 'manual' }] as never
    const calendar = { ...calInputUtcMon, holidays: off.map(date => ({ date, kind: 'off' as const })) }
    await act(async () => { root.render(<AgentHubView initial={hub()} wbs={wbs({ items, dependencies, calendar, today: '2026-01-05' })} timeZone="Asia/Seoul" />) })
    expect(host.querySelector('[data-hub-no-workday]')).toBeNull()                     // 상세를 열기 전에는 없다
    await act(async () => { (host.querySelector('[data-hub-open="a1"]') as HTMLButtonElement).click() })
    expect(host.querySelector('[data-hub-no-workday]')?.textContent).toBe(translate('wbs.noWorkday'))   // 이 파일의 useLocale 목은 ko 사전을 읽는다
  })
})

describe('내 PC 연결 — 허브가 워크스페이스·시간대를 패널에 넘긴다', () => {
  it('상태 줄의 단추로 열면 허브가 아는 워크스페이스로 이 프로젝트 한정 키를 만든다', async () => {
    vi.useRealTimers()   // 패널의 비동기 읽기는 가짜 타이머 없이 흘린다
    tokens.list.mockResolvedValue({ ok: true, tokens: [] })
    tokens.create.mockResolvedValue({ ok: true, token: 'dflow_pat_X', prefix: 'AAAAAAAAAAAA' })
    const actorView = { userId: 'u1', isSuperuser: false, workspaceId: 'w-7', workspaceRole: 'member', projectRole: 'member', memberId: 'm1', rosterTeamIds: [], rosterTeamCodes: [], primaryTeamCode: null }
    await act(async () => { root.render(<AgentHubView initial={hub()} wbs={wbs({ actorView: actorView as never })} timeZone="Asia/Seoul" />) })
    await act(async () => { (host.querySelector('[data-connect-open]') as HTMLButtonElement).click() })
    await act(async () => { (document.querySelector('[data-connect-create]') as HTMLButtonElement).click() })
    expect(tokens.create).toHaveBeenCalledWith({ name: '내 PC', workspaceId: 'w-7', projectIds: ['p1'], scopes: ['work:read', 'work:claim'], expiresDays: 90 })
  })
})

describe('동시 접속자 프레즌스 — 작업 계획과 동일하게 툴바 아바타와 행별 편집자를 표시한다', () => {
  const PID = 'a1b2c3d4-0000-4000-8000-000000000001'
  it('me 를 전달하면 접속자 스트립에 본인이 즉시 보이고, 타 사용자 sync 시 아바타와 편집 중인 행 배지가 함께 표시된다', async () => {
    await act(async () => {
      root.render(<AgentHubView initial={hub({ projectId: PID })} wbs={wbs()} me={{ id: 'u1', name: '돈석' }} timeZone="Asia/Seoul" />)
    })
    expect(rt.channels).toContain(`project-${PID}-presence-agents`)
    const strip = host.querySelector('[data-hub-toolbar] [data-hub-presence]')
    expect(strip).not.toBeNull()
    expect(strip!.textContent).toContain('돈석')

    act(() => {
      rt.presenceSubscribe?.('SUBSCRIBED')
      rt.presenceState = {
        'u1:a': [{ userId: 'u1', name: '돈석', itemId: '', activity: '', ts: 100 }],
        'u2:a': [{ userId: 'u2', name: '김민수', itemId: 'a1', activity: 'prompt', ts: 200 }],
      }
      rt.presenceSync?.()
    })
    expect(strip!.textContent).toContain('김민')
    expect(host.querySelector('[data-hub-row="a1"] [data-hub-peer="u2"]')?.textContent).toContain('김민수')

    // 내가 상세 패널을 열면 detail 활동이 presence 로 전파된다
    await act(async () => { (host.querySelector('[data-hub-open="a1"]') as HTMLButtonElement).click() })
    await act(async () => { vi.advanceTimersByTime(150) })
    expect(rt.track).toHaveBeenLastCalledWith(expect.objectContaining({ userId: 'u1', name: '돈석', itemId: 'a1', activity: 'detail' }))
  })
})

it('실습에서 수정 요청과 승인을 해도 실제 작업을 변경하지 않는다', async () => {
  await act(async () => root.render(<AgentHubView initial={hub()} wbs={wbs()} timeZone="Asia/Seoul" />))
  for (const label of ['예제로 연습', 'AI에게 맡기기', '수정 요청', '검토 후 승인']) {
    const button = [...document.querySelectorAll('button')].find(b => b.textContent === label)
    await act(async () => button!.click())
  }
  expect(document.body.textContent).toContain('검토가 끝났습니다.')
  expect(apply).not.toHaveBeenCalled()
  expect(refresh).not.toHaveBeenCalled()
})
