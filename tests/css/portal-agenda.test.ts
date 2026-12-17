// 홈 「오늘 회의」 줄의 시각은 줄지 않는다 — 긴 회의 제목이 시각 칸을 눌러 "09:" / "00" 두 줄로 갈렸다(2026-12-17 점검 1024·1180, 사이드바가 폭 규칙으로 접혀 홈이 두 열일 때)
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const css = readFileSync(join(process.cwd(), 'src/app/portal.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ')

describe('오늘 회의 줄', () => {
  it('시각은 줄지 않고 한 줄이다', () => {
    expect(css).toMatch(/\.portal-agenda time \{[^}]*flex-shrink: 0/)
    expect(css).toMatch(/\.portal-agenda time \{[^}]*white-space: nowrap/)
  })
  it('제목 칸이 남은 폭을 받고 그 안에서 꺾인다(min-width: 0)', () => {
    expect(css).toMatch(/\.portal-agenda a > span \{[^}]*min-width: 0/)
  })
})
