// @vitest-environment jsdom
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render } from '../shell/_dom'

const nav = vi.hoisted(() => ({ path: '/p/1/wbs' }))
vi.mock('next/navigation', () => ({ usePathname: () => nav.path }))
import { GuideTour } from '@/components/chat/GuideTour'
import { LocaleProvider } from '@/components/providers/LocaleProvider'
import type { ScreenGuide } from '@/lib/manual/hints'

/** 따라하기 오버레이(스펙 2026-12-20 §4.5) — 실제 각본(hints.generated.json)과 같은 꼴 */
const WBS: ScreenGuide = {
  task: '내 작업의 실적 입력하기',
  steps: [
    { say: '실적% 칸을 누릅니다.', target: 'wbs.cell.actual', wait: 'click', missing: '실적을 넣을 칸이 없습니다.' },
    { say: '숫자를 넣습니다.', target: 'wbs.cell.actual', wait: 'input' },
    { say: 'Enter를 누르면 저장됩니다.', wait: 'next' },
  ],
}
const ISSUES: ScreenGuide = {
  task: '이슈 등록하기',
  steps: [
    { say: '「이슈 등록」 단추를 누릅니다.', target: 'issues.create', wait: 'click' },
    { say: '「제목」을 적습니다.', target: 'issues.form.title', wait: 'input' },
    { say: '다 적었으면 [다음]을 누릅니다.', wait: 'next' },
    { say: '「저장」을 눌러 등록합니다.', target: 'issues.form.save', wait: 'next' },
  ],
}

/** jsdom 은 배치가 없다 — 연결돼 있고 data-hidden 아래가 아니면 상자 하나, 위치는 data-x(기본 50)·data-y(기본 100)로 흉내 낸다 */
const realRects = HTMLElement.prototype.getClientRects
const realBox = HTMLElement.prototype.getBoundingClientRect
beforeEach(() => {
  vi.useFakeTimers()
  nav.path = '/p/1/wbs'
  document.body.innerHTML = ''
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 })
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 })
  HTMLElement.prototype.getClientRects = function (this: HTMLElement) {
    return (this.isConnected && !this.closest('[data-hidden]') ? [{ width: 80, height: 20 }] : []) as unknown as DOMRectList
  }
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    const x = Number(this.getAttribute('data-x') ?? 50)
    const y = Number(this.getAttribute('data-y') ?? 100)
    return { x, y, left: x, top: y, width: 80, height: 20, right: x + 80, bottom: y + 20, toJSON: () => ({}) } as DOMRect
  }
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
})
afterEach(() => {
  HTMLElement.prototype.getClientRects = realRects
  HTMLElement.prototype.getBoundingClientRect = realBox
  vi.useRealTimers()
})

function page(html: string) {
  const host = document.createElement('div')
  host.setAttribute('data-page', '')
  host.innerHTML = html
  document.body.appendChild(host)
  return host
}
const tick = (ms: number) => act(() => { vi.advanceTimersByTime(ms) })
const bubble = () => document.querySelector<HTMLElement>('[data-guide-bubble]')
const highlight = () => document.querySelector<HTMLElement>('[data-guide-highlight]')
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('[data-guide-bubble] button')].find((b) => b.textContent?.trim() === text)

function mount(guide: ScreenGuide) {
  const onHandOff = vi.fn()
  const onEnd = vi.fn()
  const r = render(<LocaleProvider><GuideTour guide={guide} onHandOff={onHandOff} onEnd={onEnd} /></LocaleProvider>)
  return { ...r, onHandOff, onEnd, rerender: () => r.rerender(<LocaleProvider><GuideTour guide={guide} onHandOff={onHandOff} onEnd={onEnd} /></LocaleProvider>) }
}

describe('GuideTour — 짚어 주기', () => {
  it('표지 요소를 누르면 2단계, 입력하면 3단계, 마지막 [다음]이면 done', () => {
    page(`<div data-guide="wbs.cell.actual" data-y="100" id="c1">10%</div><div data-guide="wbs.cell.actual" data-y="300" id="c2">20%</div>`)
    const { onEnd } = mount(WBS)
    expect(bubble()?.textContent).toContain('1/3')
    expect(bubble()?.textContent).toContain('실적% 칸을 누릅니다.')
    expect(highlight()).not.toBeNull()
    // 클릭·입력 단계에는 [다음]이 없다 — 실제 화면을 누른다
    expect(button('다음')).toBeUndefined()
    expect(button('대신 해 줘')).toBeDefined()
    expect(button('그만')).toBeDefined()

    fireEvent.click(document.getElementById('c1')!)
    expect(bubble()?.textContent).toContain('2/3')
    expect(bubble()?.textContent).toContain('숫자를 넣습니다.')

    // 칸을 누르면 그 안에 입력칸이 생긴다 — 같은 표지 안의 입력이 다음으로 넘긴다
    const input = document.createElement('input')
    document.getElementById('c1')!.appendChild(input)
    fireEvent.change(input, { target: { value: '50' } })
    expect(bubble()?.textContent).toContain('3/3')
    // 짚을 곳 없는 단계 — 가운데 말풍선만, 강조 없음
    expect(highlight()).toBeNull()
    expect(onEnd).not.toHaveBeenCalled()
    fireEvent.click(button('다음')!)
    expect(onEnd).toHaveBeenCalledWith('내 작업의 실적 입력하기', 'done')
    expect(bubble()).toBeNull()
  })

  it('같은 표지가 여럿이면 짚지 않은 다른 칸을 눌러도 넘어가고, 다음 단계는 누른 칸을 짚는다', () => {
    page(`<div data-guide="wbs.cell.actual" data-y="100" id="c1">10%</div><div data-guide="wbs.cell.actual" data-y="300" id="c2"><span id="c2in">20%</span></div>`)
    mount(WBS)
    expect(highlight()?.style.top).toBe(`${100 - 4}px`)
    fireEvent.click(document.getElementById('c2in')!)
    expect(bubble()?.textContent).toContain('2/3')
    expect(highlight()?.style.top).toBe(`${300 - 4}px`)
  })

  it('입력 단계는 change 이벤트로도 넘어간다', () => {
    page(`<button data-guide="issues.create">등록</button><input data-guide="issues.form.title" />`)
    mount(ISSUES)
    fireEvent.click(document.querySelector('[data-guide="issues.create"]')!)
    expect(bubble()?.textContent).toContain('2/4')
    const input = document.querySelector('[data-guide="issues.form.title"]')!
    act(() => { input.dispatchEvent(new Event('change', { bubbles: true })) })
    expect(bubble()?.textContent).toContain('3/4')
  })

  it('3,000ms 동안 표지가 없으면 찾지 못함 문구와 [대신 해 줘]·[그만], [대신 해 줘] → onHandOff(task, 2)', () => {
    page(`<button data-guide="issues.create">등록</button>`)
    const { onHandOff, onEnd } = mount(ISSUES)
    fireEvent.click(document.querySelector('[data-guide="issues.create"]')!)
    // 찾는 동안은 말풍선을 띄우지 않는다
    tick(2800)
    expect(bubble()).toBeNull()
    tick(200)
    expect(bubble()?.textContent).toContain('이 단계의 단추를 찾지 못했습니다.')
    expect(bubble()?.textContent).toContain('2/4')
    expect(button('그만')).toBeDefined()
    expect(button('다음')).toBeUndefined()
    fireEvent.click(button('대신 해 줘')!)
    expect(onHandOff).toHaveBeenCalledWith('이슈 등록하기', 2)
    expect(onEnd).not.toHaveBeenCalled()
    expect(bubble()).toBeNull()
  })

  it('찾지 못함 단계의 missing 값을 보이고, 나중에 표지가 생기면 그곳을 짚는다', () => {
    page(`<div data-hidden><div data-guide="wbs.cell.actual">10%</div></div>`)
    mount(WBS)
    tick(3000)
    expect(bubble()?.textContent).toContain('실적을 넣을 칸이 없습니다.')
    expect(highlight()).toBeNull()
    page(`<div data-guide="wbs.cell.actual" data-y="200">10%</div>`)
    tick(200)
    expect(bubble()?.textContent).toContain('실적% 칸을 누릅니다.')
    expect(highlight()).not.toBeNull()
  })

  it('보이던 표지가 누름 없이 사라지면 다시 찾고, 3,000ms 뒤 찾지 못함', () => {
    const host = page(`<button data-guide="issues.create">등록</button>`)
    mount(ISSUES)
    expect(highlight()).not.toBeNull()
    act(() => { host.innerHTML = '' })
    tick(200)
    expect(bubble()).toBeNull()
    tick(3000)
    expect(bubble()?.textContent).toContain('이 단계의 단추를 찾지 못했습니다.')
    expect(bubble()?.textContent).toContain('1/4')
  })

  it('짚은 요소 안을 누른 뒤(mousedown) 그 요소가 사라지면 다음 단계', () => {
    const host = page(`<button data-guide="issues.create">등록</button><input data-guide="issues.form.title" />`)
    mount(ISSUES)
    fireEvent.mouseDown(document.querySelector('[data-guide="issues.create"]')!)
    act(() => { host.querySelector('button')!.remove() })
    tick(200)
    expect(bubble()?.textContent).toContain('2/4')
  })

  it('짚을 곳이 있는 [다음] 단계는 그 요소를 눌러도 넘어간다 — 저장을 누르면 done', () => {
    page(`<button data-guide="issues.create">등록</button><input data-guide="issues.form.title" /><button data-guide="issues.form.save">저장</button>`)
    const { onEnd } = mount(ISSUES)
    fireEvent.click(document.querySelector('[data-guide="issues.create"]')!)
    fireEvent.change(document.querySelector('[data-guide="issues.form.title"]') as HTMLInputElement, { target: { value: '제목' } })
    fireEvent.click(button('다음')!)
    expect(bubble()?.textContent).toContain('4/4')
    expect(button('다음')).toBeDefined()
    fireEvent.click(document.querySelector('[data-guide="issues.form.save"]')!)
    expect(onEnd).toHaveBeenCalledWith('이슈 등록하기', 'done')
  })

  it('말풍선 단추를 누르는 것은 화면 조작으로 치지 않는다', () => {
    page(`<button data-guide="issues.create">등록</button>`)
    const { onEnd } = mount(ISSUES)
    fireEvent.click(bubble()!)
    expect(bubble()?.textContent).toContain('1/4')
    expect(onEnd).not.toHaveBeenCalled()
  })

  it('Esc → onEnd(task, stopped)', () => {
    page(`<button data-guide="issues.create">등록</button>`)
    const { onEnd } = mount(ISSUES)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onEnd).toHaveBeenCalledWith('이슈 등록하기', 'stopped')
    expect(onEnd).toHaveBeenCalledTimes(1)
    expect(bubble()).toBeNull()
  })

  it('[그만] → onEnd(task, stopped)', () => {
    page(`<button data-guide="issues.create">등록</button>`)
    const { onEnd } = mount(ISSUES)
    fireEvent.click(button('그만')!)
    expect(onEnd).toHaveBeenCalledWith('이슈 등록하기', 'stopped')
  })

  it('pathname 이 바뀌면 onEnd(task, screenChanged)', () => {
    page(`<button data-guide="issues.create">등록</button>`)
    const m = mount(ISSUES)
    nav.path = '/p/1/kanban'
    m.rerender()
    expect(m.onEnd).toHaveBeenCalledWith('이슈 등록하기', 'screenChanged')
    expect(m.onEnd).toHaveBeenCalledTimes(1)
  })

  it('짚은 요소를 화면 가운데로 굴린다', () => {
    page(`<button data-guide="issues.create">등록</button>`)
    mount(ISSUES)
    expect(HTMLElement.prototype.scrollIntoView).toHaveBeenCalledWith({ block: 'center' })
  })

  it('짚은 요소가 화면 위로 굴러 나가면 말풍선은 화면 위 가장자리에, 아래로 나가면 아래 가장자리에 붙는다', () => {
    const host = page(`<button data-guide="issues.create" data-y="100">등록</button>`)
    mount(ISSUES)
    const btn = host.querySelector('button')!
    // 짚은 뒤에 사용자가 굴려 화면 밖으로 보내도 놓친 것으로 치지 않고 따라간다
    btn.setAttribute('data-y', '-600')
    act(() => { window.dispatchEvent(new Event('scroll')) })
    // 말풍선 높이는 흉내 낸 상자의 20px — 화면 안 범위는 [8, 900 - 8 - 20]
    expect(bubble()?.style.top).toBe('8px')
    btn.setAttribute('data-y', '2000')
    act(() => { window.dispatchEvent(new Event('scroll')) })
    expect(bubble()?.style.top).toBe(`${900 - 8 - 20}px`)
    expect(bubble()?.style.bottom).toBe('')
  })

  it('표지가 화면 밖(가로로 굴러가는 칸)이면 한 번 가로·세로 가운데로 굴린 뒤 짚는다', () => {
    const host = page(`<div data-guide="wbs.cell.actual" data-x="-274" id="c1">10%</div>`)
    const cell = host.querySelector<HTMLElement>('#c1')!
    const scroll = vi.fn(function (this: HTMLElement, arg?: ScrollIntoViewOptions) { if (arg?.inline === 'center') this.setAttribute('data-x', '480') })
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: scroll })
    mount(WBS)
    expect(scroll).toHaveBeenCalledWith({ block: 'center', inline: 'center' })
    expect(scroll.mock.contexts[0]).toBe(cell)
    expect(highlight()?.style.left).toBe(`${480 - 4}px`)
    expect(bubble()?.textContent).toContain('실적% 칸을 누릅니다.')
  })

  it('표지가 덮여 있으면(sticky 열 아래) 짚지 않고 — 굴려 보는 것은 단계마다 한 번 — 3,000ms 뒤 찾지 못함', () => {
    page(`<div id="sticky" data-y="100">작업명</div><div data-guide="wbs.cell.actual" data-y="100" id="c1">10%</div>`)
    const sticky = document.getElementById('sticky')!
    Object.defineProperty(document, 'elementsFromPoint', { configurable: true, value: () => [sticky] })
    try {
      mount(WBS)
      expect(highlight()).toBeNull()
      tick(3000)
      expect(bubble()?.textContent).toContain('실적을 넣을 칸이 없습니다.')
      expect(highlight()).toBeNull()
      const reveals = vi.mocked(HTMLElement.prototype.scrollIntoView).mock.calls.filter(([a]) => (a as ScrollIntoViewOptions | undefined)?.inline === 'center')
      expect(reveals).toHaveLength(1)
    } finally {
      delete (document as { elementsFromPoint?: unknown }).elementsFromPoint
    }
  })

  it('[대신 해 줘] 뒤에 화면이 바뀌어도 onEnd 를 부르지 않는다', () => {
    page(`<button data-guide="issues.create">등록</button>`)
    const m = mount(ISSUES)
    fireEvent.click(button('대신 해 줘')!)
    expect(m.onHandOff).toHaveBeenCalledWith('이슈 등록하기', 1)
    nav.path = '/p/1/kanban'
    m.rerender()
    tick(1000)
    expect(m.onEnd).not.toHaveBeenCalled()
  })

  it('말풍선 단추를 눌러도 편집 중인 화면 입력칸의 초점을 빼앗지 않는다(키보드·클릭은 그대로)', () => {
    page(`<button data-guide="issues.create">등록</button><input id="editing" />`)
    const { onEnd } = mount(ISSUES)
    const editing = document.getElementById('editing') as HTMLInputElement
    act(() => { editing.focus() })
    for (const label of ['대신 해 줘', '그만']) {
      const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
      act(() => { button(label)!.dispatchEvent(down) })
      expect(down.defaultPrevented).toBe(true)
    }
    expect(document.activeElement).toBe(editing)
    fireEvent.click(button('그만')!)
    expect(onEnd).toHaveBeenCalledWith('이슈 등록하기', 'stopped')
  })

  it('[다음] 단추도 누를 때 초점을 가져가지 않는다', () => {
    page(`<button data-guide="issues.create">등록</button><input data-guide="issues.form.title" />`)
    mount(ISSUES)
    fireEvent.click(document.querySelector('[data-guide="issues.create"]')!)
    fireEvent.change(document.querySelector('[data-guide="issues.form.title"]') as HTMLInputElement, { target: { value: '제목' } })
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    act(() => { button('다음')!.dispatchEvent(down) })
    expect(down.defaultPrevented).toBe(true)
  })
})
