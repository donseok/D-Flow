// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { ExplorerLeaf, MinuteFolder } from '@/lib/domain/types'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('@/components/providers/LocaleProvider', () => ({
  useLocale: () => ({ t: (k: string) => k }),
}))
vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) =>
    <a href={href} {...props}>{children}</a>,
}))
vi.mock('@/components/ui/Toast', () => ({ useToast: () => ({ toast: vi.fn() }) }))
const moveMinuteToFolder = vi.fn(async () => ({ ok: true }))
const moveMinuteFolder = vi.fn<(...a: unknown[]) => Promise<{ ok: boolean; error?: string }>>(
  async () => ({ ok: true }))
vi.mock('@/app/actions/minutes', () => ({
  createMinuteFolder: vi.fn(async () => ({ ok: true })),
  renameMinuteFolder: vi.fn(async () => ({ ok: true })),
  deleteMinuteFolder: vi.fn(async () => ({ ok: true })),
  moveMinuteToFolder: (...a: unknown[]) => moveMinuteToFolder(...(a as [])),
  moveMinuteFolder: (...a: unknown[]) => moveMinuteFolder(...(a as [])),
}))

import { MinutesExplorer } from '@/components/minutes/MinutesExplorer'
import { MinutesScopeProvider } from '@/components/minutes/MinutesScopeContext'

const folder = (id: string, name: string, parentId: string | null = null, sort = 100, createdBy: string | null = null): MinuteFolder =>
  ({ id, name, parentId, sort, createdBy, projectId: null,
    // SP5 B2 — 시드 루트(옛 created_by null)는 kind = team_root 로 표시한다
    ...(parentId === null && createdBy === null ? { kind: 'team_root' as const, teamCode: name } : { kind: 'user' as const }) })
const leaf = (id: string, date: string, title: string, folderId: string | null, extra: Partial<ExplorerLeaf> = {}): ExplorerLeaf => ({
  id, minuteDate: date, teamCode: 'MES', title, fileCount: 0,
  createdBy: 'u1', createdByName: '홍길동', bodyPreview: '', meetingCategory: null,
  folderId, canEdit: true, ...extra,   // canEdit = 서버 canEditMinute(D40) — 본인 작성 표본
})

const folders = [
  folder('f-pmo', 'PMO', null, 0),
  folder('f-plan', '생산계획', null, 5, 'u1'),  // 일반(사용자) 폴더 — 루트 시드는 팀 앵커로 보호됨
  folder('f-aps', 'APS 회의', 'f-plan', 100, 'u1'),
]
const leaves = [
  leaf('m1', '2026-07-22', 'APS 인터뷰', 'f-aps', { bodyPreview: '자재 발주 요약', meetingCategory: 'routine' }),
  leaf('m2', '2026-07-21', '생산계획 정례', 'f-plan'),
  leaf('m3', '2026-07-20', '미배정 회의록', null),
]

describe('MinutesExplorer v2 (폴더 디렉토리)', () => {
  let container: HTMLDivElement, root: Root
  const onToggle = vi.fn(), onRetry = vi.fn(), onChanged = vi.fn(), onFolderSelect = vi.fn()
  beforeEach(() => {
    container = document.createElement('div'); document.body.appendChild(container)
    root = createRoot(container)
    onToggle.mockClear(); onRetry.mockClear(); onChanged.mockClear()
    onFolderSelect.mockClear(); moveMinuteToFolder.mockClear()
    moveMinuteFolder.mockClear(); moveMinuteFolder.mockResolvedValue({ ok: true })
  })
  afterEach(() => { act(() => root.unmount()); container.remove() })

  async function mount(over: Partial<Parameters<typeof MinutesExplorer>[0]> = {}) {
    await act(async () => root.render(
      <MinutesScopeProvider scope={{ workspaceId: 'ws-1', projectId: null }}>
        <MinutesExplorer folders={folders} leaves={leaves} favorites={new Set(['m1'])}
          onToggleFavorite={onToggle} onRetryFavorites={onRetry}
          layout="grid"
          currentUserId="u1" onChanged={onChanged} onFolderSelect={onFolderSelect}
          {...over} />
      </MinutesScopeProvider>,
    ))
  }

  // jsdom 은 DragEvent 를 구현하지 않는다 — bubbles:true 인 일반 Event 에 가짜 dataTransfer 를
  // 붙여 React 루트까지 올려 보낸다(React 는 컨테이너에 위임 리스너를 단다).
  function dragEvent(type: string, dt: Record<string, unknown> = {}): Event {
    const ev = new Event(type, { bubbles: true, cancelable: true })
    Object.defineProperty(ev, 'dataTransfer', {
      value: {
        setData: vi.fn(), getData: vi.fn(() => ''), setDragImage: vi.fn(),
        effectAllowed: '', dropEffect: '', ...dt,
      },
    })
    return ev
  }
  async function dragOver(source: Element, target: Element) {
    await act(async () => { source.dispatchEvent(dragEvent('dragstart')) })
    await act(async () => { target.dispatchEvent(dragEvent('dragover')) })
  }
  async function dragTo(source: Element, target: Element) {
    await dragOver(source, target)
    await act(async () => { target.dispatchEvent(dragEvent('drop')) })
    await act(async () => { source.dispatchEvent(dragEvent('dragend')) })
  }
  function dropTarget(key: string): HTMLElement {
    const found = container.querySelector<HTMLElement>(`[data-drop-target="${key}"]`)
    if (!found) throw new Error(`drop target not found: ${key}`)
    return found
  }
  function cardOf(title: string): HTMLElement {
    const found = [...container.querySelectorAll<HTMLElement>('article')]
      .find(a => a.textContent?.includes(title))
    if (!found) throw new Error(`card not found: ${title}`)
    return found
  }
  function buttonByText(text: string): HTMLButtonElement {
    const found = [...container.querySelectorAll('button')].find(b => b.textContent?.includes(text))
    if (!found) throw new Error(`button not found: ${text}`)
    return found
  }
  // Modal은 createPortal(..., document.body)로 container 밖에 렌더된다(다른 스위트의 확립된 관례 —
  // tests/ui/modal-focus.test.tsx, tests/ui/deep-link-params.test.tsx도 document.querySelector('[role="dialog"]')
  // 로 모달을 찾는다). container 스코프 헬퍼로는 모달 내부 버튼/텍스트를 관찰할 수 없어 별도 헬퍼가 필요하다.
  function dialog(): HTMLElement {
    const found = document.querySelector<HTMLElement>('[role="dialog"]')
    if (!found) throw new Error('dialog not found')
    return found
  }
  function dialogButtonByText(text: string): HTMLButtonElement {
    const found = [...dialog().querySelectorAll('button')].find(b => b.textContent?.includes(text))
    if (!found) throw new Error(`dialog button not found: ${text}`)
    return found
  }

  it('all 스코프: 폴더 카드 그리드 없이 전체 리프 flat — 탐색은 레일(카드 제거, 사용자 결정)', async () => {
    await mount()
    // 전체 flat: 3건 모두 렌더
    expect(container.querySelectorAll('a[href^="/minutes/m"]').length).toBe(3)
    // 루트 카드 그리드 제거 — 카드 전용 문구(meetingCount)가 전체 스코프에 없다
    expect(container.textContent).not.toContain('min.exp.meetingCount')
    // 폴더·미분류는 레일에서 여전히 접근 가능
    expect(container.textContent).toContain('PMO')
    expect(container.textContent).toContain('min.fold.unfiled')
  })

  it('폴더 스코프: 직계 리프만 표시, 하위 폴더 진입은 레일로(카드 없음)', async () => {
    await mount()
    await act(async () => buttonByText('생산계획').click())   // 레일 행(첫 매치)
    expect(container.querySelector('a[href="/minutes/m2"]')).toBeTruthy()   // 직계
    expect(container.querySelector('a[href="/minutes/m1"]')).toBeNull()     // 하위 폴더 소속은 미표시
    expect(container.textContent).not.toContain('min.exp.meetingCount')     // 하위 폴더 카드 없음
    await act(async () => buttonByText('APS 회의').click())                  // 레일의 하위 폴더 행
    expect(container.querySelector('a[href="/minutes/m1"]')).toBeTruthy()
    expect(onFolderSelect).toHaveBeenLastCalledWith('f-aps')
  })

  it('미분류 스코프: folder_id null 리프만', async () => {
    await mount()
    await act(async () => buttonByText('min.fold.unfiled').click())
    expect(container.querySelector('a[href="/minutes/m3"]')).toBeTruthy()
    expect(container.querySelector('a[href="/minutes/m1"]')).toBeNull()
    expect(onFolderSelect).toHaveBeenLastCalledWith(null)
  })

  it('미분류 0건이면 레일 행·전체 카드 모두 숨김 (0043 자동 편철 후 평시 상태)', async () => {
    await mount({ leaves: leaves.filter(l => l.folderId !== null) })
    expect(container.textContent).not.toContain('min.fold.unfiled')
  })

  it('미분류 스코프에서 마지막 1건이 빠져도 레일 행은 유지된다(발 디딜 곳)', async () => {
    await mount()
    await act(async () => buttonByText('min.fold.unfiled').click())
    await mount({ leaves: leaves.filter(l => l.folderId !== null) })   // 재렌더: 미분류 0건
    expect(container.textContent).toContain('min.fold.unfiled')
  })

  it('팀 기본 폴더(PMO)는 관리자 메뉴에서도 개명·삭제 숨김 — 하위 폴더 추가만(0043)', async () => {
    await mount({ isSuperuser: true, canCreateFolder: true })
    const menuBtn = [...container.querySelectorAll<HTMLButtonElement>('button[aria-label="min.fold.menuAria"]')]
      .find(b => b.closest('li')?.textContent?.includes('PMO'))!
    await act(async () => menuBtn.click())
    const li = menuBtn.closest('li')!
    expect(li.textContent).toContain('min.fold.addSub')
    expect(li.textContent).not.toContain('min.fold.rename')
    expect(li.textContent).not.toContain('min.fold.delete')
    // 일반 폴더(생산계획)는 개명·삭제 유지
    const planBtn = [...container.querySelectorAll<HTMLButtonElement>('button[aria-label="min.fold.menuAria"]')]
      .find(b => b.closest('li')?.textContent?.includes('생산계획'))!
    await act(async () => planBtn.click())
    expect(planBtn.closest('li')!.textContent).toContain('min.fold.rename')
  })

  it('시드 하위 구분(품질)은 개명·삭제 노출 — 하위 구분이 실폴더 동적 유도로 바뀌어 앵커 보호 해제', async () => {
    const fs = [folder('f-mes', 'MES', null, 2), folder('f-q', '품질', 'f-mes', 0)]
    await mount({ isSuperuser: true, canCreateFolder: true, folders: fs, leaves: [] })
    // 품질 자신의 행 li(중첩 안쪽)만 매칭 — MES 행 li 는 하위 li 를 포함하므로 'MES' 부재로 가른다
    const qBtn = [...container.querySelectorAll<HTMLButtonElement>('button[aria-label="min.fold.menuAria"]')]
      .find(b => b.closest('li')?.textContent?.includes('품질') && !b.closest('li')?.textContent?.includes('MES'))!
    await act(async () => qBtn.click())
    const li = qBtn.closest('li')!
    expect(li.textContent).toContain('min.fold.addSub')
    expect(li.textContent).toContain('min.fold.rename')
    expect(li.textContent).toContain('min.fold.delete')
  })

  it('폴더 ⋯ 메뉴는 소유자/관리자에게만 — 시드 폴더는 일반 사용자에게 숨김', async () => {
    await mount()
    // 시드(createdBy null) PMO 행: 메뉴 없음 / 본인 소유 생산계획·APS 회의: 메뉴 있음
    const menuBtns = [...container.querySelectorAll('button[aria-label="min.fold.menuAria"]')]
    expect(menuBtns.length).toBe(2)
    await mount({ isSuperuser: true, canCreateFolder: true })
    expect([...container.querySelectorAll('button[aria-label="min.fold.menuAria"]')].length).toBe(3)
    // 하위 폴더를 만들 수 없는 관리자(역할 없음)에게 팀 시드 행은 개명·삭제도 추가도 없다 — 빈 메뉴를 내지 않는다
    await mount({ isSuperuser: true })
    expect([...container.querySelectorAll('button[aria-label="min.fold.menuAria"]')].length).toBe(2)
  })

  it('최대 깊이 폴더에서는 일반 멤버(추가만 가능)에게 ⋯ 단추가 없다 — 빈 메뉴를 내지 않는다', async () => {
    // 5단 사슬: 맨 아래(깊이 5)는 더 못 만든다. 남의 폴더라 개명·삭제도 없다
    const chain = [
      folder('d1', 'D1', null, 0, 'u2'), folder('d2', 'D2', 'd1', 0, 'u2'), folder('d3', 'D3', 'd2', 0, 'u2'),
      folder('d4', 'D4', 'd3', 0, 'u2'), folder('d5', 'D5', 'd4', 0, 'u2'),
    ]
    await mount({ folders: chain, leaves: [], canCreateFolder: true })
    const rowOf = (name: string) => [...container.querySelectorAll('li')].filter(li => li.querySelector(':scope > div')?.textContent?.includes(name)).pop()
    const menuIn = (name: string) => rowOf(name)?.querySelector(':scope > div button[aria-label="min.fold.menuAria"]') ?? null
    expect(rowOf('D5')).toBeTruthy()
    expect(menuIn('D4')).not.toBeNull()   // 깊이 4 아래에는 한 단 더 만들 수 있다
    expect(menuIn('D5')).toBeNull()       // 깊이 5: 추가 불가 + 개명·삭제 권한 없음 → 단추 자체가 없다
    // 같은 깊이여도 내가 만든 폴더면 개명·삭제가 있어 메뉴가 선다
    await mount({ folders: chain.map(f => f.id === 'd5' ? { ...f, createdBy: 'u1' } : f), leaves: [], canCreateFolder: true })
    expect(menuIn('D5')).not.toBeNull()
  })

  it('폴더 관리는 작성자 ∨ 그 폴더 워크스페이스 관리자(0006) — 프로젝트 관리자만으로는 열리지 않는다', async () => {
    const fs = [
      { ...folder('f-pmo', 'PMO', null, 0), workspaceId: 'w1' },
      { ...folder('f-x', '남의 폴더', 'f-pmo', 5, 'u2'), workspaceId: 'w1' },
    ]
    const menus = () => container.querySelectorAll('button[aria-label="min.fold.menuAria"]').length
    await mount({ folders: fs, leaves: [] })       // 프로젝트 관리자(워크스페이스 관리 아님) — 서버가 거부하므로 숨김
    expect(menus()).toBe(0)
    await mount({ folders: fs, leaves: [], adminWorkspaceIds: ['w2'] })     // 다른 워크스페이스 관리자
    expect(menus()).toBe(0)
    await mount({ folders: fs, leaves: [], adminWorkspaceIds: ['w1'] })     // 그 워크스페이스 관리자
    expect(menus()).toBe(1)                                                 // 남의 폴더만 — 시드 PMO 는 개명·삭제 불가에 추가 권한(canCreateFolder)도 없어 빈 메뉴가 되므로 단추가 없다
    expect(dropTarget('f-x').getAttribute('draggable')).toBe('true')
  })

  it('전체 옆에 최상위 새 폴더 버튼이 없다 — 서버 createMinuteFolder 가 루트 생성을 항상 거부한다(W18)', async () => {
    await mount({ isSuperuser: true, canCreateFolder: true })
    expect(container.querySelector('button[aria-label="min.fold.new"]')).toBeNull()
  })

  it('하위 폴더 추가는 서버 가드와 같은 길 — 역할 있는 일반 멤버는 남의 폴더에도 추가만 열린다', async () => {
    const fs = [
      { ...folder('f-pmo', 'PMO', null, 0), workspaceId: 'w1' },
      { ...folder('f-x', '남의 폴더', 'f-pmo', 5, 'u2'), workspaceId: 'w1' },
    ]
    const menuBtns = () => [...container.querySelectorAll<HTMLButtonElement>('button[aria-label="min.fold.menuAria"]')]
    await mount({ folders: fs, leaves: [] })                      // 역할 없음(조회 전용) — 서버 hasProjectRoleInWorkspace 거부
    expect(menuBtns().length).toBe(0)
    await mount({ folders: fs, leaves: [], canCreateFolder: true })   // 워크스페이스에 역할이 있는 멤버
    expect(menuBtns().length).toBe(2)                              // 시드 PMO 와 남의 폴더 모두
    const xBtn = menuBtns().find(b => b.closest('li')?.textContent?.includes('남의 폴더') && !b.closest('li')?.textContent?.includes('PMO'))!
    await act(async () => xBtn.click())
    const li = xBtn.closest('li')!
    expect(li.textContent).toContain('min.fold.addSub')
    expect(li.textContent).not.toContain('min.fold.rename')        // 개명·삭제는 작성자/관리자만(RLS)
    expect(li.textContent).not.toContain('min.fold.delete')
    expect(dropTarget('f-x').getAttribute('draggable')).not.toBe('true')   // 이동도 그대로 닫힘
  })

  it('프로젝트 폴더의 하위 추가는 그 프로젝트의 멤버 이상에게만 — 서버 isProjectMember 미러', async () => {
    const fs = [
      { ...folder('f-pmo', 'PMO', null, 0), workspaceId: 'w1', projectId: 'p1' },
    ]
    const menus = () => container.querySelectorAll('button[aria-label="min.fold.menuAria"]').length
    await mount({ folders: fs, leaves: [], projects: [{ id: 'p1', name: 'P1' }], myProjectIds: ['p1'], canCreateFolder: true })
    expect(menus()).toBe(0)                                        // 다른 프로젝트 멤버 — 서버가 거부
    await mount({ folders: fs, leaves: [], projects: [{ id: 'p1', name: 'P1' }], myProjectIds: ['p1'], canCreateFolder: true, memberProjectIds: ['p2'] })
    expect(menus()).toBe(0)
    await mount({ folders: fs, leaves: [], projects: [{ id: 'p1', name: 'P1' }], myProjectIds: ['p1'], canCreateFolder: true, memberProjectIds: ['p1'] })
    expect(menus()).toBe(1)
  })

  it('폴더 만들기 창 확인 버튼은 만들기, 이름 바꾸기 창은 저장 — 업로드 글자를 쓰지 않는다', async () => {
    await mount({ isSuperuser: true, canCreateFolder: true })
    const planBtn = [...container.querySelectorAll<HTMLButtonElement>('button[aria-label="min.fold.menuAria"]')]
      .find(b => b.closest('li')?.textContent?.includes('생산계획'))!
    await act(async () => planBtn.click())
    await act(async () => buttonByText('min.fold.addSub').click())
    expect(dialog().textContent).toContain('min.fold.create')
    expect(dialog().textContent).not.toContain('min.form.save')
    await act(async () => dialogButtonByText('min.fold.cancel').click())
    await act(async () => planBtn.click())
    await act(async () => buttonByText('min.fold.rename').click())
    expect(dialog().textContent).toContain('min.fold.save')
    expect(dialog().textContent).not.toContain('min.form.save')
    await act(async () => dialogButtonByText('min.fold.cancel').click())
  })

  it('이동 버튼 → 픽커 열림 후 moveMinuteToFolder 호출·onChanged', async () => {
    await mount()
    // 이동: m1 카드의 '...' 메뉴 → [폴더 이동] (작성자 u1)
    const menuBtn = [...container.querySelectorAll<HTMLButtonElement>('button[aria-label="min.exp.leafMenuAria"]')]
      .find(b => b.closest('article')?.textContent?.includes('APS 인터뷰'))!
    await act(async () => menuBtn.click())
    const moveBtn = [...container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
      .find(b => b.textContent?.includes('min.fold.move'))!
    await act(async () => moveBtn.click())
    expect(dialog().textContent).toContain('min.fold.pickTitle')
    await act(async () => dialogButtonByText('min.fold.unfiled').click())   // 픽커에서 미분류 선택
    expect(moveMinuteToFolder).toHaveBeenCalledWith('m1', null)
    expect(onChanged).toHaveBeenCalled()
  })

  // 2026-12-17 반응형 점검 — 폴더 옮기기가 끌어 놓기(마우스 전용)뿐이라 터치 화면에서는 할 수 없었다
  it('폴더 메뉴의 [폴더 이동] — 끌어 놓기 없이 같은 판정으로 옮긴다(자기·하위 폴더는 픽커에 없다)', async () => {
    await mount()
    const planBtn = [...container.querySelectorAll<HTMLButtonElement>('button[aria-label="min.fold.menuAria"]')]
      .find(b => b.closest('li')?.textContent?.includes('생산계획'))!
    await act(async () => planBtn.click())
    await act(async () => buttonByText('min.fold.move').click())
    expect(dialog().textContent).toContain('min.fold.pickTitle')
    const names = [...dialog().querySelectorAll('button')].map(b => b.textContent)
    expect(names).not.toContain('생산계획')
    expect(names).not.toContain('APS 회의')        // 하위 폴더 — 순환
    expect(names).not.toContain('min.fold.unfiled') // 폴더에는 '미분류'가 없다 — 그 자리는 맨 위(최상위)
    await act(async () => dialogButtonByText('PMO').click())
    expect(moveMinuteFolder).toHaveBeenCalledWith('ws-1', 'f-plan', 'f-pmo')
    expect(onChanged).toHaveBeenCalled()
  })

  it('폴더 메뉴의 [폴더 이동] → 맨 위(최상위)는 부모 null', async () => {
    await mount()
    const apsBtn = [...container.querySelectorAll<HTMLButtonElement>('button[aria-label="min.fold.menuAria"]')]
      .find(b => b.closest('li')?.textContent?.includes('APS 회의') && !b.closest('li')?.textContent?.includes('생산계획'))!
    await act(async () => apsBtn.click())
    await act(async () => buttonByText('min.fold.move').click())
    await act(async () => dialogButtonByText('min.fold.moveRoot').click())
    expect(moveMinuteFolder).toHaveBeenCalledWith('ws-1', 'f-aps', null)
  })

  it('폴더 메뉴 단추는 마우스 올림이 없는 터치 화면에서도 보인다(불투명도 — 표시 변형 아님)', async () => {
    await mount()
    const btn = container.querySelector<HTMLButtonElement>('button[aria-label="min.fold.menuAria"]')!
    expect(btn.className).toContain('opacity-0')
    expect(btn.className).toContain('[@media(hover:none)]:opacity-100')
  })

  it("'...' 메뉴는 서버가 고칠 수 없다고 판정한 건(canEdit 거짓)에 없다", async () => {
    await mount({ currentUserId: 'other', leaves: leaves.map(l => ({ ...l, canEdit: false })) })
    expect(container.querySelectorAll('button[aria-label="min.exp.leafMenuAria"]').length).toBe(0)
  })

  it('선택 폴더가 사라지면(재조회 후) all 강등', async () => {
    await mount()
    await act(async () => buttonByText('APS 회의').click())
    await mount({ folders: [folders[0], folders[1]], leaves })  // f-aps 삭제된 재조회 결과
    expect(container.querySelectorAll('a[href^="/minutes/m"]').length).toBe(3)  // all flat
  })

  it('즐겨찾기·팀 필터 계약 유지: favorites=null 카운트 –, 즐겨찾기 스코프 에러 카드+재시도', async () => {
    await mount({ favorites: null })
    expect(container.textContent).toContain('–')
    await act(async () => buttonByText('min.exp.favorites').click())
    expect(container.textContent).toContain('min.exp.favError')
    await act(async () => buttonByText('min.tree.retry').click())
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('더 보기 30개 증분 유지', async () => {
    const many = Array.from({ length: 35 }, (_, i) => leaf(`x${i}`, '2026-07-01', `대량_${i}`, null))
    await mount({ leaves: many, folders: [] })
    expect(container.querySelectorAll('a[href^="/minutes/x"]').length).toBe(30)
    await act(async () => buttonByText('min.exp.more').click())
    expect(container.querySelectorAll('a[href^="/minutes/x"]').length).toBe(35)
  })

  it.each(['grid', 'list'] as const)(
    '%s 보기: 내부 경로·보기 전환 행 없이 결과가 우측 열 맨 위에서 시작한다',
    async layout => {
      await mount({ layout })

      const contentBody = container.querySelector<HTMLElement>('[data-minutes-content-body]')

      expect(container.querySelector('[data-minutes-content-header]')).toBeNull()
      expect(contentBody?.parentElement?.firstElementChild).toBe(contentBody)
      expect(contentBody?.parentElement?.children).toHaveLength(1)
      expect(contentBody?.parentElement?.querySelector('[role="tablist"]')).toBeNull()
      expect(contentBody?.classList).not.toContain('mt-4')
      expect(contentBody?.classList).not.toContain('lg:mt-0.5')
      expect(contentBody?.classList).toContain('space-y-4')
    },
  )

  it('데스크톱은 왼쪽 탐색 메뉴를 고정하고 오른쪽 결과 영역은 main 과 함께 스크롤한다', async () => {
    await mount()

    const explorer = container.querySelector<HTMLElement>('[data-minutes-explorer]')
    const navigation = container.querySelector<HTMLElement>('[data-minutes-navigation]')
    const results = container.querySelector<HTMLElement>('[data-minutes-results-scroll-region]')

    expect(explorer?.classList).toContain('lg:min-h-0')
    expect(explorer?.classList).toContain('lg:items-stretch')
    // 트리는 sticky 로 고정되고 길면 안에서 스크롤한다(minutes-explorer-sticky-tree.test 가 sticky 를 본다)
    expect(navigation?.classList).toContain('lg:overflow-y-auto')
    // 결과 열은 안쪽 스크롤 상자를 두지 않는다 — 문서형 화면(main 하나가 스크롤)에서 높이가 정해지지 않은 상자라 스크롤하지 않으면서
    // 마지막 줄의 '...' 메뉴를 잘랐다(2026-12-17 반응형 점검)
    expect(results?.className).not.toMatch(/overflow-(?:y-)?(?:auto|hidden|scroll)/)
    expect(results?.classList).toContain('min-w-0')
  })

  it('결과 카드 그리드는 뷰포트가 아니라 결과 열 자신의 폭으로 열 수를 정한다(최대 3열)', async () => {
    await mount({ layout: 'grid' })
    const grid = container.querySelector<HTMLElement>('[data-minutes-content-body] > .grid')
    expect(grid?.className).toMatch(/grid-cols-\[repeat\(auto-fill,minmax\(max\(min\(100%,14rem\),calc\(\(100%_-_2rem\)\/3\)\),1fr\)\)\]/)
    expect(grid?.className).not.toMatch(/(?:sm|md|lg|xl):grid-cols-/)
  })

  it('리스트 줄의 칩은 뷰포트 표시 유틸이 아니라 제목·칩 칸의 폭(컨테이너 규칙)으로 보이고, 메뉴는 그 칸 밖이다', async () => {
    const withChips = leaves.map(l => ({ ...l, projectName: '아주 긴 프로젝트 이름', meetingCategory: 'routine' as const }))
    await mount({ layout: 'list', leaves: withChips })
    const row = [...container.querySelectorAll<HTMLElement>('[data-minutes-content-body] li')]
      .find(li => li.textContent?.includes('APS 인터뷰'))!
    // 제목 칸은 6rem 아래로 줄지 않는다 — 칩이 먼저 줄어든다
    const title = row.querySelector<HTMLElement>('.min-w-24')
    expect(title).not.toBeNull()
    const main = title!.parentElement!
    const chips = [...main.querySelectorAll<HTMLElement>('.chip')]
    expect(chips.length).toBeGreaterThan(0)
    for (const el of [...chips, ...chips.map(c => c.parentElement!)]) {
      expect(el.className.toString()).not.toMatch(/(?:^|\s)(?:sm|md|lg|xl):(?:inline-flex|flex|block|hidden)(?:\s|$)/)
    }
    // '...' 메뉴(바깥 누름 막이 fixed)는 폭 기준 칸 밖 — 예전 사양 브라우저에서 container 가 fixed 의 기준 상자가 되지 않게
    expect(main.querySelector('button[aria-label="min.exp.leafMenuAria"]')).toBeNull()
    expect(row.querySelector('button[aria-label="min.exp.leafMenuAria"]')).not.toBeNull()
  })

  /* ── 드래그앤드롭 ── */

  it('회의록을 폴더 행에 드롭하면 moveMinuteToFolder + onChanged', async () => {
    await mount()
    await dragTo(cardOf('미배정 회의록'), dropTarget('f-plan'))
    expect(moveMinuteToFolder).toHaveBeenCalledWith('m3', 'f-plan')
    expect(onChanged).toHaveBeenCalled()
  })

  it('회의록을 미분류 행에 드롭하면 folderId null 로 이동', async () => {
    await mount()
    await dragTo(cardOf('APS 인터뷰'), dropTarget('__unfiled__'))
    expect(moveMinuteToFolder).toHaveBeenCalledWith('m1', null)
  })

  it('제자리(현재 폴더) 드롭은 서버를 부르지 않는다', async () => {
    await mount()
    await dragTo(cardOf('APS 인터뷰'), dropTarget('f-aps'))
    expect(moveMinuteToFolder).not.toHaveBeenCalled()
  })

  it('회의록은 전체(루트) 행에 놓을 수 없다 — 폴더 전용 대상', async () => {
    await mount()
    await dragTo(cardOf('미배정 회의록'), dropTarget('__root__'))
    expect(moveMinuteToFolder).not.toHaveBeenCalled()
    expect(moveMinuteFolder).not.toHaveBeenCalled()
  })

  it('폴더를 다른 폴더에 드롭하면 moveMinuteFolder + 새 부모를 펼쳐 옮긴 폴더가 보인다', async () => {
    // f-pmo 는 처음에 자식이 없어 expanded 에 없다 — 펼치지 않으면 옮긴 폴더가 사라져 보인다
    await mount({ isSuperuser: true })
    await dragTo(dropTarget('f-aps'), dropTarget('f-pmo'))
    expect(moveMinuteFolder).toHaveBeenCalledWith('ws-1', 'f-aps', 'f-pmo')
    // 재조회 결과(부모가 바뀐 트리)로 다시 렌더 — expanded 상태는 유지된다
    await mount({
      isSuperuser: true,
      folders: [folders[0], folders[1], { ...folders[2], parentId: 'f-pmo' }],
    })
    // 레일의 f-aps 행 자체를 확인한다 — 'APS 회의' 텍스트는 카드의 폴더 칩에도 나오므로
    // textContent 로는 접힌 채 사라진 경우를 구분하지 못한다
    expect(container.querySelector('[data-drop-target="f-aps"]')).toBeTruthy()
  })

  it('폴더를 전체(루트) 행에 드롭하면 부모 null 로 이동', async () => {
    await mount()
    await dragTo(dropTarget('f-aps'), dropTarget('__root__'))
    expect(moveMinuteFolder).toHaveBeenCalledWith('ws-1', 'f-aps', null)
  })

  it('폴더를 자기 자손에 드롭하면 서버 호출 없이 거부(순환)', async () => {
    await mount()
    await dragTo(dropTarget('f-plan'), dropTarget('f-aps'))
    expect(moveMinuteFolder).not.toHaveBeenCalled()
  })

  it('폴더는 미분류 행에 놓을 수 없다 — 회의록 전용 대상', async () => {
    await mount()
    await dragTo(dropTarget('f-aps'), dropTarget('__unfiled__'))
    expect(moveMinuteFolder).not.toHaveBeenCalled()
  })

  it('권한 없는 항목은 draggable=false — 리프도 폴더도', async () => {
    await mount({ currentUserId: 'other', leaves: leaves.map(l => ({ ...l, canEdit: false })) })
    expect(cardOf('APS 인터뷰').getAttribute('draggable')).not.toBe('true')
    expect(dropTarget('f-plan').getAttribute('draggable')).not.toBe('true')
  })

  it('팀 시드 루트 폴더는 관리자에게도 draggable=false (편철 앵커 보호)', async () => {
    await mount({ isSuperuser: true })
    expect(dropTarget('f-pmo').getAttribute('draggable')).not.toBe('true')
    expect(dropTarget('f-plan').getAttribute('draggable')).toBe('true')
  })

  it('dragOver 하이라이트: 수락 대상은 brand, 거부 대상은 delayed', async () => {
    await mount()
    await dragOver(dropTarget('f-aps'), dropTarget('__root__'))
    expect(dropTarget('__root__').className).toContain('ring-border-focus')
    await mount()
    await dragOver(dropTarget('f-plan'), dropTarget('f-aps'))   // 자손 = 순환 거부
    expect(dropTarget('f-aps').className).toContain('ring-danger')
  })

  it('회의록 카드의 전면 링크는 draggable=false — 카드 대신 링크가 끌리지 않게', async () => {
    await mount()
    const link = cardOf('APS 인터뷰').querySelector('a[href="/minutes/m1"]')!
    expect(link.getAttribute('draggable')).toBe('false')
  })

  /* ── 드래그 이미지(고스트) ──
     기본 드래그 이미지는 끌고 있는 요소를 통째로 스냅샷한다 — 카드·행이 커서 주변을 덮어
     정작 놓을 곳인 왼쪽 폴더 트리가 가려진다. 그래서 작은 칩으로 바꿔 끈다. */

  function ghostOf(kind: 'leaf' | 'folder'): HTMLElement {
    const found = container.querySelector<HTMLElement>(`[data-drag-ghost="${kind}"]`)
    if (!found) throw new Error(`drag ghost not found: ${kind}`)
    return found
  }
  function labelOf(ghost: HTMLElement): string {
    return ghost.querySelector('[data-drag-ghost-label]')?.textContent ?? ''
  }

  it('그리드 카드를 끌면 카드가 아니라 문서 칩이 드래그 이미지가 된다', async () => {
    await mount()
    const setDragImage = vi.fn()
    await act(async () => {
      cardOf('APS 인터뷰').dispatchEvent(dragEvent('dragstart', { setDragImage }))
    })
    expect(setDragImage).toHaveBeenCalledTimes(1)
    expect(setDragImage.mock.calls[0][0]).toBe(ghostOf('leaf'))
    expect(labelOf(ghostOf('leaf'))).toBe('APS 인터뷰')
  })

  it('리스트 행에서도 같은 문서 칩을 쓴다', async () => {
    await mount({ layout: 'list' })
    const setDragImage = vi.fn()
    const row = [...container.querySelectorAll<HTMLElement>('li')]
      .find(li => li.getAttribute('draggable') === 'true' && li.textContent?.includes('생산계획 정례'))!
    await act(async () => { row.dispatchEvent(dragEvent('dragstart', { setDragImage })) })
    expect(setDragImage.mock.calls[0][0]).toBe(ghostOf('leaf'))
    expect(labelOf(ghostOf('leaf'))).toBe('생산계획 정례')
  })

  it('폴더를 끌면 폴더 칩 + 폴더 이름', async () => {
    await mount()
    const setDragImage = vi.fn()
    await act(async () => {
      dropTarget('f-plan').dispatchEvent(dragEvent('dragstart', { setDragImage }))
    })
    expect(setDragImage.mock.calls[0][0]).toBe(ghostOf('folder'))
    expect(labelOf(ghostOf('folder'))).toBe('생산계획')
  })

  it('고스트는 화면 밖에 상주한다 — DOM 에 없거나 display:none 이면 스냅샷을 못 뜬다', async () => {
    await mount()
    // 레이아웃에 영향을 주지 않으면서(fixed) 스냅샷은 가능한 상태여야 한다
    expect(ghostOf('leaf').className).toContain('fixed')
    expect(ghostOf('leaf').className).not.toContain('hidden')
  })

  it('setDragImage 가 없는 환경에서도 드래그가 깨지지 않는다 — 기본 이미지로 폴백', async () => {
    await mount()
    // dragstart 자체에 setDragImage 가 없는 dataTransfer 를 넘긴다(구형 브라우저·jsdom)
    await act(async () => {
      cardOf('미배정 회의록').dispatchEvent(dragEvent('dragstart', { setDragImage: undefined }))
    })
    await act(async () => { dropTarget('f-plan').dispatchEvent(dragEvent('dragover')) })
    await act(async () => { dropTarget('f-plan').dispatchEvent(dragEvent('drop')) })
    expect(moveMinuteToFolder).toHaveBeenCalledWith('m3', 'f-plan')
  })

  it('서버가 실패를 돌려주면 onChanged 를 부르지 않는다', async () => {
    moveMinuteFolder.mockResolvedValue({ ok: false, error: '권한이 없거나 폴더가 없습니다.' })
    await mount()
    await dragTo(dropTarget('f-aps'), dropTarget('__root__'))
    expect(moveMinuteFolder).toHaveBeenCalled()
    expect(onChanged).not.toHaveBeenCalled()
  })

  it('왼쪽 메뉴에서 범위를 바꾸면 오른쪽 목록을 맨 위로 되돌린다', async () => {
    await mount()
    const results = container.querySelector<HTMLElement>('[data-minutes-results-scroll-region]')!
    results.scrollTop = 240

    await act(async () => buttonByText('min.exp.favorites').click())

    expect(results.scrollTop).toBe(0)
  })
})
