// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { findGuideTarget, GUIDE_FIND_TIMEOUT_MS, startTour, tourReducer, type TourEvent, type TourState } from '@/lib/ai/guide/tour'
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

/** jsdom 은 배치를 하지 않아 getClientRects 가 늘 비어 있다 — data-hidden 이 없는 요소만 상자 하나를 가진 것으로 흉내 낸다 */
const realRects = HTMLElement.prototype.getClientRects
function fakeLayout() {
  HTMLElement.prototype.getClientRects = function (this: HTMLElement) {
    const hidden = this.closest('[data-hidden]')
    // data-zero — 배치는 됐지만 0×0(빈 칸), data-flat — 높이 0(접힌 줄)
    const width = this.closest('[data-zero]') ? 0 : 10
    const height = this.closest('[data-zero],[data-flat]') ? 0 : 10
    return (hidden ? [] : [{ x: 0, y: 0, width, height }]) as unknown as DOMRectList
  }
}
afterEach(() => { HTMLElement.prototype.getClientRects = realRects; document.body.innerHTML = '' })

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
