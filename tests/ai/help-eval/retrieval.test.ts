/* ── 도움말 검색 시험(상시, AI 호출 없음) — 스펙 2026-12-18 §6 「검색 시험」.
   같은 문항으로 옛 검색(`?help=` 의 searchManual, 상위 3)과 새 검색(help find 의 findHelp, 상위 5 중 앞 3)을 돌려 지표를 남기고 기준을 단언한다.
   문항(questions.json)은 매뉴얼을 보지 않은 출제자가 메뉴 이름·화면 코드만 보고 만들었다 — 기준에 못 미치면 문항이 아니라
   검색 상수(HELP_WEIGHTS·HELP_SCORE_MIN·HELP_STOPWORDS 등)와 장 머리말의 keywords 를 고친다(README). ── */
import { beforeAll, describe, it, expect, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { manualChapters, visibleChapters, canSee } from '@/lib/manual/chapters'
import { buildHelpDocs } from '@/lib/manual/helpServer'
import { findHelp, HELP_LIMIT_DEFAULT, type HelpCandidate } from '@/lib/manual/helpSearch'
import { normalizeQuery, searchManual } from '@/lib/manual/search'
import { SCREEN_HINT_SOURCES } from '@/lib/manual/hints'
import { HELP_TOPICS, type HelpTopicId } from '@/lib/settings/helpTopics'
import { NAV_ITEM_IDS, type NavItemId } from '@/lib/nav/ids'
import type { ManualAudience } from '@/lib/manual/parse'
import questionsJson from './questions.json'

interface EvalQuestion {
  id: string
  kind: 'find' | 'howto' | 'none'
  q: string
  audience: ManualAudience
  expect: { screen?: NavItemId; refs?: string[] }
}
const QUESTIONS = questionsJson as EvalQuestion[]

/** 통과 기준(스펙 §6 시작값) */
const FIND_TOP3_MIN = 22
const HOWTO_TOP3_MIN = 12
/** 장 머리말 tests 질문 — 조정 전(Task 4 끝) 99/104 를 바닥으로 */
const FRONT_TESTS_MIN_RATE = 0.95
const OLD_LIMIT = 3   // 옛 help find(?help=)가 돌려주던 수
const TOP = 3

/* ── 후보 → 화면·절 ── */

/** 새 검색 후보가 가리키는 화면 — 화면 후보는 그 화면, 설정 주제는 그 설정이 있는 화면(help find 줄에 위치가 적힌다), 절 후보는 없음 */
function screenOfCandidate(c: HelpCandidate): NavItemId | null {
  if (c.doc.kind === 'screen') return c.doc.screenId ?? null
  if (c.doc.kind === 'setting') return HELP_TOPICS[c.doc.key as HelpTopicId]?.manual.chapter === 'workspace-admin' ? 'ws.settings' : 'p.settings'
  return null
}
/** 새 검색 후보가 읽게 하는 절 — 절 후보는 그 절, 화면 후보는 가장 잘 맞은 절, 설정 주제는 그 절(볼 수 있을 때만 있음) */
function refsOfCandidate(c: HelpCandidate): string[] {
  const ref = c.doc.kind === 'screen' ? c.bestRef : c.doc.ref
  return ref ? [ref] : []
}

const chapterOfScreen = new Map(SCREEN_HINT_SOURCES.map((h) => [h.id, h.chapter]))

function runNew(q: EvalQuestion): HelpCandidate[] {
  return findHelp(buildHelpDocs(q.audience), normalizeQuery(q.q), HELP_LIMIT_DEFAULT)
}
function runOld(q: EvalQuestion) {
  return searchManual(visibleChapters(q.audience), normalizeQuery(q.q), OLD_LIMIT)
}

/* ── 지표 ── */

interface Metrics {
  findTop1: number
  findTop3: number
  howtoTop3: number
  /** 답이 없어야 할 문항에서 결과가 0건(= 모든 후보의 원점수가 HELP_SCORE_MIN 미만 / 옛 검색은 낱말이 다 든 절 없음) */
  noneRejected: number
  /** 답이 있는 문항(find+howto)에서 결과가 0건 — 오탐을 피한 것인지 아무것도 못 찾는 것인지 가르는 데 쓴다 */
  answerableRejected: number
}

function measure(): { newer: Metrics; older: Metrics; misses: string[] } {
  const newer: Metrics = { findTop1: 0, findTop3: 0, howtoTop3: 0, noneRejected: 0, answerableRejected: 0 }
  const older: Metrics = { ...newer }
  const misses: string[] = []
  for (const q of QUESTIONS) {
    const n = runNew(q)
    const o = runOld(q)
    if (q.kind !== 'none') {
      if (n.length === 0) newer.answerableRejected++
      if (o.length === 0) older.answerableRejected++
    }
    if (q.kind === 'find') {
      const rank = n.findIndex((c) => screenOfCandidate(c) === q.expect.screen)
      if (rank === 0) newer.findTop1++
      if (rank >= 0 && rank < TOP) newer.findTop3++
      else misses.push(`${q.id} find ${q.expect.screen} ← ${n.slice(0, TOP).map((c) => c.doc.key).join(' | ') || '(없음)'}`)
      // 옛 검색은 절만 돌려준다 — 그 절의 장이 기대 화면을 정의한 장이면 맞은 것으로 친다(옛 검색에 후한 기준)
      const chapter = chapterOfScreen.get(q.expect.screen!)
      if (o[0]?.slug === chapter) older.findTop1++
      if (o.slice(0, TOP).some((h) => h.slug === chapter)) older.findTop3++
    } else if (q.kind === 'howto') {
      const want = new Set(q.expect.refs)
      if (n.slice(0, TOP).some((c) => refsOfCandidate(c).some((r) => want.has(r)))) newer.howtoTop3++
      else misses.push(`${q.id} howto ← ${n.slice(0, TOP).map((c) => `${c.doc.key}${c.bestRef && c.doc.kind === 'screen' ? `(${c.bestRef})` : ''}`).join(' | ') || '(없음)'}`)
      if (o.slice(0, TOP).some((h) => want.has(`${h.slug}#${h.sectionId}`))) older.howtoTop3++
    } else {
      if (n.length === 0) newer.noneRejected++
      else misses.push(`${q.id} none ← ${n[0].doc.key}`)
      if (o.length === 0) older.noneRejected++
    }
  }
  return { newer, older, misses }
}

/** 장 머리말 tests(화면마다 2~6개) — 새 검색 상위 5 안에 그 화면이나 정답 절이 있으면 맞음. 옛 검색은 상위 3 안의 정답 절 */
function measureFrontTests(): { total: number; newer: number; older: number; misses: string[] } {
  const bySlug = new Map(manualChapters().map((c) => [c.slug, c]))
  let total = 0, newer = 0, older = 0
  const misses: string[] = []
  for (const h of SCREEN_HINT_SOURCES) {
    const c = bySlug.get(h.chapter)!
    for (const t of h.tests) {
      total++
      const s = c.sections.find((x) => x.title === t.section)
      const ref = s ? `${c.slug}#${s.id}` : null
      const n = findHelp(buildHelpDocs('platformAdmin'), normalizeQuery(t.q), HELP_LIMIT_DEFAULT)
      if (n.some((x) => screenOfCandidate(x) === h.id || (ref !== null && refsOfCandidate(x).includes(ref)))) newer++
      else misses.push(`${h.id} 「${t.q}」 ← ${n.map((x) => x.doc.key).join(' | ') || '(없음)'}`)
      const o = searchManual(manualChapters(), normalizeQuery(t.q), OLD_LIMIT)
      if (o.some((x) => `${x.slug}#${x.sectionId}` === ref)) older++
    }
  }
  return { total, newer, older, misses }
}

/* ── 문항 파일 ── */

describe('help-eval 문항 파일', () => {
  it('화면 찾기 25 · 사용법 15 · 답 없음 10, id 는 겹치지 않는다', () => {
    const count = (k: EvalQuestion['kind']) => QUESTIONS.filter((q) => q.kind === k).length
    expect([count('find'), count('howto'), count('none')]).toEqual([25, 15, 10])
    expect(new Set(QUESTIONS.map((q) => q.id)).size).toBe(QUESTIONS.length)
  })

  it('기대 화면은 내비 id, 사용법 문항의 refs 는 있는 절이고 그 독자가 볼 수 있는 절이 하나 이상이다', () => {
    const navIds = new Set<string>(NAV_ITEM_IDS)
    const bySlug = new Map(manualChapters().map((c) => [c.slug, c]))
    for (const q of QUESTIONS) {
      if (q.expect.screen) expect(navIds.has(q.expect.screen), q.id).toBe(true)
      if (q.kind === 'find') expect(q.expect.screen, q.id).toBeTruthy()
      if (q.kind !== 'howto') continue
      expect(q.expect.refs?.length, q.id).toBeGreaterThan(0)
      let visible = 0
      for (const ref of q.expect.refs!) {
        const [slug, id] = ref.split('#')
        const c = bySlug.get(slug)
        expect(c?.sections.some((s) => s.id === id), `${q.id} ${ref}`).toBe(true)
        if (c && canSee(q.audience, c.audience)) visible++
      }
      expect(visible, q.id).toBeGreaterThan(0)
    }
  })

  it('장 머리말의 시험 질문과 같은 문항이 없다(머리말 tests 는 따로 잰다)', () => {
    const norm = (s: string) => s.replace(/[\s?.!]/g, '')
    const front = new Set(SCREEN_HINT_SOURCES.flatMap((h) => h.tests.map((t) => norm(t.q))))
    for (const q of QUESTIONS) expect(front.has(norm(q.q)), q.id).toBe(false)
  })
})

/* ── 지표와 기준 ── */

describe('help-eval 검색 시험 — 옛 검색(searchManual) 대 새 검색(findHelp)', () => {
  const find = QUESTIONS.filter((q) => q.kind === 'find').length
  const howto = QUESTIONS.filter((q) => q.kind === 'howto').length
  const none = QUESTIONS.filter((q) => q.kind === 'none').length
  const answerable = find + howto
  /** 구분력 = 답 없음 문항을 0건으로 돌려준 비율 − 답 있는 문항을 0건으로 돌려준 비율 */
  const discrimination = (m: Metrics) => m.noneRejected / none - m.answerableRejected / answerable
  let newer: Metrics, older: Metrics, misses: string[], front: ReturnType<typeof measureFrontTests>

  beforeAll(() => {
    ;({ newer, older, misses } = measure())
    front = measureFrontTests()
  })

  // 표·빗나감은 HELP_EVAL_VERBOSE=1 일 때만 찍는다 — 평소 npm run test 출력을 조용히 둔다(README)
  it.runIf(process.env.HELP_EVAL_VERBOSE)('지표 표와 빗나간 문항을 찍는다', () => {
    console.table({
      '화면 찾기 top-1': { 옛: `${older.findTop1}/${find}`, 새: `${newer.findTop1}/${find}` },
      '화면 찾기 top-3': { 옛: `${older.findTop3}/${find}`, 새: `${newer.findTop3}/${find}` },
      '사용법 절 top-3': { 옛: `${older.howtoTop3}/${howto}`, 새: `${newer.howtoTop3}/${howto}` },
      '답 없음 0건': { 옛: `${older.noneRejected}/${none}`, 새: `${newer.noneRejected}/${none}` },
      '답 있음 0건': { 옛: `${older.answerableRejected}/${answerable}`, 새: `${newer.answerableRejected}/${answerable}` },
      '구분력': { 옛: discrimination(older).toFixed(2), 새: discrimination(newer).toFixed(2) },
      '머리말 tests': { 옛: `${front.older}/${front.total} (top-3 절)`, 새: `${front.newer}/${front.total} (top-5)` },
    })
    console.log(['[help-eval 빗나감]', ...misses, ...front.misses].join('\n'))
  })

  it(`새 검색: 화면 찾기 top-3 ≥ ${FIND_TOP3_MIN}/25`, () => {
    expect(newer.findTop3).toBeGreaterThanOrEqual(FIND_TOP3_MIN)
  })
  it(`새 검색: 사용법 절 top-3 ≥ ${HOWTO_TOP3_MIN}/15`, () => {
    expect(newer.howtoTop3).toBeGreaterThanOrEqual(HOWTO_TOP3_MIN)
  })
  it('새 검색이 옛 검색보다 화면 찾기 top-1·top-3, 사용법 top-3 에서 낮지 않다', () => {
    expect(newer.findTop1).toBeGreaterThanOrEqual(older.findTop1)
    expect(newer.findTop3).toBeGreaterThanOrEqual(older.findTop3)
    expect(newer.howtoTop3).toBeGreaterThanOrEqual(older.howtoTop3)
  })
  it('답 없음: 새 검색의 구분력이 옛 검색보다 낮지 않다', () => {
    // 옛 검색은 낱말이 모두 든 절만 돌려줘 자연어 질문에는 거의 늘 0건이다 — 답 없음 0건 비율만 견주면
    // 아무것도 못 찾는 검색이 이긴다. 그래서 답 있는 문항의 0건 비율을 뺀 값으로 견준다(보고서 참고)
    expect(discrimination(newer)).toBeGreaterThanOrEqual(discrimination(older))
  })
  it(`장 머리말 tests: 새 검색 상위 5 적중 ≥ ${FRONT_TESTS_MIN_RATE * 100}%`, () => {
    expect(front.newer / front.total).toBeGreaterThanOrEqual(FRONT_TESTS_MIN_RATE)
  })
})
