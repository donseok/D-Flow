// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render } from '../shell/_dom'
import { ScreenTasksCard } from '@/components/chat/ScreenTasksCard'
import { LocaleProvider } from '@/components/providers/LocaleProvider'
import type { ScreenTaskItem } from '@/lib/ai/hints/screen-tasks'
import type { ScreenGuide } from '@/lib/manual/hints'

/** 「이 화면 할 일」 목록 칸(스펙 2026-12-20 §5) — 단독으로 그려 단추가 무엇을 부르는지 본다 */
const ACTUAL: ScreenGuide = {
  task: '내 작업의 실적 입력하기',
  steps: [{ say: '실적% 칸을 누릅니다.', target: 'wbs.cell.actual', wait: 'click' }],
}
const ITEMS: ScreenTaskItem[] = [
  { title: '내 작업의 실적 입력하기', ref: 'wbs#내-작업의-실적-입력하기', guide: ACTUAL },
  { title: '방금 입력 되돌리기', ref: 'wbs#방금-입력-되돌리기', guide: null },
]

function mount(disabled = false, stale = false) {
  const onSend = vi.fn()
  const onGuide = vi.fn()
  const r = render(
    <LocaleProvider>
      <ScreenTasksCard screenName="작업 계획" items={ITEMS} disabled={disabled} stale={stale} onSend={onSend} onGuide={onGuide} />
    </LocaleProvider>,
  )
  const rows = () => [...r.container.querySelectorAll<HTMLElement>('[data-screen-task]')]
  const buttonsIn = (el: ParentNode) => [...el.querySelectorAll<HTMLButtonElement>('button')]
  const byText = (el: ParentNode, text: string) => buttonsIn(el).find((b) => b.textContent?.trim() === text)
  return { ...r, onSend, onGuide, rows, buttonsIn, byText }
}

describe('ScreenTasksCard', () => {
  it('머리에 화면 이름, 줄마다 제목', () => {
    const { container, rows } = mount()
    expect(container.textContent).toContain('「작업 계획」에서 할 수 있는 일')
    expect(rows().map((r) => r.getAttribute('data-screen-task'))).toEqual(['내 작업의 실적 입력하기', '방금 입력 되돌리기'])
  })

  it('[대신 해 줘] 는 「<일>」 해 줘 를 보낸다', () => {
    const { rows, byText, onSend } = mount()
    fireEvent.click(byText(rows()[0], '대신 해 줘')!)
    expect(onSend).toHaveBeenCalledWith('「내 작업의 실적 입력하기」 해 줘')
    fireEvent.click(byText(rows()[1], '대신 해 줘')!)
    expect(onSend).toHaveBeenLastCalledWith('「방금 입력 되돌리기」 해 줘')
  })

  it('[따라하기] 는 각본이 있는 줄에만 있고, 누르면 그 각본으로 시작한다', () => {
    const { rows, byText, onGuide } = mount()
    expect(byText(rows()[1], '따라하기')).toBeUndefined()
    fireEvent.click(byText(rows()[0], '따라하기')!)
    expect(onGuide).toHaveBeenCalledWith(ACTUAL)
  })

  it('마지막 줄 「이 화면 설명해 줘」 는 그 말을 보낸다', () => {
    const { container, byText, onSend } = mount()
    fireEvent.click(byText(container, '이 화면 설명해 줘')!)
    expect(onSend).toHaveBeenCalledWith('이 화면 설명해 줘')
  })

  it('disabled(응답 중)이면 어떤 단추도 콜백을 부르지 않는다', () => {
    const { container, buttonsIn, onSend, onGuide } = mount(true)
    const all = buttonsIn(container)
    expect(all.length).toBe(4)
    for (const b of all) {
      expect(b.disabled).toBe(true)
      fireEvent.click(b)
    }
    expect(onSend).not.toHaveBeenCalled()
    expect(onGuide).not.toHaveBeenCalled()
  })

  it('stale(다른 화면의 목록)이면 단추가 모두 막히고 title 로 까닭을 보인다', () => {
    const { container, buttonsIn, onSend, onGuide } = mount(false, true)
    for (const b of buttonsIn(container)) {
      expect(b.disabled).toBe(true)
      expect(b.title).toBe('다른 화면의 목록입니다 — 「이 화면 할 일」을 다시 눌러 주세요')
      fireEvent.click(b)
    }
    expect(onSend).not.toHaveBeenCalled()
    expect(onGuide).not.toHaveBeenCalled()
  })
})
