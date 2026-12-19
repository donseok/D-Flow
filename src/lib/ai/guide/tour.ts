/* ── 따라하기(짚어 주기) 상태 기계와 짚을 곳 찾기 — 순수(스펙 2026-12-20 §4.5).
   화면 쪽(이벤트·타이머·그리기)은 src/components/chat/GuideTour.tsx 가 맡는다. ── */
import type { GuideStep, ScreenGuide } from '@/lib/manual/hints'

/** 짚을 곳을 이 시간 안에 못 찾으면 「찾지 못함」 말풍선 */
export const GUIDE_FIND_TIMEOUT_MS = 3000

/** locating 찾는 중 · showing 짚는 중 · missing 못 찾음 · 나머지 셋은 끝(이벤트를 받지 않는다) */
export type TourStatus = 'locating' | 'showing' | 'missing' | 'done' | 'stopped' | 'screenChanged'
export interface TourState { guide: ScreenGuide; index: number; status: TourStatus }
/** lost — 짚던 요소가 누름 없이 사라짐(다시 그려짐·접힘): 다시 찾는다 */
export type TourEvent =
  | { type: 'found' }
  | { type: 'notFound' }
  | { type: 'advance' }
  | { type: 'lost' }
  | { type: 'stop' }
  | { type: 'screenChanged' }

/** 짚을 곳(표지·단추 글자)이 있는 단계인가 */
export function stepHasTarget(step: GuideStep): boolean {
  return !!(step.target || step.label)
}

/** 단계에 들어설 때의 상태 — 짚을 곳 없는 단계는 찾을 것이 없으니 바로 보인다 */
const enter = (step: GuideStep): TourStatus => (stepHasTarget(step) ? 'locating' : 'showing')

export function startTour(guide: ScreenGuide): TourState {
  return { guide, index: 0, status: guide.steps[0] ? enter(guide.steps[0]) : 'done' }
}

export function isTourOver(status: TourStatus): boolean {
  return status === 'done' || status === 'stopped' || status === 'screenChanged'
}

export function tourReducer(s: TourState, e: TourEvent): TourState {
  if (isTourOver(s.status)) return s
  switch (e.type) {
    case 'stop': return { ...s, status: 'stopped' }
    case 'screenChanged': return { ...s, status: 'screenChanged' }
    case 'found': return s.status === 'showing' ? s : { ...s, status: 'showing' }
    case 'notFound': return s.status === 'locating' ? { ...s, status: 'missing' } : s
    case 'lost': return s.status === 'showing' && stepHasTarget(s.guide.steps[s.index]) ? { ...s, status: 'locating' } : s
    case 'advance': {
      // 사용자가 실제로 해낸 것은 짚던 단계뿐이다 — 찾는 중·못 찾음에서는 넘기지 않는다
      if (s.status !== 'showing') return s
      const next = s.index + 1
      if (next >= s.guide.steps.length) return { ...s, status: 'done' }
      return { ...s, index: next, status: enter(s.guide.steps[next]) }
    }
  }
}

/** 따라하기 말풍선 층 — 그 안의 요소는 짚지도, 화면 조작으로 치지도 않는다 */
export const GUIDE_TOUR_ATTR = 'data-guide-tour'

/** 화면에 보이는가 — 넓이·높이가 있는 상자가 하나라도 있고(display:none·떼어짐·접힌 줄의 0 높이가 아님) aria-hidden 조상이 없다 */
export function isGuideVisible(el: HTMLElement): boolean {
  return Array.from(el.getClientRects()).some((r) => r.width > 0 && r.height > 0) && !el.closest('[aria-hidden="true"]')
}

/** 단계의 짚을 곳 후보에 드는가 — 표지가 같거나, label 단계면 단추 글자가 같다 */
export function matchesGuideStep(el: Element, step: GuideStep): boolean {
  if (el.closest(`[${GUIDE_TOUR_ATTR}]`)) return false
  if (step.target) return el.getAttribute('data-guide') === step.target
  if (step.label) return el.matches('button,a,[role=button]') && (el.textContent ?? '').trim() === step.label.trim()
  return false
}

/** 화면에 보이는 첫 짚을 곳 — 없으면 null. 표지 값은 속성 선택자에 끼우지 않고 비교한다(따옴표·역슬래시 걱정 없음) */
export function findGuideTarget(root: ParentNode, step: GuideStep): HTMLElement | null {
  const selector = step.target ? '[data-guide]' : step.label ? 'button,a,[role=button]' : null
  if (!selector) return null
  for (const el of root.querySelectorAll<HTMLElement>(selector)) {
    if (matchesGuideStep(el, step) && isGuideVisible(el)) return el
  }
  return null
}

/** 사용자가 누르거나 입력한 곳이 이 단계의 짚을 곳 안인가 — 맞으면 그 짚을 곳 요소.
 *  같은 표지가 여러 줄·칸에 되풀이되므로 짚은 요소만이 아니라 같은 표지의 어느 요소든 인정한다 */
export function guideTargetOf(node: EventTarget | null, step: GuideStep, shown: HTMLElement | null): HTMLElement | null {
  const el = node instanceof Element ? node : node instanceof Node ? node.parentElement : null
  if (!el || el.closest(`[${GUIDE_TOUR_ATTR}]`)) return null
  if (step.target) {
    for (let cur: Element | null = el; cur; cur = cur.parentElement) {
      if (cur.getAttribute('data-guide') === step.target && cur instanceof HTMLElement) return cur
    }
  }
  if (shown && shown.contains(el)) return shown
  return null
}

/** 다시 찾을 때 먼저 볼 요소(사용자가 방금 다룬 칸) — 아직 붙어 있고 보이고 이 단계에 맞을 때만 */
export function preferredGuideTarget(el: HTMLElement | null, step: GuideStep): HTMLElement | null {
  return el && el.isConnected && matchesGuideStep(el, step) && isGuideVisible(el) ? el : null
}
