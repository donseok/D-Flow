// 도움말 칸이 보이는 경계와 열 폭(스펙 2026-12-16 §2) — jsdom 은 컨테이너 쿼리를 계산하지 않으므로 글자로 고정한다.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const css = readFileSync(join(process.cwd(), 'src/components/settings/help/help.module.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ')
const wide = /@container settings \(min-width: 81rem\) \{(.*)\}\s*$/.exec(css)?.[1] ?? ''

describe('설정 도움말의 배치', () => {
  it('본문 800 을 지키고도 자리가 남을 때(208+24+800+24+240=1296)만 셋째 칸을 둔다', () => {
    expect((208 + 24 + 800 + 24 + 240) / 16).toBe(81)
    expect(wide).toContain('grid-template-columns: 13rem 800px minmax(0, 17rem)')
    expect(css.replace(wide, '')).not.toContain('grid-template-columns: 13rem')
  })
  it('넓으면 칸과 표시줄, 좁으면 물음표와 펼침 상자 — 둘이 함께 보이지 않는다', () => {
    const narrow = css.replace(wide, '')
    expect(narrow).toMatch(/\.panel, \.marker \{ display: none;? \}/)
    expect(wide).toMatch(/\.button, \.inline \{ display: none;? \}/)
    expect(wide).toMatch(/\.panel \{[^}]*display: block/)
    expect(wide).toMatch(/\.marker \{[^}]*display: block/)
  })
  it('카드용 표시줄 위치는 카드에만 — 태그(section)로 고르면 카드 안의 설정 묶음에도 먹는다', () => {
    expect(wide).toContain('.cardTopic > .marker {')
    expect(css).not.toMatch(/(^|[\s,}])section\b/)
  })
  it('칸 안에 스크롤을 두지 않는다', () => { expect(css).not.toMatch(/overflow(-y)?: (auto|scroll)/) })
})
