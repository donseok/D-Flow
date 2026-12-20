// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  findGuideTarget, GUIDE_FIND_TIMEOUT_MS, isGuideOnScreen, isGuideVisible, preferredGuideTarget, revealGuideTarget, startTour, tourReducer,
  type TourEvent, type TourState,
} from '@/lib/ai/guide/tour'
import type { ScreenGuide } from '@/lib/manual/hints'

/** 따라하기 상태 기계와 짚을 곳 찾기(스펙 2026-12-20 §4.5) */
const GUIDE: ScreenGuide = {
  task: '이슈 등록하기',
  steps: [
    { say: '「이슈 등록」 단추를 누릅니다.', target: 'issues.create', wait: 'click' },
    { say: '제목을 적습니다.', target: 'issues.form.title', wait: 'input' },
    { say: '다 적었으면 [다음]을 누릅니다.', wait: 'next' },
    { say: '「저장」을 누릅니다.', target: 'issues.form.save', wait: 'next' },
  ],
}

const run = (s: TourState, ...events: TourEvent[]) => events.reduce(tourReducer, s)

describe('tourReducer — 따라하기 상태 기계', () => {
  it('찾기 한도는 3,000ms 다', () => {
    expect(GUIDE_FIND_TIMEOUT_MS).toBe(3000)
  })
  it('startTour → 첫 단계 locating', () => {
    expect(startTour(GUIDE)).toEqual({ guide: GUIDE, index: 0, status: 'locating' })
  })
  it('found → showing, notFound → missing, missing 에서 found → showing', () => {
    const s0 = startTour(GUIDE)
    expect(run(s0, { type: 'found' }).status).toBe('showing')
    expect(run(s0, { type: 'notFound' }).status).toBe('missing')
    expect(run(s0, { type: 'notFound' }, { type: 'found' }).status).toBe('showing')
  })
  it('advance → 다음 단계 locating, 짚을 곳 없는 단계는 바로 showing', () => {
    const s1 = run(startTour(GUIDE), { type: 'found' }, { type: 'advance' })
    expect(s1).toMatchObject({ index: 1, status: 'locating' })
    const s2 = run(s1, { type: 'found' }, { type: 'advance' })
    expect(s2).toMatchObject({ index: 2, status: 'showing' })
  })
  it('마지막 단계에서 advance → done(index 유지)', () => {
    const last = run(startTour(GUIDE), { type: 'found' }, { type: 'advance' }, { type: 'found' }, { type: 'advance' }, { type: 'advance' }, { type: 'found' })
    expect(last).toMatchObject({ index: 3, status: 'showing' })
    expect(run(last, { type: 'advance' })).toMatchObject({ index: 3, status: 'done' })
  })
  it('advance 는 보이는 단계에서만 — locating·missing 에서는 무시', () => {
    const s0 = startTour(GUIDE)
    expect(run(s0, { type: 'advance' })).toEqual(s0)
    const missing = run(s0, { type: 'notFound' })
    expect(run(missing, { type: 'advance' })).toEqual(missing)
  })
  it('lost(보이던 요소가 사라짐) → locating 으로 다시 찾는다', () => {
    const showing = run(startTour(GUIDE), { type: 'found' })
    expect(run(showing, { type: 'lost' })).toMatchObject({ index: 0, status: 'locating' })
  })
  it('stop·screenChanged 는 어떤 상태에서든 그 상태로', () => {
    const states: TourState[] = [
      startTour(GUIDE),
      run(startTour(GUIDE), { type: 'found' }),
      run(startTour(GUIDE), { type: 'notFound' }),
    ]
    for (const s of states) {
      expect(run(s, { type: 'stop' })).toMatchObject({ index: s.index, status: 'stopped' })
      expect(run(s, { type: 'screenChanged' })).toMatchObject({ index: s.index, status: 'screenChanged' })
    }
  })
  it('끝난 뒤(done·stopped·screenChanged) 이벤트는 무시', () => {
    const one: ScreenGuide = { task: 't', steps: [{ say: 'a', wait: 'next' }] }
    const done = run(startTour(one), { type: 'advance' })
    expect(done.status).toBe('done')
    const events: TourEvent[] = [{ type: 'found' }, { type: 'notFound' }, { type: 'advance' }, { type: 'stop' }, { type: 'screenChanged' }, { type: 'lost' }]
    for (const e of events) expect(tourReducer(done, e)).toBe(done)
    const stopped = run(startTour(GUIDE), { type: 'stop' })
    for (const e of events) expect(tourReducer(stopped, e)).toBe(stopped)
    const changed = run(startTour(GUIDE), { type: 'screenChanged' })
    for (const e of events) expect(tourReducer(changed, e)).toBe(changed)
  })
})

/** jsdom 은 배치를 하지 않아 getClientRects 가 늘 비어 있다 — data-hidden 이 없는 요소만 상자 하나를 가진 것으로 흉내 낸다.
 *  위치는 data-x·data-y(기본 0)로, 화면은 1024×768 로 둔다. 겹쳐 맞히기(elementsFromPoint)는 jsdom 에 없다 — 필요한 시험만 stubHit 로 흉내 낸다 */
const realRects = HTMLElement.prototype.getClientRects
const realBox = HTMLElement.prototype.getBoundingClientRect
function fakeLayout() {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1024 })
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 768 })
  HTMLElement.prototype.getClientRects = function (this: HTMLElement) {
    const hidden = this.closest('[data-hidden]')
    // data-zero — 배치는 됐지만 0×0(빈 칸), data-flat — 높이 0(접힌 줄)
    const width = this.closest('[data-zero]') ? 0 : 10
    const height = this.closest('[data-zero],[data-flat]') ? 0 : 10
    return (hidden ? [] : [{ x: 0, y: 0, width, height }]) as unknown as DOMRectList
  }
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    const [r] = Array.from(this.getClientRects())
    const x = Number(this.getAttribute('data-x') ?? 0)
    const y = Number(this.getAttribute('data-y') ?? 0)
    const width = Number(this.getAttribute('data-w') ?? r?.width ?? 0)
    const height = r?.height ?? 0
    return { x, y, left: x, top: y, width, height, right: x + width, bottom: y + height, toJSON: () => ({}) } as DOMRect
  }
}
/** (x, y) 에서 맞는 요소들(위에서 아래로) — 바꾼 함수를 돌려준다(부른 자리 확인용) */
function stubHit(at: (x: number, y: number) => Element[]) {
  const fn = vi.fn(at)
  Object.defineProperty(document, 'elementsFromPoint', { configurable: true, value: fn })
  return fn
}
afterEach(() => {
  HTMLElement.prototype.getClientRects = realRects
  HTMLElement.prototype.getBoundingClientRect = realBox
  delete (document as { elementsFromPoint?: unknown }).elementsFromPoint
  delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView
  document.body.innerHTML = ''
})

describe('findGuideTarget — 화면에 보이는 첫 표지', () => {
  it('display:none(상자 없음)과 aria-hidden 조상 아래를 건너뛰고 다음 보이는 요소를 고른다', () => {
    fakeLayout()
    document.body.innerHTML = `
      <div data-hidden><button data-guide="issues.create" id="a">숨김</button></div>
      <div aria-hidden="true"><button data-guide="issues.create" id="b">가림</button></div>
      <button data-guide="issues.create" id="c">보임</button>
      <button data-guide="issues.create" id="d">보임2</button>`
    expect(findGuideTarget(document, { say: 's', target: 'issues.create', wait: 'click' })?.id).toBe('c')
  })
  it('상자는 있지만 크기가 0(0×0·높이 0 접힌 줄)이면 건너뛰고 다음 크기 있는 요소를 고른다', () => {
    fakeLayout()
    document.body.innerHTML = `
      <div data-zero><div data-guide="wbs.cell.actual" id="a">0×0</div></div>
      <div data-flat><div data-guide="wbs.cell.actual" id="b">접힘</div></div>
      <div data-guide="wbs.cell.actual" id="c">보임</div>`
    expect(findGuideTarget(document, { say: 's', target: 'wbs.cell.actual', wait: 'click' })?.id).toBe('c')
  })
  it('크기 0 요소만 있으면 null', () => {
    fakeLayout()
    document.body.innerHTML = `<div data-zero><div data-guide="wbs.cell.actual">0×0</div></div><div data-flat><div data-guide="wbs.cell.actual">접힘</div></div>`
    expect(findGuideTarget(document, { say: 's', target: 'wbs.cell.actual', wait: 'click' })).toBeNull()
  })
  it('label 이면 button·a·[role=button] 가운데 앞뒤 공백 뺀 글자가 같은 것', () => {
    fakeLayout()
    document.body.innerHTML = `
      <span>표</span>
      <button id="x">표 보기</button>
      <div role="button" id="y">  표 </div>
      <a id="z">표</a>`
    expect(findGuideTarget(document, { say: 's', label: '표', wait: 'click' })?.id).toBe('y')
  })
  it('따라하기 말풍선 안의 단추는 짚지 않는다', () => {
    fakeLayout()
    document.body.innerHTML = `<div data-guide-tour><button id="bubble">다음</button></div><button id="page">다음</button>`
    expect(findGuideTarget(document, { say: 's', label: '다음', wait: 'click' })?.id).toBe('page')
  })
  it('없거나 모두 안 보이면 null, 짚을 곳 없는 단계도 null', () => {
    fakeLayout()
    document.body.innerHTML = `<div data-hidden><button data-guide="issues.create">숨김</button></div>`
    expect(findGuideTarget(document, { say: 's', target: 'issues.create', wait: 'click' })).toBeNull()
    expect(findGuideTarget(document, { say: 's', target: 'wbs.cell.actual', wait: 'click' })).toBeNull()
    expect(findGuideTarget(document, { say: 's', wait: 'next' })).toBeNull()
  })
  it('jsdom 기본(상자 없음)에서는 아무것도 보이지 않는다', () => {
    document.body.innerHTML = `<button data-guide="issues.create">x</button>`
    expect(findGuideTarget(document, { say: 's', target: 'issues.create', wait: 'click' })).toBeNull()
  })
})

/** WBS 실적% 칸은 가로로 굴러가는 영역에 있어, 기본 스크롤(간트를 오늘로 맞춤)에서는 화면 왼쪽 밖(x≈-274)이거나 동결 열(#·작업명) 아래에 깔린다.
 *  그린 상자가 있다는 것만으로 짚으면 동결 열 위에 테두리가 그려진다(2026-12-20 실제 브라우저 점검) */
describe('isGuideOnScreen — 화면 안에 드러나 있고 그 자리를 누르면 이 요소가 맞는가', () => {
  it('화면(뷰포트) 밖이면 false — 왼쪽·오른쪽·위·아래', () => {
    fakeLayout()
    document.body.innerHTML = `
      <div id="l" data-x="-274" data-w="72">왼쪽 밖</div>
      <div id="r" data-x="1030">오른쪽 밖</div>
      <div id="t" data-y="-40">위 밖</div>
      <div id="b" data-y="800">아래 밖</div>
      <div id="in" data-x="500" data-y="300">안</div>`
    for (const id of ['l', 'r', 't', 'b']) expect(isGuideOnScreen(document.getElementById(id)!), id).toBe(false)
    expect(isGuideOnScreen(document.getElementById('in')!)).toBe(true)
  })
  it('보이지 않는 요소(display:none·aria-hidden)는 화면 안 좌표여도 false', () => {
    fakeLayout()
    document.body.innerHTML = `<div data-hidden><div id="a" data-x="10" data-y="10">숨김</div></div><div aria-hidden="true"><div id="b" data-x="10" data-y="10">가림</div></div>`
    expect(isGuideOnScreen(document.getElementById('a')!)).toBe(false)
    expect(isGuideOnScreen(document.getElementById('b')!)).toBe(false)
  })
  it('다른 요소(동결 열 등)에 덮였으면 false, 자기나 그 안의 요소가 맞으면 true', () => {
    fakeLayout()
    document.body.innerHTML = `<div id="sticky" data-x="0">작업명</div><div id="cell" data-x="40" data-y="100"><span id="in">10%</span></div>`
    const cell = document.getElementById('cell')!
    stubHit(() => [document.getElementById('sticky')!, cell])
    expect(isGuideOnScreen(cell)).toBe(false)
    stubHit(() => [document.getElementById('in')!, cell])
    expect(isGuideOnScreen(cell)).toBe(true)
    stubHit(() => [cell])
    expect(isGuideOnScreen(cell)).toBe(true)
    stubHit(() => [])
    expect(isGuideOnScreen(cell)).toBe(false)
  })
  it('따라하기 층(말풍선)은 건너뛰고 그 아래 요소로 판정한다', () => {
    fakeLayout()
    document.body.innerHTML = `<div data-guide-tour><div data-guide-bubble><button id="bb">그만</button></div></div><div id="cell" data-x="40" data-y="100">10%</div><div id="other">x</div>`
    const cell = document.getElementById('cell')!
    stubHit(() => [document.getElementById('bb')!, document.querySelector('[data-guide-bubble]')!, cell])
    expect(isGuideOnScreen(cell)).toBe(true)
    stubHit(() => [document.getElementById('bb')!, document.getElementById('other')!, cell])
    expect(isGuideOnScreen(cell)).toBe(false)
  })
  it('맞혀 보는 자리는 화면 안에 드러난 부분의 가운데다', () => {
    fakeLayout()
    document.body.innerHTML = `<div id="cell" data-x="-40" data-w="80" data-y="100">반쯤 밖</div>`
    const cell = document.getElementById('cell')!
    const hit = stubHit(() => [cell])
    expect(isGuideOnScreen(cell)).toBe(true)
    // 드러난 부분은 x 0~40, y 100~110
    expect(hit).toHaveBeenCalledWith(20, 105)
  })
  it('isGuideVisible 은 그린 상자만 본다 — 짚던 요소를 사용자가 화면 밖으로 굴려도 놓친 것으로 치지 않는다', () => {
    fakeLayout()
    document.body.innerHTML = `<div id="l" data-x="-274" data-w="72">왼쪽 밖</div>`
    expect(isGuideVisible(document.getElementById('l')!)).toBe(true)
  })
})

describe('findGuideTarget·preferredGuideTarget — 화면에 드러난 곳만 짚는다', () => {
  const STEP = { say: 's', target: 'wbs.cell.actual', wait: 'click' as const }
  it('화면 밖·덮인 후보를 건너뛰고 드러난 첫 후보를 고른다', () => {
    fakeLayout()
    document.body.innerHTML = `
      <div data-guide="wbs.cell.actual" id="off" data-x="-274" data-w="72">밖</div>
      <div data-guide="wbs.cell.actual" id="under" data-x="100" data-y="100">덮임</div>
      <div data-guide="wbs.cell.actual" id="ok" data-x="500" data-y="140">보임</div>
      <div id="sticky">작업명</div>`
    stubHit((x) => (x < 300 ? [document.getElementById('sticky')!] : [document.getElementById('ok')!]))
    expect(findGuideTarget(document, STEP)?.id).toBe('ok')
  })
  it('모두 화면 밖이면 null(찾는 중으로 남아 3초 뒤 「찾지 못함」)', () => {
    fakeLayout()
    document.body.innerHTML = `<div data-guide="wbs.cell.actual" data-x="-274" data-w="72">밖</div><div data-guide="wbs.cell.actual" data-x="-274" data-y="40" data-w="72">밖</div>`
    expect(findGuideTarget(document, STEP)).toBeNull()
  })
  it('방금 다룬 칸이 덮였거나 화면 밖이면 먼저 보지 않는다', () => {
    fakeLayout()
    document.body.innerHTML = `<div data-guide="wbs.cell.actual" id="c" data-x="100" data-y="100">10%</div><div id="cover">덮개</div>`
    const c = document.getElementById('c')!
    stubHit(() => [document.getElementById('cover')!])
    expect(preferredGuideTarget(c, STEP)).toBeNull()
    stubHit(() => [c])
    expect(preferredGuideTarget(c, STEP)).toBe(c)
    c.setAttribute('data-x', '-300')
    expect(preferredGuideTarget(c, STEP)).toBeNull()
  })
})

describe('revealGuideTarget — 드러난 후보가 없을 때 첫 후보를 화면 가운데로 굴린다', () => {
  const STEP = { say: 's', target: 'wbs.cell.actual', wait: 'click' as const }
  it('그려진 첫 후보(숨김·aria-hidden 은 건너뜀)를 가로·세로 가운데로 굴리고 그 요소를 돌려준다', () => {
    fakeLayout()
    const scrolled: { id: string; arg: unknown }[] = []
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value(this: HTMLElement, arg: unknown) { scrolled.push({ id: this.id, arg }); this.setAttribute('data-x', '480') },
    })
    document.body.innerHTML = `
      <div data-hidden><div data-guide="wbs.cell.actual" id="h">숨김</div></div>
      <div aria-hidden="true"><div data-guide="wbs.cell.actual" id="a">가림</div></div>
      <div data-guide="wbs.cell.actual" id="first" data-x="-274" data-w="72">밖</div>
      <div data-guide="wbs.cell.actual" id="second" data-x="-274" data-y="40" data-w="72">밖</div>`
    const el = revealGuideTarget(document, STEP)
    expect(el?.id).toBe('first')
    expect(scrolled).toEqual([{ id: 'first', arg: { block: 'center', inline: 'center' } }])
    // 굴린 뒤에는 드러난다
    expect(isGuideOnScreen(el!)).toBe(true)
  })
  it('그려진 후보가 없거나 짚을 곳 없는 단계면 굴리지 않고 null', () => {
    fakeLayout()
    const scroll = vi.fn()
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: scroll })
    document.body.innerHTML = `<div data-hidden><div data-guide="wbs.cell.actual">숨김</div></div>`
    expect(revealGuideTarget(document, STEP)).toBeNull()
    expect(revealGuideTarget(document, { say: 's', wait: 'next' })).toBeNull()
    expect(scroll).not.toHaveBeenCalled()
  })
})
