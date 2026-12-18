// @vitest-environment jsdom
// 채팅 답의 도움말 근거 링크(스펙 2026-12-18 §5.5) — 지시문이 다는 `[도움말: 장 > 절](/help/<장>#<절>)` 를 누를 수 있는 링크로.
// 내부 /help 경로만 링크로 만들고, 외부·프로토콜 상대(//)·javascript: 따위는 글자 그대로 둔다(피싱 표면 차단).
import { describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next/link', () => ({
  default: ({ href, children, className }: { href: string; children: ReactNode; className?: string }) => <a href={href} className={className}>{children}</a>,
}))

import { parseInline } from '@/lib/ai/agent/chat-text'
import { chatHtml } from '@/lib/ai/agent/chat-export'
import { ChatText } from '@/components/chat/ChatText'

describe('parseInline — 도움말 링크', () => {
  it('/help/<장>#<절> 은 link 조각', () => {
    expect(parseInline('근거: [도움말: WBS와 간트 > 표의 열 읽는 법](/help/wbs#표의-열-읽는-법) 끝')).toEqual([
      { kind: 'text', text: '근거: ' },
      { kind: 'link', text: '도움말: WBS와 간트 > 표의 열 읽는 법', href: '/help/wbs#표의-열-읽는-법' },
      { kind: 'text', text: ' 끝' },
    ])
    expect(parseInline('[도움말](/help)')).toEqual([{ kind: 'link', text: '도움말', href: '/help' }])
    expect(parseInline('[WBS](/help/wbs)')).toEqual([{ kind: 'link', text: 'WBS', href: '/help/wbs' }])
  })

  it('외부·프로토콜 상대·javascript:·다른 내부 경로는 글자 그대로', () => {
    for (const s of [
      '[x](https://x)', '[x](//x)', '[x](javascript:alert(1))', '[x](/helpdesk)', '[x](/p/1/wbs)',
      '[x](/help\\..\\evil)', '[x](JAVASCRIPT:/help/a)', '[x]( /help/a)',
      // 다른 내부 화면으로 빠지는 꼴·근거 가드(guardHelpCitations)가 보지 않는 꼴 — 읽지 않은 절이 링크로 살아나지 않게
      '[x](/help/../p/1/settings)', '[x](/help/./wbs)', '[x](/help/%2e%2e/p/1)', '[x](/help/%2E%2E%2Fp)',
      '[x](/help/wbs/#x)', '[x](/help/a/b#c)', '[x](/help/wbs?x#y)', '[x](/help#x)',
    ]) {
      const runs = parseInline(s)
      expect(runs.every(r => r.kind === 'text'), s).toBe(true)
      expect(runs.map(r => r.text).join(''), s).toBe(s)
    }
  })

  it('굵게·코드와 섞여도 각각', () => {
    expect(parseInline('**주의** [도움말: 홈 > 처음](/help/home#처음) `코드`').map(r => r.kind)).toEqual(['bold', 'text', 'link', 'text', 'code'])
  })
})

describe('ChatText — 도움말 링크', () => {
  it('내부 /help 링크는 a[href], 외부 링크는 글자', () => {
    const html = renderToStaticMarkup(<ChatText text={'[도움말: WBS와 간트 > 표의 열 읽는 법](/help/wbs#표의-열-읽는-법)\n[밖](https://x)'} />)
    const doc = new DOMParser().parseFromString(html, 'text/html')
    const links = [...doc.querySelectorAll('a')]
    expect(links).toHaveLength(1)
    expect(links[0].getAttribute('href')).toBe('/help/wbs#표의-열-읽는-법')
    expect(links[0].textContent).toBe('도움말: WBS와 간트 > 표의 열 읽는 법')
    expect(links[0].className).toContain('underline')
    expect(doc.body.textContent).toContain('[밖](https://x)')
  })

  it('대화 내보내기 파일에는 링크 대신 글과 경로를 적는다(파일에서는 상대 경로가 열리지 않는다)', () => {
    const html = chatHtml([{ id: '1', kind: 'assistant', text: '[도움말: 홈 > 처음](/help/home#처음)' }], new Date('2026-12-18T00:00:00Z'))
    expect(html).toContain('도움말: 홈 &gt; 처음 (/help/home#처음)')
    expect(html).not.toContain('<a ')
  })
})
