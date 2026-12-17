/**
 * menu_cli 도구 실행기 — 셸이 이미 권한·모듈을 적용해 내려준 NavGroup 목록,
 * 접근 가능한 프로젝트 목록, 공통 전역 화면, 매뉴얼 검색 API 를 사용한다.
 */
import type { NavGroup } from '@/lib/nav/registry'
import type { DictKey } from '@/lib/i18n/dict'
import type { ManualHit } from '@/lib/manual/search'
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
  searchHelp: (query: string) => Promise<ManualHit[]>
}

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
    const matches = findMenuEntries(entries, findMatch[1])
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
      const candidates = findMenuEntries(entries, target)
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

  const helpMatch = /^help\s+(?:find|read|card)\s+(.+)$/i.exec(cmd)
  if (helpMatch) {
    const query = helpMatch[1].trim()
    try {
      const hits = await deps.searchHelp(query)
      if (hits.length === 0) return { content: '볼 수 있는 매뉴얼에서 관련 내용을 찾지 못했습니다.', error: false }
      return {
        content: hits
          .map(h => `[도움말: ${h.chapterTitle}${h.sectionTitle ? ` > ${h.sectionTitle}` : ''}] (/help/${h.slug}${h.sectionId ? `#${h.sectionId}` : ''})\n${h.excerpt}`)
          .join('\n\n'),
        error: false,
      }
    } catch {
      return { content: '매뉴얼 검색 중 오류가 발생했습니다.', error: true }
    }
  }

  return {
    content: '지원하는 명령은 menu list, menu find <말>, menu open <id>, help find <말> 입니다.',
    error: true,
  }
}
