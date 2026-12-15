// 설정 도움말의 주제 목록(스펙 2026-12-16 §4·§5) — 설정을 새로 만들고 도움말을 빠뜨리거나, 매뉴얼 절 이름이 바뀌어 링크가 끊기면 여기서 잡는다.
import { describe, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
import { t } from '@/lib/i18n/dict'
import { manualChapters } from '@/lib/manual/chapters'
import { HELP_TOPICS, helpBodyId, helpHref, type HelpTopicId } from '@/lib/settings/helpTopics'
import { PROJECT_SETTINGS, WORKSPACE_SETTINGS } from '@/lib/settings/registry'

const topics = Object.entries(HELP_TOPICS) as [HelpTopicId, (typeof HELP_TOPICS)[HelpTopicId]][]
const coveredBy = (scope: 'project' | 'workspace') =>
  new Set(topics.filter(([id]) => id.startsWith(`${scope}.`)).flatMap(([, topic]) => topic.keys as readonly string[]))

/** 만든 사람의 말(스펙 §4) + 매뉴얼 본문의 금지어 */
const BANNED = [/모듈/, /상속/, /매핑/, /전이/, /스냅샷/, /슬롯/, /\bRPC\b/, /\bRLS\b/, /\bSupabase\b/i, /\bAPI\b/, /\btoken\b/i, /\bJSON\b/, /\bDB\b/, /마이그레이션/]

describe('설정 도움말 주제', () => {
  it('프로젝트 설정의 모든 키에 프로젝트 도움말이 있다', () => {
    const covered = coveredBy('project')
    expect(PROJECT_SETTINGS.map((d) => d.key as string).filter((k) => !covered.has(k))).toEqual([])
  })
  it('워크스페이스 설정의 모든 키에 워크스페이스 도움말이 있다', () => {
    const covered = coveredBy('workspace')
    expect(WORKSPACE_SETTINGS.map((d) => d.key as string).filter((k) => !covered.has(k))).toEqual([])
  })
  it('주제는 52개다(프로젝트 34 · 워크스페이스 18)', () => {
    expect(topics.filter(([id]) => id.startsWith('project.')).length).toBe(34)
    expect(topics.filter(([id]) => id.startsWith('workspace.')).length).toBe(18)
  })
  it.each(topics)('%s — 이름이 있고 글은 130자 이하이며 만든 사람의 말이 없다', (_id, topic) => {
    expect(t(topic.titleKey).trim()).not.toBe('')
    const body = t(topic.bodyKey)
    expect(body.length).toBeGreaterThan(20)
    expect(body.length).toBeLessThanOrEqual(130)
    for (const re of BANNED) expect(body).not.toMatch(re)
  })
  it.each(topics)('%s — 매뉴얼의 그 절이 실제로 있다', (id, topic) => {
    const chapter = manualChapters().find((c) => c.slug === topic.manual.chapter)
    const [path, hash] = helpHref(id).split('#')
    expect(path).toBe(`/help/${topic.manual.chapter}`)
    expect(chapter?.sections.map((s) => s.id)).toContain(decodeURIComponent(hash))
  })
  it('설명의 요소 id 는 주제마다 다르고 id 로 쓸 수 있는 글자다', () => {
    const ids = topics.map(([id]) => helpBodyId(id))
    expect(new Set(ids).size).toBe(ids.length)
    for (const id of ids) expect(id).toMatch(/^[a-z][a-z0-9-]*$/)
  })
})
