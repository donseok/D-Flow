// @vitest-environment jsdom
/**
 * 회의록 Mermaid 그림 크게 보기 — 폰에서는 그림이 본문 폭(max-w-full)으로 줄어 글자가 3~6px 가 됐다(2026-12-17 반응형 점검).
 * 그림 옆의 단추를 누르면 대화상자에 원래 크기로 그리고, 상자 안에서 옆·아래로 밀어 본다.
 *
 * - 단추는 button 이라 회의록 보기의 블록 팝오버(링크·단추 제외)로 가지 않는다 — 그림 자체를 누르면 지금처럼 팝오버.
 * - 대화상자의 그림은 원래 폭(mermaid 가 svg style 에 적는 max-width)으로 그리고 max-width 를 풀어 둔다.
 * - 같은 svg 를 한 문서에 두 번 넣으면 id(마커·스타일 선택자)가 겹친다 — 대화상자 쪽은 id 를 바꿔 넣는다.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({
  render: vi.fn(async (id: string) => ({
    svg: `<svg id="${id}" width="100%" style="max-width: 812.5px;" viewBox="0 0 812.5 400"><style>#${id} .node{fill:#fff}</style>`
      + `<defs><marker id="${id}_arrow"></marker></defs><path marker-end="url(#${id}_arrow)"></path></svg>`,
  })),
}))

vi.mock('mermaid', () => ({ default: { initialize: vi.fn(), render: mocks.render } }))

import { MarkdownView } from '@/components/minutes/MarkdownView'

const FLOW = '```mermaid\nflowchart LR\n  A[입력] --> B[출력]\n```'

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  mocks.render.mockClear()
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

async function renderView() {
  await act(async () => { root.render(<MarkdownView content={FLOW} />) })
  await act(async () => { await new Promise(r => setTimeout(r, 0)) })
}

function zoomButton(): HTMLButtonElement | null {
  return container.querySelector<HTMLButtonElement>('.minutes-mermaid button[aria-label="그림 크게 보기"]')
}

describe('회의록 Mermaid 크게 보기', () => {
  it('그려진 그림에 「그림 크게 보기」 단추가 있다', async () => {
    await renderView()
    expect(container.querySelector('.minutes-mermaid-canvas > svg')).not.toBeNull()
    expect(zoomButton()).not.toBeNull()
  })

  it('누르면 대화상자에 원래 폭으로 그리고, 상자 안에서 밀어 본다', async () => {
    await renderView()
    await act(async () => { zoomButton()!.click() })
    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')
    expect(dialog).not.toBeNull()
    const svg = dialog!.querySelector<SVGSVGElement>('.minutes-mermaid-zoom > svg')
    expect(svg).not.toBeNull()
    const frame = svg!.closest<HTMLElement>('.minutes-mermaid-zoom')
    expect(frame).not.toBeNull()
    expect(frame!.className).toContain('overflow-auto')
    expect(frame!.style.getPropertyValue('--mermaid-natural-w')).toBe('812.5px')
  })

  it('대화상자의 그림은 본문 그림과 id 가 겹치지 않는다 — 마커·스타일도 새 id 를 가리킨다', async () => {
    await renderView()
    await act(async () => { zoomButton()!.click() })
    const bodySvg = container.querySelector('.minutes-mermaid-canvas > svg')!
    const zoomSvg = document.body.querySelector('[role="dialog"] .minutes-mermaid-zoom > svg')!
    const bodyIds = new Set(Array.from(container.querySelectorAll('[id]')).map(el => el.id))
    const zoomIds = Array.from(document.body.querySelectorAll('[role="dialog"] [id]')).map(el => el.id)
    expect(zoomIds.length).toBeGreaterThan(0)
    for (const id of zoomIds) expect(bodyIds.has(id), id).toBe(false)
    expect(zoomSvg.id).not.toBe(bodySvg.id)
    expect(zoomSvg.querySelector('path')!.getAttribute('marker-end')).toBe(`url(#${zoomSvg.id}_arrow)`)
    expect(zoomSvg.querySelector('style')!.textContent).toContain(`#${zoomSvg.id} `)
  })

  it('그리기에 실패하면 단추 없이 원문 코드를 보인다', async () => {
    mocks.render.mockImplementationOnce(async () => { throw new Error('parse') })
    await renderView()
    expect(zoomButton()).toBeNull()
    expect(container.querySelector('code.language-mermaid')).not.toBeNull()
  })
})

describe('크게 보기 CSS', () => {
  const css = readFileSync(join(process.cwd(), 'src/app/globals.css'), 'utf8')
  it('그림 바깥 svg 하나에만 원래 폭을 준다 — 자손 선택자면 그림 안의 아이콘 svg(architecture 등)까지 812px 로 늘어난다', () => {
    expect(css).toMatch(/\.minutes-mermaid-zoom > svg \{/)
    expect(css).not.toMatch(/\.minutes-mermaid-zoom svg \{/)
  })
  it('세로 스크롤은 대화상자 본문 하나에 맡긴다 — 안쪽에도 높이 상한을 두면 폰에서 스크롤이 두 겹이 된다', () => {
    const rule = /\.minutes-mermaid-zoom \{([^}]*)\}/.exec(css)?.[1] ?? ''
    expect(rule).not.toMatch(/max-height/)
  })
})
