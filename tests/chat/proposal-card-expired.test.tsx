// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render } from '../shell/_dom'

/* 예/아니요 제안 카드의 expired(대화를 되살릴 때 닫은 카드, 길잡이 2차 §7.1) — 문구를 보이고 단추를 모두 잠근다 */
vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(''),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}))
vi.mock('@/app/actions/wbs', () => ({ updateActual: vi.fn(), updateWbsFields: vi.fn() }))
import { ProposalCard } from '@/components/chat/AssistantChat'
import { LocaleProvider } from '@/components/providers/LocaleProvider'
import type { CommandCandidate } from '@/lib/ai/commands/types'

type Msg = Parameters<typeof ProposalCard>[0]['msg']
const target: CommandCandidate = {
  id: 'd1', name: '화면 설계', phaseName: '설계', ownersText: 'A', currentActual: 40, displayActual: 40, plannedStart: null, plannedEnd: null,
}

function mount(msg: Msg) {
  const onApply = vi.fn()
  const onPick = vi.fn()
  const onCancel = vi.fn()
  const r = render(<LocaleProvider><ProposalCard msg={msg} onApply={onApply} onPick={onPick} onCancel={onCancel} /></LocaleProvider>)
  return { ...r, onApply, onPick, onCancel, buttons: () => [...r.container.querySelectorAll<HTMLButtonElement>('button')] }
}

describe('ProposalCard — expired', () => {
  it('예/아니요 카드: 닫힌 문구 + [적용]·[취소] 잠김', () => {
    const { container, buttons, onApply, onCancel } = mount({
      id: 1, role: 'assistant', content: '', command: '화면 설계 완료', proposalState: 'expired',
      proposal: {
        kind: 'proposal', action: 'complete', target, params: { actualPct: 100 },
        changes: [{ field: 'actual_pct', label: '실적', before: '40%', after: '100%' }],
      },
    })
    expect(container.textContent).toContain('새로 고침으로 닫힌 제안입니다 — 다시 요청해 주세요')
    expect(buttons()).toHaveLength(2)
    for (const b of buttons()) {
      expect(b.disabled).toBe(true)
      fireEvent.click(b)
    }
    expect(onApply).not.toHaveBeenCalled()
    expect(onCancel).not.toHaveBeenCalled()
  })

  it('되묻기 단추: 닫힌 문구 + 단추 잠김', () => {
    const { container, buttons, onPick } = mount({
      id: 2, role: 'assistant', content: '', command: '설계 완료', proposalState: 'expired',
      proposal: { kind: 'disambiguate', targetQuery: '설계', candidates: [target, { ...target, id: 'd2', name: '표 설계' }] },
    })
    expect(container.textContent).toContain('새로 고침으로 닫힌 제안입니다 — 다시 요청해 주세요')
    expect(buttons().every(b => b.disabled)).toBe(true)
    fireEvent.click(buttons()[0])
    expect(onPick).not.toHaveBeenCalled()
  })

  it('pending 이면 닫힌 문구가 없다', () => {
    const { container } = mount({
      id: 3, role: 'assistant', content: '', command: '설계 완료', proposalState: 'pending',
      proposal: { kind: 'disambiguate', targetQuery: '설계', candidates: [target] },
    })
    expect(container.textContent).not.toContain('새로 고침으로 닫힌 제안입니다')
  })
})

describe('ProposalCard — 날짜 명령의 최하위 고르기(pick_leaf)', () => {
  it('최하위 단추마다 시작~종료 날짜를 보인다(없으면 미정) — 어느 작업의 날짜인지 보고 고르게', () => {
    const { buttons } = mount({
      id: 4, role: 'assistant', content: '', command: '설계 종료일 8월 31일로', proposalState: 'pending',
      proposal: {
        kind: 'pick_leaf', parent: { id: 'p', name: '설계', leafCount: 2 },
        leaves: [{ ...target, plannedStart: '2026-07-01', plannedEnd: '2026-07-31' }, { ...target, id: 'd2', name: '표 설계' }],
      },
    })
    expect(buttons()[0].textContent).toContain('2026-07-01~2026-07-31')
    expect(buttons()[1].textContent).toContain('미정~미정')
  })

  it('되묻기(disambiguate) 단추에는 날짜를 붙이지 않는다', () => {
    const { buttons } = mount({
      id: 5, role: 'assistant', content: '', command: '설계 완료', proposalState: 'pending',
      proposal: { kind: 'disambiguate', targetQuery: '설계', candidates: [{ ...target, plannedStart: '2026-07-01', plannedEnd: '2026-07-31' }] },
    })
    expect(buttons()[0].textContent).not.toContain('2026-07-01')
  })
})
