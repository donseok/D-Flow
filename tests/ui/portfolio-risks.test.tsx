// @vitest-environment jsdom
// 포트폴리오 "위험과 조치"·"직전 근무일 이후" — 등록 단추가 나오는 경우와 나오지 않는 경우, 등록이 어느 위험으로 가는지, 읽지 못함과 0건의 구분.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const h = vi.hoisted(() => ({ refresh: vi.fn(), toast: vi.fn(), create: vi.fn(), members: vi.fn(), form: { props: null as null | Record<string, unknown> } }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: h.refresh }), usePathname: () => '/w/a/portfolio' }))
vi.mock('next/dynamic', () => ({ default: () => (props: Record<string, unknown>) => { h.form.props = props; return <div data-form /> } }))
vi.mock('@/components/app/NavigationLink', () => ({ NavigationLink: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }))
vi.mock('@/components/providers/LocaleProvider', async () => { const { t } = await import('@/lib/i18n/dict'); return { useLocale: () => ({ t }) } })
vi.mock('@/components/ui/Toast', () => ({ useToast: () => ({ toast: h.toast }) }))
vi.mock('@/app/actions/issues', () => ({ createIssueFromRisk: h.create, fetchIssueProjectMembers: h.members }))

import { PortfolioRisks } from '@/components/portfolio/PortfolioRisks'
import { PortfolioSince } from '@/components/portfolio/PortfolioSince'
import type { BoardIssue, BoardLine, RiskBoard, SinceBoard } from '@/lib/domain/portfolioActions'

const issue = (o: Partial<BoardIssue> = {}): BoardIssue => ({ id: 'i1', code: 'IS-1', title: '만회', status: 'in_progress', dueDate: '2026-12-28', assignees: ['가나'], titleAt: null, noAssignee: false, noDue: false, overdue: false, ...o })
const line = (o: Partial<BoardLine> = {}): BoardLine => ({ key: 'overdue_accumulation', severity: 'red', title: '기한 지난 작업 5건', detail: '가장 오래된 것 20일 지남', fresh: 2, tasks: [], taskCount: 0, state: 'none', issues: [],
  draft: { title: '기한 지난 작업 5건', body: 'b', severity: 'high', dueDate: '2026-12-28', assigneeMemberIds: ['m1', 'gone'] }, ...o })
const board = (lines: BoardLine[], o: Partial<RiskBoard> = {}): RiskBoard => ({ groups: [{ projectId: 'p1', projectName: 'A 프로젝트', lines, leftover: [], unjudged: [] }], counts: { red: 1, amber: 0, unregistered: 1 }, failed: [], ...o })

let box: HTMLDivElement, root: Root
beforeEach(() => { vi.clearAllMocks(); h.form.props = null; box = document.createElement('div'); document.body.append(box); root = createRoot(box)
  h.members.mockResolvedValue({ ok: true, members: [{ id: 'm1', active: true }, { id: 'gone', active: false }] }) })
afterEach(() => { act(() => root.unmount()); box.remove() })
const show = (b: RiskBoard, failed = false) => act(() => root.render(<PortfolioRisks board={b} workspaceId="w1" issuesFailed={failed} />))
const button = () => box.querySelector<HTMLButtonElement>('button')
const click = async () => { await act(async () => { button()!.click() }) }

describe('PortfolioRisks', () => {
  it('미등록 위험에서 폼을 열고, 저장은 그 위험의 열쇠·제목·설명으로 간다. 명단에서 빠진 사람은 담당에 채우지 않는다', async () => {
    show(board([line()]))
    expect(button()!.textContent).toBe('이슈로 등록')
    await click()
    expect(h.members).toHaveBeenCalledWith('p1')
    expect(h.form.props).toMatchObject({ projectId: 'p1', workspaceId: 'w1', draft: { assigneeMemberIds: ['m1'], dueDate: '2026-12-28' } })
    h.create.mockResolvedValue({ ok: true, id: 'i9', code: 'IS-9' })
    await (h.form.props!.onCreate as (p: string, i: unknown) => Promise<unknown>)('p1', { title: 'x' })
    expect(h.create).toHaveBeenCalledWith('p1', { title: 'x' }, { key: 'overdue_accumulation', title: '기한 지난 작업 5건', detail: '가장 오래된 것 20일 지남' })
    act(() => (h.form.props!.onCreated as (i: string, r: unknown) => void)('i9', { ok: true, code: 'IS-9' }))
    expect(h.refresh).toHaveBeenCalled()
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ description: '이슈 IS-9' }))
  })
  it('담당자를 읽지 못하면 폼을 열지 않고 그 줄에 이유를 적는다', async () => {
    h.members.mockResolvedValue({ ok: false, error: '담당자 조회 실패' })
    show(board([line()])); await click()
    expect(h.form.props).toBeNull()
    expect(box.querySelector('[role=alert]')!.textContent).toBe('담당자 조회 실패')
  })
  it('이슈가 열려 있으면 단추 대신 상태·담당·기한과 등록 당시 제목', () => {
    show(board([line({ state: 'open', draft: null, issues: [issue({ titleAt: '기한 지난 작업 3건', overdue: true, dueDate: '2026-12-24' })] })]))
    expect(button()).toBeNull()
    for (const s of ['IS-1 만회', '가나', '기한 지남 12/24', '등록할 때: 기한 지난 작업 3건']) expect(box.textContent).toContain(s)
  })
  it('담당·기한이 비면 그렇게 적는다', () => {
    show(board([line({ state: 'open', draft: null, issues: [issue({ assignees: [], noAssignee: true, dueDate: null, noDue: true })] })]))
    expect(box.textContent).toContain('담당 없음'); expect(box.textContent).toContain('기한 없음')
  })
  it('해결했는데 위험이 남으면 알리고 다시 등록할 수 있다', () => {
    show(board([line({ state: 'resolved', issues: [issue({ status: 'resolved' })] })]))
    expect(box.textContent).toContain('이슈는 해결로 표시됐지만 위험이 남아 있습니다.')
    expect(button()!.textContent).toBe('다시 이슈로 등록')
  })
  it('이슈를 읽지 못하면 미등록 수를 내지 않고 단추도 없다', () => {
    show(board([line({ state: 'unknown', draft: null })]), true)
    expect(button()).toBeNull()
    expect(box.textContent).toContain('이슈 미등록 확인 불가')
    expect(box.textContent).not.toContain('이슈 미등록 1')
  })
  it('집계에 실패한 프로젝트가 있으면 "위험이 없다"고 단정하지 않는다', () => {
    show(board([], { groups: [], failed: ['B 프로젝트'] }))
    expect(box.textContent).toContain('B 프로젝트')
    expect(box.textContent).toContain('집계된 프로젝트에는')
  })
})

describe('PortfolioSince', () => {
  const since = (o: Partial<SinceBoard> = {}): SinceBoard => ({ day: '2026-12-24', overdue: [], issues: [], changes: [], noBaseline: [], failed: [], pinned: [], ...o })
  const render = (s: SinceBoard) => act(() => root.render(<PortfolioSince since={s} />))
  it('제목에 날짜, 새 이슈를 읽지 못한 것과 0건은 다른 말이다', () => {
    render(since()); expect(box.textContent).toContain('직전 근무일(12/24) 이후'); expect(box.textContent).toContain('새로 등록된 이슈가 없습니다.')
    render(since({ issues: null })); expect(box.textContent).toContain('새 이슈를 확인할 수 없습니다')
  })
  it('진척 변화에는 견준 날짜가 붙고, 다섯 건을 넘으면 나머지 수를 적는다', () => {
    render(since({ changes: Array.from({ length: 7 }, (_, i) => ({ projectId: `p${i}`, projectName: `P${i}`, change: { from: '2026-12-23', actualDelta: 1.5, plannedDelta: 2 } })) }))
    expect(box.textContent).toContain('실적 +1.5%p · 계획 +2%p (12/23 기록 대비)')
    expect(box.textContent).toContain('외 2건')
  })
  it('집계 실패·기준일 고정으로 빠진 프로젝트와 진척 기록 읽기 실패를 적는다', () => {
    render(since({ failed: ['F'], pinned: ['P'], changes: null }))
    expect(box.textContent).toContain('집계에 실패해 빠진 프로젝트: F')
    expect(box.textContent).toContain('기준일을 고정해 새로 지난 작업을 내지 않는 프로젝트: P')
    expect(box.textContent).toContain('진척 기록을 확인할 수 없습니다')
    expect(box.textContent).not.toContain('견줄 진척 기록이 아직 없습니다')
  })
})
