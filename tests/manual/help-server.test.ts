import { describe, it, expect, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import {
  HELP_FIND_MAX, HELP_FIND_NONE, HELP_READ_MAX, HELP_READ_NONE,
  buildHelpDocs, helpFindText, helpReadText, screenHintsFor, type HelpSources,
} from '@/lib/manual/helpServer'
import { manualChapter, manualChapters } from '@/lib/manual/chapters'
import { parseChapter, sectionPlainLines } from '@/lib/manual/parse'
import type { ScreenHintSource } from '@/lib/manual/hints'
import type { HelpTopic } from '@/lib/settings/helpTopics'
import type { DictKey } from '@/lib/i18n/dict'

/* ── 가짜 매뉴얼 — 멤버 장 둘, 프로젝트 관리자 장 하나 ── */

const LONG_LINES = Array.from({ length: 60 }, (_, i) => `긴 줄 ${i + 1}번째 문장입니다. ${'가나다라마바사 '.repeat(5)}끝${i + 1}`)

const WBS = parseChapter('04-wbs.md', `---
title: WBS와 간트
part: daily
audience: member
summary: 작업 계획 화면에서 작업을 표·간트·보드로 봅니다.
---

들어가는 말.

## 내 작업의 실적 입력하기

실적 칸을 눌러 진척을 넣습니다.
저장은 자동입니다.

### 일정 보기

간트 막대를 봅니다.

## 보기 바꾸기

표와 간트를 오갑니다.

## 긴 절

${LONG_LINES.join('\n\n')}

## 표지 절

본문에 [화면 설명] 과 [화면 목록] 과 [지금 화면 안내] 가 있다.

## 원문 보존 절

글자 수는 1~60자, 번호는 1~999 입니다.
변수 a_b 와 {{report.project_name}} 을 씁니다.
**굵은 글**과 \`코드\` 와 [링크 글](/help/wbs#x) 는 표기만 뺀다.

1. 첫째 단계
2. 둘째 단계
- 점 목록

> 인용 줄

| 칸 | 값 |
|---|---|
| 가 | 1 |

\`\`\`json
{ "key": "value_1", "n": "1~2" }
\`\`\`
`)

const WIKI = parseChapter('08-wiki.md', `---
title: 위키
part: daily
audience: member
summary: 프로젝트 위키 문서를 씁니다.
---

## 문서 쓰기

위키 문서를 씁니다.
`)

const HOME = parseChapter('02-home-my-work.md', `---
title: 홈과 내 작업
part: daily
audience: member
summary: 홈 화면입니다.
---

## 홈 둘러보기

홈입니다.
`)

const ADMIN_SECRET = '관리자만-읽는-비밀문장'
const PADMIN = parseChapter('20-project-admin.md', `---
title: 프로젝트 관리자
part: projectAdmin
audience: projectAdmin
summary: 프로젝트 설정을 바꾸는 관리자 안내.
---

## 주 시작·근무 요일·시간대

주 시작 요일을 바꿉니다. ${ADMIN_SECRET}

## 기능 켜고 끄기

기능을 켭니다.
`)

const src = (over: Partial<ScreenHintSource> & Pick<ScreenHintSource, 'id' | 'chapter'>): ScreenHintSource => ({
  desc: '설명', keywords: [], notFor: [], next: [], tasks: [], terms: {}, tests: [], guides: [], ...over,
})

const HINTS: ScreenHintSource[] = [
  src({ id: 'p.wbs', chapter: 'wbs', desc: '작업을 표·간트로 봅니다', keywords: ['간트', '공정표'], tasks: ['내 작업의 실적 입력하기'],
    terms: { 실적: '작업의 실제 진척(%)' }, next: ['p.issues'], notFor: [{ task: '이슈 등록', screen: 'p.issues' }],
    tests: [{ q: '시험 질문 비밀글', section: '보기 바꾸기' }] }),
  src({ id: 'p.wiki', chapter: 'wiki', desc: '위키 문서를 씁니다', keywords: ['위키'] }),
  src({ id: 'ws.home', chapter: 'home-my-work', desc: '홈 화면', keywords: ['홈'] }),
  src({ id: 'p.settings', chapter: 'project-admin', desc: '프로젝트 설정을 바꿉니다', keywords: ['설정'] }),
]

const TOPICS: Record<string, HelpTopic> = {
  'project.week-start': { titleKey: 'settings.weekStart.label' as DictKey, bodyKey: 'settings.help.project.week-start' as DictKey, keys: [],
    manual: { chapter: 'project-admin', section: '주 시작·근무 요일·시간대' } },
}

const FAKE: HelpSources = { chapters: [WBS, WIKI, HOME, PADMIN], hints: HINTS, topics: TOPICS }

describe('멤버에게 관리자 장 본문이 나오지 않는다(실제 매뉴얼)', () => {
  it('멤버: 설정 주제는 위치만 — project-admin# ref 도 help read 도 없다', () => {
    const out = helpFindText('member', '주 시작 요일')
    expect(out).not.toContain('project-admin#')
    expect(out).not.toContain('workspace-admin#')
    const settingLines = out.split('\n').filter((l) => l.startsWith('설정\t'))
    expect(settingLines.length).toBeGreaterThan(0)
    for (const l of settingLines) {
      expect(l).not.toContain('help read')
      expect(l).toMatch(/설정\(관리자가 바꿉니다\)$/)
    }
  })

  it('프로젝트 관리자: 같은 질문에 help read project-admin# 줄이 있다(워크스페이스 관리자 장은 여전히 없다)', () => {
    const out = helpFindText('projectAdmin', '주 시작 요일')
    expect(out.split('\n').some((l) => l.includes('help read project-admin#'))).toBe(true)
    expect(out).not.toContain('workspace-admin#')
  })

  it('멤버의 help read 는 관리자 장 절을 읽지 못한다 — 없는 절과 같은 답', () => {
    const sec = manualChapter('project-admin')!.sections[0]
    expect(helpReadText('member', `project-admin#${sec.id}`)).toBe(HELP_READ_NONE)
    expect(helpReadText('member', `project-admin#${sec.title}`)).toBe(HELP_READ_NONE)
    expect(helpReadText('member', 'wbs#없는-절-이름')).toBe(HELP_READ_NONE)
    expect(helpReadText('projectAdmin', `project-admin#${sec.id}`)).toMatch(/^\[도움말: 프로젝트 관리자 > /)
  })

  it('가짜 장: 멤버 문서에 관리자 장의 절·화면이 없고, 설정 문서는 ref 없이 위치만 있다', () => {
    const docs = buildHelpDocs('member', FAKE)
    expect(docs.some((d) => d.ref?.startsWith('project-admin#'))).toBe(false)
    expect(docs.some((d) => d.screenId === 'p.settings')).toBe(false)
    expect(JSON.stringify(docs)).not.toContain(ADMIN_SECRET)
    const setting = docs.find((d) => d.kind === 'setting')!
    expect(setting).toMatchObject({ scopeLabel: '프로젝트 설정(관리자가 바꿉니다)' })
    expect(setting.ref).toBeUndefined()
    const admin = buildHelpDocs('projectAdmin', FAKE).find((d) => d.kind === 'setting')!
    expect(admin).toMatchObject({ scopeLabel: '프로젝트 설정', ref: 'project-admin#주-시작근무-요일시간대' })
  })
})

describe('buildHelpDocs', () => {
  it('화면 문서: 이름·id, keywords, terms, desc, 그 장 절 제목과 나란한 headingRefs — 시험 질문은 넣지 않는다', () => {
    const wbs = buildHelpDocs('member', FAKE).find((d) => d.kind === 'screen' && d.screenId === 'p.wbs')!
    expect(wbs.fields.name).toEqual(['작업 계획', 'p.wbs'])
    expect(wbs.fields.keywords).toEqual(['간트', '공정표'])
    expect(wbs.fields.terms?.[0]).toContain('실적')
    expect(wbs.fields.desc).toContain('작업을 표·간트로 봅니다')
    expect(wbs.fields.heading).toEqual(WBS.sections.map((s) => s.title))
    expect(wbs.headingRefs).toEqual(WBS.sections.map((s) => `wbs#${s.id}`))
    expect(JSON.stringify(wbs)).not.toContain('시험 질문 비밀글')
  })

  it('절 문서: heading = 절 제목, body = 절 평문, desc = 장 summary, ref = slug#id', () => {
    const sec = buildHelpDocs('member', FAKE).find((d) => d.kind === 'section' && d.key === 'wbs#보기-바꾸기')!
    expect(sec).toMatchObject({ title: '보기 바꾸기', ref: 'wbs#보기-바꾸기', chapterTitle: 'WBS와 간트' })
    expect(sec.fields).toMatchObject({ heading: ['보기 바꾸기'], body: ['표와 간트를 오갑니다.'], desc: [WBS.summary] })
  })

  it('실제 원천은 등급마다 캐시한다(같은 배열)', () => {
    expect(buildHelpDocs('member')).toBe(buildHelpDocs('member'))
    expect(buildHelpDocs('member')).not.toBe(buildHelpDocs('platformAdmin'))
  })
})

describe('helpFindText 형식', () => {
  it('화면 후보 줄은 화면id⇥이름⇥설명⇥절 「제목」 = help read <ref>', () => {
    const out = helpFindText('member', '간트 실적 입력', FAKE)
    expect(out).toMatch(/^p\.wbs\t작업 계획\t작업을 표·간트로 봅니다\t절 「내 작업의 실적 입력하기」 = help read wbs#내-작업의-실적-입력하기$/m)
  })

  it('결과는 1,200자 이하·후보 5개 이하(실제 매뉴얼의 넓은 질문)', () => {
    for (const a of ['member', 'platformAdmin'] as const) {
      const out = helpFindText(a, '작업 설정 프로젝트 멤버 주간보고 이슈')
      expect(out.length).toBeLessThanOrEqual(HELP_FIND_MAX)
      expect(out.split('\n').length).toBeLessThanOrEqual(5)
    }
  })

  it('0건이면 안내 글', () => {
    expect(helpFindText('member', 'ㅋㅋㅋ쀍쀍', FAKE)).toBe(HELP_FIND_NONE)
    expect(HELP_FIND_NONE).toBe('볼 수 있는 매뉴얼에서 찾지 못했습니다. 다른 말로 한 번 더 찾아 보세요.')
  })
})

describe('helpReadText', () => {
  it('첫 줄은 [도움말: 장 > 절] (/help/slug#id), 소절까지 줄 단위로 싣는다', () => {
    const out = helpReadText('member', 'wbs#내-작업의-실적-입력하기', FAKE)
    const lines = out.split('\n')
    expect(lines[0]).toBe('[도움말: WBS와 간트 > 내 작업의 실적 입력하기] (/help/wbs#내-작업의-실적-입력하기)')
    expect(lines).toContain('실적 칸을 눌러 진척을 넣습니다.')
    expect(lines).toContain('저장은 자동입니다.')
    expect(out).toContain('일정 보기')
    expect(out).toContain('간트 막대를 봅니다.')
    expect(out).not.toContain('표와 간트를 오갑니다.')   // 다음 ## 절은 넣지 않는다
    expect(out.length).toBeLessThanOrEqual(HELP_READ_MAX)
  })

  it('절 제목 글자로 줘도 같은 결과', () => {
    expect(helpReadText('member', 'wbs#내 작업의 실적 입력하기', FAKE)).toBe(helpReadText('member', 'wbs#내-작업의-실적-입력하기', FAKE))
  })

  it('퍼센트 인코딩·NFD 대상도 같은 절로 읽는다(근거 가드와 같은 풀이) — 깨진 인코딩은 원문으로 찾는다', () => {
    const plain = helpReadText('member', 'wbs#내-작업의-실적-입력하기', FAKE)
    expect(plain).toMatch(/^\[도움말: /)
    expect(helpReadText('member', `/help/wbs#${encodeURIComponent('내-작업의-실적-입력하기')}`, FAKE)).toBe(plain)
    expect(helpReadText('member', 'wbs#내-작업의-실적-입력하기'.normalize('NFD'), FAKE)).toBe(plain)
    expect(helpReadText('member', 'wbs#%E0%A4%A', FAKE)).toBe(HELP_READ_NONE)   // 던지지 않는다
  })

  it('2,000자 넘는 절은 줄 단위로 나눠 ~2, ~3 으로 이어 읽는다', () => {
    const first = helpReadText('member', 'wbs#긴-절', FAKE)
    expect(first.length).toBeLessThanOrEqual(HELP_READ_MAX)
    expect(first.startsWith('[도움말: WBS와 간트 > 긴 절] (/help/wbs#긴-절)')).toBe(true)
    expect(first.endsWith('(잘림) 다음: help read wbs#긴-절~2')).toBe(true)
    const seen: string[] = []
    let n = 1
    let piece = first
    for (;;) {
      expect(piece.length).toBeLessThanOrEqual(HELP_READ_MAX)
      const body = piece.split('\n').slice(1).filter((l) => !l.startsWith('(잘림)'))
      seen.push(...body)
      const next = /\(잘림\) 다음: help read (wbs#긴-절~(\d+))$/.exec(piece)
      if (!next) break
      expect(Number(next[2])).toBe(n + 1)
      n++
      piece = helpReadText('member', next[1], FAKE)
      expect(piece.startsWith('[도움말: WBS와 간트 > 긴 절]')).toBe(true)
    }
    expect(n).toBeGreaterThan(1)
    expect(seen).toEqual(LONG_LINES)   // 빠짐·겹침 없이 모두
    expect(helpReadText('member', `wbs#긴-절~${n + 1}`, FAKE)).toBe(HELP_READ_NONE)
    expect(helpReadText('member', 'wbs#긴-절~0', FAKE)).toBe(HELP_READ_NONE)
  })

  it('볼 수 없는 장·없는 절·없는 장은 같은 답', () => {
    expect(helpReadText('member', 'project-admin#주-시작근무-요일시간대', FAKE)).toBe(HELP_READ_NONE)
    expect(helpReadText('member', 'wbs#없는-절', FAKE)).toBe(HELP_READ_NONE)
    expect(helpReadText('member', '없는장#보기-바꾸기', FAKE)).toBe(HELP_READ_NONE)
    expect(helpReadText('member', 'wbs', FAKE)).toBe(HELP_READ_NONE)
    expect(HELP_READ_NONE).toBe('볼 수 있는 매뉴얼에 그 절이 없습니다.')
    expect(helpReadText('projectAdmin', 'project-admin#주-시작근무-요일시간대', FAKE)).toContain(ADMIN_SECRET)
  })

  it('표지 글자를 치환한다', () => {
    const out = helpReadText('member', 'wbs#표지-절', FAKE)
    expect(out).toContain('(화면 설명)')
    expect(out).toContain('(화면 목록)')
    expect(out).toContain('(지금 화면 안내)')
    expect(out).not.toMatch(/\[화면 설명\]|\[화면 목록\]|\[지금 화면 안내\]/)
  })
})

describe('help read 는 원문을 바꾸지 않는다(I1) — 표기만 뺀다', () => {
  it('~·_·{{…}}·번호 목록·코드 펜스 내용이 그대로 남는다', () => {
    const out = helpReadText('member', 'wbs#원문-보존-절', FAKE)
    const lines = out.split('\n')
    expect(lines).toContain('글자 수는 1~60자, 번호는 1~999 입니다.')
    expect(lines).toContain('변수 a_b 와 {{report.project_name}} 을 씁니다.')
    expect(lines).toContain('굵은 글과 코드 와 링크 글 는 표기만 뺀다.')
    expect(lines).toContain('1. 첫째 단계')
    expect(lines).toContain('2. 둘째 단계')
    expect(lines).toContain('- 점 목록')
    expect(lines).toContain('인용 줄')
    expect(lines).toContain('| 가 | 1 |')
    expect(lines).not.toContain('|---|---|')
    expect(lines).toContain('{ "key": "value_1", "n": "1~2" }')
    expect(out).not.toContain('```')
  })

  it('검색 평문(blocks)은 그대로 — plainLine 은 바꾸지 않았다', () => {
    const block = WBS.blocks.find((b) => b.sectionId === '원문-보존-절')!
    expect(block.text).toContain('160자')   // 검색 정규화는 ~ 를 뗀다 — help read 만 원문을 살린다
  })
})

describe('절 줄 키와 sections id 가 어긋나면 숨기지 않는다(I2)', () => {
  it('실제 매뉴얼: 장마다 sectionPlainLines 의 키 = sections 의 id(같은 순서)', () => {
    for (const c of manualChapters()) {
      expect([...sectionPlainLines(c.body).keys()], c.slug).toEqual(c.sections.map((s) => s.id))
    }
  })

  it('sections 에 있는데 줄 지도에 없으면 "본문 없음"으로 위장하지 않고 던진다', () => {
    const ghost = { ...WBS, sections: [...WBS.sections, { id: '유령-절', title: '유령 절', depth: 2 as const }] }
    const s: HelpSources = { ...FAKE, chapters: [ghost, WIKI, HOME, PADMIN] }
    expect(() => helpReadText('member', 'wbs#유령-절', s)).toThrow(/유령-절/)
  })

  it('정말 빈 절은 본문 없음 안내', () => {
    const empty = parseChapter('05-empty.md', '---\ntitle: 빈 장\npart: daily\naudience: member\nsummary: 빈 장.\n---\n\n## 빈 절\n')
    const out = helpReadText('member', 'empty#빈-절', { ...FAKE, chapters: [empty] })
    expect(out.split('\n')[1]).toBe('(이 절에는 본문이 없습니다)')
  })
})

describe('screenHintsFor', () => {
  const ALL = new Set(['wiki'])

  it('멤버에게는 관리자 장에서 정의된 화면(p.settings)이 없다', () => {
    const ids = screenHintsFor('member', { projectId: 'p1', wsModules: ALL }, FAKE).map((h) => h.id)
    expect(ids).toContain('p.wbs')
    expect(ids).not.toContain('p.settings')
    expect(screenHintsFor('projectAdmin', { projectId: 'p1', wsModules: ALL }, FAKE).map((h) => h.id)).toContain('p.settings')
  })

  it('프로젝트 밖: 워크스페이스가 허용하지 않은 모듈의 p.* 는 빠지고, 남은 p.* 에 projectOnly', () => {
    const hints = screenHintsFor('member', { projectId: null, wsModules: new Set<string>() }, FAKE)
    const byId = new Map(hints.map((h) => [h.id, h]))
    expect(byId.has('p.wiki')).toBe(false)
    expect(byId.get('p.wbs')?.projectOnly).toBe(true)          // core 모듈은 늘 켜져 있다
    expect(byId.get('ws.home')?.projectOnly).toBeUndefined()   // 셸 항목은 모듈이 없다
    expect(screenHintsFor('member', { projectId: null, wsModules: ALL }, FAKE).find((h) => h.id === 'p.wiki')?.projectOnly).toBe(true)
  })

  it('프로젝트 안: projectOnly 없음, 모듈로 거르지 않는다(클라이언트가 메뉴와 맞댄다)', () => {
    const hints = screenHintsFor('member', { projectId: 'p1', wsModules: new Set<string>() }, FAKE)
    expect(hints.map((h) => h.id)).toContain('p.wiki')
    expect(hints.every((h) => h.projectOnly === undefined)).toBe(true)
  })

  it('tasks·sections 는 제목과 ref, sections 는 ## 만 — 본문·시험 질문은 싣지 않는다', () => {
    const wbs = screenHintsFor('member', { projectId: 'p1', wsModules: ALL }, FAKE).find((h) => h.id === 'p.wbs')!
    expect(wbs).toMatchObject({
      chapter: 'wbs', desc: '작업을 표·간트로 봅니다', keywords: ['간트', '공정표'], next: ['p.issues'],
      notFor: [{ task: '이슈 등록', screen: 'p.issues' }], terms: { 실적: '작업의 실제 진척(%)' },
      tasks: [{ title: '내 작업의 실적 입력하기', ref: 'wbs#내-작업의-실적-입력하기' }],
    })
    expect(wbs.sections.map((s) => s.title)).toEqual(['내 작업의 실적 입력하기', '보기 바꾸기', '긴 절', '표지 절', '원문 보존 절'])
    const json = JSON.stringify(wbs)
    expect(json).not.toContain('실적 칸을 눌러')
    expect(json).not.toContain('시험 질문 비밀글')
    expect(json).not.toContain('tests')
  })

  it('실제 원천: 멤버 힌트에 p.wbs 가 있다', () => {
    expect(screenHintsFor('member', { projectId: 'p1', wsModules: new Set() }).map((h) => h.id)).toContain('p.wbs')
  })
})
