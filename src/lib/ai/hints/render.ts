/* ── AI 도우미 화면 힌트 그리기(순수, 브라우저) — [화면 목록]·[지금 화면 안내] 글(스펙 2026-12-18 §5.2·§5.3).
   힌트는 /api/chat/context 가 독자 등급으로 걸러 내려준 것이고, 화면 이름은 셸 그룹의 라벨(워크스페이스 덮어쓰기 반영)로 바꿔 쓴다. ── */
import type { DictKey } from '@/lib/i18n/dict'
import type { ScreenHint } from '@/lib/manual/hints'
import type { NavItemId } from '@/lib/nav/ids'
import { NAV_DEFAULT_LABEL_KEY, type NavGroup } from '@/lib/nav/registry'
import { activeNavItem, parseScopePath, projectSegmentModule } from '@/lib/nav/active'
import { MODULES } from '@/lib/modules/registry'

/** 셸 그룹의 실제 라벨, 없으면 기본 라벨 */
export type LabelOf = (id: NavItemId) => string

export const HINT_INDEX_MARK = '[화면 목록]'
export const HINT_CARD_MARK = '[지금 화면 안내]'
export const HINT_CARD_MAX = 1000
const PROJECT_ONLY_HEAD = '프로젝트 화면 — 프로젝트를 연 뒤, 프로젝트에 따라 꺼져 있을 수 있음:'

/** 셸 그룹 라벨(문자열 또는 사전 키) → 없으면 기본 라벨 키 → 그것도 없으면 id */
export function labelOfGroups(groups: readonly NavGroup[], t: (key: DictKey) => string): LabelOf {
  const byId = new Map<string, string>()
  for (const g of groups) for (const item of g.items) {
    if (!byId.has(item.id)) byId.set(item.id, typeof item.label === 'string' ? item.label : t(item.label.key))
  }
  return (id) => {
    const got = byId.get(id)
    if (got) return got
    const key = NAV_DEFAULT_LABEL_KEY[id]
    return key ? t(key) : id
  }
}

/** 셸이 프로젝트 범위인가 — 프로젝트 셸에는 늘 p.* 항목(core 의 개요 등)이 있다 */
const inProjectScope = (groups: readonly NavGroup[]) => groups.some((g) => g.items.some((item) => item.id.startsWith('p.')))

/** 프로젝트 범위면 projectOnly 표시를 뗀다 — 힌트(/api/chat/context)는 범위가 바뀐 뒤에야 다시 받으므로 한 턴 안에서
 *  워크스페이스 → 프로젝트로 건너가면 낡은 projectOnly 가 남는다. 프로젝트 안에서는 셸 항목만이 열 수 있는 화면이다 */
export function scopedHints(groups: readonly NavGroup[], hints: readonly ScreenHint[]): readonly ScreenHint[] {
  if (!inProjectScope(groups) || !hints.some((h) => h.projectOnly)) return hints
  return hints.map((h) => (h.projectOnly ? { ...h, projectOnly: undefined } : h))
}

/** 지금 열 수 있는(또는 프로젝트를 고른 뒤 열 수 있는) 화면 — 셸 항목 + (프로젝트 밖이면) projectOnly 힌트.
 *  꺼진 모듈·권한 없는 화면은 셸에 없으므로 빠진다(카드의 이웃 화면·help find 후보를 거르는 데 쓴다) */
export function openableScreenIds(groups: readonly NavGroup[], hints: readonly ScreenHint[]): Set<string> {
  const out = new Set<string>()
  for (const g of groups) for (const item of g.items) out.add(item.id)
  for (const h of scopedHints(groups, hints)) if (h.projectOnly) out.add(h.id)
  return out
}

const indexLine = (h: ScreenHint, labelOf: LabelOf) =>
  `${h.id} ${labelOf(h.id)} — ${h.desc}${h.keywords.length ? ` (찾는 말: ${h.keywords.join(', ')})` : ''}`

/** [화면 목록] — visible(현재 셸 그룹의 id) 안의 화면, 그 뒤에 projectOnly 화면 묶음. 넣을 화면이 없으면 빈 글 */
export function renderScreenIndex(hints: readonly ScreenHint[], visible: ReadonlySet<string>, labelOf: LabelOf): string {
  const main: string[] = []
  const projectOnly: string[] = []
  for (const h of hints) {
    if (h.projectOnly) projectOnly.push(indexLine(h, labelOf))
    else if (visible.has(h.id)) main.push(indexLine(h, labelOf))
  }
  if (!main.length && !projectOnly.length) return ''
  return [HINT_INDEX_MARK, ...main, ...(projectOnly.length ? [PROJECT_ONLY_HEAD, ...projectOnly] : [])].join('\n')
}

type CardPart = 'notFor' | 'tasks' | 'sections' | 'next' | 'terms'
/** 넘칠 때 빼는 순서(dmes) — 작업 순서가 마지막 */
const DROP_ORDER: readonly CardPart[] = ['sections', 'terms', 'next', 'notFor', 'tasks']
const PART_ORDER: readonly CardPart[] = ['notFor', 'tasks', 'sections', 'next', 'terms']

/** [지금 화면 안내] 카드 — HINT_CARD_MAX 이하. visible 을 주면 그 밖의 화면을 가리키는 아닌 때·다음 화면 항목을 뺀다 */
export function renderScreenCard(hint: ScreenHint, labelOf: LabelOf, visible?: ReadonlySet<string>): string {
  const shown = (id: NavItemId) => !visible || visible.has(id)
  const name = (id: NavItemId) => `${labelOf(id)}(${id})`
  const notFor = hint.notFor.filter((n) => shown(n.screen))
  const next = hint.next.filter(shown)
  const terms = Object.entries(hint.terms)

  const parts: Record<CardPart, string | null> = {
    notFor: notFor.length ? `아닌 때: ${notFor.map((n) => `${n.task} → ${name(n.screen)}`).join(' / ')}` : null,
    tasks: hint.tasks.length ? `작업 순서: ${hint.tasks.map((x) => `${x.title} → help read ${x.ref}`).join(' / ')}` : null,
    sections: hint.sections.length ? `절: ${hint.sections.map((x) => x.title).join(' · ')}` : null,
    next: next.length ? `다음 화면: ${next.map(name).join(', ')}` : null,
    terms: terms.length ? `낱말: ${terms.map(([k, v]) => `${k} = ${v}`).join(' / ')}` : null,
  }
  const head = [HINT_CARD_MARK, `# ${labelOf(hint.id)} (${hint.id})`, `하는 일: ${hint.desc}`]
  const build = () => [...head, ...PART_ORDER.flatMap((p) => (parts[p] ? [parts[p]] : []))].join('\n')

  let card = build()
  for (const p of DROP_ORDER) {
    if (card.length <= HINT_CARD_MAX) break
    parts[p] = null
    card = build()
  }
  // 머리 셋만 남아도 넘치는 일은 없다(desc ≤ 60자) — 그래도 상한은 지킨다
  return card.length <= HINT_CARD_MAX ? card : card.slice(0, HINT_CARD_MAX)
}

/** 질문 메시지의 화면 부분 — 힌트를 앞에 둔다(24,000자 자르기가 화면 JSON 끝을 자르도록) */
export function composeScreenPayload(parts: { index?: string | null; card?: string | null; screenJson: string }): string {
  return [parts.index, parts.card, parts.screenJson].filter((x): x is string => !!x).join('\n\n')
}

/** 화면 이동 뒤 새 화면의 내비 id — 셸 항목으로 먼저 찾고, 셸이 아직 새 범위로 바뀌지 않았으면(워크스페이스 → 프로젝트 열기)
 *  프로젝트 경로 첫 조각의 소유 모듈 항목으로 본다 */
export function screenIdForHref(href: string, groups: readonly NavGroup[]): NavItemId | null {
  const hit = activeNavItem(href, groups)
  if (hit) return hit
  const p = parseScopePath(href)
  const owner = p?.scope === 'project' && p.rest[0] ? projectSegmentModule(p.rest[0]) : null
  return (owner && MODULES.find((m) => m.id === owner)?.nav?.project?.id) || null
}

export interface ScreenPayloadInput {
  hints: readonly ScreenHint[]
  groups: readonly NavGroup[]
  labelOf: LabelOf
  /** 지금(또는 새로 연) 화면의 내비 id */
  screenId: NavItemId | null
  screenJson: string
}

function cardFor(o: ScreenPayloadInput, visible: ReadonlySet<string>): string | null {
  if (!o.screenId || !visible.has(o.screenId)) return null
  const hint = o.hints.find((h) => h.id === o.screenId)
  return hint ? renderScreenCard(hint, o.labelOf, visible) : null
}

/** 질문 메시지의 화면 부분(§5.3) — [화면 목록] + 현재 화면 [지금 화면 안내] + 화면 JSON. 보이는 화면 = openableScreenIds 하나 */
export function questionScreenPayload(o: ScreenPayloadInput): string {
  const visible = openableScreenIds(o.groups, o.hints)
  return composeScreenPayload({
    index: renderScreenIndex(scopedHints(o.groups, o.hints), visible, o.labelOf),
    card: cardFor(o, visible),
    screenJson: o.screenJson,
  })
}

/** 화면 이동 결과의 화면 부분 — 목록은 질문에만 있으므로 새 화면 카드 + JSON 만 */
export function openedScreenPayload(o: ScreenPayloadInput): string {
  return composeScreenPayload({ card: cardFor(o, openableScreenIds(o.groups, o.hints)), screenJson: o.screenJson })
}
