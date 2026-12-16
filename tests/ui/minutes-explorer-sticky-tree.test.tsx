// @vitest-environment jsdom
// BB2(U2b-4 충실도 리뷰 P2-2) — 회의록이 많으면 문서형(main 하나가 스크롤) 탐색기에서 폴더 트리가 목록과 함께 위로 사라졌다(시드 24건 측정).
// 트리는 lg 에서 sticky, 공통 머리와 필터 바 아래에 붙고 결과보다 길면 안에서 스크롤.
// 폴더를 바꾸면 결과 머리가 필터 바 아래로 오게 스크롤한다(안쪽 scrollTop=0 은 문서형에서 효과가 없다).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { ExplorerLeaf, MinuteFolder } from '@/lib/domain/types'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
vi.mock('@/components/providers/LocaleProvider', () => ({ useLocale: () => ({ t: (k: string) => k }) }))
vi.mock('next/link', () => ({ default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => <a href={href} {...props}>{children}</a> }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
vi.mock('@/components/ui/Toast', () => ({ useToast: () => ({ toast: vi.fn() }) }))
vi.mock('@/lib/prefs/debouncedSave', () => ({ queueUiPref: vi.fn() }))
vi.mock('@/components/minutes/MinutesCalendar', () => ({ MinutesCalendar: () => <div /> }))
vi.mock('@/components/minutes/MinuteUploadModal', () => ({ MinuteUploadModal: () => null }))
vi.mock('@/components/minutes/ArchiveChatPanel', () => ({ ArchiveChatPanel: () => null }))
vi.mock('@/app/actions/minutes', () => ({
  fetchMinutesRange: vi.fn(async () => ({ ok: true, rows: [] })), fetchMinutesSearch: vi.fn(async () => ({ ok: true, rows: [] })),
  fetchMinutesExplorer: vi.fn(async () => ({ folders: [], leaves: [], total: 0, truncated: false })), fetchMinuteFavorites: vi.fn(async () => []),
  toggleMinuteFavorite: vi.fn(async () => true), createMinuteFolder: vi.fn(), renameMinuteFolder: vi.fn(), deleteMinuteFolder: vi.fn(),
  moveMinuteToFolder: vi.fn(), moveMinuteFolder: vi.fn(),
}))
import { PageFrame } from '@/components/app/PageFrame'
import { MinutesExplorer } from '@/components/minutes/MinutesExplorer'
import { MinutesView } from '@/components/minutes/MinutesView'
import { MinutesScopeProvider } from '@/components/minutes/MinutesScopeContext'
import { SUNDAY_CAL } from '../fixtures/calendarView'

const folders: MinuteFolder[] = [{ id: 'f-a', name: 'A', parentId: null, sort: 0, createdBy: 'u1', projectId: null }, { id: 'f-b', name: 'B', parentId: null, sort: 1, createdBy: 'u1', projectId: null }]
const leaves: ExplorerLeaf[] = [{ id: 'm1', minuteDate: '2026-07-22', teamCode: 'MES', title: '회의', fileCount: 0, createdBy: 'u1', createdByName: 'u', bodyPreview: '', meetingCategory: null, folderId: 'f-a' }]

let container: HTMLDivElement
let root: Root
beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container) })
afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

async function mountExplorer() {
  await act(async () => root.render(
    <main><MinutesScopeProvider scope={{ workspaceId: 'ws-1', projectId: null }}>
      <MinutesExplorer folders={folders} leaves={leaves} favorites={new Set()} onToggleFavorite={vi.fn()} onRetryFavorites={vi.fn()}
        layout="grid" currentUserId="u1" onChanged={vi.fn()} onFolderSelect={vi.fn()} />
    </MinutesScopeProvider></main>,
  ))
}
const nav = () => container.querySelector('[data-minutes-navigation]') as HTMLElement
const results = () => container.querySelector('[data-minutes-results-scroll-region]') as HTMLElement
const folderButton = (name: string) => [...nav().querySelectorAll('button')].find((b) => b.textContent?.includes(name)) as HTMLButtonElement

describe('회의록 탐색기 — 폴더 트리 고정(BB2)', () => {
  it('트리는 lg 에서 sticky — 필터 바 아래(--frame-sticky-top), 결과 높이로 늘지 않고(self-start) 길면 안에서 스크롤', async () => {
    await mountExplorer()
    const cls = nav().className
    for (const c of ['lg:sticky', 'lg:self-start', 'lg:top-(--frame-sticky-top)', 'lg:overflow-y-auto']) expect(cls).toContain(c)
    expect(cls).toMatch(/lg:max-h-\[calc\(100dvh-/)
    expect(results().className).not.toContain('scroll-mt-') // main 의 scroll-padding 과 중복 방지
  })
  it('폴더를 바꿀 때 결과 머리가 필터 바 위로 지나가 있으면 결과로 스크롤하고, 보이면 그대로 둔다', async () => {
    await mountExplorer()
    const into = vi.fn()
    Object.defineProperty(results(), 'scrollIntoView', { configurable: true, value: into })
    const main = container.querySelector('main') as HTMLElement
    vi.spyOn(main, 'getBoundingClientRect').mockReturnValue({ top: 48 } as DOMRect)
    const rr = vi.spyOn(results(), 'getBoundingClientRect')
    main.style.scrollPaddingTop = '168px'
    rr.mockReturnValue({ top: 180 } as DOMRect)
    await act(async () => folderButton('B').click())
    expect(into).toHaveBeenCalledWith({ block: 'start' })
    into.mockClear(); rr.mockReturnValue({ top: 300 } as DOMRect)
    await act(async () => folderButton('A').click())
    expect(into).not.toHaveBeenCalled()
  })
})

describe('MinutesView — 고정 영역 높이(BB2)', () => {
  it('제목과 필터의 높이를 한 번씩만 더해 트리와 결과 시작 위치에 반영한다', async () => {
    let cb: ((entries: unknown[]) => void) | null = null
    vi.stubGlobal('ResizeObserver', class { constructor(f: (e: unknown[]) => void) { cb = f } observe() {} disconnect() {} })
    await act(async () => root.render(
      <main>
        <PageFrame header={<h1>회의록</h1>}>
          <MinutesView calendar={SUNDAY_CAL} scope={{ workspaceId: 'ws-1', projectId: null }} initialMinutes={[]} todayIso="2026-07-23" initialView="list" projects={[]} currentUserId="u1" canEdit />
        </PageFrame>
      </main>,
    ))
    const frame = container.querySelector<HTMLElement>('[data-frame]')!
    const filters = frame.querySelector<HTMLElement>('[data-frame-filters]')!
    act(() => cb?.([
      { target: filters, borderBoxSize: [{ blockSize: 104.4 }], contentRect: { height: 90 } },
      { target: frame.querySelector('[data-frame-head]'), borderBoxSize: [{ blockSize: 56 }] },
    ]))
    expect(filters.style.top).toBe('56px')
    expect(frame.style.getPropertyValue('--frame-sticky-top')).toBe('161px')
    expect(container.querySelector('main')!.style.getPropertyValue('--main-scroll-pad')).toBe('169px')
  })
})
