import { describe, expect, it } from 'vitest'
import { screenRequest } from '@/lib/ai/chat/screen'
import type { NavGroup } from '@/lib/nav/registry'

const groups: NavGroup[] = [{ group: 'p.plan', items: [
  { id: 'p.wbs', href: '/p/p1/wbs', label: '작업 계획', icon: 'ListTree' },
  { id: 'p.issues', href: '/p/p1/issues', label: '이슈', icon: 'CircleAlert' },
] }]
const ask = (text: string) => screenRequest(text, '/p/p1/wbs', groups, k => k)

describe('현재 메뉴 기반 화면 도우미', () => {
  it('현재 화면 이름과 직접 물어본 검색어를 구분한다', () => {
    expect(ask('이 화면 사용법')).toEqual({ kind: 'help', query: '작업 계획' })
    expect(ask('이슈 사용법 알려줘')).toEqual({ kind: 'help', query: '이슈' })
  })
  it('셸이 제공한 항목만 연결한다', () => {
    expect(ask('이슈 화면으로 이동해줘')).toEqual({ kind: 'navigate', links: [{ title: '이슈', href: '/p/p1/issues' }] })
    expect(ask('WBS 열어줘')).toMatchObject({ links: [{ href: '/p/p1/wbs' }] })
    expect(ask('관리 페이지 열어줘')).toEqual({ kind: 'navigate', links: [] })
    expect(ask('https://example.test 열어줘')).toEqual({ kind: 'navigate', links: [] })
  })
  it('일반 질문과 업무 명령은 기존 파이프라인으로 보낸다', () => {
    expect(ask('이번 주 업무 평가')).toBeNull()
    expect(ask('기획 실적 80으로 올려줘')).toBeNull()
  })
})
