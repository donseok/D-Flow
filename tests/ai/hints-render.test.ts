import { describe, expect, it } from 'vitest'
import {
  composeScreenPayload, HINT_CARD_MARK, HINT_CARD_MAX, HINT_INDEX_MARK, labelOfGroups, openableScreenIds,
  openedScreenPayload, questionScreenPayload, renderScreenCard, renderScreenIndex, screenIdForHref, type LabelOf,
} from '@/lib/ai/hints/render'
import type { ScreenHint } from '@/lib/manual/hints'
import type { NavGroup } from '@/lib/nav/registry'
import { NAV_ITEM_IDS, type NavItemId } from '@/lib/nav/ids'
import { screenHintsFor } from '@/lib/manual/helpServer'
import { t } from '@/lib/i18n/dict'

const NAMES: Partial<Record<NavItemId, string>> = {
  'p.wbs': '작업 계획', 'p.issues': '이슈', 'p.weekly': '주간보고', 'p.wiki': '위키', 'ws.home': '홈',
}
const plainLabel: LabelOf = id => NAMES[id] ?? id

function hint(over: Partial<ScreenHint> & { id: NavItemId }): ScreenHint {
  return {
    chapter: 'wbs', desc: '설명', keywords: [], notFor: [], next: [], tasks: [], sections: [], terms: {}, guides: [],
    ...over,
  }
}

const WBS = hint({
  id: 'p.wbs',
  desc: '작업을 표·간트·보드로 보고 진척을 입력합니다',
  keywords: ['간트', '일정표'],
  notFor: [{ task: '이슈 등록·처리', screen: 'p.issues' }, { task: '위키 쓰기', screen: 'p.wiki' }],
  next: ['p.weekly', 'p.issues'],
  tasks: [{ title: '진척 입력하기', ref: 'wbs#진척-입력하기' }],
  sections: [{ title: '표 보기', ref: 'wbs#표-보기' }, { title: '간트 보기', ref: 'wbs#간트-보기' }],
  terms: { 실적: '작업의 실제 진척(%)' },
})

describe('renderScreenCard', () => {
  it('설계 §5.2 의 줄 순서로 그리고 표지를 앞에 둔다', () => {
    const card = renderScreenCard(WBS, plainLabel)
    expect(card.split('\n')).toEqual([
      HINT_CARD_MARK,
      '# 작업 계획 (p.wbs)',
      '하는 일: 작업을 표·간트·보드로 보고 진척을 입력합니다',
      '아닌 때: 이슈 등록·처리 → 이슈(p.issues) / 위키 쓰기 → 위키(p.wiki)',
      '작업 순서: 진척 입력하기 → help read wbs#진척-입력하기',
      '절: 표 보기 · 간트 보기',
      '다음 화면: 주간보고(p.weekly), 이슈(p.issues)',
      '낱말: 실적 = 작업의 실제 진척(%)',
    ])
  })

  it('라벨 덮어쓰기를 카드 제목에 쓴다', () => {
    const labelOf: LabelOf = id => (id === 'p.wbs' ? '공정표' : id === 'p.issues' ? '문제 관리' : plainLabel(id))
    const lines = renderScreenCard(WBS, labelOf).split('\n')
    expect(lines[1]).toBe('# 공정표 (p.wbs)')
    expect(lines.find(l => l.startsWith('아닌 때:'))).toContain('이슈 등록·처리 → 문제 관리(p.issues)')
  })

  it('빈 칸은 줄째 뺀다', () => {
    const card = renderScreenCard(hint({ id: 'ws.home', desc: '첫 화면' }), plainLabel)
    expect(card).toBe(`${HINT_CARD_MARK}\n# 홈 (ws.home)\n하는 일: 첫 화면`)
  })

  it('보이지 않는 화면을 가리키는 아닌 때·다음 화면은 뺀다(visible 이 있을 때만)', () => {
    const visible = new Set(['p.wbs', 'p.weekly'])
    const card = renderScreenCard(WBS, plainLabel, visible)
    expect(card).not.toContain('p.issues')
    expect(card).not.toContain('p.wiki')
    expect(card).not.toContain('아닌 때:')
    expect(card).toContain('다음 화면: 주간보고(p.weekly)')
    // visible 을 안 주면 모두 둔다
    expect(renderScreenCard(WBS, plainLabel)).toContain('p.wiki')
  })

  it(`길이는 ${1000}자 이하 — 넘치면 절 줄이 먼저 빠지고 작업 순서는 남는다`, () => {
    const big = hint({
      ...WBS,
      sections: Array.from({ length: 80 }, (_, i) => ({ title: `아주 긴 절 제목 ${i}`, ref: `wbs#s${i}` })),
    })
    const card = renderScreenCard(big, plainLabel)
    expect(HINT_CARD_MAX).toBe(1000)
    expect(card.length).toBeLessThanOrEqual(1000)
    expect(card).not.toContain('절:')
    expect(card).toContain('작업 순서:')
    expect(card).toContain('낱말:')   // 절만 빼도 들어가면 낱말은 남는다
  })

  it('절을 빼도 넘치면 낱말 → 다음 화면 → 아닌 때 순으로 뺀다', () => {
    const terms = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`낱말${i}`, '꽤 긴 뜻 풀이 글입니다']))
    const card = renderScreenCard(hint({ ...WBS, terms }), plainLabel)
    expect(card.length).toBeLessThanOrEqual(1000)
    expect(card).not.toContain('낱말:')
    expect(card).toContain('다음 화면:')
    expect(card).toContain('아닌 때:')
    expect(card).toContain('작업 순서:')
  })
})

describe('renderScreenIndex', () => {
  const hints = [
    WBS,
    hint({ id: 'p.issues', desc: '이슈를 등록하고 처리합니다' }),
    hint({ id: 'p.wiki', desc: '위키 문서', projectOnly: true }),
    hint({ id: 'ws.home', desc: '첫 화면', keywords: ['대시보드'] }),
  ]

  it('visible 밖의 비-projectOnly 화면은 넣지 않고, projectOnly 는 묶음 머리 아래에 둔다', () => {
    const text = renderScreenIndex(hints, new Set(['p.wbs', 'ws.home']), plainLabel)
    expect(text.split('\n')).toEqual([
      HINT_INDEX_MARK,
      'p.wbs 작업 계획 — 작업을 표·간트·보드로 보고 진척을 입력합니다 (찾는 말: 간트, 일정표)',
      'ws.home 홈 — 첫 화면 (찾는 말: 대시보드)',
      '프로젝트 화면 — 프로젝트를 연 뒤, 프로젝트에 따라 꺼져 있을 수 있음:',
      'p.wiki 위키 — 위키 문서',
    ])
    expect(text).not.toContain('p.issues')
  })

  it('넣을 화면이 없으면 빈 글', () => {
    expect(renderScreenIndex(hints.filter(h => !h.projectOnly), new Set(), plainLabel)).toBe('')
  })

  it('실제 매뉴얼의 화면 목록(모든 화면이 보일 때)은 4,000자 이하 — 질문의 화면 부분(SCREEN_MAX)에서 화면 JSON 몫을 조용히 먹지 않게', () => {
    // 모든 장을 보는 플랫폼 관리자, 프로젝트 안(projectOnly 없음), 셸에 모든 화면이 있다고 본다 — 가장 긴 경우
    const real = screenHintsFor('platformAdmin', { projectId: 'p1', wsModules: new Set() })
    expect(real.length).toBe(NAV_ITEM_IDS.length)
    const text = renderScreenIndex(real, new Set(NAV_ITEM_IDS), labelOfGroups([], t))
    expect(text.split('\n').length).toBe(NAV_ITEM_IDS.length + 1)
    expect(text.length).toBeLessThanOrEqual(4000)
  })
})

describe('composeScreenPayload', () => {
  it('목록 → 카드 → 화면 JSON 순으로, 없는 것은 빼고 빈 줄로 잇는다', () => {
    expect(composeScreenPayload({ index: 'I', card: 'C', screenJson: '{}' })).toBe('I\n\nC\n\n{}')
    expect(composeScreenPayload({ index: null, card: 'C', screenJson: '{}' })).toBe('C\n\n{}')
    expect(composeScreenPayload({ index: '', screenJson: '{}' })).toBe('{}')
  })
})

describe('labelOfGroups·openableScreenIds', () => {
  const groups: NavGroup[] = [{
    group: 'p.plan',
    items: [
      { id: 'p.wbs', href: '/p/1/wbs', label: '공정표', icon: 'x' },
      { id: 'p.issues', href: '/p/1/issues', label: { key: 'nav.issues' }, icon: 'x' },
    ],
  }]

  it('셸 그룹의 라벨(문자열·사전 키)을 쓰고, 없으면 기본 라벨 키를 푼다', () => {
    const t = (k: string) => `T(${k})`
    const labelOf = labelOfGroups(groups, t)
    expect(labelOf('p.wbs')).toBe('공정표')
    expect(labelOf('p.issues')).toBe('T(nav.issues)')
    expect(labelOf('p.weekly')).toMatch(/^T\(nav\./)
  })

  it('워크스페이스 범위(셸에 p.* 없음): 열 수 있는 화면 = 셸 항목 + projectOnly 힌트', () => {
    const wsGroups: NavGroup[] = [{ group: 'ws.main', items: [{ id: 'ws.home', href: '/w/a', label: '홈', icon: 'x' }] }]
    const ids = openableScreenIds(wsGroups, [hint({ id: 'p.wiki', projectOnly: true }), hint({ id: 'p.weekly' })])
    expect([...ids].sort()).toEqual(['p.wiki', 'ws.home'])
  })

  it('프로젝트 범위(셸에 p.* 있음): 낡은 projectOnly 힌트는 넣지 않는다 — 이 프로젝트에서 꺼진 모듈이 열려 보이지 않게', () => {
    // 워크스페이스에서 받은 힌트가 프로젝트로 건너간 뒤 아직 다시 받지 않은 턴
    const ids = openableScreenIds(groups, [hint({ id: 'p.wiki', projectOnly: true }), hint({ id: 'p.wbs', projectOnly: true })])
    expect([...ids].sort()).toEqual(['p.issues', 'p.wbs'])
  })
})

describe('questionScreenPayload·openedScreenPayload·screenIdForHref', () => {
  const groups: NavGroup[] = [{
    group: 'p.plan',
    items: [
      { id: 'p.wbs', href: '/p/1/wbs', label: '작업 계획', icon: 'x' },
      { id: 'p.issues', href: '/p/1/issues', label: '이슈', icon: 'x' },
    ],
  }]
  const hints = [WBS, hint({ id: 'p.issues', desc: '이슈 목록' }), hint({ id: 'p.wiki', desc: '위키 문서' })]

  it('질문: [화면 목록] → 현재 화면 [지금 화면 안내] → JSON. 셸에 없는 화면은 목록·카드 이웃에서 빠진다', () => {
    const out = questionScreenPayload({ hints, groups, labelOf: plainLabel, screenId: 'p.wbs', screenJson: '{"t":1}' })
    const [index, card, json] = out.split('\n\n')
    expect(index.split('\n')[0]).toBe(HINT_INDEX_MARK)
    expect(index).toContain('p.wbs 작업 계획')
    expect(index).not.toContain('p.wiki')
    expect(card.split('\n').slice(0, 2)).toEqual([HINT_CARD_MARK, '# 작업 계획 (p.wbs)'])
    expect(card).not.toContain('위키(p.wiki)')
    expect(json).toBe('{"t":1}')
  })

  it('질문(프로젝트 범위, 낡은 projectOnly 힌트): 셸에 없는 화면은 목록에서 빠지고, 셸에 있는 화면은 "프로젝트 화면" 묶음이 아닌 본 목록에', () => {
    const stale = [hint({ ...WBS, projectOnly: true }), hint({ id: 'p.issues', desc: '이슈 목록', projectOnly: true }), hint({ id: 'p.wiki', desc: '위키 문서', projectOnly: true })]
    const out = questionScreenPayload({ hints: stale, groups, labelOf: plainLabel, screenId: 'p.wbs', screenJson: '{}' })
    const index = out.split('\n\n')[0].split('\n')
    expect(index[0]).toBe(HINT_INDEX_MARK)
    expect(index.some(l => l.startsWith('p.wbs 작업 계획'))).toBe(true)
    expect(index.some(l => l.startsWith('p.issues 이슈'))).toBe(true)
    expect(out).not.toContain('p.wiki')
    expect(out).not.toContain('프로젝트 화면 —')
  })

  it('질문(워크스페이스 범위): projectOnly 힌트는 "프로젝트 화면" 묶음에 남는다', () => {
    const wsGroups: NavGroup[] = [{ group: 'ws.main', items: [{ id: 'ws.home', href: '/w/a', label: '홈', icon: 'x' }] }]
    const wsHints = [hint({ id: 'ws.home', desc: '첫 화면' }), hint({ id: 'p.wiki', desc: '위키 문서', projectOnly: true })]
    const index = questionScreenPayload({ hints: wsHints, groups: wsGroups, labelOf: plainLabel, screenId: null, screenJson: '{}' }).split('\n\n')[0].split('\n')
    expect(index).toEqual([HINT_INDEX_MARK, 'ws.home 홈 — 첫 화면', expect.stringMatching(/^프로젝트 화면 —/), 'p.wiki 위키 — 위키 문서'])
  })

  it('질문: 현재 화면 힌트가 없으면 카드 없이 목록과 JSON 만', () => {
    const out = questionScreenPayload({ hints, groups, labelOf: plainLabel, screenId: null, screenJson: '{}' })
    expect(out.startsWith(HINT_INDEX_MARK)).toBe(true)
    expect(out).not.toContain(HINT_CARD_MARK)
    expect(out.endsWith('\n\n{}')).toBe(true)
  })

  it('화면 이동 결과: 목록 없이 새 화면 카드 + JSON, 힌트가 없으면 JSON 그대로', () => {
    const out = openedScreenPayload({ hints, groups, labelOf: plainLabel, screenId: 'p.issues', screenJson: '{}' })
    expect(out).toBe(`${HINT_CARD_MARK}\n# 이슈 (p.issues)\n하는 일: 이슈 목록\n\n{}`)
    expect(openedScreenPayload({ hints, groups, labelOf: plainLabel, screenId: 'p.wiki', screenJson: '{}' })).toBe('{}')
    expect(openedScreenPayload({ hints: [], groups, labelOf: plainLabel, screenId: 'p.wbs', screenJson: '{}' })).toBe('{}')
  })

  it('화면 id: 셸 항목으로 먼저, 셸이 아직 바뀌지 않았으면 프로젝트 경로 조각의 모듈로', () => {
    expect(screenIdForHref('/p/1/issues', groups)).toBe('p.issues')
    expect(screenIdForHref('/p/2/wbs', [])).toBe('p.wbs')
    expect(screenIdForHref('/p/2/issues', [])).toBe('p.issues')
    expect(screenIdForHref('/account', [])).toBeNull()
  })
})

describe('AssistantChat 의 menu_cli 힌트', () => {
  it('runMenu 는 보낼 때 잡은 ctx 가 아니라 최신 힌트(hintsRef)를 읽는다 — 턴 중 범위가 바뀌어 다시 받은 힌트를 쓰게', async () => {
    const { readFileSync } = await import('node:fs')
    const src = readFileSync('src/components/chat/AssistantChat.tsx', 'utf8')
    const block = /runMenu: cmd => runMenuCli\(cmd, \{([\s\S]*?)\n\s*helpText:/.exec(src)?.[1]
    expect(block).toBeDefined()
    expect(block).toMatch(/hints: hintsRef\.current,/)
    expect(block).not.toContain('ctx?.hints')
  })
})
