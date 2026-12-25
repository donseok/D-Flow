import { describe, it, expect } from 'vitest'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { renderHints } from '../../scripts/manual-build.mjs'
import { manualChapters } from '@/lib/manual/chapters'
import { parseChapter } from '@/lib/manual/parse'
import { SCREEN_HINT_SOURCES, validateHints, GUIDE_LIMITS, type ScreenHintSource, type ScreenGuide, type GuideStep } from '@/lib/manual/hints'
import { screenHintsFor, type HelpSources } from '@/lib/manual/helpServer'
import { NAV_ITEM_IDS } from '@/lib/nav/ids'

const ROOT = process.cwd()

/** 검사용 장 — 절 제목 셋 */
const CHAPTER = parseChapter('04-wbs.md', `---
title: WBS와 간트
part: daily
audience: member
summary: 작업 계획 화면입니다.
screens:
  - id: p.wbs
    desc: 들여쓴 줄은 장 머리말로 읽히지 않는다
    summary: 이 값이 장 요약을 덮으면 안 된다
---

들어가는 말.

## 실적 입력하기

본문.

### 일정 보기

본문.

## 보기 바꾸기

본문.

## 작업 찾기

본문.

## 되돌리기

본문.
`)

/** 오류·경고가 하나도 없는 기준 항목 — 시험마다 한 칸만 망가뜨린다 */
function base(over: Partial<ScreenHintSource> = {}): ScreenHintSource {
  return {
    id: 'p.wbs', chapter: 'wbs',
    desc: '작업을 표·간트·보드로 보고 진척을 입력합니다',
    keywords: ['간트'],
    notFor: [{ task: '이슈 등록', screen: 'p.issues' }],
    next: ['p.weekly'],
    tasks: ['실적 입력하기'],
    terms: { 실적: '작업의 실제 진척(%)' },
    tests: [{ q: '실적은 어디서 넣나요?', section: '실적 입력하기' }, { q: '일정은 어디서 보나요?', section: '일정 보기' }],
    guides: [],
    ...over,
  }
}

function expectOneError(sources: ScreenHintSource[], ...parts: (string | RegExp)[]) {
  const { errors } = validateHints([CHAPTER], sources)
  expect(errors).toHaveLength(1)
  for (const p of parts) expect(errors[0]).toMatch(p)
}

describe('화면 힌트 원천(장 머리말 screens)', () => {
  it('생성물이 원본과 같다(다르면 npm run manual:build)', () => {
    expect(readFileSync(join(ROOT, 'src/content/manual/hints.generated.json'), 'utf8')).toBe(renderHints(ROOT))
  })

  it('p.wbs 보강을 읽는다', () => {
    const wbs = SCREEN_HINT_SOURCES.find((s) => s.id === 'p.wbs')
    expect(wbs?.chapter).toBe('wbs')
    expect(wbs?.keywords).toContain('간트')
  })

  it('실제 매뉴얼 보강에 오류가 없다', () => {
    expect(validateHints(manualChapters(), SCREEN_HINT_SOURCES).errors).toEqual([])
  })

  it('실제 매뉴얼 보강에 경고가 없다', () => {
    expect(validateHints(manualChapters(), SCREEN_HINT_SOURCES).warnings).toEqual([])
  })

  it('여러 화면에 같은 낱말(terms)이 있으면 뜻도 같다(한 낱말이 화면마다 다른 것을 가리키지 않게)', () => {
    const meaning = new Map<string, { id: string; text: string }>()
    const clashes: string[] = []
    for (const s of SCREEN_HINT_SOURCES) for (const [term, text] of Object.entries(s.terms)) {
      const first = meaning.get(term)
      if (!first) meaning.set(term, { id: s.id, text })
      else if (first.text !== text) clashes.push(`${term}: ${first.id}「${first.text}」 ≠ ${s.id}「${text}」`)
    }
    expect(clashes).toEqual([])
  })

  it('플랫폼 관리자 전용 화면(사용 현황)은 설명에 그렇다고 적는다(30장 독자인 워크스페이스 관리자가 열지 못하는 화면)', () => {
    expect(SCREEN_HINT_SOURCES.find((s) => s.id === 'ws.usage')?.desc).toContain('플랫폼 관리자 전용')
    expect(SCREEN_HINT_SOURCES.find((s) => s.id === 'ws.portfolio')?.desc).not.toContain('플랫폼 관리자 전용')
  })

  it('내비 화면 28개를 모두 보강한다', () => {
    const covered = new Set(SCREEN_HINT_SOURCES.map((s) => s.id))
    expect(NAV_ITEM_IDS.filter((id) => !covered.has(id))).toEqual([])
  })

  it('parseChapter 는 screens 의 들여쓴 줄을 장 머리말로 읽지 않는다', () => {
    expect(CHAPTER).toMatchObject({ title: 'WBS와 간트', summary: '작업 계획 화면입니다.', audience: 'member' })
  })
})

describe('validateHints', () => {
  it('기준 항목은 오류·경고가 없다', () => {
    expect(validateHints([CHAPTER], [base()])).toEqual({ errors: [], warnings: [] })
  })

  it('id 가 NAV_ITEM_IDS 에 없으면 오류', () => {
    expectOneError([base({ id: 'p.nope' as ScreenHintSource['id'] })], 'p.nope', /내비 id/)
  })

  it('같은 id 를 두 장에서 정의하면 오류', () => {
    const other = parseChapter('05-issues.md', '---\ntitle: 이슈\npart: daily\naudience: member\nsummary: 이슈.\n---\n\n## 실적 입력하기\n\n본문.\n\n## 일정 보기\n')
    const { errors } = validateHints([CHAPTER, other], [base(), base({ chapter: 'issues' })])
    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatch('p.wbs')
    expect(errors[0]).toMatch(/두 번/)
  })

  it('tasks 가 그 장 절 제목에 없으면 오류', () => {
    expectOneError([base({ tasks: ['없는 절'] })], 'p.wbs', /tasks/, '없는 절')
  })

  it('tests[].section 이 그 장에 없으면 오류', () => {
    expectOneError([base({ tests: [base().tests[0], { q: '?', section: '없는 절' }] })], 'p.wbs', /tests/, '없는 절')
  })

  it('notFor[].screen 이 NAV_ITEM_IDS 에 없으면 오류', () => {
    expectOneError([base({ notFor: [{ task: 'x', screen: 'p.nope' as ScreenHintSource['id'] }] })], 'p.wbs', /notFor/, 'p.nope')
  })

  it('next[] 가 NAV_ITEM_IDS 에 없으면 오류', () => {
    expectOneError([base({ next: ['p.nope' as ScreenHintSource['id']] })], 'p.wbs', /next/, 'p.nope')
  })

  it('desc 가 61자면 오류(60자는 통과)', () => {
    expect(validateHints([CHAPTER], [base({ desc: '가'.repeat(60) })]).errors).toEqual([])
    expectOneError([base({ desc: '가'.repeat(61) })], 'p.wbs', /desc/, /61/)
  })

  it('keywords 가 비면 경고 1개', () => {
    const r = validateHints([CHAPTER], [base({ keywords: [] })])
    expect(r.errors).toEqual([])
    expect(r.warnings).toHaveLength(1)
    expect(r.warnings[0]).toMatch(/p\.wbs.*keywords/)
  })

  it('tests 가 1개면 경고 1개', () => {
    const r = validateHints([CHAPTER], [base({ tests: [base().tests[0]] })])
    expect(r.errors).toEqual([])
    expect(r.warnings).toHaveLength(1)
    expect(r.warnings[0]).toMatch(/p\.wbs.*tests/)
  })

  function expectOneWarning(over: Partial<ScreenHintSource>, ...parts: (string | RegExp)[]) {
    const r = validateHints([CHAPTER], [base(over)])
    expect(r.errors).toEqual([])
    expect(r.warnings).toHaveLength(1)
    for (const p of parts) expect(r.warnings[0]).toMatch(p)
  }

  it('keywords 에 빈 글자(공백만 포함)가 있으면 경고 1개', () => {
    expectOneWarning({ keywords: ['간트', '  '] }, 'p.wbs', /keywords/, /빈/)
  })

  it('terms 의 뜻이 빈 글자면 경고 1개', () => {
    expectOneWarning({ terms: { 실적: '작업의 실제 진척(%)', 가중치: ' ' } }, 'p.wbs', /terms/, '가중치')
  })

  it('terms 의 낱말이 빈 글자면 경고 1개', () => {
    expectOneWarning({ terms: { 실적: '작업의 실제 진척(%)', ' ': '뜻' } }, 'p.wbs', /terms/, /빈/)
  })

  it('notFor 의 task 가 빈 글자면 경고 1개', () => {
    expectOneWarning({ notFor: [{ task: '', screen: 'p.issues' }] }, 'p.wbs', /notFor/, /빈/)
  })

  it('tasks 에 빈 글자가 있으면 경고 1개(절 제목 오류와 별개로 빈 값은 경고만)', () => {
    expectOneWarning({ tasks: ['실적 입력하기', ' '] }, 'p.wbs', /tasks/, /빈/)
  })

  it('tasks 가 겹치면 경고 1개', () => {
    expectOneWarning({ tasks: ['실적 입력하기', '실적 입력하기'] }, 'p.wbs', /tasks/, /겹/, '실적 입력하기')
  })
})

describe('renderHints', () => {
  function withManual(files: Record<string, string>, fn: (root: string) => void) {
    const root = mkdtempSync(join(tmpdir(), 'hints-'))
    try {
      mkdirSync(join(root, 'src/content/manual'), { recursive: true })
      for (const [name, raw] of Object.entries(files)) writeFileSync(join(root, 'src/content/manual', name), raw)
      fn(root)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }
  const HEAD = '---\ntitle: t\npart: daily\naudience: member\nsummary: s\n'

  it('장 순서·화면 순서를 지키고 빠진 선택 칸을 빈 값으로 채운다(screens 없는 장은 건너뛴다)', () => {
    withManual({
      '02-b.md': `${HEAD}screens:\n  - id: p.issues\n    desc: 둘\n  - id: p.weekly\n    desc: 셋\n---\n`,
      '01-a.md': `${HEAD}screens:\n  - id: p.wbs\n    desc: 하나\n    keywords: [WBS, 2026]\n---\n`,
      '03-c.md': `${HEAD}---\n`,
    }, (root) => {
      const out = renderHints(root)
      expect(out.endsWith('\n')).toBe(true)
      const items = JSON.parse(out) as ScreenHintSource[]
      expect(items.map((s) => [s.chapter, s.id])).toEqual([['a', 'p.wbs'], ['b', 'p.issues'], ['b', 'p.weekly']])
      expect(items[0]).toEqual({ id: 'p.wbs', chapter: 'a', desc: '하나', keywords: ['WBS', '2026'], notFor: [], next: [], tasks: [], terms: {}, tests: [], guides: [] })
    })
  })

  it('모르는 칸·틀린 모양은 파일 이름을 넣어 throw(오타가 조용히 빠지지 않게)', () => {
    withManual({ '01-a.md': `${HEAD}screens:\n  - id: p.wbs\n    desc: 하나\n    keyword: [WBS]\n---\n` }, (root) => {
      expect(() => renderHints(root)).toThrow(/01-a\.md.*keyword/)
    })
    withManual({ '01-a.md': `${HEAD}screens:\n  - id: p.wbs\n    desc: 하나\n    keywords: WBS\n---\n` }, (root) => {
      expect(() => renderHints(root)).toThrow(/01-a\.md.*keywords/)
    })
  })
})

describe('guides(각본)', () => {
  const step = (over: Partial<GuideStep> = {}): GuideStep => ({ say: '실적 칸을 누릅니다.', target: 'wbs.cell.actual', wait: 'click', ...over })
  const guide = (over: Partial<ScreenGuide> = {}): ScreenGuide => ({
    task: '실적 입력하기',
    steps: [step(), step({ say: '숫자를 넣습니다.', wait: 'input' }), step({ say: '저장됩니다.', target: undefined, wait: 'next' })],
    ...over,
  })
  const withGuides = (guides: ScreenGuide[]) => base({ guides })

  it('올바른 guides(task 일치·wait:next 단계에 target 없음)는 오류·경고 0', () => {
    expect(validateHints([CHAPTER], [withGuides([guide()])])).toEqual({ errors: [], warnings: [] })
  })

  it('label 만 쓴 단계도 통과(target 과 함께 쓰지 않는다)', () => {
    const g = guide({ steps: [{ say: '저장 단추를 누릅니다.', label: '저장', wait: 'click', missing: '저장 단추가 없습니다.' }] })
    expect(validateHints([CHAPTER], [withGuides([g])]).errors).toEqual([])
  })

  it('task 가 같은 화면 tasks 에 없으면 오류', () => {
    expectOneError([withGuides([guide({ task: '없는 일' })])], 'p.wbs', /guides/, '없는 일')
  })

  it('say 가 120자는 통과, 121자는 오류', () => {
    expect(validateHints([CHAPTER], [withGuides([guide({ steps: [step({ say: '가'.repeat(GUIDE_LIMITS.say) })] })])]).errors).toEqual([])
    expectOneError([withGuides([guide({ steps: [step({ say: '가'.repeat(GUIDE_LIMITS.say + 1) })] })])], 'p.wbs', /say/, /121/)
  })

  it('say 가 비면 오류', () => {
    expectOneError([withGuides([guide({ steps: [step({ say: ' ' })] })])], 'p.wbs', /say/)
  })

  it('단계 8개는 통과, 9개는 오류', () => {
    expect(validateHints([CHAPTER], [withGuides([guide({ steps: Array.from({ length: 8 }, () => step()) })])]).errors).toEqual([])
    expectOneError([withGuides([guide({ steps: Array.from({ length: 9 }, () => step()) })])], 'p.wbs', /단계/, /9/)
  })

  it('단계가 하나도 없으면 오류', () => {
    expectOneError([withGuides([guide({ steps: [] })])], 'p.wbs', /단계/)
  })

  it('한 화면 guides 4개는 통과, 5개는 오류', () => {
    // 각본마다 task 가 달라야 하므로(같은 task 두 번은 따로 오류) 다섯 절 제목을 tasks 로 둔다
    const titles = ['실적 입력하기', '일정 보기', '보기 바꾸기', '작업 찾기', '되돌리기']
    const many = (n: number) => base({ tasks: titles, guides: titles.slice(0, n).map((task) => guide({ task })) })
    expect(validateHints([CHAPTER], [many(4)]).errors).toEqual([])
    expectOneError([many(5)], 'p.wbs', /guides/, /5/)
  })

  it('한 화면에 같은 task 의 각본이 둘이면 오류', () => {
    expectOneError([withGuides([guide(), guide()])], 'p.wbs', /guides/, '실적 입력하기')
  })

  it('target 과 label 을 함께 쓰면 오류', () => {
    expectOneError([withGuides([guide({ steps: [step({ label: '저장' })] })])], 'p.wbs', /target/, /label/)
  })

  it('target·label 둘 다 없는데 wait 가 click/input 이면 오류(next 는 통과)', () => {
    expectOneError([withGuides([guide({ steps: [step({ target: undefined, wait: 'click' })] })])], 'p.wbs', /wait/)
    expectOneError([withGuides([guide({ steps: [step({ target: undefined, wait: 'input' })] })])], 'p.wbs', /wait/)
    expect(validateHints([CHAPTER], [withGuides([guide({ steps: [step({ target: undefined, wait: 'next' })] })])]).errors).toEqual([])
  })

  it('wait 가 세 값 밖이면 오류', () => {
    expectOneError([withGuides([guide({ steps: [step({ wait: 'hover' as GuideStep['wait'] })] })])], 'p.wbs', /wait/, 'hover')
  })

  it('target 이 소문자·숫자·점·하이픈 꼴이 아니면 오류', () => {
    for (const bad of ['Wbs.cell', 'wbs', 'wbs..cell', 'wbs.cell actual', '.wbs.cell', 'wbs.cell.']) {
      expectOneError([withGuides([guide({ steps: [step({ target: bad })] })])], 'p.wbs', /target/, bad)
    }
    expect(validateHints([CHAPTER], [withGuides([guide({ steps: [step({ target: 'wbs.toolbar.hide-done' })] })])]).errors).toEqual([])
  })

  it('missing 이 있는데 빈 글이면 오류', () => {
    expectOneError([withGuides([guide({ steps: [step({ missing: ' ' })] })])], 'p.wbs', /missing/)
  })

  it('생성 JSON 의 모든 화면에 guides 배열이 있다(없던 화면은 [])', () => {
    for (const s of SCREEN_HINT_SOURCES) expect(Array.isArray(s.guides), s.id).toBe(true)
  })

  it('screenHintsFor 결과에 guides 가 실린다(말·표지를 그대로)', () => {
    const g = guide()
    const src: HelpSources = {
      chapters: [CHAPTER],
      hints: [base({ guides: [g] })],
      topics: {},
    }
    const hint = screenHintsFor('member', { projectId: 'p1', wsModules: new Set() }, src).find((h) => h.id === 'p.wbs')
    expect(hint).toBeDefined()
    expect(hint!.guides).toEqual([g])
  })

  it('실제 screenHintsFor 의 p.wbs 항목에 guides 키가 있다', () => {
    const hint = screenHintsFor('member', { projectId: 'p1', wsModules: new Set() }).find((h) => h.id === 'p.wbs')
    expect(hint).toBeDefined()
    expect(Array.isArray(hint!.guides)).toBe(true)
  })
})

describe('renderHints guides', () => {
  const HEAD = '---\ntitle: t\npart: daily\naudience: member\nsummary: s\n'
  function build(screens: string): string {
    const root = mkdtempSync(join(tmpdir(), 'hints-g-'))
    try {
      mkdirSync(join(root, 'src/content/manual'), { recursive: true })
      writeFileSync(join(root, 'src/content/manual/01-a.md'), `${HEAD}screens:\n  - id: p.wbs\n    desc: 하나\n${screens}---\n`)
      return renderHints(root)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }

  it('guides 를 읽어 단계 칸을 정리한다(빠진 선택 칸은 키 없이)', () => {
    const out = JSON.parse(build(`    guides:
      - task: 일 하나
        steps:
          - say: 칸을 누릅니다.
            target: wbs.cell.actual
            wait: click
            missing: 칸이 없습니다.
          - say: 끝냅니다.
            wait: next
`)) as ScreenHintSource[]
    expect(out[0].guides).toEqual([{ task: '일 하나', steps: [
      { say: '칸을 누릅니다.', target: 'wbs.cell.actual', wait: 'click', missing: '칸이 없습니다.' },
      { say: '끝냅니다.', wait: 'next' },
    ] }])
  })

  it('틀린 모양은 [manual:hints] 접두로 throw', () => {
    expect(() => build('    guides: 하나\n')).toThrow(/\[manual:hints\].*guides/)
    expect(() => build('    guides:\n      - task: 일\n        stepz: []\n')).toThrow(/\[manual:hints\].*stepz/)
    expect(() => build('    guides:\n      - task: 일\n        steps:\n          - say: 말\n            wait: next\n            open: p.issues\n')).toThrow(/\[manual:hints\].*open/)
    expect(() => build('    guides:\n      - task: 일\n        steps:\n          - say: 말\n')).toThrow(/\[manual:hints\].*wait/)
  })
})
