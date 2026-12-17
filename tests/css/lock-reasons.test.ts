// 관리 화면의 잠긴 단추 사유 — 풍선 글(title)은 폰에서 볼 수 없어서 터치 기기(hover: none)에서만 행 아래 글로 보인다(2026-12-17 사용자 결정).
// 보이고 숨기는 것은 CSS 모듈이 한다 — Tailwind 의 미디어 변형 display 유틸은 반응형 안전망(unlayered .hidden 등)에 져서 동작하지 않는다(CLAUDE.md CSS 절).
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const css = readFileSync(join(process.cwd(), 'src/components/admin/lockReasons.module.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ')
const src = readFileSync(join(process.cwd(), 'src/components/admin/LockReasons.tsx'), 'utf8')

describe('잠긴 단추 사유 글', () => {
  it('기본은 숨기고 터치 기기(hover: none)에서만 보인다', () => {
    expect(css).toMatch(/^\s*\.reasons \{[^}]*display: none/)
    expect(css).toMatch(/@media \(hover: none\) \{ \.reasons \{[^}]*display: block/)
  })
  it('관리 표의 nowrap 을 풀어 꺾는다 — 안 꺾으면 사유 한 줄이 옆 칸(만든 날)을 덮었다(390 점검)', () => {
    expect(css).toMatch(/\.reasons \{[^}]*white-space: normal/)
  })
  it('부품은 Tailwind display 유틸을 쓰지 않는다', () => {
    expect(src).not.toMatch(/className="[^"]*\b(hidden|block|flex)\b/)
  })
})
