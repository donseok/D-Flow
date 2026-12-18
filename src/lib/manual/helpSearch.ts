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
/** help find 설정 줄(`설정⇥제목⇥위치⇥help read …`)의 위치 이름과 그 설정 화면 — 서버가 위치를 적고, 브라우저(menu_cli)가
 *  지금 범위에서 그 화면을 열 수 없으면(독자 등급은 전역이라 다른 프로젝트·워크스페이스의 관리자일 수 있다) ADMIN_ONLY_SUFFIX 를 붙인다 */
export const SETTING_SCOPES = {
  'project-admin': { label: '프로젝트 설정', screen: 'p.settings' },
  'workspace-admin': { label: '워크스페이스 설정', screen: 'ws.settings' },
} as const satisfies Record<string, { label: string; screen: NavItemId }>
/** help find 설정 줄의 첫 칸 */
export const SETTING_LINE_HEAD = '설정'
/** 사용자가 바꿀 수 없는 설정의 위치 꼬리 */
export const ADMIN_ONLY_SUFFIX = '(관리자가 바꿉니다)'

/** 질문에 흔한 말 — 어느 문서에나 걸리거나 아무 문서에도 안 걸려 순위만 흐린다(dmes HelpTerms 를 옮겨 D-Flow 에 맞춤).
 *  조사·어미가 붙은 꼴(`어디에`·`방법을`·`화면에서`)은 적지 않는다 — tokenizeQuery 가 줄기로도 보고 뺀다 */
export const HELP_STOPWORDS: ReadonlySet<string> = new Set([
  '어떻게', '어떡해', '어떻게해', '어떻게해요', '어떻게하나요', '어디', '어디서', '어디야', '어디있어',
  '방법', '하는법', '하는방법',
  '해', '해요', '해줘', '해주세요', '해야', '해야해', '하려면', '하면', '하나요', '하는', '할', '할까', '할수', '하고', '하기',
  '수', '있어', '있나요', '있는', '있을까', '있어요', '돼', '되나요', '되요', '돼요', '가능', '가능해', '가능한가요',
  '알려줘', '알려주세요', '알고', '싶어', '싶은데', '싶어요',
  '뭐', '뭐야', '뭐예요', '뭔가요', '무엇', '무엇인가요', '무슨', '어느', '어떤', '왜', '언제',
  '화면', '좀', '저', '제', '내', '내가', '그', '이', '것', '거', '게', '때',
  '뭘', '주세요', '합니다', '입니다', '인가요', '그리고', '보기', '다시', '이거', '그거',
])

/** NFC → 소문자 → 글자·숫자·_ 만 */
function normalize(s: string): string {
  return s.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}_]/gu, '')
}

/** `…보고 싶어`·`…보고 싶은데` 의 `보고` 는 '보다'(see)다 — 주간보고·완료 보고의 `보고`(report)로 읽지 않게 뺀다 */
const WANT_RE = /^싶/

/** 낱말 그대로나 조사·어미를 뗀 줄기가 불용어면 뺀다 — 안 그러면 `화면에서` 가 줄기 `화면` 으로 모든 화면 글에 1 로 걸린다.
 *  줄기 쪽은 두 글자 이상 불용어만(`제도`·`수도`·`제로` 가 한 글자 불용어 `제`·`수` 로 빠지지 않게) */
function isStopword(t: string): boolean {
  if (HELP_STOPWORDS.has(t)) return true
  const stem = stemOf(t)
  return stem !== null && [...stem].length >= 2 && HELP_STOPWORDS.has(stem)
}

export function tokenizeQuery(q: string): string[] {
  const words = q.split(/\s+/).map(normalize)
  return words.filter((t, i) => t.length > 0 && !isStopword(t) && !(t === '보고' && WANT_RE.test(words[i + 1] ?? '')))
}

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

/** term 은 정규화된 낱말(tokenizeQuery 결과). 조사·`하다` 어미가 붙은 낱말은 그대로 들어 있으면 1, 아니면 줄기로만 잰다 —
 *  `홈에서` 의 `에서` 처럼 붙은 말의 두 글자 조각이 아무 글에나 걸리지 않게 */
function matchPrepared(term: string, p: Prepared): number {
  const stem = stemOf(term)
  if (!stem) return matchWord(term, p)
  if (p.joined.includes(term)) return 1
  // 줄기가 한 글자면 낱말이 정확히 같을 때 반만 — '팀을' 은 '팀' 이 낱말로 있을 때 0.5('팀장' 에는 걸리지 않게)
  return [...stem].length === 1 ? (p.words.has(stem) ? 0.5 : 0) : matchWord(stem, p)
}

function matchWord(term: string, p: Prepared): number {
  const chars = [...term]
  if (chars.length === 0) return 0
  // 한 글자는 낱말이 정확히 같을 때만 — '팀' 이 '팀장' 에 걸리지 않게
  if (chars.length === 1) return p.words.has(term) ? 1 : 0
  if (p.joined.includes(term)) return 1
  const grams = bigramsOf(term)
  const ratio = grams.filter((g) => p.bigrams.has(g)).length / grams.length
  if (ratio === 0) return 0
  const head = chars[0] + chars[1]
  const headHit = [...p.words].some((w) => w.startsWith(head))
  return headHit || ratio >= 0.5 ? ratio / 2 : 0
}

/** 낱말 끝의 조사·`하다` 어미 — 긴 것부터 하나만 뗀다(어미 먼저). 어미는 줄기가 두 글자 이상일 때만 뗀다(`설정할` → `설정`, `팀할` 은 그대로) */
const PARTICLE_SUFFIXES = ['에서는', '에서', '으로', '에게', '한테', '이랑', '까지', '부터', '처럼', '이나', '랑', '을', '를', '은', '는', '이', '가', '에', '의', '도', '로', '와', '과', '만']
const VERB_SUFFIXES = ['해주세요', '하려면', '하려고', '해주는', '하는데', '해야', '해줘', '해서', '하는', '하고', '하기', '하면', '하게', '할', '한']
/** 질문 낱말은 사용자 입력이라 끝이 없다 — 상한을 넘으면 비운다 */
const STEM_CACHE_MAX = 5000
const stemCache = new Map<string, string | null>()
function stemOf(term: string): string | null {
  let s = stemCache.get(term)
  if (s !== undefined) return s
  if (stemCache.size >= STEM_CACHE_MAX) stemCache.clear()
  s = null
  const len = [...term].length
  for (const v of VERB_SUFFIXES) if (term.endsWith(v) && len - [...v].length >= 2) { s = term.slice(0, term.length - v.length); break }
  if (s === null) {
    for (const x of PARTICLE_SUFFIXES) if (term.endsWith(x) && len - [...x].length >= 1) { s = term.slice(0, term.length - x.length); break }
  }
  stemCache.set(term, s)
  return s
}

/** 0..1 — 포함 1, 아니면 두 글자 조각 겹침 비율 ÷ 2(앞 두 글자가 어느 낱말의 앞과 맞거나 비율 0.5 이상일 때만).
 *  조사·`하다` 어미가 붙은 낱말은 줄기로 잰다(한 글자 줄기는 낱말이 같을 때 0.5) */
export function termMatch(term: string, text: string): number {
  return matchPrepared(normalize(term), prepare(text))
}

const FIELDS = Object.keys(HELP_WEIGHTS) as HelpField[]

/** 문서마다 칸 글을 한 번만 손질한다 — 서버의 문서 배열(buildHelpDocs)은 등급마다 같은 객체라 호출마다 다시 손질하지 않는다 */
const preparedCache = new WeakMap<HelpDoc, Partial<Record<HelpField, Prepared[]>>>()
function preparedDoc(d: HelpDoc): Partial<Record<HelpField, Prepared[]>> {
  let fs = preparedCache.get(d)
  if (!fs) {
    fs = {}
    for (const f of FIELDS) if (d.fields[f]?.length) fs[f] = d.fields[f]!.map(prepare)
    preparedCache.set(d, fs)
  }
  return fs
}

export function findHelp(docs: readonly HelpDoc[], query: string, limit: number = HELP_LIMIT_DEFAULT): HelpCandidate[] {
  if (!(limit > 0)) return []
  const terms = [...new Set(tokenizeQuery(query))]
  if (terms.length === 0 || docs.length === 0) return []

  const prepared = docs.map(preparedDoc)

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
    out.push({ doc, score, ...bestSection(doc, terms, damp, prepared[di].heading) })
  })
  return out.sort((a, b) => b.score - a.score).slice(0, limit)
}

/** 절 문서는 자기 자신, 화면 문서는 가장 잘 맞은 절 제목 — 문턱(HELP_SECTION_MIN)은 낱말 일치 합에 걸고, 고르기는 흔한 낱말을 덜 친 합으로
 *  (`작업` 처럼 어느 절에나 있는 낱말이 `엑셀` 처럼 드문 낱말을 이기지 않게. 같으면 앞의 것). 맞은 절이 없으면 doc.ref */
function bestSection(doc: HelpDoc, terms: string[], damp: number[], headings: Prepared[] | undefined): { bestRef?: string; bestHeading?: string } {
  if (doc.kind === 'section') return { bestRef: doc.ref, bestHeading: doc.title }
  let bestI = -1
  let bestSum = 0
  headings?.forEach((p, i) => {
    const hits = terms.map((t) => matchPrepared(t, p))
    if (hits.reduce((s, v) => s + v, 0) < HELP_SECTION_MIN) return
    const weighted = hits.reduce((s, v, ti) => s + v * damp[ti], 0)
    if (weighted > bestSum) { bestSum = weighted; bestI = i }
  })
  if (bestI < 0) return doc.ref ? { bestRef: doc.ref } : {}
  const ref = doc.headingRefs?.[bestI] ?? doc.ref
  return { ...(ref ? { bestRef: ref } : {}), bestHeading: doc.fields.heading![bestI] }
}
