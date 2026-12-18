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
  it('화면 힌트의 찾는 말(keywords)로도 화면을 연결한다', () => {
    const keywords = new Map([['p.wbs', ['간트', '일정 표']], ['p.wiki', ['문서']]] as const)
    const withKw = (text: string) => screenRequest(text, '/p/p1/wbs', groups, k => k, keywords)
    expect(withKw('간트 열어줘')).toEqual({ kind: 'navigate', links: [{ title: '작업 계획', href: '/p/p1/wbs' }] })
    expect(withKw('일정표 열어줘')).toEqual({ kind: 'navigate', links: [{ title: '작업 계획', href: '/p/p1/wbs' }] })
    // 셸에 없는 화면(꺼진 모듈)의 찾는 말은 연결하지 않는다
    expect(withKw('문서 열어줘')).toEqual({ kind: 'navigate', links: [] })
    // 이름이 정확히 같은 화면이 찾는 말보다 앞선다
    const clash = new Map([['p.wbs', ['이슈']]] as const)
    expect(screenRequest('이슈 열어줘', '/p/p1/wbs', groups, k => k, clash)).toEqual({ kind: 'navigate', links: [{ title: '이슈', href: '/p/p1/issues' }] })
    // 맵이 없으면 이전과 같다
    expect(ask('간트 열어줘')).toEqual({ kind: 'navigate', links: [] })
  })
  it('일반 질문과 업무 명령은 기존 파이프라인으로 보낸다', () => {
    expect(ask('이번 주 업무 평가')).toBeNull()
    expect(ask('기획 실적 80으로 올려줘')).toBeNull()
  })
})
