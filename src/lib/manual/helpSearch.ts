/* ── 도움말 가중치 검색(순수) — AI 도우미 `help find` 의 후보 고르기(스펙 2026-12-18 §5.6, dmes HelpFinder 를 옮김).
   문서 만들기(장·힌트·설정 → HelpDoc[])는 호출자가 한다. 여기는 주어진 문서에 점수만 매긴다. ── */
import type { NavItemId } from '@/lib/nav/ids'

type HelpField = 'name' | 'keywords' | 'terms' | 'desc' | 'heading' | 'body'

/** 검색 단위 하나 */
export interface HelpDoc {
  kind: 'screen' | 'section' | 'setting'
  /** screen: NavItemId, section: `${slug}#${sectionId}`, setting: HelpTopicId */
  key: string
  /** 화면 이름 / 절 제목 / 설정 주제 제목 */
  title: string
  fields: Partial<Record<HelpField, string[]>>
  /** fields.heading 과 같은 길이·순서 — headingRefs[i] 는 heading[i] 절의 `${slug}#${sectionId}` */
  headingRefs?: string[]
  screenId?: NavItemId
  /** 읽을 수 있는 절 `${slug}#${sectionId}` */
  ref?: string
  chapterTitle?: string
  scopeLabel?: string
}

export interface HelpCandidate { doc: HelpDoc; score: number; bestRef?: string; bestHeading?: string }

/** 칸별 가중치 시작값(스펙 §5.6 규칙 3) — §6 검색 시험으로 맞춘다 */
export const HELP_WEIGHTS = { name: 5, keywords: 4, terms: 3, desc: 2, heading: 1.5, body: 0.5 } as const

/** 이보다 낮은 원점수(감쇠 전 합)는 버린다 — 감쇠는 순위에만 쓴다(dmes HelpFinder.MIN_SCORE) */
export const HELP_SCORE_MIN = 0.3
/** 화면 문서에 절을 붙이려면 그 절 제목의 낱말 일치 합이 이 이상이어야 한다(dmes HelpFinder.MIN_HIT) */
export const HELP_SECTION_MIN = 0.25
export const HELP_LIMIT_DEFAULT = 5
/** help find 글의 상한 — 서버가 줄 단위로 지키고, 브라우저(menu_cli)가 화면 이름을 셸 라벨로 바꾼 뒤 다시 지킨다 */
export const HELP_FIND_MAX = 1200
/** help find 가 아무것도 못 찾았을 때의 답 — 서버(helpServer)와 브라우저(menu_cli 의 화면 거르기)가 같은 글을 쓴다 */
export const HELP_FIND_NONE = '볼 수 있는 매뉴얼에서 찾지 못했습니다. 다른 말로 한 번 더 찾아 보세요.'

/** 질문에 흔한 말 — 어느 문서에나 걸리거나 아무 문서에도 안 걸려 순위만 흐린다(dmes HelpTerms 를 옮겨 D-Flow 에 맞춤) */
export const HELP_STOPWORDS: ReadonlySet<string> = new Set([
  '어떻게', '어떡해', '어떻게해', '어떻게해요', '어떻게하나요', '어디', '어디서', '어디에', '어디에서', '어디로', '어디야', '어디있어',
  '방법', '방법은', '방법이', '하는법', '하는방법',
  '해', '해요', '해줘', '해주세요', '해야', '해야해', '하려면', '하면', '하나요', '하는', '할', '할까', '할수', '하고', '하기',
  '수', '있어', '있나요', '있는', '있을까', '있어요', '돼', '되나요', '되요', '돼요', '가능', '가능해', '가능한가요',
  '알려줘', '알려주세요', '알고', '싶어', '싶은데', '싶어요',
  '뭐', '뭐야', '뭐예요', '뭔가요', '무엇', '무엇인가요', '무슨', '어느', '어떤', '왜', '언제',
  '화면', '메뉴', '페이지', '기능', '좀', '저', '제', '내', '내가', '그', '이', '것', '거', '게', '때',
])

/** NFC → 소문자 → 글자·숫자·_ 만 */
function normalize(s: string): string {
  return s.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}_]/gu, '')
}

export function tokenizeQuery(q: string): string[] {
  return q.split(/\s+/).map(normalize).filter((t) => t.length > 0 && !HELP_STOPWORDS.has(t))
}

/** 한 글자 낱말 뒤에 붙는 조사 — `팀을` 은 `팀` 이 낱말로 있으면 반쯤 맞은 것 */
const PARTICLES = new Set(['을', '를', '은', '는', '이', '가', '에', '의', '도', '로'])

/** 대상 글 하나를 한 번만 손질해 둔다(문서 수 × 낱말 수만큼 다시 정규화하지 않게) */
interface Prepared { joined: string; words: ReadonlySet<string>; bigrams: ReadonlySet<string> }

function bigramsOf(s: string): string[] {
  const cs = [...s]
  const out: string[] = []
  for (let i = 0; i + 1 < cs.length; i++) out.push(cs[i] + cs[i + 1])
  return out
}

function prepare(text: string): Prepared {
  const words = text.normalize('NFC').toLowerCase().split(/[^\p{L}\p{N}_]+/u).filter(Boolean)
  const bigrams = new Set<string>()
  for (const w of words) for (const b of bigramsOf(w)) bigrams.add(b)
  return { joined: words.join(''), words: new Set(words), bigrams }
}

/** term 은 정규화된 낱말(tokenizeQuery 결과) */
function matchPrepared(term: string, p: Prepared): number {
  const chars = [...term]
  if (chars.length === 0) return 0
  // 한 글자는 낱말이 정확히 같을 때만 — '팀' 이 '팀장' 에 걸리지 않게
  if (chars.length === 1) return p.words.has(term) ? 1 : 0
  if (p.joined.includes(term)) return 1
  if (chars.length === 2 && PARTICLES.has(chars[1])) return p.words.has(chars[0]) ? 0.5 : 0
  const grams = bigramsOf(term)
  const ratio = grams.filter((g) => p.bigrams.has(g)).length / grams.length
  if (ratio === 0) return 0
  const head = chars[0] + chars[1]
  const headHit = [...p.words].some((w) => w.startsWith(head))
  return headHit || ratio >= 0.5 ? ratio / 2 : 0
}

/** 0..1 — 포함 1, 아니면 두 글자 조각 겹침 비율 ÷ 2(앞 두 글자가 어느 낱말의 앞과 맞거나 비율 0.5 이상일 때만) */
export function termMatch(term: string, text: string): number {
  return matchPrepared(normalize(term), prepare(text))
}

const FIELDS = Object.keys(HELP_WEIGHTS) as HelpField[]

export function findHelp(docs: readonly HelpDoc[], query: string, limit: number = HELP_LIMIT_DEFAULT): HelpCandidate[] {
  if (!(limit > 0)) return []
  const terms = [...new Set(tokenizeQuery(query))]
  if (terms.length === 0 || docs.length === 0) return []

  const prepared = docs.map((d) => {
    const fs: Partial<Record<HelpField, Prepared[]>> = {}
    for (const f of FIELDS) if (d.fields[f]?.length) fs[f] = d.fields[f]!.map(prepare)
    return fs
  })

  // raw[d][t] = Σ칸 max(termMatch)·가중치 — 감쇠 전
  const raw = prepared.map((fs) => terms.map((t) => {
    let sum = 0
    for (const f of FIELDS) {
      const ps = fs[f]
      if (!ps) continue
      let best = 0
      for (const p of ps) { best = Math.max(best, matchPrepared(t, p)); if (best === 1) break }
      sum += best * HELP_WEIGHTS[f]
    }
    return sum
  }))
  // 여러 문서에 걸리는 낱말은 덜 친다 — 1/(1+ln(그 낱말이 맞은 문서 수))
  const damp = terms.map((_, ti) => {
    const df = Math.max(1, raw.filter((r) => r[ti] > 0).length)
    return 1 / (1 + Math.log(df))
  })

  const out: HelpCandidate[] = []
  docs.forEach((doc, di) => {
    // 흔한 낱말 하나만 맞아도 원점수가 문턱을 넘으면 남긴다 — 감쇠는 순위에만
    if (raw[di].reduce((s, v) => s + v, 0) < HELP_SCORE_MIN) return
    const score = raw[di].reduce((s, v, ti) => s + v * damp[ti], 0)
    out.push({ doc, score, ...bestSection(doc, terms, prepared[di].heading) })
  })
  return out.sort((a, b) => b.score - a.score).slice(0, limit)
}

/** 절 문서는 자기 자신, 화면 문서는 낱말 일치 합이 가장 큰 절 제목(HELP_SECTION_MIN 이상, 같으면 앞의 것). 맞은 절이 없으면 doc.ref */
function bestSection(doc: HelpDoc, terms: string[], headings: Prepared[] | undefined): { bestRef?: string; bestHeading?: string } {
  if (doc.kind === 'section') return { bestRef: doc.ref, bestHeading: doc.title }
  let bestI = -1
  let bestSum = 0
  headings?.forEach((p, i) => {
    const sum = terms.reduce((s, t) => s + matchPrepared(t, p), 0)
    if (sum >= HELP_SECTION_MIN && sum > bestSum) { bestSum = sum; bestI = i }
  })
  if (bestI < 0) return doc.ref ? { bestRef: doc.ref } : {}
  const ref = doc.headingRefs?.[bestI] ?? doc.ref
  return { ...(ref ? { bestRef: ref } : {}), bestHeading: doc.fields.heading![bestI] }
}
