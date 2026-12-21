// @vitest-environment jsdom
// 사람 다중 선택기의 「전체 선택」·「전체 해제」(selectAll 옵트인) — 검색 중이면 보이는 사람만 고르고·풀며 글자가 그 사실을 말한다.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))

import { TeamsProvider } from '@/components/app/TeamsProvider'
import { ProjectMemberMultiPicker } from '@/components/members/MemberPicker'
import { IssueAssigneePicker } from '@/components/issues/IssueAssigneePicker'
import { MeetingAttendeePicker } from '@/components/meetings/MeetingAttendeePicker'
import { LocaleProvider } from '@/components/providers/LocaleProvider'
import type { ProjectMember } from '@/lib/domain/types'
import { makeRosterMember } from '../fixtures/rosterMember'

function member(id: string, name: string, team: string | null, opts: { email?: string | null; active?: boolean } = {}): ProjectMember {
  return {
    ...makeRosterMember({
      id, projectId: 'project-1', name, email: opts.email === undefined ? `${id}@example.com` : opts.email,
      team, title: null, roleLabel: null, hasAccount: true, createdAt: '2026-08-02T00:00:00.000Z',
    }),
    ...(opts.active === false ? { active: false } : {}),
  }
}

const MEMBERS: ProjectMember[] = [
  member('a', '가람', 'MES'),
  member('b', '나래', 'ERP'),
  member('c', '다온', 'ERP', { email: null }),
  member('d', '라온', 'PMO'),
  member('z', '하늘', 'PMO', { active: false }),
]

let container: HTMLDivElement
let root: Root
beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

/** 부모처럼 selected 를 들고 onChange 로 갱신한다 — 마지막 onChange 값을 돌려받는다 */
async function renderPicker(initial: string[] = [], selectAll = true) {
  const calls: string[][] = []
  let selected = initial
  const draw = async () => act(async () => root.render(
    <LocaleProvider>
      <TeamsProvider teams={[]}>
        <ProjectMemberMultiPicker members={MEMBERS} selected={selected} selectAll={selectAll}
          onChange={ids => { calls.push(ids); selected = ids; void draw() }}
          searchPlaceholder="이름·팀 검색" selectedSuffix="명 선택" />
      </TeamsProvider>
    </LocaleProvider>,
  ))
  await draw()
  return { calls, current: () => selected }
}

const buttonByText = (s: string) => [...container.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.trim() === s)
async function click(el: HTMLElement | undefined) {
  if (!el) throw new Error('없는 단추')
  await act(async () => el.click())
}
async function typeSearch(value: string) {
  const input = container.querySelector<HTMLInputElement>('input[placeholder="이름·팀 검색"]')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const sorted = (ids: string[]) => [...ids].sort()

describe('ProjectMemberMultiPicker — 전체 선택·전체 해제', () => {
  it('「전체 선택」은 보이는(활성) 사람을 모두 고른다 — 이메일 없는 사람도 고르고, 비활성은 넣지 않는다', async () => {
    const p = await renderPicker()
    await click(buttonByText('전체 선택'))
    expect(sorted(p.current())).toEqual(['a', 'b', 'c', 'd'])
    expect(container.textContent).toContain('4명 선택')
  })

  it('모두 골라져 있으면 「전체 선택」은 잠기고, 「전체 해제」는 모두 푼다', async () => {
    const p = await renderPicker(['a', 'b', 'c', 'd'])
    expect(buttonByText('전체 선택')?.disabled).toBe(true)
    await click(buttonByText('전체 해제'))
    expect(p.current()).toEqual([])
    expect(buttonByText('전체 해제')?.disabled).toBe(true)
  })

  it('검색 중에는 글자가 「검색 결과 전체 선택」으로 바뀌고 보이는 사람만 더한다(이미 고른 다른 사람은 그대로)', async () => {
    const p = await renderPicker(['d'])
    await typeSearch('ERP')
    expect(buttonByText('전체 선택')).toBeUndefined()
    await click(buttonByText('검색 결과 전체 선택'))
    expect(sorted(p.current())).toEqual(['b', 'c', 'd'])
  })

  it('검색 중의 「검색 결과 전체 해제」는 보이는 사람만 푼다', async () => {
    const p = await renderPicker(['a', 'b', 'c', 'd'])
    await typeSearch('ERP')
    await click(buttonByText('검색 결과 전체 해제'))
    expect(sorted(p.current())).toEqual(['a', 'd'])
  })

  it('검색 결과가 없으면 두 단추 모두 잠긴다', async () => {
    await renderPicker(['a'])
    await typeSearch('없는이름')
    expect(buttonByText('검색 결과 전체 선택')?.disabled).toBe(true)
    expect(buttonByText('검색 결과 전체 해제')?.disabled).toBe(true)
  })

  it('selectAll 을 켜지 않으면 단추가 없다(이슈 담당자 선택기)', async () => {
    await renderPicker([], false)
    expect(buttonByText('전체 선택')).toBeUndefined()
    await act(async () => root.render(
      <LocaleProvider><TeamsProvider teams={[]}>
        <IssueAssigneePicker members={MEMBERS} selected={[]} onChange={() => {}} />
      </TeamsProvider></LocaleProvider>,
    ))
    expect(buttonByText('전체 선택')).toBeUndefined()
  })

  it('회의 참석자 선택기는 「전체 선택」을 쓴다', async () => {
    const onChange = vi.fn()
    await act(async () => root.render(
      <LocaleProvider><TeamsProvider teams={[]}>
        <MeetingAttendeePicker members={MEMBERS} selected={[]} onChange={onChange} />
      </TeamsProvider></LocaleProvider>,
    ))
    await click(buttonByText('전체 선택'))
    expect(sorted(onChange.mock.calls[0][0] as string[])).toEqual(['a', 'b', 'c', 'd'])
  })
})
