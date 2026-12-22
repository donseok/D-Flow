// tests/components/agent-hub-view-tools.test.tsx — 위임·승인의 보기 도구(번호·열 숨김·돋보기·완료 숨김·글자 크기·전체 화면)
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AgentHub, HubRow } from '@/lib/domain/agentHub'
import type { ComputedItem } from '@/lib/domain/types'
import type { HubWbsBundle } from '@/components/agent-hub/AgentHubView'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const h = vi.hoisted(() => ({ refresh: vi.fn(), apply: vi.fn(), op: vi.fn(), pref: vi.fn() }))
vi.mock('@/app/actions/agentHub', () => ({ refreshAgentHub: h.refresh, applyHubDelegations: h.apply, runHubProcessOp: h.op }))
vi.mock('@/app/actions/wbsSpec', () => ({ setAgentDelegation: vi.fn(), updateAgentPrompt: vi.fn() }))
vi.mock('@/app/actions/agentTokens', () => ({ listMyAgentTokens: vi.fn(), createAgentToken: vi.fn() }))
vi.mock('@/app/actions/agentWork', () => ({ approveAgentCompletion: vi.fn(), rejectAgentCompletion: vi.fn() }))
vi.mock('@/lib/prefs/debouncedSave', () => ({ queueUiPref: h.pref }))
vi.mock('@/lib/hooks/useWbsRealtimeBurst', () => ({ useWbsRealtimeBurst: () => {} }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }), usePathname: () => '/p/p1/agents' }))
vi.mock('@/components/ui/Toast', () => ({ useToast: () => ({ toast: vi.fn() }) }))
vi.mock('@/components/providers/LocaleProvider', async () => {
  const { t } = await import('@/lib/i18n/dict')
  const ko = (k: string) => t(k as Parameters<typeof t>[0])
  return { useLocale: () => ({ t: ko }) }
})
// 상세 패널은 무거운 편집 표면이라 스텁 — 다만 Esc 로 스스로 닫는 것은 진짜와 같게 둔다(전체 화면·돋보기가 양보하는지 본다)
vi.mock('@/components/wbs/RowDetailPanel', async () => {
  const { useEffect } = await import('react')
  return {
    RowDetailPanel: ({ item, onClose }: { item: { id: string }; onClose: () => void }) => {
      useEffect(() => {
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
        document.addEventListener('keydown', onKey)
        return () => document.removeEventListener('keydown', onKey)
      }, [onClose])
      return <div data-detail-panel={item.id} />
    },
  }
})
import { AgentHubView } from '@/components/agent-hub/AgentHubView'
import { RightRailProvider } from '@/components/app/RightRail'
import { TableHarness } from '../helpers/delegationTable'
import { calInputUtcMon } from '../helpers/calendarFixture'

const NOW = Date.parse('2026-12-16T09:00:00Z')
const row = (itemId: string, parentId: string | null, over: Partial<HubRow> = {}): HubRow => ({
  itemId, code: itemId.toUpperCase(), name: `작업 ${itemId}`, depth: parentId === null ? 0 : 1, parentId, sortOrder: 0,
  isLeaf: parentId !== null, milestone: false, done: false, assigneeName: parentId === null ? null : '담당자A', assigneeMine: false,
  canManage: false, canApprove: true, delegated: false, devWorkflow: true, stage: null, stageLocked: false, order: null, prompt: null,
  canToggle: true, waitReason: null, ...over,
})
const order = (id: string, status: 'ready' | 'claimed' | 'reported' | 'approved'): HubRow['order'] =>
  ({ id, status, state: status === 'reported' ? 'WAIT' : status === 'approved' ? 'DONE' : status === 'claimed' ? 'ACTIVE' : 'READY', agent: 'worker/pc/1', lastSignalAt: null, reportId: null }) as HubRow['order']
/** 분석(전부 끝남) · 개발(끝난 것·승인 대기·남은 것) */
const ROWS: HubRow[] = [
  row('plan', null), row('r1', 'plan', { done: true }), row('r2', 'plan', { done: true, order: order('o-r2', 'approved') }),
  row('dev', null), row('d1', 'dev', { done: true }), row('d2', 'dev', { done: true, delegated: true, order: order('o-d2', 'reported') }),
  row('d3', 'dev', { delegated: true, waitReason: { kind: 'dependency', label: '선행 대기', text: '선행 작업이 끝나지 않았습니다.' } as HubRow['waitReason'] }),
]

let host: HTMLDivElement, root: Root
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(NOW)
  for (const f of Object.values(h)) f.mockReset()
  h.refresh.mockResolvedValue({ ok: false, error: '재조회 실패' })
  localStorage.clear()
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove(); vi.useRealTimers() })

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => host.querySelector<T>(sel)
const click = (sel: string) => act(async () => { $(sel)!.click() })
const rowIds = () => [...host.querySelectorAll<HTMLElement>('[data-hub-row]')].map(e => e.dataset.hubRow)
const heads = () => [...host.querySelectorAll('thead th')].map(e => e.textContent)
const esc = (target: EventTarget = document.body) => act(async () => { target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })) })
const type = (el: HTMLTextAreaElement, v: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, v)
  el.dispatchEvent(new Event('input', { bubbles: true }))
})

describe('위임 표 — 작업 계획과 같은 보기 도구', () => {
  const render = (over: Partial<Parameters<typeof TableHarness>[0]> = {}) =>
    act(() => root.render(<TableHarness rows={ROWS} projectId="p1" isAdmin filter="all" onFilter={() => {}} nowMs={NOW} onHub={() => {}} onChanged={() => {}} {...over} />))

  it('여섯 도구가 작업 계획과 같은 순서로 선다', () => {
    render()
    const order = ['[data-hub-outline-toggle]', '[data-hub-columns-toggle]', '[data-hub-lens-toggle]', '[data-hub-hide-done-toggle]', '[data-wbs-font-scale-control]', '[data-hub-fullscreen-toggle]']
    const all = [...$('[data-hub-toolbar]')!.querySelectorAll('*')]
    const at = order.map(s => all.indexOf($(s)!))
    expect(at.every(i => i >= 0)).toBe(true)
    expect(at).toEqual([...at].sort((a, b) => a - b))
  })

  it('번호 — 켜면 위임 다음에 번호 열이 서고 작업 계획과 같은 계정 설정에 남긴다', async () => {
    render()
    expect(heads()).not.toContain('번호')
    await click('[data-hub-outline-toggle]')
    expect(heads().slice(0, 4)).toEqual(['위임', '번호', '코드', '작업'])
    expect(ROWS.map(r => $(`[data-hub-row="${r.itemId}"] [data-hub-number]`)?.textContent)).toEqual(['1', '1.1', '1.2', '2', '2.1', '2.2', '2.3'])
    expect(h.pref).toHaveBeenLastCalledWith({ wbsOutline: true })
    await click('[data-hub-outline-toggle]')
    expect(heads()).not.toContain('번호')
    expect(h.pref).toHaveBeenLastCalledWith({ wbsOutline: false })
  })

  it('번호 — 저장된 값이 켜짐이면 처음부터 보이고, 걸러 봐도 번호는 바뀌지 않는다', async () => {
    render({ initialOutline: true })
    await click('[data-hub-only-wait]')
    expect(rowIds()).toEqual(['dev', 'd2'])
    expect($('[data-hub-row="d2"] [data-hub-number]')?.textContent).toBe('2.2')
  })

  it('열 숨김 — 담당자·사유·에이전트만 접고, 승인에 쓰는 열은 남긴다. 저장하지 않는다', async () => {
    render()
    await click('[data-hub-columns-toggle]')
    expect(heads()).toEqual(['위임', '코드', '작업', '단계 · 상태', '조정', '여유'])
    expect($('[data-hub-row="d2"]')!.children).toHaveLength(6)
    expect(host.querySelectorAll('colgroup col')).toHaveLength(6)
    expect($('[data-hub-row="d2"] [data-hub-op="approve"]')).not.toBeNull()
    expect($('[data-hub-columns-toggle]')!.getAttribute('aria-expanded')).toBe('false')
    expect(h.pref).not.toHaveBeenCalled()
    await click('[data-hub-columns-toggle]')
    expect(heads()).toContain('사유')
  })

  it('열 숨김 — 사유 열을 접으면 펼쳐 둔 사유 줄도 같이 접힌다. 다시 펴면 돌아온다', async () => {
    render()
    await click('[data-hub-row="d3"] [data-hub-depends]')
    expect($('[data-hub-reason-text]')).not.toBeNull()
    await click('[data-hub-columns-toggle]')
    expect($('[data-hub-row-extra="d3"]')).toBeNull()
    await click('[data-hub-columns-toggle]')
    expect($('[data-hub-reason-text]')).not.toBeNull()
  })

  it('펼침 줄은 보이는 열을 모두 덮는다 — 번호를 켜고 열을 접어도', async () => {
    render({ initialOutline: true })
    await click('[data-hub-row="d1"] [data-hub-prompt-edit]')
    const span = () => ($('[data-hub-row-extra="d1"] td') as HTMLTableCellElement).colSpan
    expect(span()).toBe(heads().length)
    await click('[data-hub-columns-toggle]')
    expect(span()).toBe(heads().length)
  })

  it('완료 숨김 — 전부 끝난 구간은 숨기고 덜 끝난 구간의 끝난 작업은 흐리게, 승인 대기는 그대로 둔다', async () => {
    render()
    await click('[data-hub-hide-done-toggle]')
    expect(rowIds()).toEqual(['dev', 'd1', 'd2', 'd3'])
    expect($('[data-hub-hide-done-toggle]')!.textContent).toContain('· 3')
    expect($('[data-hub-row="d1"]')!.className).toContain('opacity-50')
    expect($('[data-hub-row="d2"]')!.className).not.toContain('opacity-50')
    expect(h.pref).toHaveBeenLastCalledWith({ wbsHideDone: true })
  })

  it('완료 숨김 — 옆의 수는 지금 보기에서 감춘 줄만 센다', async () => {
    render({ initialHideDone: true })
    await click('[data-hub-only-wait]')
    expect(rowIds()).toEqual(['dev', 'd2'])
    expect($('[data-hub-hide-done-toggle]')!.textContent).toContain('· 0')
  })

  it('완료 숨김 — 글을 쓰던 작업은 끝난 구간에 있어도 쓰던 글과 함께 남는다', async () => {
    render()
    await click('[data-hub-row="r1"] [data-hub-prompt-edit]')
    await type($<HTMLTextAreaElement>('[data-hub-row-extra="r1"] textarea')!, '쓰던 지시문')
    await click('[data-hub-hide-done-toggle]')
    expect(rowIds()).toContain('r1')
    expect($<HTMLTextAreaElement>('[data-hub-row-extra="r1"] textarea')!.value).toBe('쓰던 지시문')
  })

  it('완료 숨김 — 실패가 뜬 작업은 숨기지 않는다', async () => {
    h.op.mockResolvedValue({ ok: false, error: '승인을 무르지 못했습니다.' })
    render()
    await click('[data-hub-row="r2"] [data-hub-op="unapprove"]')
    await click('[data-hub-hide-done-toggle]')
    expect($('[data-hub-row-extra="r2"] [data-hub-error]')?.textContent).toBe('승인을 무르지 못했습니다.')
  })

  it('완료 숨김 — 숨긴 작업은 상위 작업의 묶음 체크에 실리지 않는다', async () => {
    h.apply.mockResolvedValue({ ok: true, hub: null, hubError: null, failed: [], warnings: [] })
    const nested = [row('top', null), row('sub', 'top', { isLeaf: false }), row('s1', 'sub', { depth: 2, done: true }), row('t1', 'top')]
    render({ rows: nested, initialHideDone: true })
    expect(rowIds()).toEqual(['top', 't1'])
    await act(async () => { $('[data-hub-row="top"] input[data-hub-parent-toggle]')!.click() })
    await act(async () => { await vi.advanceTimersByTimeAsync(1500) })
    expect(h.apply).toHaveBeenCalledWith('p1', [{ itemId: 't1', delegated: true }])
  })

  it('완료 숨김 — 모두 끝나 빈 표가 되면 그 이유와 되돌리는 단추를 보인다', async () => {
    render({ rows: ROWS.slice(0, 3), initialHideDone: true })
    expect(rowIds()).toEqual([])
    expect($('[data-hub-all-done]')!.textContent).toContain('모든 작업이 완료되어 숨겨졌습니다')
    await click('[data-hub-all-done] button')
    expect(rowIds()).toEqual(['plan', 'r1', 'r2'])
  })

  it('글자 크기 — 표 글자와 단추가 있는 열만 커지고, 작업 계획과 같은 값으로 남는다', async () => {
    render({ initialOutline: true })
    const w = (key: string) => $(`col[data-col="${key}"]`)!.style.width
    const box = () => $('[data-hub-box]')!.style
    expect([w('name'), w('state'), w('ops')]).toEqual(['296px', '208px', '176px'])
    expect(box().getPropertyValue('--text-meta')).toBe('')   // 100% 는 공용 글자 토큰을 건드리지 않는다
    await click('[data-wbs-font-scale-increase]')
    await click('[data-wbs-font-scale-increase]')
    expect(box().getPropertyValue('--wbs-cell-font')).toBe('15.6px')
    expect(box().getPropertyValue('--text-meta')).toBe('15.6px')
    expect([w('name'), w('code'), w('state'), w('reason'), w('ops')]).toEqual(['296px', '126px', '270px', '151px', '229px'])
    expect(localStorage.getItem('dflow-wbs-font-scale')).toBe('130')
  })

  it('글자 크기 — 키운 채로 열을 끌어도 저장하는 폭은 100% 기준이라 되돌리면 제자리다', async () => {
    localStorage.setItem('dflow-wbs-font-scale', '130')
    render()
    const grip = $('[data-rsz="ops"]')!
    const pe = (t: string, x: number) => { const e = new MouseEvent(t, { bubbles: true, clientX: x, button: 0 }); Object.defineProperty(e, 'pointerId', { value: 1 }); return e }
    act(() => { grip.dispatchEvent(pe('pointerdown', 100)); grip.dispatchEvent(pe('pointermove', 139)); grip.dispatchEvent(pe('pointerup', 139)) })
    expect(JSON.parse(localStorage.getItem('dflow-hub-colw')!).ops).toBe(206)   // 176 + 39/1.3
    expect($('col[data-col="ops"]')!.style.width).toBe('268px')                  // 229 + 39 — 끈 만큼 따라온다
    await click('[data-wbs-font-scale-reset]')
    expect($('col[data-col="ops"]')!.style.width).toBe('206px')
  })

  it('저장할 것이 없으면 표 아래 줄을 그리지 않는다 — 안내 문구가 표와 승인 대기 사이 한 줄을 늘 차지했다(2026-12-22)', () => {
    render()
    expect($('[data-hub-foot]')).toBeNull()
    expect(document.body.textContent).not.toContain('머리글 경계를 끌면')
  })

  it('저장 대기 표시는 표 아래 줄에 뜬다 — 도구 줄이 접히며 표가 밀리지 않게', async () => {
    render()
    await act(async () => { $<HTMLInputElement>('[data-hub-row="d3"] input[data-hub-toggle]')!.click() })
    expect($('[data-hub-toolbar] [data-hub-pending]')).toBeNull()
    expect($('[data-hub-foot] [data-hub-pending]')!.textContent).toContain('1건')
  })
})

describe('위임 표 — 좁은 상자의 동결 예산(2026-12-17 반응형 점검)', () => {
  // jsdom 은 폭을 재지 못한다 — 표 상자의 clientWidth 만 흉내 내 예산(상자 폭의 55%) 판정을 잠근다
  const boxWidth = (w: number) => Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true, get(this: HTMLElement) { return this.hasAttribute('data-hub-box') ? w : 0 },
  })
  afterEach(() => { delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientWidth })
  const render = (over: Partial<Parameters<typeof TableHarness>[0]> = {}) =>
    act(() => root.render(<TableHarness rows={ROWS} projectId="p1" isAdmin filter="all" onFilter={() => {}} nowMs={NOW} onHub={() => {}} onChanged={() => {}} {...over} />))
  // CSS 모듈 클래스는 시험 환경에서 `_freeze_<해시>` 꼴이다
  const hasMod = (el: Element, name: string) => el.className.split(' ').some(c => c === name || c.startsWith(`_${name}_`))
  const frozen = () => [...host.querySelectorAll('thead th')].filter(th => hasMod(th, 'freeze')).map(th => th.textContent)
  const edge = () => [...host.querySelectorAll('thead th')].filter(th => hasMod(th, 'edge')).map(th => th.textContent)
  const colW = (key: string) => $(`col[data-col="${key}"]`)!.style.width
  const freezeBtn = () => [...host.querySelectorAll<HTMLButtonElement>('[data-hub-toolbar] button')].find(b => b.textContent === '작업 열까지 고정')!

  it('휴대폰(상자 360px) — 위임·코드만 붙고, 작업 열까지 고정은 쉬며 그 사유를 단추가 말한다', () => {
    localStorage.setItem('dflow-hub-view', JSON.stringify({ freeze: 2 }))
    boxWidth(360)
    render({ initialOutline: true })
    expect(frozen()).toEqual(['위임', '코드'])        // 번호(84)는 예산 198px 에 들지 못해 함께 스크롤한다
    expect(edge()).toEqual(['코드'])
    expect(colW('name')).toBe('296px')                 // 풀린 작업 열은 제 폭 그대로
    expect(freezeBtn().getAttribute('aria-pressed')).toBe('true')
    expect(freezeBtn().title).toContain('좁아')
    expect($('[data-hub-box]')!.style.getPropertyValue('--l-code')).toBe('44px')
  })

  it('아주 좁은 상자(280px) — 위임 열만 남고 경계 그림자도 그 열로 옮긴다', () => {
    boxWidth(280)
    render()
    expect(frozen()).toEqual(['위임'])
    expect(edge()).toEqual(['위임'])
  })

  it('태블릿(상자 760px) — 작업 열은 남은 예산까지 줄여 붙이고, 저장한 폭은 넓어지면 돌아온다', () => {
    localStorage.setItem('dflow-hub-view', JSON.stringify({ freeze: 2 }))
    boxWidth(760)
    render({ initialOutline: true })
    expect(frozen()).toEqual(['위임', '번호', '코드', '작업'])
    expect(colW('name')).toBe('164px')                 // 예산 418 − (위임 44 + 번호 84 + 코드 126)
    expect($('[data-hub-box]')!.style.getPropertyValue('--l-name')).toBe('254px')
    expect(freezeBtn().title).not.toContain('좁아')
    expect(localStorage.getItem('dflow-hub-colw')).toBeNull()
  })

  it('넓은 상자(1200px) — 종전과 같다', () => {
    localStorage.setItem('dflow-hub-view', JSON.stringify({ freeze: 2 }))
    boxWidth(1200)
    render()
    expect(frozen()).toEqual(['위임', '코드', '작업'])
    expect(colW('name')).toBe('296px')
  })

  it('펼침 행(지시문 편집)은 보이는 폭에 붙는 안쪽 상자에 담기고, 입력칸은 여러 줄 칸이다', async () => {
    boxWidth(360)
    render()
    await click('[data-hub-row="d3"] [data-hub-prompt-edit]')
    const ta = $('[data-hub-row-extra="d3"] [data-hub-extra-body] textarea')!
    expect(ta.className.split(' ')).toContain('app-textarea')
    expect(ta.className.split(' ')).not.toContain('app-input')
  })
})

describe('위임·승인 화면 — 돋보기와 전체 화면', () => {
  const citem = (id: string, parentId: string | null, children: ComputedItem[] = [], over: Partial<ComputedItem> = {}): ComputedItem => ({
    id, parentId, code: id.toUpperCase(), sortOrder: 0, name: `작업 ${id}`, biz: null, deliverable: null, plannedStart: '2026-12-01', plannedEnd: '2026-12-11',
    weight: null, actualPct: null, owners: [], isOwnerSplit: false, plannedPct: 100, rolledActualPct: 40, achievement: 40, status: 'in_progress', children, depth: parentId === null ? 0 : 1, ...over,
  })
  const ITEMS = [citem('plan', null, [citem('r1', 'plan'), citem('r2', 'plan')]), citem('dev', null, [citem('d1', 'dev'), citem('d2', 'dev', [], { rolledActualPct: 90 }), citem('d3', 'dev')])]
  const HUB: AgentHub = {
    projectId: 'p1', projectName: '시험', registered: true, enabled: true, counters: { delegated: 2, ready: 0, working: 0, waiting: 1, stuck: 0 }, watchers: [],
    rows: ROWS, fetchedAt: new Date(NOW).toISOString(), viewer: { isAdmin: true, memberIds: [] },
    queue: [{ orderId: 'o-d2', itemId: 'd2', code: 'D2', name: '작업 d2', agent: 'worker/pc/1', percent: 90, summary: '끝냈습니다', links: [], reportedAt: new Date(NOW).toISOString(), reportId: 'rp', assigneeMine: false, canManage: false, canApprove: true }] as unknown as AgentHub['queue'],
  }
  const wbs = (over: Partial<HubWbsBundle> = {}): HubWbsBundle => ({
    items: ITEMS, dependencies: [], unresolvedDepends: {}, calendar: calInputUtcMon, today: '2026-12-16', levelLabels: ['단계', '작업'], levelsError: null,
    calendarError: null, maxDepth: null, members: [], membersError: null, actorView: null, ...over,
  })
  // 앱 셸과 같게 레일 공급자 안에서 그린다 — 이 화면은 상세 패널을 열 때 레일 점유를 알리지 않는다
  const render = (hub: Partial<AgentHub> = {}, w: Partial<HubWbsBundle> = {}, over: Partial<Parameters<typeof AgentHubView>[0]> = {}) =>
    act(() => root.render(<RightRailProvider><AgentHubView initial={{ ...HUB, ...hub }} wbs={wbs(w)} timeZone="Asia/Seoul" {...over} /></RightRailProvider>))
  const hover = (id: string) => act(async () => { $(`[data-hub-row="${id}"]`)!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
  const card = () => $('[data-wbs-progress-lens-card]')
  const full = () => $('[data-wbs-fullscreen="open"]')

  it('돋보기 — 켜면 안내가 뜨고, 줄에 올리면 그 작업의 카드가 작업 계획과 같은 번호·경로로 뜬다', async () => {
    render()
    expect($('[data-wbs-progress-lens-wrap]')).toBeNull()
    await click('[data-hub-lens-toggle]')
    expect($('[data-wbs-progress-lens-guide]')).not.toBeNull()
    await hover('d2')
    expect(card()!.dataset.itemId).toBe('d2')
    expect($('[data-lens-field="path"]')!.textContent).toBe('작업 dev · 2.2')
    expect($('[data-hub-row="d2"]')!.dataset.lensActive).toBe('true')
  })

  it('돋보기 — 줄을 누르면 고정되고, 체크·단추를 누르는 것은 고정이 아니다', async () => {
    render()
    await click('[data-hub-lens-toggle]')
    await act(async () => { $('[data-hub-row="d2"] td:nth-child(2)')!.click() })
    expect(card()!.dataset.pinned).toBe('true')
    await hover('d3')
    expect(card()!.dataset.itemId).toBe('d2')
    await act(async () => { $('[data-hub-row="d3"] input[data-hub-toggle]')!.click() })
    expect(card()!.dataset.itemId).toBe('d2')
  })

  it('돋보기 — 이름을 눌러 상세 패널을 열면 카드는 물러난다', async () => {
    render()
    await click('[data-hub-lens-toggle]')
    await hover('d2')
    await click('[data-hub-open="d2"]')
    expect($('[data-detail-panel="d2"]')).not.toBeNull()
    expect(card()).toBeNull()
  })

  it('돋보기 — 달력이 손상된 프로젝트는 단추를 잠그고 이유를 적는다', () => {
    render({}, { items: [], calendarError: { error: '달력이 올바르지 않습니다.', key: 'calendar.timezone' } })
    const btn = $<HTMLButtonElement>('[data-hub-lens-toggle]')!
    expect(btn.disabled).toBe(true)
    expect(btn.title).toContain('달력')
  })

  it('번호와 줄 순서는 작업 계획을 따른다 — 정렬값이 같은 형제의 순서가 두 화면에서 같다', () => {
    const flipped = [ITEMS[0], citem('dev', null, [citem('d3', 'dev'), citem('d1', 'dev'), citem('d2', 'dev')])]
    render({}, { items: flipped }, { initialOutline: true })
    expect(rowIds()).toEqual(['plan', 'r1', 'r2', 'dev', 'd3', 'd1', 'd2'])
    expect($('[data-hub-row="d3"] [data-hub-number]')!.textContent).toBe('2.1')
  })

  it('저장된 완료 숨김 값으로 시작한다', () => {
    render({}, {}, { initialHideDone: true })
    expect(rowIds()).toEqual(['dev', 'd1', 'd2', 'd3'])
  })

  it('전체 화면 — 표와 승인 대기를 같이 덮고, 상세 패널이 열릴 자리를 둔다. Esc 로 돌아온다', async () => {
    render()
    await click('[data-hub-fullscreen-toggle]')
    expect(full()!.getAttribute('role')).toBe('dialog')
    expect(full()!.getAttribute('aria-label')).toBe('위임·승인 전체화면')
    expect(full()!.querySelector('[data-hub-row="d2"]')).not.toBeNull()
    expect(full()!.querySelector('[data-queue-card="o-d2"]')).not.toBeNull()
    expect(full()!.querySelector('[data-rail-host="fullscreen"]')).not.toBeNull()
    expect(document.body.style.overflow).toBe('hidden')
    await esc()
    expect(full()).toBeNull()
    expect(document.body.style.overflow).toBe('')
  })

  it('전체 화면 — 들어가고 나와도 쓰던 반려 사유가 남는다', async () => {
    render()
    await click('[data-queue-card="o-d2"] [data-queue-reject-open]')
    await type($<HTMLTextAreaElement>('[data-queue-card="o-d2"] textarea')!, '검증 빠짐')
    await click('[data-hub-fullscreen-toggle]')
    expect($<HTMLTextAreaElement>('[data-queue-card="o-d2"] textarea')!.value).toBe('검증 빠짐')
    await click('[data-hub-fullscreen-toggle]')
    expect($<HTMLTextAreaElement>('[data-queue-card="o-d2"] textarea')!.value).toBe('검증 빠짐')
  })

  it('전체 화면 — 글을 쓰는 칸의 Esc 로는 닫히지 않는다', async () => {
    render()
    await click('[data-hub-fullscreen-toggle]')
    await click('[data-queue-card="o-d2"] [data-queue-reject-open]')
    await esc($('[data-queue-card="o-d2"] textarea')!)
    expect(full()).not.toBeNull()
  })

  it('전체 화면 — Esc 는 상세 패널, 돋보기 선택, 전체 화면 순으로 하나씩 닫는다', async () => {
    render()
    await click('[data-hub-fullscreen-toggle]')
    await click('[data-hub-lens-toggle]')
    await click('[data-hub-open="d2"]')
    await hover('d3')
    await esc()
    expect([$('[data-detail-panel]'), card()?.dataset.itemId, full() !== null]).toEqual([null, 'd3', true])
    await esc()
    expect([card(), full() !== null]).toEqual([null, true])
    await esc()
    expect(full()).toBeNull()
  })

  it('전체 화면 — Tab 은 안에서 돈다. 가려진 머리·메뉴의 링크로 나가지 않는다', async () => {
    render()
    const tab = async (from: HTMLElement, shiftKey = false) => {
      from.focus()
      const e = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true })
      await act(async () => { from.dispatchEvent(e) })
      return e.defaultPrevented
    }
    const inside = () => [...$('[data-hub-body]')!.querySelectorAll<HTMLElement>('button:not([disabled]),input:not([disabled]),select:not([disabled])')]
    expect(await tab(inside()[0], true)).toBe(false)   // 보통 화면에서는 가두지 않는다
    await act(async () => { $('[data-hub-fullscreen-toggle]')!.click() })
    const all = inside(), first = all[0], last = all[all.length - 1]
    expect(await tab(first, true)).toBe(true)
    expect(document.activeElement).toBe(last)
    expect(await tab(last)).toBe(true)
    expect(document.activeElement).toBe(first)
    expect(await tab(all[2])).toBe(false)              // 가운데에서는 브라우저가 옮긴다
  })

  it('전체 화면 — 가려진 상태 줄 대신 갱신 실패를 안에서 알린다', async () => {
    render()
    await click('[data-hub-fullscreen-toggle]')
    expect(full()!.querySelector('[data-hub-fullscreen-stamp]')).toBeNull()
    await click('[data-hub-refresh]')
    expect(full()!.querySelector('[data-hub-fullscreen-stamp]')!.textContent).toContain('재조회 실패')
  })

  it('작은 창 — 자리가 모자라면 표가 승인 대기를 덮지 않고 본문이 스크롤된다', () => {
    // 높이는 jsdom 이 재지 못한다 — 겹치지 않게 하는 세 조건만 잠근다(실측: 390×844 에서 122px, 1024×768 에서 53px 겹쳤다)
    render()
    const column = $('[data-hub-column]')!
    expect(column.className.split(' ')).toContain('overflow-y-auto')
    expect(column.querySelector('section')!.className.split(' ')).not.toContain('min-h-0')   // 표 구역은 도구 줄 + 표 180px + 안내 줄 밑으로 줄지 않는다
    expect($('[data-hub-box]')!.className.split(' ')).not.toContain('flex-1')                // flex-1 의 0% 는 자동 높이에서 표 전체 높이가 된다
    const css = readFileSync(join(process.cwd(), 'src/components/agent-hub/delegationTable.module.css'), 'utf8')
    expect(css).toMatch(/\n\.box \{[^}]*flex: 1 1 0px;[^}]*min-height: 180px;/)
  })

  it('전체 화면 층과 상세 패널 자리는 작업 계획과 같은 토큰을 쓴다', () => {
    const src = readFileSync(join(process.cwd(), 'src/components/agent-hub/AgentHubView.tsx'), 'utf8')
    expect(src).toContain('fixed inset-0 z-(--z-fullscreen) flex min-h-0 overflow-hidden')
    expect(src).toMatch(/data-rail-host="fullscreen" className="[^"]*z-\(--z-rail\)/)
  })
})
