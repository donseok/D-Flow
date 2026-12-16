import type { ReactNode } from 'react'
import type { Signal } from '@/lib/domain/dashboard'
import { SIGNAL_META } from './signalStyle'

/** 신호등 KPI 타일. statusText는 색맹 대응용 텍스트 라벨(필수). */
export function SignalTile({ label, value, sub, signal, statusText }: {
  label: string
  value: ReactNode
  sub?: ReactNode
  signal: Signal
  statusText: string
}) {
  const m = SIGNAL_META[signal]
  const Icon = m.icon
  return (
    <div className={`rounded-2xl border border-border border-t-2 ${m.borderTop} bg-surface-subtle/50 px-4 py-3.5`}>
      {/* 타일이 좁으면(사이드바를 편 1024px 창·레일 옆) 상태 글이 이름 아래 줄로 내려간다 — 한 줄에 두면 둘 다 눌려
          '다음 마일/스톤'·'판단/보류'처럼 갈라졌다(2026-12-17 반응형 점검) */}
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <span className="text-meta font-medium text-fg-secondary">{label}</span>
        <span className={`inline-flex items-center gap-1 whitespace-nowrap text-meta font-semibold ${m.text}`}>
          <Icon className="h-3.5 w-3.5" aria-hidden />{statusText}
        </span>
      </div>
      <div className="mt-2 break-words text-xl font-bold tabular-nums leading-tight text-fg">{value}</div>
      {sub != null && <div className="mt-1.5 text-meta leading-4 text-fg-secondary">{sub}</div>}
    </div>
  )
}
