// 회의록 뷰어·공유 화면의 배치는 뷰포트가 아니라 뷰어 자신의 폭으로 고른다(2026-12-17 반응형 점검).
// 뷰포트 xl(1280)로 고르던 때는 사이드바를 펴거나 오른쪽 레일(AI·인스펙터 400px)을 붙여 뷰어가 720~900px 로 좁아져도 목차 220px·채팅 340px 칸이
// 그대로 붙어 본문이 120~270px 띠로 눌렸다. 이 테스트는 xl: 배치 유틸이 다시 들어오는 것과, 컨테이너 규칙이 사라지는 것을 막는다.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const src = (f: string) => readFileSync(`src/components/minutes/${f}`, 'utf8')
const css = src('minuteViewer.module.css')
/** className 문자열 조각 안의 뷰포트 xl·2xl 변형(주석은 뺀다) */
const xlUtils = (text: string) => text.split('\n')
  .filter((l) => !/^\s*(\/\/|\*|\{\/\*)/.test(l))
  .flatMap((l) => l.match(/(?<![\w-])2?xl:[\w-[\]().%,/]+/g) ?? [])

describe('회의록 뷰어 배치 — 뷰어 폭(컨테이너) 기준', () => {
  it.each(['MinuteViewer.tsx', 'MinuteToc.tsx', 'MinuteChatPanel.tsx', 'ShareViewer.tsx', 'MinuteInsightCard.tsx'])(
    '%s 는 뷰포트 xl 변형으로 배치하지 않는다', (f) => {
      expect(xlUtils(src(f))).toEqual([])
    })

  it('모듈이 minute-viewer 컨테이너와 책상 배치(60rem)·폰 폭(40rem) 기준을 둔다', () => {
    expect(css).toMatch(/\.frame\s*\{[^}]*container:\s*minute-viewer\s*\/\s*inline-size/)
    expect(css).toMatch(/\.shareFrame\s*\{[^}]*container:\s*minute-viewer\s*\/\s*inline-size/)
    expect(css).toMatch(/@container minute-viewer \(min-width: 60rem\)/)
    expect(css).toMatch(/@container minute-viewer \(width < 40rem\)/)
  })

  it('목차 칸·접이식·접은 단추의 표시는 모듈만 바꾼다 — 같은 요소에 표시 유틸(hidden·block 등)을 달지 않는다', () => {
    const toc = src('MinuteToc.tsx')
    for (const cls of ['tocColumn', 'tocReopen', 'tocAccordion']) {
      const line = toc.split('\n').find((l) => l.includes(`layout.${cls}`))
      expect(line, cls).toBeDefined()
      expect(line!, cls).not.toMatch(/(?<![\w:-])(?:hidden|block|inline-flex|flex)(?![\w-])/)
    }
  })

  it('머리의 동작 단추 묶음은 머리 카드 안(넓은 뷰어)·고정 머리 밖(폰 폭) 두 자리에 같은 함수로 그리고, 표시는 모듈이 고른다', () => {
    const viewer = src('MinuteViewer.tsx')
    expect(viewer).toContain('headerActions(layout.actionsInHead)')
    expect(viewer).toMatch(/headerActions\(`card px-4 py-2 \$\{layout\.actionsBelow\}`\)/)
    // 묶음 자신은 display 유틸 없이 — flex 는 모듈(.actionsInHead·.actionsBelow)이 준다
    expect(viewer).toMatch(/className=\{`flex-wrap items-center justify-end gap-x-2 gap-y-1 \$\{placeCls\}`\}/)
  })
})
