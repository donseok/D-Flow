import { activeNavItem } from '@/lib/nav/active'
import type { NavGroup } from '@/lib/nav/registry'
import type { NavItemId } from '@/lib/nav/ids'
import type { DictKey } from '@/lib/i18n/dict'
import { normalizeQuery } from '@/lib/manual/search'

export interface AssistantLink { title: string; href: string }

/** 메뉴·도움말 의도만 처리한다. 화면 주소는 셸이 이미 권한과 설정을 적용한 목록에서 가져온다.
 *  keywords(화면 힌트의 찾는 말, /api/chat/context 의 hints)와 정규화해 같은 말이면 그 화면도 후보다 — "간트 열어줘" → 작업 계획.
 *  고르는 순서: 이름이 정확히 같은 화면 → 찾는 말이 같은 화면 → 이름에 말이 든 화면 */
export function screenRequest(
  text: string, pathname: string, groups: readonly NavGroup[], t: (key: DictKey) => string,
  keywords?: ReadonlyMap<NavItemId, readonly string[]>,
): { kind: 'help'; query: string } | { kind: 'navigate'; links: AssistantLink[] } | null {
  if (text.length > 120) return null
  const help = text.match(/^(.*?)\s*(?:사용법|사용 방법|도움말|매뉴얼)(?:을?\s*(?:알려|보여|찾아)\s*(?:줘|주세요))?[?.!]*$/)
  const move = text.match(/^(.+?)\s*(?:화면|메뉴|페이지)?\s*(?:으로|로|을|를)?\s*(?:(?:이동(?:해)?|열어)\s*(?:줘|주세요)?|(?:넘어가|가)\s*(?:줘|주세요))[.!]*$/)
  if (!help && !move) return null
  const items = groups.flatMap(g => g.items.map(item => ({
    id: item.id, title: typeof item.label === 'string' ? item.label : t(item.label.key), href: item.href,
  })))
  if (help) {
    const term = normalizeQuery(help[1])
    const active = activeNavItem(pathname, groups)
    const current = items.find(item => item.id === active)
    return { kind: 'help', query: !term || /^(?:이|현재)\s*화면$/.test(term) ? current?.title ?? '' : term }
  }
  const key = (s: string) => s.toLowerCase().replace(/\s+/g, '')
  const term = key(move![1])
  if (!term) return null
  const matches = items.filter(item => key(item.title).includes(term) || item.id.split('.')[1] === term)
  const exact = matches.filter(item => key(item.title) === term)
  const byKeyword = items.filter(item => keywords?.get(item.id)?.some(k => key(k) === term))
  const pick = exact.length ? exact : byKeyword.length ? byKeyword : matches
  return { kind: 'navigate', links: pick.slice(0, 5).map(({ title, href }) => ({ title, href })) }
}
