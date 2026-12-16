'use client'

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'

const TOPIC = '[data-help-topic]'
const HOVER_MS = 120
const SCROLL_MS = 100

/**
 * 옆 도움말 칸이 가리킬 설정(스펙 2026-12-16-settings-help-design §2 「칸이 따라오는 규칙」).
 * 설정은 DOM 의 data-help-topic 으로 찾는다 — 편집기가 저장 뒤 새로 붙어도 id 가 같으면 그대로 이어진다.
 * - 초점·클릭은 바로, 마우스는 잠깐 머물렀을 때. 도움말이 없는 곳에서는 그대로 둔다.
 * - 좌표가 그대로인 마우스 이동은 버린다. 스크롤만 해도 브라우저가 이동 이벤트를 보내기 때문이다.
 *   같은 까닭으로 첫 이벤트는 기준점으로만 쓴다(화면이 열릴 때 멈춰 있던 마우스).
 * - 가리키던 설정이 검색으로 숨거나 화면 밖으로 나가면 보이는 첫 설정으로 옮긴다. 보이는 것이 없으면 그대로 둔다.
 */
export function useActiveHelpTopic(content: RefObject<HTMLElement | null>, panel: RefObject<HTMLElement | null>) {
  const [active, setActive] = useState<string | null>(null)
  const current = useRef<string | null>(null)
  const pending = useRef<{ topic: string; timer: ReturnType<typeof setTimeout> } | null>(null)

  const cancel = useCallback(() => { if (pending.current) clearTimeout(pending.current.timer); pending.current = null }, [])
  const show = useCallback((topic: string) => {
    cancel()
    if (topic === current.current) return
    current.current = topic
    setActive(topic)
  }, [cancel])

  const settle = useCallback((checkViewport: boolean) => {
    const shown = [...(content.current?.querySelectorAll<HTMLElement>(TOPIC) ?? [])].filter((el) => !el.closest('[hidden]'))
    const scroller = content.current?.closest('main')?.getBoundingClientRect()
    const top = Math.max(0, scroller?.top ?? 0) + (panel.current ? parseFloat(getComputedStyle(panel.current).top) || 0 : 0)
    const inView = (el: HTMLElement) => { const r = el.getBoundingClientRect(); return r.bottom > top && r.top < window.innerHeight }
    const mine = shown.find((el) => el.dataset.helpTopic === current.current)
    if (mine && (!checkViewport || inView(mine))) return
    // 꼬리만 남은 설정보다 이름이 위쪽 절반에 보이는 설정이 먼저다 — 목차가 가리키는 범주와 어긋나지 않게
    const named = (el: HTMLElement) => { const r = el.getBoundingClientRect(); return r.top >= top && r.top < window.innerHeight / 2 }
    const next = shown.find(named) ?? shown.find(inView) ?? (mine ? undefined : shown[0])
    if (next) show(next.dataset.helpTopic!)
  }, [content, panel, show])

  /** 목차·주소의 #구획 — 그 자리를 품은 설정, 없으면 그 안에서 보이는 첫 설정(검색으로 숨은 것은 건너뛴다) */
  const showFirstIn = useCallback((el: Element) => {
    const own = el.closest<HTMLElement>(TOPIC)
    const topic = (own ? [own] : [...el.querySelectorAll<HTMLElement>(TOPIC)]).find((x) => !x.closest('[hidden]'))
    if (topic) show(topic.dataset.helpTopic!)
  }, [show])

  const refresh = useCallback(() => settle(false), [settle])

  useEffect(() => {
    const box = content.current
    if (!box) return
    const topicOf = (e: Event) => (e.target as Element | null)?.closest?.<HTMLElement>(TOPIC)?.dataset.helpTopic
    const act = (e: Event) => { cancel(); const topic = topicOf(e); if (topic) show(topic) }
    let last: { x: number; y: number } | null = null
    const move = (e: PointerEvent) => {
      const before = last
      if (before?.x === e.clientX && before.y === e.clientY) return
      last = { x: e.clientX, y: e.clientY }
      if (!before) return
      const topic = topicOf(e)
      if (topic && topic === pending.current?.topic) return
      cancel()
      if (topic && topic !== current.current) pending.current = { topic, timer: setTimeout(() => show(topic), HOVER_MS) }
    }
    let scrollTimer: ReturnType<typeof setTimeout> | null = null
    const scroll = () => { scrollTimer ??= setTimeout(() => { scrollTimer = null; settle(true) }, SCROLL_MS) }
    box.addEventListener('pointermove', move)
    box.addEventListener('pointerleave', cancel)
    box.addEventListener('focusin', act)
    box.addEventListener('click', act)
    document.addEventListener('scroll', scroll, { capture: true, passive: true })   // 어느 요소가 스크롤하든(main 안에서 돈다)
    const mo = new MutationObserver(refresh)                                         // 가리키던 설정이 편집기 안에서 사라진 경우
    mo.observe(box, { childList: true, subtree: true })
    return () => {
      cancel()
      if (scrollTimer) clearTimeout(scrollTimer)
      box.removeEventListener('pointermove', move)
      box.removeEventListener('pointerleave', cancel)
      box.removeEventListener('focusin', act)
      box.removeEventListener('click', act)
      document.removeEventListener('scroll', scroll, { capture: true })
      mo.disconnect()
    }
  }, [content, cancel, show, settle, refresh])

  return { active, showFirstIn, refresh }
}
