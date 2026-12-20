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

/** 그려져 있는가 — 넓이·높이가 있는 상자가 하나라도 있고(display:none·떼어짐·접힌 줄의 0 높이가 아님) aria-hidden 조상이 없다.
 *  화면 안인지·덮였는지는 보지 않는다 — 짚던 요소를 사용자가 굴려 화면 밖으로 보냈을 때 놓친 것으로 치지 않으려고(GuideTour 의 사라짐 확인).
 *  새로 짚을 곳을 고를 때는 isGuideOnScreen 을 쓴다 */
export function isGuideVisible(el: HTMLElement): boolean {
  return Array.from(el.getClientRects()).some((r) => r.width > 0 && r.height > 0) && !el.closest('[aria-hidden="true"]')
}

/** 화면에 실제로 드러나 있는가 — 그려져 있고(isGuideVisible), 상자가 화면(뷰포트)과 겹치고, 겹친 부분의 가운데를 누르면 이 요소(또는 그 안)가 맞는다.
 *  가로로 굴러가는 표의 칸이 화면 왼쪽 밖이거나 sticky 동결 열 아래에 깔렸으면(WBS 실적% 칸 — 2026-12-20 브라우저 점검), 다른 층에 덮였으면,
 *  굴러가는 상자 밖으로 잘렸으면 false. 따라하기 층(말풍선)은 건너뛰고 그 아래를 본다(덮개·강조 테두리는 pointer-events-none 이라 애초에 맞지 않는다).
 *  맞혀 볼 수 없는 환경(elementsFromPoint 가 없는 jsdom)은 겹침까지만 본다 */
export function isGuideOnScreen(el: HTMLElement): boolean {
  if (!isGuideVisible(el)) return false
  const doc = el.ownerDocument
  const view = doc.defaultView
  if (!view) return false
  const r = el.getBoundingClientRect()
  const left = Math.max(r.left, 0)
  const right = Math.min(r.left + r.width, view.innerWidth)
  const top = Math.max(r.top, 0)
  const bottom = Math.min(r.top + r.height, view.innerHeight)
  if (right - left < 1 || bottom - top < 1) return false
  if (typeof doc.elementsFromPoint !== 'function') return true
  for (const hit of doc.elementsFromPoint((left + right) / 2, (top + bottom) / 2)) {
    if (hit.closest(`[${GUIDE_TOUR_ATTR}]`)) continue
    return el.contains(hit)
  }
  return false
}

/** 단계의 짚을 곳 후보에 드는가 — 표지가 같거나, label 단계면 단추 글자가 같다 */
export function matchesGuideStep(el: Element, step: GuideStep): boolean {
  if (el.closest(`[${GUIDE_TOUR_ATTR}]`)) return false
  if (step.target) return el.getAttribute('data-guide') === step.target
  if (step.label) return el.matches('button,a,[role=button]') && (el.textContent ?? '').trim() === step.label.trim()
  return false
}

/** 단계에 맞고 그려진 후보들(문서 순서) — 표지 값은 속성 선택자에 끼우지 않고 비교한다(따옴표·역슬래시 걱정 없음) */
function renderedCandidates(root: ParentNode, step: GuideStep): HTMLElement[] {
  const selector = step.target ? '[data-guide]' : step.label ? 'button,a,[role=button]' : null
  if (!selector) return []
  return Array.from(root.querySelectorAll<HTMLElement>(selector)).filter((el) => matchesGuideStep(el, step) && isGuideVisible(el))
}

/** 화면에 드러난 첫 짚을 곳 — 없으면 null(화면 밖·덮인 후보는 짚지 않는다) */
export function findGuideTarget(root: ParentNode, step: GuideStep): HTMLElement | null {
  return renderedCandidates(root, step).find(isGuideOnScreen) ?? null
}

/** 드러난 후보가 없을 때 — 그려진 첫 후보를 가로·세로 가운데로 굴려 본다. 굴린 요소를 돌려준다(그려진 후보가 없으면 null, 굴리지 않는다).
 *  굴린 뒤 드러났는지는 부른 쪽이 isGuideOnScreen 으로 본다(부드러운 스크롤이면 다음 확인 때 드러난다).
 *  가운데로 굴려도 sticky 열이 가릴 수 있는 표는 칸에 scroll-margin 을 준다(WbsGanttSheet 의 데이터 칸 — 동결 열 폭) */
export function revealGuideTarget(root: ParentNode, step: GuideStep): HTMLElement | null {
  const el = renderedCandidates(root, step)[0]
  if (!el) return null
  el.scrollIntoView?.({ block: 'center', inline: 'center' })
  return el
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

/** 다시 찾을 때 먼저 볼 요소(사용자가 방금 다룬 칸) — 아직 붙어 있고 화면에 드러나 있고 이 단계에 맞을 때만 */
export function preferredGuideTarget(el: HTMLElement | null, step: GuideStep): HTMLElement | null {
  return el && el.isConnected && matchesGuideStep(el, step) && isGuideOnScreen(el) ? el : null
}
