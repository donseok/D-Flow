import { describe, expect, it } from 'vitest'
import { ACCOUNT_PREF_KEYS, FAVORITES_MAX, RECENT_MAX, RETIRED_PREF_KEYS, WORKSPACE_PREF_KEYS, mergePrefs, pushRecent, splitPrefs } from '@/lib/prefs/split'
import type { UiPrefs } from '@/lib/domain/types'

const U = (n: number) => `00000000-0000-0000-7e57-0000000016${String(40 + n).padStart(2, '0')}`

/** UiPrefs 의 키 전부 — 타입이 새 키를 얻으면 이 목록을 고치라고 컴파일러가 알린다(Record<keyof UiPrefs, true>) */
const ALL: Record<keyof UiPrefs, true> = {
  chatModelId: true, sidebarCollapsed: true, dashSections: true, minutesView: true, minuteFontSize: true, minutesExplorerLayout: true,
  wbsHideDone: true, wbsOutline: true, wbsGanttScale: true, notif: true,
  startPage: true, favoriteProjectIds: true, recentProjects: true, notifRead: true,
  projectsView: true, portalHiddenWidgets: true, portalLayout: true, portalMemo: true,
}

describe('두 목록 — 서로소이고 합집합 = UiPrefs 키', () => {
  it('서로소·합집합', () => {
    const a = new Set<string>(ACCOUNT_PREF_KEYS), w = new Set<string>(WORKSPACE_PREF_KEYS)
    expect([...a].filter((k) => w.has(k))).toEqual([])
    expect([...a, ...w].sort()).toEqual(Object.keys(ALL).sort())
  })
  it('은퇴 키는 UiPrefs 에 없다(과제 31 — 옛 셸과 함께 지웠다). 서버는 옛 클라이언트가 보내도 조용히 버린다(RETIRED_PREF_KEYS)', () => {
    for (const k of RETIRED_PREF_KEYS) expect(Object.keys(ALL)).not.toContain(k)
  })
})

describe('splitPrefs', () => {
  it('답변 모델은 계정에만 저장하고 기본값으로 되돌릴 수 있다', () => {
    for (const chatModelId of [7, null]) {
      expect(splitPrefs({ chatModelId })).toEqual({ account: { chatModelId }, workspace: {}, dropped: [] })
      expect(mergePrefs({ chatModelId }, {})).toEqual({ chatModelId })
    }
    for (const chatModelId of [0, -1, 1.2, Number.MAX_SAFE_INTEGER + 1]) {
      expect(splitPrefs({ chatModelId }).dropped).toEqual(['chatModelId'])
    }
  })
  it('계정·워크스페이스로 가르고 은퇴·모르는 키는 버린다', () => {
    expect(splitPrefs({ projectsView: 'cards', startPage: 'my_work', ...({ heroCollapsed: true, theme: 'dark', evil: 1 } as object) } as Partial<UiPrefs>))
      .toEqual({ account: { projectsView: 'cards' }, workspace: { startPage: 'my_work' }, dropped: ['heroCollapsed', 'theme', 'evil'] })
  })
  it('형식 검사 — 즐겨찾기 uuid·상한 20(중복 제거), 최근 {id,at}·상한 10, startPage 닫힌 값', () => {
    const many = Array.from({ length: 25 }, (_, i) => U(i % 22))
    const r = splitPrefs({ favoriteProjectIds: [...many, 'not-uuid'], startPage: 'nope' as UiPrefs['startPage'], recentProjects: [{ id: U(1), at: '2026-10-01T00:00:00Z' }, { id: 'x', at: 'y' } as never] })
    expect(r.workspace.favoriteProjectIds).toHaveLength(FAVORITES_MAX)
    expect(new Set(r.workspace.favoriteProjectIds).size).toBe(FAVORITES_MAX)
    expect(r.workspace.recentProjects).toEqual([{ id: U(1), at: '2026-10-01T00:00:00Z' }])
    expect(r.workspace).not.toHaveProperty('startPage')
    expect(r.dropped).toContain('startPage')
  })
})

describe('mergePrefs·pushRecent', () => {
  it('워크스페이스 키는 워크스페이스 행, 계정 키는 계정 행에서만 읽는다(섞여 있어도)', () => {
    expect(mergePrefs({ projectsView: 'cards', startPage: 'projects' } as Partial<UiPrefs>, { startPage: 'home', projectsView: 'rows' } as Partial<UiPrefs>))
      .toEqual({ projectsView: 'cards', startPage: 'home' })
  })
  it('pushRecent — 앞에 넣고 중복 제거, 10개로 자른다', () => {
    let list: { id: string; at: string }[] = []
    for (let i = 0; i < 12; i++) list = pushRecent(list, U(i), `2026-10-01T00:00:${String(i).padStart(2, '0')}Z`)
    list = pushRecent(list, U(5), '2026-10-01T01:00:00Z')
    expect(list).toHaveLength(RECENT_MAX)
    expect(list[0]).toEqual({ id: U(5), at: '2026-10-01T01:00:00Z' })
    expect(list.filter((x) => x.id === U(5))).toHaveLength(1)
  })
})

describe('UI-3 키(스펙 §5.6 — projectsView 계정, portalHiddenWidgets 워크스페이스)', () => {
  it('범위', () => {
    expect(ACCOUNT_PREF_KEYS).toContain('projectsView'); expect(WORKSPACE_PREF_KEYS).toContain('portalHiddenWidgets')
    expect(splitPrefs({ projectsView: 'cards' }).account).toEqual({ projectsView: 'cards' })
  })
  it('projectsView 는 rows·cards 만', () => {
    const r = splitPrefs({ projectsView: 'grid' as never })
    expect(r.account).toEqual({}); expect(r.dropped).toContain('projectsView')
  })
  it('숨긴 위젯 — 알려진 id 만, 중복 제거, 배열이 아니면 키를 버린다', () => {
    expect(splitPrefs({ portalHiddenWidgets: ['review', 'nope', 'review', 'announcements'] as never }).workspace)
      .toEqual({ portalHiddenWidgets: ['review', 'announcements'] })
    const r = splitPrefs({ portalHiddenWidgets: 'review' as never })
    expect(r.workspace).toEqual({}); expect(r.dropped).toContain('portalHiddenWidgets')
    expect(splitPrefs({ portalHiddenWidgets: [] }).workspace).toEqual({ portalHiddenWidgets: [] })     // 빈 배열 = 다시 보기(전부 보이기)
  })
})

describe('위젯 강화 키(2026-10-10 — portalLayout·portalMemo, 둘 다 워크스페이스)', () => {
  it('범위', () => { expect(WORKSPACE_PREF_KEYS).toContain('portalLayout'); expect(WORKSPACE_PREF_KEYS).toContain('portalMemo') })
  it('홈 구성 — 정리한 값으로 저장하고(모르는 id·여분 칸 버림), null 은 지우기, 형태 밖이면 키를 버린다', () => {
    expect(splitPrefs({ portalLayout: { v: 1, items: [{ id: 'memo', size: 'full' }, { id: 'nope', size: 'half' }], known: ['memo', 'x'] } as never }).workspace)
      .toEqual({ portalLayout: { v: 1, items: [{ id: 'memo', size: 'full' }], known: ['memo'] } })
    expect(splitPrefs({ portalLayout: null }).workspace).toEqual({ portalLayout: null })
    const r = splitPrefs({ portalLayout: ['memo'] as never })
    expect(r.workspace).toEqual({}); expect(r.dropped).toContain('portalLayout')
  })
  it('홈 구성 저장은 옛 숨김 비우기와 한 요청으로 간다', () => {
    expect(splitPrefs({ portalLayout: { v: 1, items: [], known: [] }, portalHiddenWidgets: [] }).workspace)
      .toEqual({ portalLayout: { v: 1, items: [], known: [] }, portalHiddenWidgets: [] })
  })
  it('메모 — 문자열·2,000자 안만', () => {
    expect(splitPrefs({ portalMemo: '적어 둔 글' }).workspace).toEqual({ portalMemo: '적어 둔 글' })
    const r = splitPrefs({ portalMemo: 'x'.repeat(2001) })
    expect(r.workspace).toEqual({}); expect(r.dropped).toContain('portalMemo')
    expect(splitPrefs({ portalMemo: 7 as never }).dropped).toContain('portalMemo')
  })
  it('읽기(mergePrefs) 도 두 키를 워크스페이스 값에서 꺼낸다', () => {
    expect(mergePrefs({}, { portalMemo: '글', portalLayout: null })).toEqual({ portalMemo: '글', portalLayout: null })
  })
})
