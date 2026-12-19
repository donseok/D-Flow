/* ── 따라하기 각본의 짚을 곳이 화면 부품에 실제로 있는지(스펙 2026-12-20 §4.2·§4.4·§5).
   각본의 target 은 부품의 data-guide 값이다 — 표지를 지우거나 이름을 바꾸면 이 시험이 깨진다.
   tasks 는 해낼 수 있는 절차만 둔다(맨 제목·설명 절 금지). ── */
import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SCREEN_HINT_SOURCES } from '@/lib/manual/hints'

const SRC = join(process.cwd(), 'src')

/** src 아래 .tsx 원문 전부(경로 → 글) */
function tsxSources(): Map<string, string> {
  const out = new Map<string, string>()
  for (const rel of readdirSync(SRC, { recursive: true, encoding: 'utf8' })) {
    if (rel.endsWith('.tsx')) out.set(rel, readFileSync(join(SRC, rel), 'utf8'))
  }
  return out
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** data-guide="v" · data-guide={'v'} · data-guide={조건 ? 'v' : undefined}(한 중괄호 식 안) */
function guideAttrRe(value: string): RegExp {
  const v = escape(value)
  return new RegExp(`data-guide=(?:"${v}"|\\{[^{}]*'${v}'[^{}]*\\})`)
}

const FIRST_SCREENS = ['p.wbs', 'p.weekly', 'p.issues'] as const
/** 절차가 아닌 맨 제목·설명 절 — tasks 에 두면 「대신 해 줘」의 뜻이 맞지 않는다 */
const NOT_TASKS = ['만드는 순서', '사용 방법', '따라 하기', '개요를 읽는 순서', '명단 고치기는 관리자 화면에서']

describe('따라하기 각본의 짚을 곳', () => {
  const files = tsxSources()

  it('모든 각본 단계의 target 이 src 의 .tsx 에 data-guide 로 하나 이상 있다', () => {
    const missing: string[] = []
    for (const s of SCREEN_HINT_SOURCES) {
      for (const g of s.guides) {
        for (const st of g.steps) {
          if (st.target === undefined) continue
          const re = guideAttrRe(st.target)
          if (![...files.values()].some((src) => re.test(src))) missing.push(`${s.id} 「${g.task}」 ${st.target}`)
        }
      }
    }
    expect(missing).toEqual([])
  })

  it.each(FIRST_SCREENS)('%s 는 각본이 하나 이상 있다', (id) => {
    const s = SCREEN_HINT_SOURCES.find((x) => x.id === id)
    expect(s).toBeDefined()
    expect(s!.guides.length).toBeGreaterThan(0)
  })

  it('실적 칸 표지는 실적을 고칠 수 있는 칸에만 붙는다(editableA 와 같은 조건)', () => {
    const src = files.get(join('components', 'wbs', 'WbsGanttSheet.tsx'))!
    expect(src).toMatch(/data-guide=\{editableA \? 'wbs\.cell\.actual' : undefined\}/)
  })

  it('주간보고 칸 표지는 조회 전용 칸에는 붙지 않는다', () => {
    const src = files.get(join('components', 'weekly', 'SheetCell.tsx'))!
    expect(src).toMatch(/data-guide=\{p\.readOnly \? undefined : 'weekly\.cell\.body'\}/)
  })

  it('정규식이 세 꼴을 읽고 다른 값은 읽지 않는다', () => {
    const re = guideAttrRe('wbs.cell.actual')
    expect(re.test(`<div data-guide="wbs.cell.actual">`)).toBe(true)
    expect(re.test(`<div data-guide={'wbs.cell.actual'}>`)).toBe(true)
    expect(re.test(`<div data-guide={ok ? 'wbs.cell.actual' : undefined}>`)).toBe(true)
    expect(re.test(`<div data-guide="wbs.cell.actualx">`)).toBe(false)
    expect(re.test(`<div data-guide="wbsxcell.actual">`)).toBe(false)
  })
})

describe('화면 tasks 는 해낼 수 있는 절차만', () => {
  it('모든 화면 tasks 에 맨 제목·설명 절이 없다', () => {
    const found = SCREEN_HINT_SOURCES.flatMap((s) => s.tasks.filter((t) => NOT_TASKS.includes(t)).map((t) => `${s.id}: ${t}`))
    expect(found).toEqual([])
  })
})
