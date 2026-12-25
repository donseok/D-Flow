/* ── 길잡이 이름 — 사용자에게 보이는 옛 이름(「AI 도우미」「AI 어시스턴트」「챗봇」)이 남지 않는다. 옛 이름은 찾는 말(머리말·화면 keywords)로만 남는다. ── */
import { describe, it, expect, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { manualChapters } from '@/lib/manual/chapters'
import { buildHelpDocs } from '@/lib/manual/helpServer'
import { findHelp, HELP_LIMIT_DEFAULT } from '@/lib/manual/helpSearch'
import { normalizeQuery, searchManual } from '@/lib/manual/search'
import { SCREEN_HINT_SOURCES } from '@/lib/manual/hints'
import { chatHtml } from '@/lib/ai/agent/chat-export'
import { AGENT_SYSTEM_PROMPT } from '@/lib/ai/agent/prompt'
import { ASSISTANT_NAME } from '@/lib/branding'
import { MODULE_LABEL } from '@/lib/modules/labels'
import { KO } from '@/lib/i18n/dict/ko'

const OLD_NAMES = ['AI 도우미', 'AI 어시스턴트', '챗봇']
const hasOld = (s: string) => OLD_NAMES.some((n) => s.includes(n))

// 사전 파일 전부(ko.ts 에 합쳐지지 않는 서버 사전·설정 도움말 포함)의 문자열 값
type GlobMeta = ImportMeta & { glob: (pattern: string, opts: { eager: true }) => Record<string, Record<string, unknown>> }
const dictModules = (import.meta as GlobMeta).glob('../../src/lib/i18n/dict/*.ts', { eager: true })

function stringValues(o: unknown, out: [string, string][] = [], path = ''): [string, string][] {
  if (typeof o === 'string') out.push([path, o])
  else if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) stringValues(v, out, path ? `${path}.${k}` : k)
  return out
}

describe('길잡이 이름 바꾸기', () => {
  it('모든 사전 값에 옛 이름이 없다', () => {
    const bad: string[] = []
    for (const [file, mod] of Object.entries(dictModules)) {
      for (const [k, v] of stringValues(mod)) if (hasOld(v)) bad.push(`${file.split('/').pop()} ${k}`)
    }
    expect(bad).toEqual([])
  })

  it('「봇」 낱말이 사전 값에 따로 남지 않는다(로봇은 제외)', () => {
    const bad: string[] = []
    for (const [file, mod] of Object.entries(dictModules)) {
      for (const [k, v] of stringValues(mod)) if (/(?<!로)봇/.test(v)) bad.push(`${file.split('/').pop()} ${k}`)
    }
    expect(bad).toEqual([])
  })

  it('패널 제목·인사·단추 이름이 길잡이다', () => {
    expect(KO['chat.panel.title']).toBe('길잡이')
    expect(KO['chat.welcome.greeting']).toBe('안녕하세요, D\'Flow 길잡이입니다.')
    expect(KO['chat.open']).toBe('길잡이 열기')
    expect(KO['module.chatbot']).toBe('길잡이')
    expect(KO['min.chat.archive.title']).toBe('회의록 길잡이')
    expect(ASSISTANT_NAME.ko).toBe('길잡이')
    expect(MODULE_LABEL.chatbot).toBe('길잡이')
  })

  it('지시문 첫 줄의 자기 이름과 대화 내보내기 제목이 길잡이다', () => {
    expect(AGENT_SYSTEM_PROMPT.startsWith('너는 D\'Flow 포털 전체를 담당하는 길잡이(AI 도우미)다.')).toBe(true)
    const html = chatHtml([], new Date('2026-12-20T00:00:00Z'))
    expect(html).toContain('<title>길잡이 대화')
    expect(html).not.toMatch(/AI 도우미|AI 어시스턴트|챗봇/)
  })

  it('매뉴얼 본문에 옛 이름이 없다(머리말은 제외 — 찾는 말로만 남긴다)', () => {
    const bad = manualChapters().flatMap((c) => c.body.split('\n').flatMap((line, i) => (hasOld(line) ? [`${c.file}:${i + 1} ${line.slice(0, 60)}`] : [])))
    expect(bad).toEqual([])
  })

  it('12장 제목이 길잡이이고 새 기능 절 넷이 있다', () => {
    const c = manualChapters().find((x) => x.slug === 'ai-assistant')!
    expect(c.title).toBe('길잡이')
    const titles = c.sections.map((s) => s.title)
    for (const t of ['이 화면 할 일 보기', '따라하기', '상위 작업을 한꺼번에 바꿀 때', '새로 고침해도 대화가 남습니다']) expect(titles).toContain(t)
  })

  it('옛 이름으로 찾아도 12장이 첫 결과다', () => {
    const docs = buildHelpDocs('member')
    for (const q of ['AI 도우미', 'AI 어시스턴트', '챗봇']) {
      const first = findHelp(docs, normalizeQuery(q), HELP_LIMIT_DEFAULT)[0]
      const ref = first?.doc.kind === 'screen' ? first.bestRef : first?.doc.ref
      expect(ref?.startsWith('ai-assistant#'), `${q} → ${first?.doc.key}`).toBe(true)
    }
  })

  it('장 keywords 는 첫 절에만 달리고, 화면 힌트(ws.help)에는 옛 이름이 없다', () => {
    const withKw = buildHelpDocs('member').filter((d) => d.kind === 'section' && d.fields.keywords?.length)
    expect(withKw.map((d) => d.key)).toHaveLength(1)
    expect(withKw[0].key.startsWith('ai-assistant#')).toBe(true)
    for (const h of SCREEN_HINT_SOURCES) expect(h.keywords.some(hasOld), h.id).toBe(false)
  })

  it('매뉴얼 낱말 찾기(/help)에서도 옛 이름으로 12장이 나온다', () => {
    for (const q of ['챗봇', 'AI 도우미', 'AI 어시스턴트']) {
      const hits = searchManual(manualChapters(), normalizeQuery(q))
      expect(hits.some((h) => h.slug === 'ai-assistant'), q).toBe(true)
    }
  })
})
