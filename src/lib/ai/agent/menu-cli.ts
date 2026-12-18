/**
 * menu_cli 도구 실행기 — 셸이 이미 권한·모듈을 적용해 내려준 NavGroup 목록,
 * 접근 가능한 프로젝트 목록, 공통 전역 화면, 화면 힌트(/api/chat/context 의 hints), 도움말 API(help find·read)를 사용한다.
 */
import type { NavGroup } from '@/lib/nav/registry'
import { NAV_ITEM_IDS } from '@/lib/nav/ids'
import type { DictKey } from '@/lib/i18n/dict'
import { ADMIN_ONLY_SUFFIX, HELP_FIND_MAX, HELP_FIND_NONE, SETTING_LINE_HEAD, SETTING_SCOPES } from '@/lib/manual/helpSearch'
import type { ScreenHint } from '@/lib/manual/hints'
import { openableScreenIds, renderScreenCard, type LabelOf } from '@/lib/ai/hints/render'
import type { ToolOutcome } from './types'

export interface MenuEntry {
  id: string
  title: string
  href: string
  group: string
}

export interface PortalProjectRef {
  id: string
  name: string
}

export interface MenuCliDeps {
  groups: readonly NavGroup[]
  projects?: readonly PortalProjectRef[]
  t: (key: DictKey) => string
  openPage: (entry: MenuEntry) => Promise<{ ok: boolean; error?: string; screen?: string | null }>
  /** 이 사용자가 볼 수 있는 화면의 힌트(서버가 독자 등급으로 거름) */
  hints: readonly ScreenHint[]
  labelOf: LabelOf
  /** /api/chat/context?help=…&helpKind=… 의 text — 서버가 manualViewer 등급으로 거른다 */
  helpText: (kind: 'find' | 'read', arg: string) => Promise<string>
}

export const HELP_CARD_NONE = '그 화면의 안내가 없습니다. help find 로 찾아 보세요.'
const NAV_IDS: ReadonlySet<string> = new Set(NAV_ITEM_IDS)
/** help find 설정 줄의 위치 이름 → 그 설정 화면 */
const SETTING_SCREEN_OF: ReadonlyMap<string, string> = new Map(Object.values(SETTING_SCOPES).map(x => [x.label, x.screen]))
/** help read 결과 첫 줄 `[도움말: 장 > 절] (/help/<장>#<절>)` 의 ref */
const READ_HEAD_RE = /^\[도움말:.*\(\/help\/([^)\s]+)\)\s*$/

const PROJECT_SECTIONS: Readonly<Record<string, string>> = {
  dashboard: 'dashboard',
  대시보드: 'dashboard',
  개요: 'dashboard',
  wbs: 'wbs',
  간트: 'wbs',
  작업: 'wbs',
  작업계획: 'wbs',
  일정: 'wbs',
  kanban: 'kanban',
  칸반: 'kanban',
  issues: 'issues',
  이슈: 'issues',
  weekly: 'weekly',
  주간: 'weekly',
  주간보고: 'weekly',
  meetings: 'meetings',
  회의: 'meetings',
  wiki: 'wiki',
  위키: 'wiki',
  announcements: 'announcements',
  공지: 'announcements',
  공지사항: 'announcements',
  attendance: 'attendance',
  근태: 'attendance',
  members: 'members',
  멤버: 'members',
  명단: 'members',
  팀원: 'members',
  agents: 'agents',
  에이전트: 'agents',
  office: 'agents/office',
  오피스: 'agents/office',
  import: 'import',
  가져오기: 'import',
  settings: 'settings',
  설정: 'settings',
}

export function resolveProjectSection(section?: string): string {
  if (!section) return 'dashboard'
  const key = section.trim().toLowerCase().replace(/\s+/g, '')
  return PROJECT_SECTIONS[key] ?? 'dashboard'
}

export function flattenMenuEntries(
  groups: readonly NavGroup[],
  t: (key: DictKey) => string,
  projects?: readonly PortalProjectRef[],
): MenuEntry[] {
  const seen = new Set<string>()
  const out: MenuEntry[] = []
  const push = (entry: MenuEntry) => {
    const key = `${entry.id}|${entry.href}`
    if (seen.has(key)) return
    seen.add(key)
    out.push(entry)
  }

  for (const g of groups) {
    for (const item of g.items) {
      push({
        id: item.id,
        title: typeof item.label === 'string' ? item.label : t(item.label.key),
        href: item.href,
        group: g.group,
      })
    }
  }

  for (const p of projects ?? []) {
    push({
      id: `proj.${p.id}`,
      title: `프로젝트: ${p.name}`,
      href: `/p/${p.id}/dashboard`,
      group: 'projects',
    })
  }

  if (!out.some(e => e.href === '/account')) {
    push({ id: 'global.account', title: '내 계정', href: '/account', group: 'global' })
  }
  if (!out.some(e => e.href === '/help')) {
    push({ id: 'global.help', title: '도움말', href: '/help', group: 'global' })
  }

  return out
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, '')

export function findMenuEntries(entries: readonly MenuEntry[], query: string): MenuEntry[] {
  const q = norm(query)
  if (!q) return []
  return entries.filter(e =>
    norm(e.title).includes(q) || norm(e.id).includes(q) || e.id.split('.')[1]?.toLowerCase() === q,
  )
}

/** 힌트의 찾는 말(keywords)과 정규화해 정확히 같은 화면의 메뉴 항목 — 셸에 있는 것만 */
export function findByKeyword(entries: readonly MenuEntry[], hints: readonly ScreenHint[], query: string): MenuEntry[] {
  const q = norm(query)
  if (!q) return []
  const ids = new Set(hints.filter(h => h.keywords.some(k => norm(k) === q)).map(h => h.id as string))
  return entries.filter(e => ids.has(e.id))
}

export function findProjectRef(projects: readonly PortalProjectRef[], query: string): PortalProjectRef | null {
  const q = norm(query)
  if (!q) return null
  return (
    projects.find(p => p.id === query.trim() || norm(p.name) === q)
    ?? projects.find(p => norm(p.name).includes(q))
    ?? null
  )
}

export async function runMenuCli(rawCommand: string, deps: MenuCliDeps): Promise<ToolOutcome> {
  const cmd = rawCommand.trim()
  const entries = flattenMenuEntries(deps.groups, deps.t, deps.projects)

  if (/^menu\s+list\b/i.test(cmd)) {
    const filter = cmd.replace(/^menu\s+list\s*/i, '').trim()
    const list = filter ? findMenuEntries(entries, filter) : entries
    if (list.length === 0) return { content: '표시할 메뉴가 없습니다.', error: false }
    return {
      content: list.map(e => `- ${e.id}: ${e.title} (${e.href})`).join('\n'),
      error: false,
    }
  }

  const findMatch = /^menu\s+find\s+(.+)$/i.exec(cmd)
  if (findMatch) {
    const byName = findMenuEntries(entries, findMatch[1])
    const matches = [...byName, ...findByKeyword(entries, deps.hints, findMatch[1]).filter(e => !byName.includes(e))]
    if (matches.length === 0) return { content: `「${findMatch[1].trim()}」에 맞는 메뉴가 없습니다.`, error: false }
    return {
      content: matches.map(e => `- ${e.id}: ${e.title} (${e.href})`).join('\n'),
      error: false,
    }
  }

  const openMatch = /^menu\s+open\s+(.+)$/i.exec(cmd)
  if (openMatch) {
    const target = openMatch[1].trim()
    const exact = entries.find(e => e.id === target || e.href === target || norm(e.title) === norm(target))
    const byShort = exact ?? entries.find(e => e.id.split('.')[1]?.toLowerCase() === target.toLowerCase())
    if (!byShort) {
      const byKeyword = findByKeyword(entries, deps.hints, target)
      const candidates = byKeyword.length ? byKeyword : findMenuEntries(entries, target)
      if (candidates.length === 1) {
        const res = await deps.openPage(candidates[0])
        return res.ok
          ? { content: `「${candidates[0].title}」 화면을 열었습니다.`, screen: res.screen, done: `${candidates[0].title} 열기` }
          : { content: res.error ?? '화면을 열지 못했습니다.', error: true }
      }
      if (candidates.length > 1) {
        return {
          content: `일치하는 메뉴가 여러 개입니다:\n${candidates.map(e => `- ${e.id}: ${e.title}`).join('\n')}`,
          error: true,
        }
      }
      return { content: `권한이 없거나 없는 메뉴입니다: ${target}`, error: true }
    }
    const res = await deps.openPage(byShort)
    return res.ok
      ? { content: `「${byShort.title}」 화면을 열었습니다.`, screen: res.screen, done: `${byShort.title} 열기` }
      : { content: res.error ?? '화면을 열지 못했습니다.', error: true }
  }

  const helpMatch = /^help\s+(find|read|card)\s+(.+)$/i.exec(cmd)
  if (helpMatch) {
    const kind = helpMatch[1].toLowerCase() as 'find' | 'read' | 'card'
    const arg = helpMatch[2].trim()
    const openable = openableScreenIds(deps.groups, deps.hints)

    if (kind === 'card') {
      const hint = deps.hints.find(h => h.id === arg) ?? deps.hints.find(h => norm(deps.labelOf(h.id)) === norm(arg))
      if (!hint || !openable.has(hint.id)) return { content: HELP_CARD_NONE, error: false }
      return { content: renderScreenCard(hint, deps.labelOf, openable), error: false }
    }

    try {
      const text = await deps.helpText(kind, arg)
      if (kind === 'read') {
        const first = text.split('\n', 1)[0]
        if (!first.startsWith('[도움말:')) return { content: text, error: false }   // 없는 절·실패 글 — 인용할 절이 없다
        const ref = (READ_HEAD_RE.exec(first)?.[1] ?? arg.replace(/^\/help\//, '')).replace(/~\d+$/, '')
        return { content: text, error: false, helpRefs: [ref] }
      }
      // 꺼진 모듈·열 수 없는 화면은 후보로 내지 않는다 — 절 줄은 그대로
      // 화면 이름은 셸 라벨(워크스페이스 덮어쓰기)로 바꾼다
      const kept = text.split('\n').flatMap(line => {
        const fields = line.split('\t')
        if (fields[0] === SETTING_LINE_HEAD) {
          // 독자 등급은 전역(다른 프로젝트·워크스페이스의 관리자)이라 서버는 지금 범위의 권한을 모른다 —
          // 그 설정 화면을 지금 열 수 없으면 서버가 못 보는 설정에 쓰는 글로 바꾼다. 읽을 절(관리자 장)은 볼 수 있으니 둔다
          const screen = SETTING_SCREEN_OF.get(fields[2] ?? '')
          if (screen && !openable.has(screen)) fields[2] = `${fields[2]}${ADMIN_ONLY_SUFFIX}`
          return [fields.join('\t')]
        }
        if (!NAV_IDS.has(fields[0])) return [line]
        if (!openable.has(fields[0])) return []
        if (fields.length > 1) fields[1] = deps.labelOf(fields[0] as ScreenHint['id'])
        return [fields.join('\t')]
      })
      // 라벨이 길어져 상한을 넘으면 끝 줄부터 통째로 뺀다 — 줄을 반으로 자르면 help read ref 가 깨진다
      while (kept.length && kept.join('\n').length > HELP_FIND_MAX) kept.pop()
      return { content: kept.length ? kept.join('\n') : HELP_FIND_NONE, error: false }
    } catch {
      return { content: '매뉴얼을 불러오는 중 오류가 발생했습니다.', error: true }
    }
  }

  return {
    content: '지원하는 명령은 menu list, menu find <말>, menu open <id>, help find <말>, help card <화면>, help read <장#절> 입니다.',
    error: true,
  }
}
