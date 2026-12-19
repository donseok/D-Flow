/* ── 화면 힌트 원천(순수) — 매뉴얼 장 머리말의 screens 보강(스펙 2026-12-18 §5.1). 본문은 없다(server-only 아님).
   원천은 src/content/manual/NN-slug.md 머리말, 생성물은 hints.generated.json(`npm run manual:build`). ── */
import { NAV_ITEM_IDS, type NavItemId } from '@/lib/nav/ids'
import type { ManualChapter } from './parse'
import sources from '@/content/manual/hints.generated.json'

/** 따라하기 각본(스펙 2026-12-20 §4.3) — 단계가 넘어가는 조건: click 눌림·input 입력·next 사용자가 [다음] */
export type GuideWait = 'click' | 'input' | 'next'
export interface GuideStep {
  say: string
  /** 화면 부품의 data-guide 값 — 같은 표지가 여럿이면 화면에 보이는 첫 번째 */
  target?: string
  /** 표지를 달 수 없는 곳은 단추 글자로 찾는다(target 과 함께 쓰지 않는다) */
  label?: string
  wait: GuideWait
  /** 짚을 곳이 없을 때 그 단계만의 설명 */
  missing?: string
}
export interface ScreenGuide {
  /** 같은 화면 tasks 의 제목과 정확히 같다 */
  task: string
  steps: GuideStep[]
}

/** 각본 한도 — say 글자 수·한 각본의 단계 수·한 화면의 각본 수 */
export const GUIDE_LIMITS = { say: 120, steps: 8, perScreen: 4 } as const
const GUIDE_WAITS: readonly string[] = ['click', 'input', 'next']
const GUIDE_TARGET_RE = /^[a-z0-9]+(\.[a-z0-9-]+)+$/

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
  /** 따라하기 각본(없으면 []) */
  guides: ScreenGuide[]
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
  /** 따라하기 각본(없으면 []) — 말·표지만 있고 매뉴얼 본문은 없다 */
  guides: ScreenGuide[]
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

    validateGuides(s, at, errors)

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

/** 각본 값 검사 — 모양(키·글 여부)은 빌드가 이미 봤다. 여기서는 길이·한도·task 일치·target/label/wait 짝을 본다 */
function validateGuides(s: ScreenHintSource, at: string, errors: string[]): void {
  const guides = s.guides ?? []
  if (guides.length > GUIDE_LIMITS.perScreen) errors.push(`${at}: guides 는 ${GUIDE_LIMITS.perScreen}개까지다(지금 ${guides.length}개)`)
  // 「이 화면 할 일」의 한 줄에 [따라하기] 하나 — 같은 일의 각본이 둘이면 어느 것을 틀지 정할 수 없다
  const dupGuides = [...new Set(guides.map((g) => g.task).filter((t, i, all) => all.indexOf(t) !== i))]
  if (dupGuides.length > 0) errors.push(`${at}: guides 의 task 가 겹친다(${dupGuides.map((t) => `「${t}」`).join(', ')})`)
  guides.forEach((g, gi) => {
    const gat = `${at} guides[${gi}]`
    if (!s.tasks.includes(g.task)) errors.push(`${gat}: task 「${g.task}」 가 같은 화면 tasks 에 없다`)
    if (g.steps.length === 0) errors.push(`${gat}: 단계가 하나도 없다`)
    if (g.steps.length > GUIDE_LIMITS.steps) errors.push(`${gat}: 단계는 ${GUIDE_LIMITS.steps}개까지다(지금 ${g.steps.length}개)`)
    g.steps.forEach((st, si) => {
      const sat = `${gat} steps[${si}]`
      const len = [...st.say].length
      if (isBlank(st.say) || len > GUIDE_LIMITS.say) errors.push(`${sat}: say 는 1~${GUIDE_LIMITS.say}자여야 한다(지금 ${len}자)`)
      if (!GUIDE_WAITS.includes(st.wait)) errors.push(`${sat}: wait 「${st.wait}」 는 click·input·next 중 하나여야 한다`)
      if (st.target !== undefined && st.label !== undefined) errors.push(`${sat}: target 과 label 은 함께 쓰지 않는다`)
      if (st.target !== undefined && !GUIDE_TARGET_RE.test(st.target)) errors.push(`${sat}: target 「${st.target}」 은 소문자·숫자·하이픈을 점으로 이은 꼴(예: wbs.cell.actual)이어야 한다`)
      if (st.label !== undefined && isBlank(st.label)) errors.push(`${sat}: label 이 빈 글자다`)
      if (st.missing !== undefined && isBlank(st.missing)) errors.push(`${sat}: missing 이 빈 글자다`)
      if (st.target === undefined && st.label === undefined && (st.wait === 'click' || st.wait === 'input')) {
        errors.push(`${sat}: target 이나 label 이 없으면 wait 는 next 여야 한다(짚을 곳이 없다)`)
      }
    })
  })
}
