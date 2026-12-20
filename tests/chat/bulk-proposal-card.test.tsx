// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render } from '../shell/_dom'
import { BulkProposalCard } from '@/components/chat/BulkProposalCard'
import { LocaleProvider } from '@/components/providers/LocaleProvider'
import type { BulkApplyResult } from '@/lib/ai/commands/apply'
import type { BulkProposal, BulkRow } from '@/lib/ai/commands/types'

/** 펼침 확인 카드(스펙 2026-12-20 §6.1) — 줄마다 체크(기본 전부), 줄을 빼고 적용, 바꿀 줄이 없으면 적용 단추 없음 */
const row = (id: string, name: string, before: number, after = 100): BulkRow => ({
  id, name, phaseName: '설계', ownersText: `${name}팀`, currentActual: before, displayActual: before,
  plannedStart: null, plannedEnd: null, after,
})

const BULK: BulkProposal = {
  kind: 'bulk',
  action: 'complete',
  parent: { id: 'p1', name: '설계 단계', leafCount: 6 },
  actualPct: 100,
  rows: [row('a', '화면 설계', 40), row('b', '표 설계', 0), row('c', '권한 설계', 80)],
  unchanged: 1,
  blocked: [
    { id: 'x', name: '남의 일', reason: 'not_owner' },
    { id: 'y', name: '승인 대기', reason: 'locked' },
  ],
}

type State = 'pending' | 'applied' | 'cancelled' | 'expired'

function mount(proposal: BulkProposal = BULK, state: State = 'pending', result?: BulkApplyResult) {
  const onApply = vi.fn()
  const onCancel = vi.fn()
  const r = render(
    <LocaleProvider>
      <BulkProposalCard proposal={proposal} state={state} result={result} onApply={onApply} onCancel={onCancel} />
    </LocaleProvider>,
  )
  const boxes = () => [...r.container.querySelectorAll<HTMLInputElement>('[data-bulk-row] input[type=checkbox]')]
  const apply = () => r.container.querySelector<HTMLButtonElement>('[data-testid=chat-bulk-apply]')
  const cancel = () => r.container.querySelector<HTMLButtonElement>('[data-testid=chat-bulk-cancel]')
  return { ...r, onApply, onCancel, boxes, apply, cancel, text: () => r.container.textContent ?? '' }
}

describe('BulkProposalCard', () => {
  it('머리에 상위 이름·최하위 수, 줄마다 이름·팀·before → after, 기본 전부 체크', () => {
    const { text, boxes, container } = mount()
    expect(text()).toContain('「설계 단계」 아래 최하위 작업 6개')
    const rows = [...container.querySelectorAll('[data-bulk-row]')]
    expect(rows.map(r => r.getAttribute('data-bulk-row'))).toEqual(['a', 'b', 'c'])
    expect(rows[0].textContent).toContain('화면 설계')
    expect(rows[0].textContent).toContain('화면 설계팀')
    expect(rows[0].textContent).toContain('40%')
    expect(rows[0].textContent).toContain('100%')
    expect(boxes().every(b => b.checked)).toBe(true)
  })

  it('한 줄을 끄고 [적용] → onApply 에 나머지 id 만(줄 순서)', () => {
    const { boxes, apply, onApply } = mount()
    fireEvent.click(boxes()[1])
    expect(boxes()[1].checked).toBe(false)
    fireEvent.click(apply()!)
    expect(onApply).toHaveBeenCalledWith(['a', 'c'])
  })

  it('체크가 0 이면 [적용] 이 눌리지 않는다', () => {
    const { boxes, apply, onApply } = mount()
    for (const b of boxes()) fireEvent.click(b)
    expect(apply()!.disabled).toBe(true)
    fireEvent.click(apply()!)
    expect(onApply).not.toHaveBeenCalled()
  })

  it('[취소] → onCancel', () => {
    const { cancel, onCancel } = mount()
    fireEvent.click(cancel()!)
    expect(onCancel).toHaveBeenCalledTimes(1)
  })

  it('이미 같은 값·바꿀 수 없음(까닭별) 건수를 적는다', () => {
    const { text } = mount()
    expect(text()).toContain('이미 같은 값 1건')
    expect(text()).toContain('바꿀 수 없음 2건 — 내 팀 담당 아님 1 · 승인 단계로만 완료 1')
  })

  it('0건 까닭은 숨기고, 이미 같은 값 0건 줄도 숨긴다', () => {
    const { text } = mount({ ...BULK, unchanged: 0, blocked: [{ id: 'x', name: '남의 일', reason: 'not_owner' }] })
    expect(text()).not.toContain('이미 같은 값')
    expect(text()).toContain('바꿀 수 없음 1건 — 내 팀 담당 아님 1')
    expect(text()).not.toContain('승인 단계로만 완료')
  })

  it('rows 0 → 적용 단추 없음 + "바꿀 작업이 없습니다" + 까닭별 건수', () => {
    const { apply, text } = mount({ ...BULK, rows: [], unchanged: 4 })
    expect(apply()).toBeNull()
    expect(text()).toContain('바꿀 작업이 없습니다')
    expect(text()).toContain('이미 같은 값 4건')
    expect(text()).toContain('바꿀 수 없음 2건')
  })

  it('expired → 모두 잠기고 다시 요청하라는 문구', () => {
    const { boxes, apply, cancel, text, onApply } = mount(BULK, 'expired')
    expect(text()).toContain('새로 고침으로 닫힌 제안입니다 — 다시 요청해 주세요')
    expect(boxes().every(b => b.disabled)).toBe(true)
    expect(apply()!.disabled).toBe(true)
    expect(cancel()!.disabled).toBe(true)
    fireEvent.click(apply()!)
    expect(onApply).not.toHaveBeenCalled()
  })

  it('applied + 결과 → 적용·실패 건수와 줄마다 까닭(충돌은 충돌 문구)', () => {
    const result: BulkApplyResult = {
      applied: [{ id: 'a', name: '화면 설계' }],
      failed: [
        { id: 'b', name: '표 설계', error: '권한이 없습니다' },
        { id: 'c', name: '권한 설계', conflict: true },
        { id: 'd', name: '끊긴 설계' },
      ],
    }
    const { text, boxes, apply } = mount(BULK, 'applied', result)
    expect(text()).toContain('적용 1건 · 실패 3건')
    expect(text()).toContain('표 설계: 권한이 없습니다')
    // 충돌·까닭 없음 문구는 결과가 아니라 사전에서 그린다
    expect(text()).toContain('권한 설계: 그새 다른 사람이 바꿨습니다')
    expect(text()).toContain('끊긴 설계: 저장하지 못했습니다')
    expect(boxes().every(b => b.disabled)).toBe(true)
    expect(apply()!.disabled).toBe(true)
  })

  it('cancelled → 잠기고 취소됨', () => {
    const { text, apply } = mount(BULK, 'cancelled')
    expect(text()).toContain('취소됨')
    expect(apply()!.disabled).toBe(true)
  })

  it('[적용] 을 누른 뒤에는 다시 누를 수 없다(두 번 적용 방지)', () => {
    const { apply, onApply } = mount()
    fireEvent.click(apply()!)
    fireEvent.click(apply()!)
    expect(onApply).toHaveBeenCalledTimes(1)
  })
})
