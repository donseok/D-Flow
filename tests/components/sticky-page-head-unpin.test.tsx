// @vitest-environment jsdom
/**
 * 고정 머리를 낮은 화면에서 푸는 선택지(unpinBelow) — 회의록 보기의 머리가 가장 작은 폰(320×568)에서 화면의 36%를 고정으로 차지했다.
 * 사용자 결정(2026-12-17): 높이 600px 미만인 화면에서는 머리 고정을 풀어 읽는 자리를 넓힌다. 다른 화면은 지금처럼 42%·3분의 1 규칙.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { StickyPageHead } from '@/components/app/PageFrame'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

type Cb = (entries: Array<{ target: Element; borderBoxSize: Array<{ blockSize: number }> }>) => void
let observers: Array<{ cb: Cb; targets: Element[] }> = []
class FakeRO {
  targets: Element[] = []
  constructor(private cb: Cb) { observers.push(this as unknown as { cb: Cb; targets: Element[] }) }
  observe(el: Element) { this.targets.push(el) }
  disconnect() {}
}

let container: HTMLElement
let root: Root
const realInnerHeight = window.innerHeight

beforeEach(() => {
  observers = []
  ;(globalThis as Record<string, unknown>).ResizeObserver = FakeRO
  container = document.createElement('main')
  Object.defineProperty(container, 'clientHeight', { configurable: true, value: 512 })
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  delete (globalThis as Record<string, unknown>).ResizeObserver
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: realInnerHeight })
})

async function renderAt(innerHeight: number, unpinBelow?: number) {
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: innerHeight })
  await act(async () => {
    root.render(<div data-testid="frame"><StickyPageHead unpinBelow={unpinBelow}><h1>머리</h1></StickyPageHead></div>)
  })
  const head = container.querySelector<HTMLElement>('[data-frame-head]')!
  // 머리 높이 100px(본문 512 의 42% 안) — 규칙대로면 고정된다
  await act(async () => { for (const o of observers) o.cb([{ target: head, borderBoxSize: [{ blockSize: 100 }] }]) })
  return { head, frame: container.querySelector<HTMLElement>('[data-testid="frame"]')! }
}

describe('StickyPageHead unpinBelow', () => {
  it('선택지가 없으면 지금처럼 고정한다', async () => {
    const { head, frame } = await renderAt(568)
    expect(head.style.position).toBe('')
    expect(frame.style.getPropertyValue('--frame-sticky-top')).toBe('100px')
  })

  it('화면 높이가 기준보다 낮으면 머리를 풀고 고정 높이를 0 으로 둔다', async () => {
    const { head, frame } = await renderAt(568, 600)
    expect(head.style.position).toBe('static')
    expect(frame.style.getPropertyValue('--frame-sticky-top')).toBe('0px')
  })

  it('화면 높이가 기준 이상이면 지금처럼 고정한다', async () => {
    const { head, frame } = await renderAt(844, 600)
    expect(head.style.position).toBe('')
    expect(frame.style.getPropertyValue('--frame-sticky-top')).toBe('100px')
  })
})
