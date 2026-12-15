import type { CSSProperties, ReactNode } from 'react'

/**
 * 도움말 그림의 공용 틀 — 그림은 보조기기에서 숨기고 뜻은 아래 한 줄로 전한다.
 * 그림은 값만 받아 그린다(설정을 읽거나 저장하지 않는다). 옆 칸과 펼침 상자에 같이 그려질 수 있으므로 id 를 두지 않는다.
 * 높이는 작게 — 칸 안에 스크롤이 없어서 글과 그림이 한 화면에 들어와야 한다.
 */
export function PictureFrame({ caption, children }: { caption: string; children: ReactNode }) {
  return (
    <figure data-help-picture className="m-0 rounded-(--radius-control) border border-border bg-surface p-3">
      <div aria-hidden className="pointer-events-none select-none text-fg">{children}</div>
      <figcaption className="mt-2 text-xs leading-5 text-fg-secondary">{caption}</figcaption>
    </figure>
  )
}

/** on = 이야기의 주인공 · work = 해당되지만 주인공은 아님 · off = 해당 없음(빗금) */
export type CellTone = 'on' | 'work' | 'off'
const TONE: Readonly<Record<CellTone, string>> = {
  on: 'bg-action text-action-fg font-semibold',
  work: 'bg-action-soft text-action-hover',
  off: 'text-fg-muted',
}
const HATCH: CSSProperties = { backgroundImage: 'repeating-linear-gradient(135deg, var(--color-border) 0 2px, var(--color-surface-subtle) 2px 6px)' }

export function Cell({ tone, className = '', style, children }: { tone: CellTone; className?: string; style?: CSSProperties; children: ReactNode }) {
  return (
    <span data-cell={tone} className={`flex h-7 min-w-0 items-center justify-center rounded-sm text-xs ${TONE[tone]} ${className}`}
      style={tone === 'off' ? { ...HATCH, ...style } : style}>{children}</span>
  )
}
