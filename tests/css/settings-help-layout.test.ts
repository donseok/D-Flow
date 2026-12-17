// 도움말 칸이 보이는 경계와 열 폭(스펙 2026-12-16 §2) — jsdom 은 컨테이너 쿼리를 계산하지 않으므로 글자로 고정한다.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ')
const css = read('src/components/settings/help/help.module.css')
const wide = /@container settings \(min-width: 81rem\) \{(.*?\})\s*\}/.exec(css)?.[1] ?? ''
const low = /@media \(max-height: 30rem\) \{(.*?\})\s*\}/.exec(css)?.[1] ?? ''

describe('설정 도움말의 배치', () => {
  it('본문 800 을 지키고도 자리가 남을 때(208+24+800+24+240=1296)만 셋째 칸을 둔다', () => {
    expect((208 + 24 + 800 + 24 + 240) / 16).toBe(81)
    expect(wide).toContain('grid-template-columns: 13rem 800px minmax(0, 17rem)')
    expect(css.replace(wide, '')).not.toContain('17rem')
  })
  it('두 칸(목차 | 본문)도 화면 폭이 아니라 껍데기 폭으로 고른다 — 54rem 부터, 셋째 칸 규칙보다 앞에(2026-12-17 반응형 점검)', () => {
    // 화면 폭 lg 로 고르면 사이드바를 편 1024·AI 레일이 붙은 1440 에서 본문이 500px 안팎인데도 두 칸이 되어 편집기의 넓은 배치가 눌렸다
    expect((208 + 24 + 632) / 16).toBe(54)
    expect(css).toMatch(/@container settings \(min-width: 54rem\) \{ \.grid \{ grid-template-columns: 13rem minmax\(0, 1fr\);? \} \}/)
    expect(css.indexOf('(min-width: 54rem)')).toBeLessThan(css.indexOf('(min-width: 81rem)'))
    // 목차가 붙는 경계도 같다 — 다르면 한 칸 배치의 목차(본문 위 알약 줄)가 붙거나, 두 칸 배치의 목차가 스크롤에 흘러간다
    expect(read('src/components/settings/SettingsShell.module.css')).toContain('@container settings (min-width: 54rem)')
  })
  it('설명 내용의 한 칸은 칸 상자보다 넓어지지 않는다 — 그림의 최소 폭이 카드 밖으로 밀지 않게(minmax(0, 1fr))', () => {
    expect(css).toMatch(/\.content \{[^}]*grid-template-columns: minmax\(0, 1fr\)/)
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
  it('칸은 낮은 창(높이 30rem 이하)에서만 제 안에서 스크롤한다 — 그보다 높으면 스크롤을 두지 않는다(2026-12-17 사용자 결정)', () => {
    // 아주 낮고 넓은 창에서 붙어 있는 칸의 아래쪽이 잘려 읽을 수 없었다. 목차(SettingsShell.module.css)와 같은 높이 계산
    expect(low).toMatch(/\.panel \{[^}]*max-height: calc\(100dvh - var\(--frame-sticky-top\) - 5rem\)[^}]*overflow-y: auto/)
    expect(css.replace(low, '')).not.toMatch(/overflow(-y)?: (auto|scroll)/)
  })
})
