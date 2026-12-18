/* ── 화면 힌트 원천(순수) — 매뉴얼 장 머리말의 screens 보강(스펙 2026-12-18 §5.1). 본문은 없다(server-only 아님).
   원천은 src/content/manual/NN-slug.md 머리말, 생성물은 hints.generated.json(`npm run manual:build`). ── */
import { NAV_ITEM_IDS, type NavItemId } from '@/lib/nav/ids'
import type { ManualChapter } from './parse'
import sources from '@/content/manual/hints.generated.json'

/** 생성 JSON 한 항목 = 머리말 screens 한 항목 + chapter */
export interface ScreenHintSource {
  id: NavItemId
  /** 장 slug(예: 'wbs') */
  chapter: string
  desc: string
  keywords: string[]
  notFor: { task: string; screen: NavItemId }[]
  next: NavItemId[]
  /** 그 장의 절 제목 */
  tasks: string[]
  terms: Record<string, string>
  tests: { q: string; section: string }[]
}

/** 브라우저로 가는 화면 힌트 — 매뉴얼 본문은 없다(제목·설명·낱말만) */
export interface ScreenHint {
  id: NavItemId
  chapter: string
  desc: string
  keywords: string[]
  notFor: { task: string; screen: NavItemId }[]
  next: NavItemId[]
  /** ref = `${slug}#${sectionId}` */
  tasks: { title: string; ref: string }[]
  /** 그 장의 ## 제목만 */
  sections: { title: string; ref: string }[]
  terms: Record<string, string>
  /** 프로젝트 밖에서 내려줄 때 p.* 에 붙는다 — 프로젝트를 고른 뒤에야 열 수 있다 */
  projectOnly?: true
}

/** 모양은 renderHints 가, 값(내비 id·절 제목·글자 수)은 validateHints 가 시험(tests/manual/hints.test.ts)에서 확인한다.
 *  unknown 을 거치는 까닭: 화면마다 terms 의 낱말이 달라 TS 가 JSON 을 서로 겹치지 않는 객체 합집합으로 추론한다 */
export const SCREEN_HINT_SOURCES: readonly ScreenHintSource[] = sources as unknown as readonly ScreenHintSource[]

export const HINT_DESC_MAX = 60
/** 화면마다 권장하는 시험 질문 수(이보다 적으면 경고) */
export const HINT_TESTS_MIN = 2

const NAV_IDS: ReadonlySet<string> = new Set(NAV_ITEM_IDS)

const isBlank = (x: string) => x.trim().length === 0

/** 보강을 장과 내비 id 에 맞대어 본다 — 오류는 생성물을 쓰면 안 되는 것, 경고는 검색 품질만 떨어지는 것 */
export function validateHints(
  chapters: readonly ManualChapter[],
  sources: readonly ScreenHintSource[],
): { errors: string[]; warnings: string[] } {
  const errors: string[] = []
  const warnings: string[] = []
  const bySlug = new Map(chapters.map((c) => [c.slug, c]))
  const seen = new Map<string, string>()   // id → 처음 정의한 장

  for (const s of sources) {
    const at = `${s.id}(${s.chapter})`
    if (!NAV_IDS.has(s.id)) errors.push(`${at}: id 가 내비 id(NAV_ITEM_IDS)에 없다`)
    const first = seen.get(s.id)
    if (first !== undefined) errors.push(`${at}: 같은 화면을 두 번 정의했다(먼저 ${first} 장)`)
    else seen.set(s.id, s.chapter)

    const len = [...s.desc].length
    if (len === 0 || len > HINT_DESC_MAX) errors.push(`${at}: desc 는 1~${HINT_DESC_MAX}자여야 한다(지금 ${len}자)`)
    for (const n of s.notFor) if (!NAV_IDS.has(n.screen)) errors.push(`${at}: notFor 의 화면 ${n.screen} 이 내비 id 에 없다`)
    for (const n of s.next) if (!NAV_IDS.has(n)) errors.push(`${at}: next 의 화면 ${n} 이 내비 id 에 없다`)

    const chapter = bySlug.get(s.chapter)
    if (!chapter) {
      errors.push(`${at}: 장 ${s.chapter} 가 없다`)
    } else {
      const titles = new Set(chapter.sections.map((x) => x.title))
      // 빈 값은 아래 경고 하나로만 알린다(절 제목 오류와 겹쳐 세지 않게)
      for (const t of s.tasks) if (!isBlank(t) && !titles.has(t)) errors.push(`${at}: tasks 의 「${t}」 가 이 장의 절 제목에 없다`)
      for (const t of s.tests) if (!titles.has(t.section)) errors.push(`${at}: tests 의 절 「${t.section}」 가 이 장의 절 제목에 없다`)
    }

    if (s.keywords.length === 0) warnings.push(`${at}: keywords 가 비었다`)
    if (s.keywords.some(isBlank)) warnings.push(`${at}: keywords 에 빈 글자가 있다`)
    for (const [term, meaning] of Object.entries(s.terms)) {
      if (isBlank(term)) warnings.push(`${at}: terms 에 빈 낱말이 있다`)
      else if (isBlank(meaning)) warnings.push(`${at}: terms 의 「${term}」 뜻이 빈 글자다`)
    }
    if (s.notFor.some((n) => isBlank(n.task))) warnings.push(`${at}: notFor 의 task 에 빈 글자가 있다`)
    if (s.tasks.some(isBlank)) warnings.push(`${at}: tasks 에 빈 글자가 있다`)
    const dupTasks = [...new Set(s.tasks.filter((t, i) => s.tasks.indexOf(t) !== i))]
    if (dupTasks.length > 0) warnings.push(`${at}: tasks 가 겹친다(${dupTasks.map((t) => `「${t}」`).join(', ')})`)
    if (s.tests.length < HINT_TESTS_MIN) warnings.push(`${at}: tests 가 ${s.tests.length}개다(${HINT_TESTS_MIN}개 이상 권장)`)
  }
  return { errors, warnings }
}
