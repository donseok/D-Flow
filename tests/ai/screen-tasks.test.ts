import { describe, expect, it } from 'vitest'
import { screenTasksFor } from '@/lib/ai/hints/screen-tasks'
import { chatRequestHistory } from '@/lib/ai/chat/history'
import type { ScreenGuide, ScreenHint } from '@/lib/manual/hints'
import type { NavItemId } from '@/lib/nav/ids'

/** 「이 화면 할 일」 목록(스펙 2026-12-20 §5) — AI 를 부르지 않고 지금 화면 힌트의 tasks 로 만든다 */
function hint(over: Partial<ScreenHint> & { id: NavItemId }): ScreenHint {
  return {
    chapter: 'wbs', desc: '설명', keywords: [], notFor: [], next: [], tasks: [], sections: [], terms: {}, guides: [],
    ...over,
  }
}

const ACTUAL: ScreenGuide = {
  task: '내 작업의 실적 입력하기',
  steps: [{ say: '실적% 칸을 누릅니다.', target: 'wbs.cell.actual', wait: 'click' }],
}
const FILTER: ScreenGuide = {
  task: '보고 싶은 작업만 보기',
  steps: [{ say: '보기 단추를 누릅니다.', wait: 'next' }],
}
const WBS = hint({
  id: 'p.wbs',
  tasks: [
    { title: '내 작업의 실적 입력하기', ref: 'wbs#내-작업의-실적-입력하기' },
    { title: '보고 싶은 작업만 보기', ref: 'wbs#보고-싶은-작업만-보기' },
    { title: '방금 입력 되돌리기', ref: 'wbs#방금-입력-되돌리기' },
  ],
  // 순서를 일부러 뒤집어 둔다 — 목록 순서는 tasks 를 따른다
  guides: [FILTER, ACTUAL],
})
const ISSUES = hint({ id: 'p.issues', chapter: 'issues', tasks: [{ title: '이슈 등록하기', ref: 'issues#이슈-등록하기' }] })

describe('screenTasksFor', () => {
  it('지금 화면 힌트의 tasks 순서 그대로, 제목이 같은 각본이 있으면 붙이고 없으면 null', () => {
    expect(screenTasksFor([ISSUES, WBS], 'p.wbs')).toEqual([
      { title: '내 작업의 실적 입력하기', ref: 'wbs#내-작업의-실적-입력하기', guide: ACTUAL },
      { title: '보고 싶은 작업만 보기', ref: 'wbs#보고-싶은-작업만-보기', guide: FILTER },
      { title: '방금 입력 되돌리기', ref: 'wbs#방금-입력-되돌리기', guide: null },
    ])
  })

  it('각본은 힌트의 객체 그대로 — 따라하기가 같은 참조를 받아 다시 그리지 않게', () => {
    expect(screenTasksFor([WBS], 'p.wbs')[0].guide).toBe(ACTUAL)
  })

  it('화면 id 가 null 이거나 힌트에 없으면 빈 목록', () => {
    expect(screenTasksFor([WBS], null)).toEqual([])
    expect(screenTasksFor([WBS], 'p.wiki')).toEqual([])
    expect(screenTasksFor([], 'p.wbs')).toEqual([])
  })

  it('projectOnly 힌트(프로젝트를 고른 뒤에야 열 수 있는 화면)는 빈 목록', () => {
    expect(screenTasksFor([{ ...WBS, projectOnly: true }], 'p.wbs')).toEqual([])
  })

  it('tasks 가 빈 화면은 빈 목록', () => {
    expect(screenTasksFor([hint({ id: 'p.wiki' })], 'p.wiki')).toEqual([])
  })
})

describe('chatRequestHistory — AI 로 보내는 이력', () => {
  it('「이 화면 할 일」 목록 칸·코드·바뀐 내용·오류는 빼고 role·content 만 남긴다', () => {
    const messages = [
      { kind: 'user' as const, role: 'user' as const, content: '안녕', id: 1 },
      { kind: 'tasks' as const, role: 'assistant' as const, content: '', id: 2 },
      { kind: 'code' as const, role: 'assistant' as const, content: 'x()', id: 3 },
      { kind: 'changes' as const, role: 'assistant' as const, content: '', id: 4 },
      { kind: 'error' as const, role: 'assistant' as const, content: '오류', id: 5 },
      { role: 'assistant' as const, content: '답', id: 6 },
      { kind: 'assistant' as const, role: 'assistant' as const, content: '「이슈 등록하기」 따라하기를 마쳤습니다.', id: 7 },
    ]
    expect(chatRequestHistory(messages)).toEqual([
      { role: 'user', content: '안녕' },
      { role: 'assistant', content: '답' },
      { role: 'assistant', content: '「이슈 등록하기」 따라하기를 마쳤습니다.' },
    ])
  })
})
