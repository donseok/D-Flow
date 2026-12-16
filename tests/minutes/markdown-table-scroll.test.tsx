// @vitest-environment jsdom
// 마크다운 표 감싸개(2026-12-17 반응형 점검) — 표는 제 상자(.md-table-scroll) 안에서 옆으로 밀리고, 블록 앵커·마킹은 바깥 상자(.md-table)로 옮겨
// 한 번만 찍힌다. 표에 그대로 두면 폰에서 칸이 한두 글자 폭으로 눌리거나 화면 전체가 옆으로 밀렸고, 스크롤 상자에 앵커를 달면 위로 걸치는 배지가 잘렸다.
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MarkdownView } from '@/components/minutes/MarkdownView'
import { ManualArticle } from '@/components/manual/ManualArticle'
import { splitMinuteBlocks } from '@/lib/minutes/blocks'

const MD = ['첫 문단', '', '| 구분 | 요청 내용 | 담당 |', '|---|---|---|', '| 생산 | 작업지시 자동 생성 조건 정의 | 김민수 |'].join('\n')

describe('MarkdownView 의 표', () => {
  it('바깥 상자(.md-table) > 스크롤 상자(.md-table-scroll) > table 로 그린다', () => {
    const host = document.createElement('div')
    host.innerHTML = renderToStaticMarkup(<MarkdownView content={MD} />)
    const table = host.querySelector('table')!
    expect(table.parentElement!.className).toBe('md-table-scroll')
    expect(table.parentElement!.parentElement!.className).toBe('md-table')
  })

  it('블록 앵커·마킹은 바깥 상자에 한 번만 — 표 자신에는 없다', () => {
    const tableIndex = splitMinuteBlocks(MD).find((b) => b.text.includes('작업지시'))!.index
    const host = document.createElement('div')
    host.innerHTML = renderToStaticMarkup(<MarkdownView content={MD} marks={{ [tableIndex]: { ins: 'risk', issueCount: 1 } }} />)
    const outer = host.querySelector('.md-table')!
    expect(outer.getAttribute('data-mblock')).toBe(String(tableIndex))
    expect(outer.getAttribute('data-ins')).toBe('risk')
    expect(outer.getAttribute('data-issue-count')).toBe('1')
    expect(host.querySelector('table')!.hasAttribute('data-mblock')).toBe(false)
    expect(host.querySelectorAll(`[data-mblock="${tableIndex}"]`)).toHaveLength(1)
  })
})

describe('ManualArticle 의 표', () => {
  it('같은 감싸개로 그린다', () => {
    const host = document.createElement('div')
    host.innerHTML = renderToStaticMarkup(<ManualArticle body={MD} />)
    expect(host.querySelector('.md-table > .md-table-scroll > table')).not.toBeNull()
  })
})
