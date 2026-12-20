/* ── AI 도우미 도움말(서버) — 화면 힌트·검색 문서·`help find`/`help read` 글(스펙 2026-12-18 §5.3·§5.4).
   독자 등급(manualViewer → ManualAudience)으로 장을 거른다: 볼 수 없는 장의 본문·절 ref 는 어떤 출력에도 싣지 않는다(fail-closed).
   설정 주제만 예외로, 장을 볼 수 없어도 제목과 위치 이름(이미 설정 화면에 보이는 글)만 나간다. ── */
import 'server-only'
import { NAV_DEFAULT_LABEL_KEY } from '@/lib/nav/registry'
import type { NavItemId } from '@/lib/nav/ids'
import { CORE, MODULES } from '@/lib/modules/registry'
import type { ModuleId } from '@/lib/modules/defaults'
// 공용 사전의 t — 화면 이름·설정 주제는 공용 키(DictKey)뿐이다. 서버 사전(serverDict)은 닫힌 목록이라 값으로 가져오지 않는다
// (tests/invariants/i18n-server-messages.test.ts). serverKoTranslate 도 공용 키는 이 t 로 푼다
import { t } from '@/lib/i18n/dict'
import { HELP_TOPICS, type HelpTopic } from '@/lib/settings/helpTopics'
import { canSee, manualChapters } from './chapters'
import {
  ADMIN_ONLY_SUFFIX, findHelp, HELP_FIND_MAX, HELP_FIND_NONE, HELP_LIMIT_DEFAULT, SETTING_LINE_HEAD, SETTING_SCOPES, type HelpCandidate, type HelpDoc,
} from './helpSearch'
import { SCREEN_HINT_SOURCES, type ScreenHint, type ScreenHintSource } from './hints'
import { headingSlug, sectionPlainLines, type ManualAudience, type ManualChapter, type ManualSection } from './parse'
import { normalizeQuery } from './search'

export type { ScreenHint } from './hints'

/** 시험이 가짜 장·힌트·설정 주제를 넣을 수 있게 — 생략하면 실제 원천 */
export interface HelpSources {
  chapters: readonly ManualChapter[]
  hints: readonly ScreenHintSource[]
  topics?: Readonly<Record<string, HelpTopic>>
}

export const HELP_READ_MAX = 2000
export { HELP_FIND_MAX, HELP_FIND_NONE }
export const HELP_READ_NONE = '볼 수 있는 매뉴얼에 그 절이 없습니다.'

const SEP = '\t'
const SCOPE_LABEL: Record<HelpTopic['manual']['chapter'], string> = {
  'project-admin': SETTING_SCOPES['project-admin'].label, 'workspace-admin': SETTING_SCOPES['workspace-admin'].label,
}

/** 매뉴얼 글이 AI 에게 주는 표지를 흉내 내지 못하게 — 대괄호를 소괄호로(스펙 §5.4 주입 방지) */
const MARKERS: readonly [string, string][] = [
  ['[화면 설명]', '(화면 설명)'], ['[화면 목록]', '(화면 목록)'], ['[지금 화면 안내]', '(지금 화면 안내)'],
]
export function sanitizeMarkers(s: string): string {
  let out = s
  for (const [from, to] of MARKERS) out = out.split(from).join(to)
  return out
}

/** 내비 id → 그 항목을 가진 모듈 id. 셸 항목(ws.home 등)은 없다 = 늘 있다 */
const NAV_MODULE: ReadonlyMap<string, ModuleId> = new Map(
  MODULES.flatMap((m) => [m.nav?.project, m.nav?.workspace].flatMap((e) => (e ? [[e.id, m.id] as const] : []))),
)

function realSources(): HelpSources {
  return { chapters: manualChapters(), hints: SCREEN_HINT_SOURCES, topics: HELP_TOPICS }
}

const refOf = (c: ManualChapter, s: ManualSection) => `${c.slug}#${s.id}`
const screenLabel = (id: NavItemId) => {
  const key = NAV_DEFAULT_LABEL_KEY[id]
  return key ? t(key) : id
}
/** 같은 제목이 둘이면 앞의 것(화면 앵커와 같은 규칙) */
function sectionByTitle(c: ManualChapter, title: string): ManualSection | undefined {
  return c.sections.find((s) => s.title === title)
}

/* ── 화면 힌트 ── */

export function screenHintsFor(
  audience: ManualAudience,
  opts: { projectId: string | null; wsModules: ReadonlySet<string> },
  src: HelpSources = realSources(),
): ScreenHint[] {
  const bySlug = new Map(src.chapters.map((c) => [c.slug, c]))
  const out: ScreenHint[] = []
  for (const h of src.hints) {
    const c = bySlug.get(h.chapter)
    if (!c || !canSee(audience, c.audience)) continue   // 장을 모르면 내지 않는다
    const projectOnly = !opts.projectId && h.id.startsWith('p.')
    if (projectOnly) {
      // 프로젝트 밖 — 워크스페이스가 허용한 모듈의 화면만(core 는 끌 수 없다). 프로젝트별 켜짐은 모른다(스펙 §5.3)
      const mod = NAV_MODULE.get(h.id)
      if (mod && !CORE.has(mod) && !opts.wsModules.has(mod)) continue
    }
    out.push({
      id: h.id,
      chapter: c.slug,
      desc: sanitizeMarkers(h.desc),
      keywords: h.keywords.map(sanitizeMarkers),
      notFor: h.notFor.map((n) => ({ task: sanitizeMarkers(n.task), screen: n.screen })),
      next: [...h.next],
      tasks: h.tasks.flatMap((title) => {
        const s = sectionByTitle(c, title)
        return s ? [{ title: sanitizeMarkers(s.title), ref: refOf(c, s) }] : []
      }),
      sections: c.sections.filter((s) => s.depth === 2).map((s) => ({ title: sanitizeMarkers(s.title), ref: refOf(c, s) })),
      terms: Object.fromEntries(Object.entries(h.terms).map(([k, v]) => [sanitizeMarkers(k), sanitizeMarkers(v)])),
      // 각본은 화면 안내(말·표지)뿐이다 — 매뉴얼 본문이 아니므로 그대로 싣는다. 짚을 곳 표지는 코드 값이라 손대지 않는다
      guides: (h.guides ?? []).map((g) => ({
        task: sanitizeMarkers(g.task),
        steps: g.steps.map((st) => ({
          say: sanitizeMarkers(st.say),
          ...(st.target !== undefined ? { target: st.target } : {}),
          ...(st.label !== undefined ? { label: sanitizeMarkers(st.label) } : {}),
          wait: st.wait,
          ...(st.missing !== undefined ? { missing: sanitizeMarkers(st.missing) } : {}),
        })),
      })),
      ...(projectOnly ? { projectOnly: true as const } : {}),
    })
  }
  return out
}

/* ── 검색 문서 ── */

const docCache = new Map<ManualAudience, HelpDoc[]>()

/** 볼 수 있는 장의 절·화면 + 설정 주제. 실제 원천이면 등급마다 한 번만 만든다 */
export function buildHelpDocs(audience: ManualAudience, src?: HelpSources): HelpDoc[] {
  if (src) return makeDocs(audience, src)
  let docs = docCache.get(audience)
  if (!docs) { docs = makeDocs(audience, realSources()); docCache.set(audience, docs) }
  return docs
}

function makeDocs(audience: ManualAudience, src: HelpSources): HelpDoc[] {
  const visible = src.chapters.filter((c) => canSee(audience, c.audience))
  const bySlug = new Map(visible.map((c) => [c.slug, c]))
  const docs: HelpDoc[] = []

  for (const c of visible) {
    const textOf = new Map(c.blocks.map((b) => [b.sectionId, b.text]))
    for (const [si, s] of c.sections.entries()) {
      const body = textOf.get(s.id)
      docs.push({
        kind: 'section', key: refOf(c, s), title: s.title, ref: refOf(c, s), chapterTitle: c.title,
        /* 장 keywords(옛 이름 같은 별칭)는 첫 절에만 — 모든 절에 달면 같은 낱말의 다른 장 절을 밀어낸다 */
        fields: { heading: [s.title], desc: [c.summary], ...(si === 0 && c.keywords?.length ? { keywords: [...c.keywords] } : {}), ...(body ? { body: [body] } : {}) },
      })
    }
  }

  for (const h of src.hints) {
    const c = bySlug.get(h.chapter)
    if (!c) continue   // 볼 수 없는 장(또는 모르는 장)의 화면
    const name = screenLabel(h.id)
    docs.push({
      kind: 'screen', key: h.id, title: name, screenId: h.id, chapterTitle: c.title,
      fields: {
        name: [name, h.id],
        keywords: [...h.keywords],
        terms: Object.entries(h.terms).map(([k, v]) => `${k} ${v}`),
        desc: [h.desc, c.summary],
        heading: c.sections.map((s) => s.title),
      },
      headingRefs: c.sections.map((s) => refOf(c, s)),
    })
  }

  for (const [id, topic] of Object.entries(src.topics ?? {})) {
    const title = t(topic.titleKey)
    const c = bySlug.get(topic.manual.chapter)   // 볼 수 있는 장에서만 찾는다 — 못 보면 위치 이름만
    const s = c ? sectionByTitle(c, topic.manual.section) : undefined
    const base = SCOPE_LABEL[topic.manual.chapter]
    docs.push({
      kind: 'setting', key: id, title,
      scopeLabel: c ? base : `${base}${ADMIN_ONLY_SUFFIX}`,
      ...(c && s ? { ref: refOf(c, s), chapterTitle: c.title } : {}),
      fields: { name: [title], desc: [t(topic.bodyKey)], ...(c && s ? { heading: [s.title] } : {}) },
    })
  }
  return docs
}

/* ── help find ── */

function findLine(c: HelpCandidate): string {
  const d = c.doc
  if (d.kind === 'screen') {
    const head = [d.key, d.title, d.fields.desc?.[0] ?? ''].join(SEP)
    return c.bestRef ? `${head}${SEP}절 「${c.bestHeading ?? d.title}」 = help read ${c.bestRef}` : head
  }
  if (d.kind === 'setting') {
    const head = [SETTING_LINE_HEAD, d.title, d.scopeLabel ?? ''].join(SEP)
    return d.ref ? `${head}${SEP}help read ${d.ref}` : head
  }
  return ['절', `${d.chapterTitle ?? ''} > ${d.title}`, `help read ${d.ref}`].join(SEP)
}

export function helpFindText(audience: ManualAudience, query: string, src?: HelpSources): string {
  const found = findHelp(buildHelpDocs(audience, src), normalizeQuery(query), HELP_LIMIT_DEFAULT)
  const lines: string[] = []
  let len = 0
  for (const c of found) {
    const line = sanitizeMarkers(findLine(c))
    const add = (lines.length ? 1 : 0) + line.length
    if (len + add > HELP_FIND_MAX) break   // 줄을 반으로 자르지 않는다 — ref 가 깨진다
    lines.push(line)
    len += add
  }
  return lines.length ? lines.join('\n') : HELP_FIND_NONE
}

/* ── help read ── */

const linesCache = new WeakMap<ManualChapter, Map<string, string[]>>()
function linesOf(c: ManualChapter): Map<string, string[]> {
  let m = linesCache.get(c)
  if (!m) { m = sectionPlainLines(c.body); linesCache.set(c, m) }
  return m
}

/** 절 id 의 줄 — 지도에 없으면 sectionPlainLines 와 parseChapter 의 절 해석이 어긋난 것이다. 빈 절로 위장하지 않고 던진다(라우트가 로그·500) */
function linesFor(c: ManualChapter, id: string): string[] {
  const got = linesOf(c).get(id)
  if (!got) throw new Error(`[manual] ${c.slug}#${id}: 절 줄을 찾지 못했다(sectionPlainLines 와 sections 가 어긋남)`)
  return got
}

/** ## 절이면 아래 ### 소절까지(제목 줄 포함), ### 절이면 그 절만 */
function sectionText(c: ManualChapter, idx: number): string[] {
  const s = c.sections[idx]
  const out = [...linesFor(c, s.id)]
  if (s.depth === 2) {
    for (let i = idx + 1; i < c.sections.length && c.sections[i].depth === 3; i++) {
      out.push(`### ${c.sections[i].title}`, ...linesFor(c, c.sections[i].id))
    }
  }
  return out
}

/** 한 줄이 조각 하나보다 길면 글자 단위로 자른다 */
function splitLong(line: string, max: number): string[] {
  if (line.length <= max) return [line]
  const cs = [...line]
  const out: string[] = []
  let cur = ''
  for (const ch of cs) {
    if (cur.length + ch.length > max) { out.push(cur); cur = '' }
    cur += ch
  }
  if (cur) out.push(cur)
  return out
}

/** 머리 줄·꼬리 줄을 뺀 예산으로 줄을 채운다 — 조각 수는 많아야 수십이라 꼬리 길이는 넉넉히 잡는다 */
function pieces(header: string, base: string, body: string[]): string[][] {
  const tail = `(잘림) 다음: help read ${base}~999`
  const budget = HELP_READ_MAX - header.length - 1 - tail.length - 1
  const out: string[][] = []
  let cur: string[] = []
  let len = 0
  for (const raw of body) {
    for (const line of splitLong(raw, budget)) {
      const add = (cur.length ? 1 : 0) + line.length
      if (cur.length && len + add > budget) { out.push(cur); cur = []; len = 0 }
      len += (cur.length ? 1 : 0) + line.length
      cur.push(line)
    }
  }
  if (cur.length || out.length === 0) out.push(cur)
  return out
}

const TARGET_RE = /^(?:\/help\/)?([^#\s]+)#(.+?)(?:~(\d+))?$/

/** 근거 가드(src/lib/ai/hints/citations.ts)와 같은 풀이 — 퍼센트 인코딩을 풀고 NFC 로. 깨진 인코딩은 원문 그대로 */
function decodeTarget(s: string): string {
  try { return decodeURIComponent(s).normalize('NFC') } catch { return s.normalize('NFC') }
}

export function helpReadText(audience: ManualAudience, target: string, src?: HelpSources): string {
  const m = TARGET_RE.exec(decodeTarget(target.trim()))
  if (!m) return HELP_READ_NONE
  const [, slug, rawSection, pieceNo] = m
  const n = pieceNo === undefined ? 1 : Number(pieceNo)
  const chapters = src?.chapters ?? manualChapters()
  const c = chapters.find((x) => x.slug === slug)
  if (!c || !canSee(audience, c.audience)) return HELP_READ_NONE   // 볼 수 없는 장은 없는 절과 같은 답

  const want = rawSection.trim()
  let idx = c.sections.findIndex((s) => s.id === want)
  if (idx < 0) idx = c.sections.findIndex((s) => s.title === want)
  if (idx < 0) { const slugged = headingSlug(want); idx = c.sections.findIndex((s) => s.id === slugged) }
  if (idx < 0) return HELP_READ_NONE

  const sec = c.sections[idx]
  const base = refOf(c, sec)
  const header = sanitizeMarkers(`[도움말: ${c.title} > ${sec.title}] (/help/${base})`)
  const body = sectionText(c, idx).map(sanitizeMarkers)
  const all = pieces(header, base, body.length ? body : ['(이 절에는 본문이 없습니다)'])
  if (!Number.isInteger(n) || n < 1 || n > all.length) return HELP_READ_NONE
  const out = [header, ...all[n - 1]]
  if (n < all.length) out.push(`(잘림) 다음: help read ${base}~${n + 1}`)
  return out.join('\n')
}
