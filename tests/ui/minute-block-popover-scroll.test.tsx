// @vitest-environment jsdom
// 문단 팝오버는 문단이 실제로 움직였을 때만 스크롤에 닫힌다(2026-12-17 반응형 점검).
// 자리는 연 순간의 문단 위치(fixed)라 문단이 움직이면 어긋나 닫아야 하지만, 문단과 무관한 상자(채팅 목록·목차 칸)의 스크롤이나
// 열기 직전에 끝난 스크롤의 늦은 알림에도 닫혀 팝오버가 뜨자마자 사라지곤 했다.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
vi.mock('@/components/providers/LocaleProvider', () => ({ useLocale: () => ({ t: (k: string) => k }) }))
vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => <a href={href} {...props}>{children}</a>,
}))

import { MinuteBlockPopover } from '@/components/minutes/MinuteBlockPopover'

let container: HTMLDivElement
let root: Root
let body: HTMLDivElement
let para: HTMLParagraphElement
const rectAt = (top: number) => ({ top, bottom: top + 20, left: 40, right: 340, width: 300, height: 20, x: 40, y: top, toJSON: () => ({}) }) as DOMRect

beforeEach(() => {
  body = document.createElement('div')
  body.className = 'minutes-md'
  para = document.createElement('p')
  para.setAttribute('data-mblock', '0')
  body.appendChild(para)
  document.body.appendChild(body)
  container = document.createElement('div'); document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => { act(() => root.unmount()); container.remove(); body.remove(); vi.restoreAllMocks() })

async function mount(onClose: () => void) {
  await act(async () => root.render(
    <MinuteBlockPopover state={{ blockIndex: 0, rect: { top: 120, bottom: 140, left: 40, width: 300 } }}
      mine={false} names={[]} insKinds={[]} busy={false} linkedIssues={[]} linkedWbsItems={[]}
      onToggle={vi.fn()} onCreateIssue={vi.fn()} onClose={onClose} />,
  ))
}

describe('MinuteBlockPopover — 스크롤에 닫히는 조건', () => {
  it('문단이 그 자리에 있으면(무관한 상자의 스크롤·늦은 알림) 닫지 않는다', async () => {
    const onClose = vi.fn()
    vi.spyOn(para, 'getBoundingClientRect').mockReturnValue(rectAt(120))
    await mount(onClose)
    const other = document.createElement('div'); document.body.appendChild(other)
    act(() => { other.dispatchEvent(new Event('scroll')) })   // 캡처 리스너 — 문서 안 어느 상자의 스크롤이든 온다
    act(() => { window.dispatchEvent(new Event('scroll')) })
    expect(onClose).not.toHaveBeenCalled()
    other.remove()
  })

  it('문단이 움직였으면(본문·main 스크롤) 닫는다', async () => {
    const onClose = vi.fn()
    const spy = vi.spyOn(para, 'getBoundingClientRect').mockReturnValue(rectAt(120))
    await mount(onClose)
    spy.mockReturnValue(rectAt(60))
    act(() => { window.dispatchEvent(new Event('scroll')) })
    expect(onClose).toHaveBeenCalled()
  })

  it('창 크기가 바뀌면 문단 위치와 무관하게 닫는다', async () => {
    const onClose = vi.fn()
    vi.spyOn(para, 'getBoundingClientRect').mockReturnValue(rectAt(120))
    await mount(onClose)
    act(() => { window.dispatchEvent(new Event('resize')) })
    expect(onClose).toHaveBeenCalled()
  })
})
