'use client'

/* ── 따라하기 오버레이(스펙 2026-12-20 §4.5) — 화면의 실제 요소(data-guide 표지)를 굵은 테두리로 짚고 말풍선을 띄운다.
   사용자가 실제로 그 요소를 누르거나 입력하면 다음 단계로 넘어간다. 덮개는 누름을 막지 않는다(pointer-events-none) — 말풍선만 누를 수 있다.
   상태 기계·짚을 곳 찾기는 순수 모듈(src/lib/ai/guide/tour.ts)에 있다. 각본이 바뀌면 호출부가 key 로 새로 그린다. ── */
import { useEffect, useLayoutEffect, useReducer, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { usePathname } from 'next/navigation'
import { useLocale } from '@/components/providers/LocaleProvider'
import { useEscHandler, ESC_PRIORITY } from '@/lib/ui/escStack'
import type { ScreenGuide } from '@/lib/manual/hints'
import {
  findGuideTarget, GUIDE_FIND_TIMEOUT_MS, GUIDE_TOUR_ATTR, guideTargetOf, isGuideOnScreen, isGuideVisible, isTourOver,
  preferredGuideTarget, revealGuideTarget, startTour, stepHasTarget, tourReducer,
} from '@/lib/ai/guide/tour'

/** 짚을 곳을 다시 보는 간격 — 찾기·사라짐 확인·위치 다시 잡기 */
const POLL_MS = 200
/** 짚은 요소 둘레 여백(px) */
const PAD = 4
/** 말풍선과 요소·화면 가장자리 사이 */
const GAP = 8
/** 말풍선 높이 어림 — 처음 그리기 전에만 쓰고, 그린 뒤에는 실제 높이를 잰다 */
const BUBBLE_EST_H = 160
const BUBBLE_MAX_W = 320
/** Esc 는 따라하기를 먼저 멈춘다 — 열린 모달·칸 편집·메뉴보다 앞 */
const GUIDE_ESC_PRIORITY = ESC_PRIORITY.PICKER + 10

const keepFocus = (e: { preventDefault: () => void }) => e.preventDefault()

type EndReason = 'done' | 'stopped' | 'screenChanged'
interface Box { top: number; left: number; width: number; height: number; vw: number; vh: number }

/** 요소의 지금 상자(화면 기준)와 화면 크기 */
function boxOf(el: HTMLElement): Box {
  const r = el.getBoundingClientRect()
  return { top: r.top, left: r.left, width: r.width, height: r.height, vw: window.innerWidth, vh: window.innerHeight }
}
const sameBox = (a: Box | null, b: Box) =>
  !!a && a.top === b.top && a.left === b.left && a.width === b.width && a.height === b.height && a.vw === b.vw && a.vh === b.vh

/** 말풍선 자리 — 짚은 요소 아래(자리 없으면 위), 늘 화면 안. 요소가 화면 밖으로 굴러 나가면 위·아래 가장자리에 붙는다.
 *  height 는 그려진 말풍선의 실제 높이(재기 전에는 어림). 짚을 곳이 없으면 화면 가운데 */
function bubbleStyle(box: Box | null, height: number): CSSProperties {
  if (!box) return { left: '50%', top: '50%', transform: 'translate(-50%, -50%)' }
  const width = Math.min(BUBBLE_MAX_W, box.vw - GAP * 2)
  const left = Math.min(Math.max(GAP, box.left), box.vw - width - GAP)
  const below = box.top + box.height + PAD + GAP
  const above = box.top - PAD - GAP - height
  const maxTop = Math.max(GAP, box.vh - GAP - height)
  const top = below + height <= box.vh - GAP ? below : above >= GAP ? above : below
  return { left, top: Math.min(Math.max(GAP, top), maxTop) }
}

export function GuideTour({ guide, onHandOff, onEnd, handOffDisabled = false }: {
  guide: ScreenGuide
  /** [대신 해 줘] — stepNo 는 1부터. 부른 뒤 말풍선은 사라진다(onEnd 는 부르지 않는다) */
  onHandOff: (task: string, stepNo: number) => void
  /** 채팅이 응답 중·확인 대기라 넘길 수 없다 — [대신 해 줘]를 막는다(눌러도 보낼 수 없는데 말풍선만 사라지지 않게) */
  handOffDisabled?: boolean
  onEnd: (task: string, reason: EndReason) => void
}) {
  const { t } = useLocale()
  const pathname = usePathname()
  const startPath = useRef(pathname)
  const [state, dispatch] = useReducer(tourReducer, guide, startTour)
  const [handedOff, setHandedOff] = useState(false)
  /** 지금 짚은 요소와 그 상자 */
  const [shown, setShown] = useState<HTMLElement | null>(null)
  const [box, setBox] = useState<Box | null>(null)
  /** 사용자가 방금 다룬 같은 표지의 요소 — 다음 단계가 같은 표지면 그것을 짚는다 */
  const preferredRef = useRef<HTMLElement | null>(null)
  /** 이 단계에서 짚은 곳 안을 눌렀다 — 그 뒤 요소가 사라지면(창 닫힘 등) 해낸 것으로 본다 */
  const pressedRef = useRef(false)
  /** 화면 밖·덮인 후보를 가운데로 굴려 본 단계 — 단계마다 한 번만(다시 찾을 때마다 굴리면 사용자의 스크롤과 다툰다) */
  const revealedRef = useRef<number | null>(null)
  const onEndRef = useRef(onEnd)
  useEffect(() => { onEndRef.current = onEnd }, [onEnd])

  const { status, index } = state
  const step = guide.steps[index]
  const active = !handedOff && !isTourOver(status)
  const targeted = !!step && stepHasTarget(step)

  // 시작 때와 다른 화면이면 끝낸다(뒤로 가기·다른 메뉴)
  useEffect(() => {
    if (!handedOff && pathname !== startPath.current) dispatch({ type: 'screenChanged' })
  }, [pathname, handedOff])

  // 끝나면 한 번만 알린다 — [대신 해 줘]로 넘긴 뒤에는 알리지 않는다(넘긴 일이 화면을 옮겨도 「멈췄습니다」가 남지 않게)
  const endedRef = useRef(false)
  useEffect(() => {
    if (handedOff || !isTourOver(status) || endedRef.current) return
    endedRef.current = true
    onEndRef.current(guide.task, status as EndReason)
  }, [status, guide.task, handedOff])

  useEscHandler(() => { dispatch({ type: 'stop' }) }, { priority: GUIDE_ESC_PRIORITY, enabled: active })

  // 말풍선의 실제 높이 — 위·아래 자리 고르기와 화면 안 고정에 쓴다(문구 길이마다 다르다)
  const bubbleRef = useRef<HTMLDivElement>(null)
  const [bubbleH, setBubbleH] = useState(BUBBLE_EST_H)
  useLayoutEffect(() => {
    const h = bubbleRef.current?.getBoundingClientRect().height ?? 0
    if (h > 0 && h !== bubbleH) setBubbleH(h)
    // 높이는 문구(단계·못 찾음)와 폭(화면 크기)에 따라 바뀐다
  }, [bubbleH, index, status, box])

  // 단계가 바뀌면 누름 기록을 비운다
  useEffect(() => { pressedRef.current = false }, [index])

  // 찾기 — 찾는 중에는 3,000ms 동안 200ms 마다, 못 찾은 뒤에도 계속 본다(보기를 바꾸면 그때 짚는다)
  useEffect(() => {
    if (!active || !step || (status !== 'locating' && status !== 'missing')) return
    const tryFind = () => {
      let el = preferredGuideTarget(preferredRef.current, step) ?? findGuideTarget(document, step)
      // 그려졌지만 화면 밖·덮인 후보뿐이면 첫 후보를 한 번 가운데로 굴려 본다(가로로 굴러가는 표의 칸 — WBS 실적%)
      if (!el && revealedRef.current !== index) {
        const revealed = revealGuideTarget(document, step)
        if (revealed) {
          revealedRef.current = index
          if (isGuideOnScreen(revealed)) el = revealed
        }
      }
      if (!el) return false
      el.scrollIntoView?.({ block: 'center' })
      // 상자를 바로 잡아 둔다 — 앞 단계 자리에 한 번 그려졌다가 옮겨 가지 않게
      setBox(boxOf(el))
      setShown(el)
      dispatch({ type: 'found' })
      return true
    }
    if (tryFind()) return
    let waited = 0
    const id = window.setInterval(() => {
      if (tryFind()) { window.clearInterval(id); return }
      waited += POLL_MS
      if (status === 'locating' && waited >= GUIDE_FIND_TIMEOUT_MS) dispatch({ type: 'notFound' })
    }, POLL_MS)
    return () => window.clearInterval(id)
  }, [active, status, step, index])

  // 짚는 동안 — 위치를 다시 잡고, 요소가 사라지면 누른 뒤면 다음 단계, 아니면 다시 찾는다
  useEffect(() => {
    if (!active || status !== 'showing' || !targeted || !shown || !step) return
    const measure = () => {
      if (!shown.isConnected || !isGuideVisible(shown)) {
        // 입력 단계는 입력이 있어야 넘어간다 — 누른 뒤 사라져도 다시 찾는다
        dispatch({ type: pressedRef.current && step.wait !== 'input' ? 'advance' : 'lost' })
        return
      }
      const next = boxOf(shown)
      setBox((prev) => (sameBox(prev, next) ? prev : next))
    }
    measure()
    const id = window.setInterval(measure, POLL_MS)
    window.addEventListener('scroll', measure, true)
    window.addEventListener('resize', measure)
    return () => {
      window.clearInterval(id)
      window.removeEventListener('scroll', measure, true)
      window.removeEventListener('resize', measure)
    }
  }, [active, status, targeted, shown, step])

  // 사용자의 실제 조작 — 문서 캡처 단계에서 보고(화면 쪽 처리보다 먼저), 막지는 않는다
  useEffect(() => {
    if (!active || status !== 'showing' || !targeted || !step) return
    /** 같은 표지의 다른 요소를 다뤘으면 짚는 곳을 그리로 옮긴다 */
    const touch = (e: Event) => {
      const hit = guideTargetOf(e.target, step, shown)
      if (!hit) return null
      pressedRef.current = true
      preferredRef.current = hit
      if (hit !== shown && isGuideVisible(hit)) { setBox(boxOf(hit)); setShown(hit) }
      return hit
    }
    const onPress = (e: Event) => { touch(e) }
    const onClick = (e: Event) => {
      if (touch(e) && step.wait !== 'input') dispatch({ type: 'advance' })
    }
    const onInput = (e: Event) => {
      if (touch(e) && step.wait === 'input') dispatch({ type: 'advance' })
    }
    document.addEventListener('pointerdown', onPress, true)
    document.addEventListener('mousedown', onPress, true)
    document.addEventListener('click', onClick, true)
    document.addEventListener('input', onInput, true)
    document.addEventListener('change', onInput, true)
    return () => {
      document.removeEventListener('pointerdown', onPress, true)
      document.removeEventListener('mousedown', onPress, true)
      document.removeEventListener('click', onClick, true)
      document.removeEventListener('input', onInput, true)
      document.removeEventListener('change', onInput, true)
    }
  }, [active, status, targeted, shown, step])

  if (!active || !step || status === 'locating' || typeof document === 'undefined') return null

  const missing = status === 'missing'
  const highlight = !missing && targeted && box ? box : null
  const text = missing ? (step.missing ?? t('chat.guide.missing')) : step.say
  const stepNo = t('chat.guide.step').replace('{n}', String(index + 1)).replace('{total}', String(guide.steps.length))
  const handOff = () => {
    if (handOffDisabled) return
    setHandedOff(true)
    onHandOff(guide.task, index + 1)
  }

  return createPortal(
    <div {...{ [GUIDE_TOUR_ATTR]: '' }} className="pointer-events-none fixed inset-0 z-(--z-modal-alert)">
      {highlight && (
        // 강조 테두리 + 나머지 어둡게(큰 그림자로 둘레를 덮는다) — 누름은 아래 화면으로 그대로 간다
        <div
          data-guide-highlight
          aria-hidden="true"
          className="absolute rounded-(--radius-control) border-2 border-action transition-[top,left,width,height] duration-(--motion-fast)"
          style={{
            top: `${highlight.top - PAD}px`,
            left: `${highlight.left - PAD}px`,
            width: `${highlight.width + PAD * 2}px`,
            height: `${highlight.height + PAD * 2}px`,
            boxShadow: '0 0 0 9999px color-mix(in srgb, var(--color-fg) 32%, transparent)',
          }}
        />
      )}
      <div
        ref={bubbleRef}
        data-guide-bubble
        role="dialog"
        aria-label={guide.task}
        aria-live="polite"
        className="pointer-events-auto absolute w-[min(20rem,calc(100vw-1rem))] rounded-(--radius-panel) border border-border bg-surface-raised p-4 text-fg shadow-(--shadow-popover)"
        style={bubbleStyle(highlight, bubbleH)}
      >
        <div className="text-meta font-semibold text-fg-muted">{stepNo}</div>
        <p className="mt-1 break-words text-sm">{text}</p>
        {/* 단추는 눌러도 초점을 가져가지 않는다 — 편집 중인 칸(작업 계획 실적 입력칸 등)이 blur 로 저장·취소되지 않게. 키보드로는 그대로 누른다 */}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" className="btn btn-ghost btn-sm" disabled={handOffDisabled} onMouseDown={keepFocus} onClick={handOff}>{t('chat.guide.handOff')}</button>
          <button type="button" className="btn btn-ghost btn-sm" onMouseDown={keepFocus} onClick={() => dispatch({ type: 'stop' })}>{t('chat.guide.stop')}</button>
          {!missing && step.wait === 'next' && (
            <button type="button" className="btn btn-primary btn-sm ml-auto" onMouseDown={keepFocus} onClick={() => dispatch({ type: 'advance' })}>{t('chat.guide.next')}</button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}
