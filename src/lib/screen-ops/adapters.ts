/**
 * D-Flow 주요 업무 화면별 screen-ops 어댑터 빌더.
 * 모든 라벨·메시지를 여기(.ts)에 두어 컴포넌트(.tsx)에 한글 리터럴을 넣지 않으며,
 * 모든 필터·보기 변경에 undo 핸들러를 붙여 채팅창 [되돌리기] 로 즉시 복구할 수 있게 한다.
 */
import type { ScreenAdapter, ScreenChange, ScreenOption } from './types'

export function issuesScreenAdapter(input: {
  view: 'list' | 'board'
  setView: (v: 'list' | 'board') => void
  status: string
  setStatus: (v: string) => void
  statusOptions: readonly ScreenOption[]
  severity: string
  setSeverity: (v: string) => void
  severityOptions: readonly ScreenOption[]
  area: string
  setArea: (v: string) => void
  areaOptions: readonly ScreenOption[]
  mineOnly: boolean
  setMineOnly: (v: boolean) => void
  rows: readonly {
    id: string
    issueNo?: number | null
    title: string
    status: string
    severity: string
    area?: string | null
    dueDate?: string | null
    assignee?: string | null
    progressPct?: number | null
  }[]
  openDetail: (id: string) => void
  openCreate: (() => void) | null
}): ScreenAdapter {
  return {
    screenId: 'issues',
    title: '이슈',
    getView: () => input.view,
    getStats: () => ({ visibleCount: input.rows.length }),
    getFilters: () => [
      { key: 'view', label: '보기', value: input.view, type: 'tab', options: [{ value: 'list', label: '목록' }, { value: 'board', label: '보드' }], settable: true },
      { key: 'status', label: '상태', value: input.status, type: 'select', options: input.statusOptions, settable: true },
      { key: 'severity', label: '심각도', value: input.severity, type: 'select', options: input.severityOptions, settable: true },
      { key: 'area', label: '영역', value: input.area, type: 'select', options: input.areaOptions, settable: true },
      { key: 'mineOnly', label: '내 이슈만', value: input.mineOnly, type: 'boolean', settable: true },
    ],
    setFilter(patch) {
      const changes: ScreenChange[] = []
      if (patch.view === 'list' || patch.view === 'board') {
        const before = input.view
        input.setView(patch.view)
        changes.push({ label: '보기', before, after: patch.view, undo: () => input.setView(before) })
      }
      if (typeof patch.status === 'string') {
        const before = input.status
        input.setStatus(patch.status)
        changes.push({ label: '상태 필터', before, after: patch.status, undo: () => input.setStatus(before) })
      }
      if (typeof patch.severity === 'string') {
        const before = input.severity
        input.setSeverity(patch.severity)
        changes.push({ label: '심각도 필터', before, after: patch.severity, undo: () => input.setSeverity(before) })
      }
      if (typeof patch.area === 'string') {
        const before = input.area
        input.setArea(patch.area)
        changes.push({ label: '영역 필터', before, after: patch.area, undo: () => input.setArea(before) })
      }
      if (typeof patch.mineOnly === 'boolean') {
        const before = input.mineOnly
        input.setMineOnly(patch.mineOnly)
        changes.push({ label: '내 이슈만', before: String(before), after: String(patch.mineOnly), undo: () => input.setMineOnly(before) })
      }
      if (changes.length === 0) return { ok: false, message: '변경할 유효한 이슈 필터 키가 없습니다(view, status, severity, area, mineOnly).' }
      return { ok: true, message: '이슈 필터를 변경했습니다.', changes }
    },
    resetFilters() {
      const prev = { status: input.status, severity: input.severity, area: input.area, mineOnly: input.mineOnly }
      input.setStatus('all')
      input.setSeverity('all')
      input.setArea('all')
      input.setMineOnly(false)
      return {
        ok: true,
        message: '이슈 필터를 초기화했습니다.',
        changes: [{
          label: '이슈 필터 초기화',
          before: `${prev.status}/${prev.severity}/${prev.area}`,
          after: 'all',
          undo: () => {
            input.setStatus(prev.status)
            input.setSeverity(prev.severity)
            input.setArea(prev.area)
            input.setMineOnly(prev.mineOnly)
          },
        }],
      }
    },
    getTables: () => [{
      id: 'issues',
      title: '이슈 목록',
      rowKey: '__key',
      rowCount: input.rows.length,
      columns: [
        { key: 'issueNo', label: '번호' },
        { key: 'title', label: '제목' },
        { key: 'status', label: '상태' },
        { key: 'severity', label: '심각도' },
        { key: 'area', label: '영역' },
        { key: 'assignee', label: '담당자' },
        { key: 'dueDate', label: '마감일' },
        { key: 'progressPct', label: '진행률' },
      ],
    }],
    getRows: () => input.rows.map(r => ({ __key: r.id, ...r })),
    openItem(key) {
      const found = input.rows.find(r => r.id === key || String(r.issueNo) === key)
      if (!found) return { ok: false, message: `이슈를 찾지 못했습니다: ${key}` }
      input.openDetail(found.id)
      return { ok: true, message: `이슈 「${found.title}」 상세를 열었습니다.` }
    },
    openForm() {
      if (!input.openCreate) return { ok: false, message: '이슈 등록 권한이 없습니다.' }
      input.openCreate()
      return { ok: true, message: '새 이슈 등록 창을 열었습니다.' }
    },
    getButtons: () => input.openCreate ? [{ id: 'new_issue', label: '새 이슈', kind: 'direct' }] : [],
    pressButton(id) {
      if ((id === 'new_issue' || id === '새 이슈') && input.openCreate) {
        input.openCreate()
        return { ok: true, message: '새 이슈 등록 창을 열었습니다.' }
      }
      return { ok: false, message: `단추를 찾지 못했습니다: ${id}` }
    },
  }
}

export function kanbanScreenAdapter(input: {
  mode: 'progress' | 'flow' | 'phase' | 'owner'
  setMode: (v: 'progress' | 'flow' | 'phase' | 'owner') => void
  lens: 'myTeam' | 'all'
  setLens: (v: 'myTeam' | 'all') => void
  query: string
  setQuery: (v: string) => void
  quick: { overdue: boolean; dueThisWeek: boolean; inProgress: boolean; notStarted: boolean }
  setQuick: (next: { overdue: boolean; dueThisWeek: boolean; inProgress: boolean; notStarted: boolean }) => void
  cards: readonly {
    id: string
    code: string
    name: string
    column: string
    status: string
    actualPct: number
    plannedPct: number
    owners: string
    plannedEnd: string | null
  }[]
}): ScreenAdapter {
  return {
    screenId: 'kanban',
    title: '칸반 보드',
    getView: () => input.mode,
    getStats: () => ({ cardCount: input.cards.length }),
    getFilters: () => [
      { key: 'mode', label: '묶음 기준', value: input.mode, type: 'tab', options: [
        { value: 'progress', label: '진행 상태' }, { value: 'flow', label: '업무 흐름' },
        { value: 'phase', label: '단계별' }, { value: 'owner', label: '담당팀별' },
      ], settable: true },
      { key: 'lens', label: '범위', value: input.lens, type: 'select', options: [{ value: 'all', label: '전체' }, { value: 'myTeam', label: '내 팀' }], settable: true },
      { key: 'query', label: '검색어', value: input.query, type: 'text', settable: true },
      { key: 'overdue', label: '지연', value: input.quick.overdue, type: 'boolean', settable: true },
      { key: 'dueThisWeek', label: '이번 주 마감', value: input.quick.dueThisWeek, type: 'boolean', settable: true },
      { key: 'inProgress', label: '진행 중', value: input.quick.inProgress, type: 'boolean', settable: true },
      { key: 'notStarted', label: '시작 전', value: input.quick.notStarted, type: 'boolean', settable: true },
    ],
    setFilter(patch) {
      const changes: ScreenChange[] = []
      if (patch.mode === 'progress' || patch.mode === 'flow' || patch.mode === 'phase' || patch.mode === 'owner') {
        const before = input.mode
        input.setMode(patch.mode)
        changes.push({ label: '묶음 기준', before, after: patch.mode, undo: () => input.setMode(before) })
      }
      if (patch.lens === 'myTeam' || patch.lens === 'all') {
        const before = input.lens
        input.setLens(patch.lens)
        changes.push({ label: '범위', before, after: patch.lens, undo: () => input.setLens(before) })
      }
      if (typeof patch.query === 'string') {
        const before = input.query
        input.setQuery(patch.query)
        changes.push({ label: '검색어', before, after: patch.query, undo: () => input.setQuery(before) })
      }
      const nextQuick = { ...input.quick }
      let quickChanged = false
      for (const k of ['overdue', 'dueThisWeek', 'inProgress', 'notStarted'] as const) {
        if (typeof patch[k] === 'boolean') {
          nextQuick[k] = patch[k]
          quickChanged = true
        }
      }
      if (quickChanged) {
        const prevQuick = { ...input.quick }
        input.setQuick(nextQuick)
        changes.push({ label: '빠른 필터', before: JSON.stringify(prevQuick), after: JSON.stringify(nextQuick), undo: () => input.setQuick(prevQuick) })
      }
      if (changes.length === 0) return { ok: false, message: '변경할 유효한 칸반 필터 키가 없습니다(mode, lens, query, overdue, dueThisWeek, inProgress, notStarted).' }
      return { ok: true, message: '칸반 필터를 변경했습니다.', changes }
    },
    resetFilters() {
      const prev = { lens: input.lens, query: input.query, quick: { ...input.quick } }
      input.setLens('all')
      input.setQuery('')
      input.setQuick({ overdue: false, dueThisWeek: false, inProgress: false, notStarted: false })
      return {
        ok: true,
        message: '칸반 필터를 초기화했습니다.',
        changes: [{
          label: '칸반 필터 초기화',
          before: prev.query || prev.lens,
          after: 'all',
          undo: () => { input.setLens(prev.lens); input.setQuery(prev.query); input.setQuick(prev.quick) },
        }],
      }
    },
    getTables: () => [{
      id: 'kanban',
      title: '칸반 작업 카드',
      rowKey: '__key',
      rowCount: input.cards.length,
      columns: [
        { key: 'column', label: '열' },
        { key: 'code', label: '코드' },
        { key: 'name', label: '작업명' },
        { key: 'status', label: '상태' },
        { key: 'actualPct', label: '실적(%)' },
        { key: 'plannedPct', label: '계획(%)' },
        { key: 'owners', label: '담당팀' },
        { key: 'plannedEnd', label: '종료일' },
      ],
    }],
    getRows: () => input.cards.map(c => ({ __key: c.id, ...c })),
  }
}

export function wbsScreenAdapter(input: {
  view: string
  hideDone: boolean
  setHideDone: (v: boolean) => void
  selectRow: (id: string) => void
  rows: readonly {
    id: string
    code: string
    name: string
    level: number
    status: string
    plannedStart: string | null
    plannedEnd: string | null
    plannedPct: number
    actualPct: number
    owners: string
  }[]
}): ScreenAdapter {
  return {
    screenId: 'wbs',
    title: '작업 계획(WBS)',
    getView: () => input.view,
    getStats: () => ({ rowCount: input.rows.length }),
    getFilters: () => [
      { key: 'hideDone', label: '완료 항목 숨기기', value: input.hideDone, type: 'boolean', settable: true },
    ],
    setFilter(patch) {
      if (typeof patch.hideDone !== 'boolean') {
        return { ok: false, message: 'WBS 화면에서는 hideDone(boolean) 필터만 지원합니다.' }
      }
      const before = input.hideDone
      input.setHideDone(patch.hideDone)
      return {
        ok: true,
        message: 'WBS 완료 숨김 설정을 변경했습니다.',
        changes: [{ label: '완료 항목 숨기기', before: String(before), after: String(patch.hideDone), undo: () => input.setHideDone(before) }],
      }
    },
    getTables: () => [{
      id: 'wbs',
      title: 'WBS 작업 목록',
      rowKey: '__key',
      rowCount: input.rows.length,
      columns: [
        { key: 'code', label: '코드' },
        { key: 'name', label: '작업명' },
        { key: 'level', label: '수준' },
        { key: 'status', label: '상태' },
        { key: 'owners', label: '담당' },
        { key: 'plannedStart', label: '시작일' },
        { key: 'plannedEnd', label: '종료일' },
        { key: 'plannedPct', label: '계획(%)' },
        { key: 'actualPct', label: '실적(%)' },
      ],
    }],
    getRows: () => input.rows.map(r => ({ __key: r.id, ...r })),
    openItem(key) {
      const found = input.rows.find(r => r.id === key || r.code === key)
      if (!found) return { ok: false, message: `작업을 찾지 못했습니다: ${key}` }
      input.selectRow(found.id)
      return { ok: true, message: `작업 「${found.name}」 상세를 열었습니다.` }
    },
  }
}

export function announcementsScreenAdapter(input: {
  filter: string
  setFilter: (v: string) => void
  filterOptions: readonly ScreenOption[]
  rows: readonly {
    id: string
    title: string
    category: string
    pinned: boolean
    publishFrom: string | null
    publishTo: string | null
  }[]
  openRead: (id: string) => void
  openCreate: (() => void) | null
}): ScreenAdapter {
  return {
    screenId: 'announcements',
    title: '공지사항',
    getStats: () => ({ visibleCount: input.rows.length }),
    getFilters: () => [
      { key: 'category', label: '분류', value: input.filter, type: 'tab', options: input.filterOptions, settable: true },
    ],
    setFilter(patch) {
      if (typeof patch.category !== 'string') return { ok: false, message: 'category 필터 값을 지정하세요.' }
      const before = input.filter
      input.setFilter(patch.category)
      return {
        ok: true,
        message: '공지사항 분류 필터를 변경했습니다.',
        changes: [{ label: '분류', before, after: patch.category, undo: () => input.setFilter(before) }],
      }
    },
    resetFilters() {
      const before = input.filter
      input.setFilter('all')
      return {
        ok: true,
        message: '공지사항 필터를 초기화했습니다.',
        changes: [{ label: '분류', before, after: 'all', undo: () => input.setFilter(before) }],
      }
    },
    getTables: () => [{
      id: 'announcements',
      title: '공지 목록',
      rowKey: '__key',
      rowCount: input.rows.length,
      columns: [
        { key: 'title', label: '제목' },
        { key: 'category', label: '분류' },
        { key: 'pinned', label: '고정' },
        { key: 'publishFrom', label: '게시 시작' },
        { key: 'publishTo', label: '게시 종료' },
      ],
    }],
    getRows: () => input.rows.map(r => ({ __key: r.id, ...r })),
    openItem(key) {
      const found = input.rows.find(r => r.id === key)
      if (!found) return { ok: false, message: `공지를 찾지 못했습니다: ${key}` }
      input.openRead(found.id)
      return { ok: true, message: `공지 「${found.title}」을 열었습니다.` }
    },
    openForm() {
      if (!input.openCreate) return { ok: false, message: '공지 등록 권한이 없습니다.' }
      input.openCreate()
      return { ok: true, message: '새 공지 등록 창을 열었습니다.' }
    },
    getButtons: () => input.openCreate ? [{ id: 'new_announcement', label: '새 공지', kind: 'direct' }] : [],
    pressButton(id) {
      if ((id === 'new_announcement' || id === '새 공지') && input.openCreate) {
        input.openCreate()
        return { ok: true, message: '새 공지 등록 창을 열었습니다.' }
      }
      return { ok: false, message: `단추를 찾지 못했습니다: ${id}` }
    },
  }
}

export function attendanceScreenAdapter(input: {
  view: 'calendar' | 'list'
  setView: (v: 'calendar' | 'list') => void
  memberFilter: string
  setMemberFilter: (v: string) => void
  memberOptions: readonly ScreenOption[]
  rows: readonly { id: string; date: string; member: string; type: string; note: string | null }[]
  openCreate: (() => void) | null
}): ScreenAdapter {
  return {
    screenId: 'attendance',
    title: '근태',
    getView: () => input.view,
    getStats: () => ({ recordCount: input.rows.length }),
    getFilters: () => [
      { key: 'view', label: '보기', value: input.view, type: 'tab', options: [{ value: 'calendar', label: '달력' }, { value: 'list', label: '목록' }], settable: true },
      { key: 'member', label: '멤버', value: input.memberFilter, type: 'select', options: input.memberOptions, settable: true },
    ],
    setFilter(patch) {
      const changes: ScreenChange[] = []
      if (patch.view === 'calendar' || patch.view === 'list') {
        const before = input.view
        input.setView(patch.view)
        changes.push({ label: '보기', before, after: patch.view, undo: () => input.setView(before) })
      }
      if (typeof patch.member === 'string') {
        const before = input.memberFilter
        input.setMemberFilter(patch.member)
        changes.push({ label: '멤버 필터', before, after: patch.member, undo: () => input.setMemberFilter(before) })
      }
      if (changes.length === 0) return { ok: false, message: '변경할 근태 필터 키(view, member)를 지정하세요.' }
      return { ok: true, message: '근태 필터를 변경했습니다.', changes }
    },
    getTables: () => [{
      id: 'attendance',
      title: '근태 기록',
      rowKey: '__key',
      rowCount: input.rows.length,
      columns: [
        { key: 'date', label: '날짜' },
        { key: 'member', label: '이름' },
        { key: 'type', label: '유형' },
        { key: 'note', label: '비고' },
      ],
    }],
    getRows: () => input.rows.map(r => ({ __key: r.id, ...r })),
    openForm() {
      if (!input.openCreate) return { ok: false, message: '근태 등록 권한이 없습니다.' }
      input.openCreate()
      return { ok: true, message: '근태 등록 창을 열었습니다.' }
    },
    getButtons: () => input.openCreate ? [{ id: 'new_attendance', label: '근태 등록', kind: 'direct' }] : [],
    pressButton(id) {
      if ((id === 'new_attendance' || id === '근태 등록') && input.openCreate) {
        input.openCreate()
        return { ok: true, message: '근태 등록 창을 열었습니다.' }
      }
      return { ok: false, message: `단추를 찾지 못했습니다: ${id}` }
    },
  }
}

export function meetingsScreenAdapter(input: {
  view: 'calendar' | 'list'
  setView: (v: 'calendar' | 'list') => void
  year: number
  month0: number
  shiftMonth: (delta: number) => void
  rows: readonly { key: string; title: string; date: string; startTime: string; endTime: string; category: string | null; location: string | null }[]
  openDetail: (key: string) => void
  openCreate: (() => void) | null
}): ScreenAdapter {
  return {
    screenId: 'meetings',
    title: '회의 일정',
    getView: () => input.view,
    getStats: () => ({ year: input.year, month: input.month0 + 1, count: input.rows.length }),
    getFilters: () => [
      { key: 'view', label: '보기', value: input.view, type: 'tab', options: [{ value: 'calendar', label: '달력' }, { value: 'list', label: '목록' }], settable: true },
    ],
    setFilter(patch) {
      const changes: ScreenChange[] = []
      if (patch.view === 'calendar' || patch.view === 'list') {
        const before = input.view
        input.setView(patch.view)
        changes.push({ label: '보기', before, after: patch.view, undo: () => input.setView(before) })
      }
      if (typeof patch.monthDelta === 'number' && Number.isInteger(patch.monthDelta) && patch.monthDelta !== 0) {
        const delta = patch.monthDelta
        input.shiftMonth(delta)
        changes.push({ label: '월 이동', before: `${input.year}-${input.month0 + 1}`, after: `${delta > 0 ? '+' : ''}${delta}개월`, undo: () => input.shiftMonth(-delta) })
      }
      if (changes.length === 0) return { ok: false, message: '변경할 회의 필터 키(view, monthDelta)를 지정하세요.' }
      return { ok: true, message: '회의 화면 필터를 변경했습니다.', changes }
    },
    getTables: () => [{
      id: 'meetings',
      title: '회의 목록',
      rowKey: '__key',
      rowCount: input.rows.length,
      columns: [
        { key: 'date', label: '일자' },
        { key: 'startTime', label: '시작' },
        { key: 'endTime', label: '종료' },
        { key: 'title', label: '제목' },
        { key: 'category', label: '범주' },
        { key: 'location', label: '장소' },
      ],
    }],
    getRows: () => input.rows.map(r => ({ __key: r.key, ...r })),
    openItem(key) {
      const found = input.rows.find(r => r.key === key)
      if (!found) return { ok: false, message: `회의를 찾지 못했습니다: ${key}` }
      input.openDetail(found.key)
      return { ok: true, message: `회의 「${found.title}」 상세를 열었습니다.` }
    },
    openForm() {
      if (!input.openCreate) return { ok: false, message: '회의 등록 권한이 없습니다.' }
      input.openCreate()
      return { ok: true, message: '새 회의 등록 창을 열었습니다.' }
    },
    getButtons: () => input.openCreate ? [{ id: 'new_meeting', label: '회의 등록', kind: 'direct' }] : [],
    pressButton(id) {
      if ((id === 'new_meeting' || id === '회의 등록') && input.openCreate) {
        input.openCreate()
        return { ok: true, message: '새 회의 등록 창을 열었습니다.' }
      }
      return { ok: false, message: `단추를 찾지 못했습니다: ${id}` }
    },
  }
}

export function minutesScreenAdapter(input: {
  view: 'tree' | 'calendar'
  setView: (v: 'tree' | 'calendar') => void
  team: string
  setTeam: (v: string) => void
  teamOptions: readonly ScreenOption[]
  query: string
  runSearch: (q: string) => void
  rows: readonly { id: string; date: string; team: string; title: string }[]
  openMinute: (id: string) => void
  openUpload: (() => void) | null
}): ScreenAdapter {
  return {
    screenId: 'minutes',
    title: '회의록',
    getView: () => input.view,
    getStats: () => ({ count: input.rows.length }),
    getFilters: () => [
      { key: 'view', label: '보기', value: input.view, type: 'tab', options: [{ value: 'tree', label: '폴더' }, { value: 'calendar', label: '달력' }], settable: true },
      { key: 'team', label: '담당 팀', value: input.team, type: 'select', options: input.teamOptions, settable: true },
      { key: 'query', label: '검색어', value: input.query, type: 'text', settable: true },
    ],
    setFilter(patch) {
      const changes: ScreenChange[] = []
      if (patch.view === 'tree' || patch.view === 'calendar') {
        const before = input.view
        input.setView(patch.view)
        changes.push({ label: '보기', before, after: patch.view, undo: () => input.setView(before) })
      }
      if (typeof patch.team === 'string') {
        const before = input.team
        input.setTeam(patch.team)
        changes.push({ label: '담당 팀', before, after: patch.team, undo: () => input.setTeam(before) })
      }
      if (typeof patch.query === 'string') {
        const before = input.query
        input.runSearch(patch.query)
        changes.push({ label: '검색어', before, after: patch.query, undo: () => input.runSearch(before) })
      }
      if (changes.length === 0) return { ok: false, message: '변경할 회의록 필터 키(view, team, query)를 지정하세요.' }
      return { ok: true, message: '회의록 필터를 변경했습니다.', changes }
    },
    getTables: () => [{
      id: 'minutes',
      title: '회의록 목록',
      rowKey: '__key',
      rowCount: input.rows.length,
      columns: [
        { key: 'date', label: '일자' },
        { key: 'team', label: '팀' },
        { key: 'title', label: '제목' },
      ],
    }],
    getRows: () => input.rows.map(r => ({ __key: r.id, ...r })),
    openItem(key) {
      const found = input.rows.find(r => r.id === key)
      if (!found) return { ok: false, message: `회의록을 찾지 못했습니다: ${key}` }
      input.openMinute(found.id)
      return { ok: true, message: `회의록 「${found.title}」으로 이동합니다.` }
    },
    openForm() {
      if (!input.openUpload) return { ok: false, message: '회의록 업로드 권한이 없습니다.' }
      input.openUpload()
      return { ok: true, message: '회의록 업로드 창을 열었습니다.' }
    },
  }
}

export function wikiSearchScreenAdapter(input: {
  query: string
  runSearch: (q: string) => void
  results: readonly { id: string; title: string; snippet: string }[]
}): ScreenAdapter {
  return {
    screenId: 'wiki',
    title: '위키 검색',
    getStats: () => ({ resultCount: input.results.length }),
    getFilters: () => [{ key: 'query', label: '검색어', value: input.query, type: 'text', settable: true }],
    setFilter(patch) {
      if (typeof patch.query !== 'string') return { ok: false, message: 'query 검색어를 지정하세요.' }
      const before = input.query
      input.runSearch(patch.query)
      return {
        ok: true,
        message: '위키 검색을 실행했습니다.',
        changes: [{ label: '위키 검색어', before, after: patch.query, undo: () => input.runSearch(before) }],
      }
    },
    getTables: () => [{
      id: 'wiki_results',
      title: '위키 검색 결과',
      rowKey: '__key',
      rowCount: input.results.length,
      columns: [
        { key: 'title', label: '문서 제목' },
        { key: 'snippet', label: '요약' },
      ],
    }],
    getRows: () => input.results.map(r => ({ __key: r.id, ...r })),
  }
}

export interface SnapshotTableSpec {
  id: string
  title: string
  columns: readonly { key: string; label: string }[]
  rows: readonly Record<string, unknown>[]
}

export function snapshotScreenAdapter(input: {
  screenId: string
  title: string
  view?: string | null
  stats?: Record<string, string | number | boolean | null>
  tables?: readonly SnapshotTableSpec[]
  navigate?: (href: string) => void
}): ScreenAdapter {
  const tables = input.tables ?? []
  return {
    screenId: input.screenId,
    title: input.title,
    getView: () => input.view ?? undefined,
    getStats: () => input.stats ?? {},
    getTables: () => tables.map(t => ({
      id: t.id,
      title: t.title,
      rowKey: '__key',
      rowCount: t.rows.length,
      columns: [...t.columns],
    })),
    getRows(tableId) {
      const target = tableId ? tables.find(t => t.id === tableId) : tables[0]
      if (!target) return []
      return target.rows.map((r, i) => ({ __key: String(r.__key ?? r.id ?? i), ...r }))
    },
    openItem(key) {
      if (!input.navigate) return { ok: false, message: '이 화면에서는 항목 이동을 지원하지 않습니다.' }
      for (const tbl of tables) {
        const hit = tbl.rows.find((r, i) => String(r.__key ?? r.id ?? i) === key)
        if (hit && typeof hit.href === 'string' && hit.href.startsWith('/')) {
          input.navigate(hit.href)
          return { ok: true, message: `${String(hit.title ?? hit.name ?? key)} 화면으로 이동합니다.` }
        }
      }
      return { ok: false, message: `이동할 항목을 찾지 못했습니다: ${key}` }
    },
  }
}

export function minuteDetailScreenAdapter(input: {
  minuteId: string
  title: string
  minuteDate: string
  teamCode: string
  bodyMd: string
  insights: readonly { kind: string; label: string; blockIndex: number }[]
  files: readonly { id: string; fileName: string; size: number }[]
  linkedIssues: readonly { id: string; issueId: string; title: string; status: string }[]
  linkedWbs: readonly { id: string; wbsItemId: string; code: string; name: string }[]
  openEditBody?: (() => void) | null
  openVersions?: (() => void) | null
  openShare?: (() => void) | null
}): ScreenAdapter {
  const excerpt = input.bodyMd.slice(0, 4_000)
  return {
    screenId: 'minute_detail',
    title: `회의록: ${input.title}`,
    getStats: () => ({
      minuteId: input.minuteId,
      minuteDate: input.minuteDate,
      teamCode: input.teamCode,
      bodyLength: input.bodyMd.length,
      insightCount: input.insights.length,
      fileCount: input.files.length,
      linkedIssueCount: input.linkedIssues.length,
      linkedWbsCount: input.linkedWbs.length,
    }),
    getTables: () => [
      {
        id: 'minute_body',
        title: '회의록 본문',
        rowKey: '__key',
        rowCount: 1,
        columns: [
          { key: 'title', label: '제목' },
          { key: 'minuteDate', label: '일자' },
          { key: 'teamCode', label: '담당팀' },
          { key: 'bodyMd', label: '본문' },
        ],
      },
      {
        id: 'insights',
        title: '인사이트',
        rowKey: '__key',
        rowCount: input.insights.length,
        columns: [
          { key: 'kind', label: '유형' },
          { key: 'label', label: '내용' },
        ],
      },
      {
        id: 'linked_issues',
        title: '연결된 이슈',
        rowKey: '__key',
        rowCount: input.linkedIssues.length,
        columns: [
          { key: 'title', label: '제목' },
          { key: 'status', label: '상태' },
        ],
      },
      {
        id: 'linked_wbs',
        title: '연결된 WBS',
        rowKey: '__key',
        rowCount: input.linkedWbs.length,
        columns: [
          { key: 'code', label: '코드' },
          { key: 'name', label: '작업명' },
        ],
      },
    ],
    getRows(tableId) {
      if (tableId === 'insights') {
        return input.insights.map((ins, i) => ({ __key: `ins-${i}`, kind: ins.kind, label: ins.label, blockIndex: ins.blockIndex }))
      }
      if (tableId === 'linked_issues') {
        return input.linkedIssues.map(i => ({ __key: i.id, issueId: i.issueId, title: i.title, status: i.status }))
      }
      if (tableId === 'linked_wbs') {
        return input.linkedWbs.map(w => ({ __key: w.id, wbsItemId: w.wbsItemId, code: w.code, name: w.name }))
      }
      return [{
        __key: input.minuteId,
        minuteId: input.minuteId,
        title: input.title,
        minuteDate: input.minuteDate,
        teamCode: input.teamCode,
        bodyMd: excerpt,
        truncated: input.bodyMd.length > excerpt.length,
      }]
    },
    getButtons() {
      const btns = []
      if (input.openEditBody) btns.push({ id: 'edit_body', label: '본문 편집', kind: 'direct' as const })
      if (input.openVersions) btns.push({ id: 'versions', label: '버전 이력', kind: 'direct' as const })
      if (input.openShare) btns.push({ id: 'share', label: '공유', kind: 'direct' as const })
      return btns
    },
    pressButton(id) {
      if (id === 'edit_body' && input.openEditBody) { input.openEditBody(); return { ok: true, message: '본문 편집 창을 열었습니다.' } }
      if (id === 'versions' && input.openVersions) { input.openVersions(); return { ok: true, message: '버전 이력 패널을 열었습니다.' } }
      if (id === 'share' && input.openShare) { input.openShare(); return { ok: true, message: '공유 창을 열었습니다.' } }
      return { ok: false, message: `지원하지 않는 단추입니다: ${id}` }
    },
  }
}

export function weeklyScreenAdapter(input: {
  weekStart: string
  weekLabel: string
  weekTitle: string
  prevWeek: string
  nextWeek: string
  hasReport: boolean
  columns: readonly { key: string; label: string }[]
  rows: readonly Record<string, unknown>[]
  goWeek: (weekStart: string) => void
}): ScreenAdapter {
  return {
    screenId: 'weekly',
    title: `주간보고 (${input.weekLabel})`,
    getStats: () => ({
      weekStart: input.weekStart,
      weekLabel: input.weekLabel,
      weekTitle: input.weekTitle,
      hasReport: input.hasReport,
      rowCount: input.rows.length,
    }),
    getFilters: () => [
      {
        key: 'week',
        label: '주차',
        value: input.weekStart,
        type: 'select',
        options: [
          { value: input.prevWeek, label: `이전 주 (${input.prevWeek})` },
          { value: input.weekStart, label: `현재 주 (${input.weekStart})` },
          { value: input.nextWeek, label: `다음 주 (${input.nextWeek})` },
        ],
        settable: true,
      },
    ],
    setFilter(patch) {
      const w = typeof patch.week === 'string' ? patch.week.trim() : ''
      const target = w === 'prev' ? input.prevWeek : w === 'next' ? input.nextWeek : /^\d{4}-\d{2}-\d{2}$/.test(w) ? w : null
      if (!target) return { ok: false, message: 'week 는 "prev", "next", 또는 "YYYY-MM-DD" 형식으로 지정하세요.' }
      const before = input.weekStart
      input.goWeek(target)
      return {
        ok: true,
        message: `${target} 주차로 이동합니다.`,
        changes: [{ label: '주간보고 주차', before, after: target, undo: () => input.goWeek(before) }],
      }
    },
    getTables: () => [{
      id: 'weekly_rows',
      title: input.weekTitle || input.weekLabel,
      rowKey: '__key',
      rowCount: input.rows.length,
      columns: [
        { key: 'area', label: '영역' },
        ...input.columns,
      ],
    }],
    getRows: () => input.rows.map((r, i) => ({ __key: String(r.id ?? i), ...r })),
  }
}

export function membersScreenAdapter(input: {
  rows: readonly {
    id: string
    name: string
    email?: string | null
    teams: string
    role?: string | null
    accessRole?: string | null
    active: boolean
  }[]
}): ScreenAdapter {
  return {
    screenId: 'members',
    title: '프로젝트 멤버',
    getStats: () => ({
      total: input.rows.length,
      active: input.rows.filter(r => r.active).length,
    }),
    getTables: () => [{
      id: 'members',
      title: '멤버 명단',
      rowKey: '__key',
      rowCount: input.rows.length,
      columns: [
        { key: 'name', label: '이름' },
        { key: 'email', label: '이메일' },
        { key: 'teams', label: '팀' },
        { key: 'role', label: '역할' },
        { key: 'accessRole', label: '권한' },
        { key: 'active', label: '활성' },
      ],
    }],
    getRows: () => input.rows.map(r => ({ __key: r.id, ...r })),
  }
}

export function agentHubScreenAdapter(input: {
  filter: string
  setFilter: (v: string) => void
  filterOptions: readonly ScreenOption[]
  counters: Record<string, number>
  rows: readonly {
    itemId: string
    code: string
    name: string
    delegated: boolean
    stage: string | null
    status: string
    agent: string | null
    done: boolean
  }[]
  approvals: readonly {
    orderId: string
    itemId: string | null
    code: string
    name: string
    agent: string
    summary: string
    canApprove: boolean
  }[]
  openDetail: (itemId: string) => void
}): ScreenAdapter {
  return {
    screenId: 'agent_hub',
    title: '에이전트 허브',
    getStats: () => ({ ...input.counters, pendingApprovals: input.approvals.length }),
    getFilters: () => [
      { key: 'filter', label: '상태 필터', value: input.filter, type: 'tab', options: input.filterOptions, settable: true },
    ],
    setFilter(patch) {
      if (typeof patch.filter !== 'string') return { ok: false, message: 'filter 값을 지정하세요.' }
      const before = input.filter
      input.setFilter(patch.filter)
      return {
        ok: true,
        message: '에이전트 허브 필터를 변경했습니다.',
        changes: [{ label: '에이전트 필터', before, after: patch.filter, undo: () => input.setFilter(before) }],
      }
    },
    getTables: () => [
      {
        id: 'delegation',
        title: '위임 작업 목록',
        rowKey: '__key',
        rowCount: input.rows.length,
        columns: [
          { key: 'code', label: '코드' },
          { key: 'name', label: '작업명' },
          { key: 'delegated', label: '위임' },
          { key: 'status', label: '상태' },
          { key: 'agent', label: '에이전트' },
          { key: 'stage', label: '단계' },
        ],
      },
      {
        id: 'approvals',
        title: '승인 대기 큐',
        rowKey: '__key',
        rowCount: input.approvals.length,
        columns: [
          { key: 'code', label: '코드' },
          { key: 'name', label: '작업명' },
          { key: 'agent', label: '에이전트' },
          { key: 'summary', label: '보고 요약' },
          { key: 'canApprove', label: '승인 가능' },
        ],
      },
    ],
    getRows(tableId) {
      if (tableId === 'approvals') return input.approvals.map(a => ({ __key: a.orderId, ...a }))
      return input.rows.map(r => ({ __key: r.itemId, ...r }))
    },
    openItem(key) {
      const hit = input.rows.find(r => r.itemId === key || r.code === key)
      if (!hit) return { ok: false, message: `작업을 찾지 못했습니다: ${key}` }
      input.openDetail(hit.itemId)
      return { ok: true, message: `${hit.code} ${hit.name} 상세 패널을 열었습니다.` }
    },
  }
}

export function agentOfficeScreenAdapter(input: {
  view: 'agent' | 'floor' | 'space' | 'lane'
  setView: (v: 'agent' | 'floor' | 'space' | 'lane') => void
  withDone: boolean
  setWithDone: (v: boolean) => void
  seats: readonly {
    orderId: string
    code: string
    name: string
    state: string
    agent: string | null
    progress: number
    floorName: string
  }[]
  selectOrder: (orderId: string) => void
}): ScreenAdapter {
  return {
    screenId: 'agent_office',
    title: '에이전트 오피스',
    getView: () => input.view,
    getStats: () => ({ seatCount: input.seats.length }),
    getFilters: () => [
      {
        key: 'view',
        label: '보기',
        value: input.view,
        type: 'tab',
        options: [
          { value: 'agent', label: '에이전트' },
          { value: 'floor', label: '평면도' },
          { value: 'space', label: '3D' },
          { value: 'lane', label: '상태 레인' },
        ],
        settable: true,
      },
      { key: 'withDone', label: '완료 포함', value: input.withDone, type: 'boolean', settable: true },
    ],
    setFilter(patch) {
      const changes: ScreenChange[] = []
      if (patch.view === 'agent' || patch.view === 'floor' || patch.view === 'space' || patch.view === 'lane') {
        const before = input.view
        input.setView(patch.view)
        changes.push({ label: '오피스 보기', before, after: patch.view, undo: () => input.setView(before) })
      }
      if (typeof patch.withDone === 'boolean') {
        const before = input.withDone
        input.setWithDone(patch.withDone)
        changes.push({ label: '완료 포함', before: String(before), after: String(patch.withDone), undo: () => input.setWithDone(before) })
      }
      if (changes.length === 0) return { ok: false, message: 'view 또는 withDone 필터를 지정하세요.' }
      return { ok: true, message: '오피스 보기를 변경했습니다.', changes }
    },
    getTables: () => [{
      id: 'seats',
      title: '에이전트 좌석 목록',
      rowKey: '__key',
      rowCount: input.seats.length,
      columns: [
        { key: 'floorName', label: '프로젝트' },
        { key: 'code', label: '코드' },
        { key: 'name', label: '작업명' },
        { key: 'state', label: '상태' },
        { key: 'agent', label: '에이전트' },
        { key: 'progress', label: '진행률' },
      ],
    }],
    getRows: () => input.seats.map(s => ({ __key: s.orderId, ...s })),
    openItem(key) {
      const hit = input.seats.find(s => s.orderId === key || s.code === key)
      if (!hit) return { ok: false, message: `좌석을 찾지 못했습니다: ${key}` }
      input.selectOrder(hit.orderId)
      return { ok: true, message: `${hit.code} ${hit.name} 상세를 열었습니다.` }
    },
  }
}

export function myMeetingsScreenAdapter(input: {
  view: 'calendar' | 'list'
  setView: (v: 'calendar' | 'list') => void
  yearMonth: string
  rows: readonly {
    key: string
    date: string
    time: string
    title: string
    projectName: string
    location: string
  }[]
  openOccurrence: (key: string) => void
}): ScreenAdapter {
  return {
    screenId: 'my_meetings',
    title: '내 회의',
    getView: () => input.view,
    getStats: () => ({ yearMonth: input.yearMonth, meetingCount: input.rows.length }),
    getFilters: () => [{
      key: 'view',
      label: '보기',
      value: input.view,
      type: 'tab',
      options: [{ value: 'calendar', label: '달력' }, { value: 'list', label: '목록' }],
      settable: true,
    }],
    setFilter(patch) {
      if (patch.view !== 'calendar' && patch.view !== 'list') return { ok: false, message: 'view 는 calendar 또는 list 입니다.' }
      const before = input.view
      input.setView(patch.view)
      return {
        ok: true,
        message: '내 회의 보기를 변경했습니다.',
        changes: [{ label: '보기', before, after: patch.view, undo: () => input.setView(before) }],
      }
    },
    getTables: () => [{
      id: 'my_meetings',
      title: `${input.yearMonth} 내 회의 일정`,
      rowKey: '__key',
      rowCount: input.rows.length,
      columns: [
        { key: 'date', label: '일자' },
        { key: 'time', label: '시각' },
        { key: 'title', label: '제목' },
        { key: 'projectName', label: '프로젝트' },
        { key: 'location', label: '장소' },
      ],
    }],
    getRows: () => input.rows.map(r => ({ __key: r.key, ...r })),
    openItem(key) {
      const hit = input.rows.find(r => r.key === key)
      if (!hit) return { ok: false, message: `회의를 찾지 못했습니다: ${key}` }
      input.openOccurrence(hit.key)
      return { ok: true, message: `${hit.title} 상세를 열었습니다.` }
    },
  }
}

export function projectsScreenAdapter(input: {
  rows: readonly {
    id: string
    name: string
    status: string
    progressPct: number | null
    overdueOpen: number | null
    startDate: string | null
    endDate: string | null
    isFavorite: boolean
  }[]
  openProject: (id: string) => void
}): ScreenAdapter {
  return {
    screenId: 'projects',
    title: '프로젝트 목록',
    getStats: () => ({ total: input.rows.length }),
    getTables: () => [{
      id: 'projects',
      title: '접근 가능한 프로젝트',
      rowKey: '__key',
      rowCount: input.rows.length,
      columns: [
        { key: 'name', label: '프로젝트' },
        { key: 'status', label: '상태' },
        { key: 'progressPct', label: '공정률' },
        { key: 'overdueOpen', label: '지연' },
        { key: 'startDate', label: '시작일' },
        { key: 'endDate', label: '종료일' },
      ],
    }],
    getRows: () => input.rows.map(r => ({ __key: r.id, ...r })),
    openItem(key) {
      const hit = input.rows.find(r => r.id === key || r.name === key)
      if (!hit) return { ok: false, message: `프로젝트를 찾지 못했습니다: ${key}` }
      input.openProject(hit.id)
      return { ok: true, message: `${hit.name} 대시보드로 이동합니다.` }
    },
  }
}

export function teamsScreenAdapter(input: {
  rows: readonly { id: string; code: string; name: string; active: boolean }[]
}): ScreenAdapter {
  return {
    screenId: 'admin_teams',
    title: '팀 관리',
    getStats: () => ({ total: input.rows.length, active: input.rows.filter(r => r.active).length }),
    getTables: () => [{
      id: 'teams',
      title: '워크스페이스 팀 목록',
      rowKey: '__key',
      rowCount: input.rows.length,
      columns: [
        { key: 'code', label: '코드' },
        { key: 'name', label: '팀명' },
        { key: 'active', label: '활성' },
      ],
    }],
    getRows: () => input.rows.map(r => ({ __key: r.id, ...r })),
  }
}

export function accountsScreenAdapter(input: {
  rows: readonly { id: string; name: string; email: string; workspaceRole: string; accessRole: string }[]
}): ScreenAdapter {
  return {
    screenId: 'admin_accounts',
    title: '계정 관리',
    getStats: () => ({ total: input.rows.length }),
    getTables: () => [{
      id: 'accounts',
      title: '워크스페이스 계정 목록',
      rowKey: '__key',
      rowCount: input.rows.length,
      columns: [
        { key: 'name', label: '이름' },
        { key: 'email', label: '이메일' },
        { key: 'workspaceRole', label: '워크스페이스 권한' },
        { key: 'accessRole', label: '프로젝트 권한' },
      ],
    }],
    getRows: () => input.rows.map(r => ({ __key: r.id, ...r })),
  }
}

export function accountScreenAdapter(input: {
  displayName: string | null
  email: string | null
  workspaceName: string | null
  projectCount: number
  openPasswordModal: () => void
}): ScreenAdapter {
  return {
    screenId: 'account',
    title: '내 계정',
    getStats: () => ({
      displayName: input.displayName,
      email: input.email,
      workspaceName: input.workspaceName,
      projectCount: input.projectCount,
    }),
    getButtons: () => [{ id: 'change_password', label: '비밀번호 변경', kind: 'direct' }],
    pressButton(id) {
      if (id === 'change_password') {
        input.openPasswordModal()
        return { ok: true, message: '비밀번호 변경 창을 열었습니다.' }
      }
      return { ok: false, message: `지원하지 않는 단추입니다: ${id}` }
    },
  }
}
