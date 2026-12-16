// @vitest-environment jsdom
// 화상 키보드가 올라오면 모달의 바깥 상자를 보이는 영역에 맞춘다(useVisualViewportFrame) — 2026-12-17 반응형 점검.
// iOS·안드로이드(기본값)는 키보드가 떠도 레이아웃 높이를 줄이지 않아, 가운데 정렬된 대화상자의 저장 단추가 키보드 아래로 숨었다.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { LocaleProvider } from '@/components/providers/LocaleProvider'
import { Modal } from '@/components/ui/Modal'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

class FakeVisualViewport extends EventTarget {
  height: number
  offsetTop = 0
  constructor(height: number) { super(); this.height = height }
  set(height: number, offsetTop = 0) { this.height = height; this.offsetTop = offsetTop; this.dispatchEvent(new Event('resize')) }
}

let container: HTMLDivElement
let root: Root
let vv: FakeVisualViewport
beforeEach(() => {
  vi.stubGlobal('innerHeight', 844)
  vv = new FakeVisualViewport(844)
  vi.stubGlobal('visualViewport', vv)
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container)
})
afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals() })

const frame = () => document.body.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]')
const panel = () => frame()?.querySelector<HTMLElement>(':scope > div[tabindex="-1"]') ?? null

async function mountModal() {
  await act(async () => root.render(
    <LocaleProvider><Modal open onClose={() => {}} title="편집" footer={<button type="button">저장</button>}><input aria-label="이름" /></Modal></LocaleProvider>,
  ))
}

describe('Modal — 화상 키보드', () => {
  it('키보드가 없으면 바깥 상자는 원래대로(inset-0) — 인라인 위치를 주지 않는다', async () => {
    await mountModal()
    expect(frame()!.style.top).toBe('')
    expect(frame()!.style.height).toBe('')
    expect(panel()!.style.maxHeight).toBe('')
  })

  it('키보드가 올라오면(보이는 높이가 크게 줄면) 바깥 상자를 보이는 영역에 맞추고 패널 최대 높이를 줄인다', async () => {
    await mountModal()
    await act(async () => vv.set(480, 120))
    expect(frame()!.style.top).toBe('120px')
    expect(frame()!.style.height).toBe('480px')
    expect(frame()!.style.bottom).toBe('auto')
    expect(panel()!.style.maxHeight).toBe('448px')   // 480 - 바깥 여백 2rem
  })

  it('주소창이 접히는 정도(수십 px)는 키보드로 보지 않는다', async () => {
    await mountModal()
    await act(async () => vv.set(800))
    expect(frame()!.style.top).toBe('')
  })

  it('키보드가 내려가면 원래대로 돌아온다', async () => {
    await mountModal()
    await act(async () => vv.set(480, 120))
    await act(async () => vv.set(844, 0))
    expect(frame()!.style.top).toBe('')
    expect(panel()!.style.maxHeight).toBe('')
  })
})
