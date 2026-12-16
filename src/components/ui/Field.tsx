'use client'

import { useId, type ReactNode } from 'react'

/**
 * 입력 필드 상태 계약(개정 §5.7.1, SP3b 스펙 §4.5, 계획 판정 Q25) — 라벨·설명·오류를 aria 로 잇고, 읽기 전용(선택·복사 가능)과
 * 비활성을 구분한다. 설명을 placeholder 에만 두지 않는다(설명은 별 요소). 컨트롤은 render-prop 으로 받아 input·textarea·select 에 같이 쓴다.
 * 'checking'·Select·Combobox 상태는 SPU1.
 */
export type FieldControlProps = {
  id: string
  'aria-invalid'?: true
  'aria-describedby'?: string
  readOnly?: boolean
  disabled?: boolean
  className: string
}

export function Field({ label, labelAction, describedBy: extraDescribedBy, description, error, readOnly = false, disabled = false, multiline = false, children }: {
  label: ReactNode
  /** 이름 옆의 단추(설정 도움말의 물음표) — label 밖에 두어 입력의 이름에 섞이지 않는다 */
  labelAction?: ReactNode
  /** 필드 밖에 있는 설명의 id — 설명·오류 뒤에 이어 붙인다 */
  describedBy?: string
  description?: ReactNode
  error?: string | null
  readOnly?: boolean
  disabled?: boolean
  /** 여러 줄 입력(textarea) — 한 줄 높이(--control-h)로 묶지 않는다. 묶으면 textarea 가 36px 한 줄 창이 됐다(2026-12-17 반응형 점검) */
  multiline?: boolean
  children: (control: FieldControlProps) => ReactNode
}) {
  const id = useId()
  const descId = `${id}-desc`
  const errId = `${id}-err`
  const describedBy = [description ? descId : null, error ? errId : null, extraDescribedBy].filter(Boolean).join(' ') || undefined
  const className =
    `${multiline ? 'min-h-24 py-2' : 'h-(--control-h)'} w-full rounded-(--radius-control) border bg-surface px-3 text-control text-fg outline-none ` +
    `transition-[border-color,box-shadow,background-color] duration-(--motion-fast) placeholder:text-fg-muted ` +
    (error
      ? 'border-danger focus:border-danger focus:ring-2 focus:ring-danger/20 '
      : 'border-border-input focus:border-border-focus focus:ring-2 focus:ring-border-focus/25 ') +
    `disabled:cursor-not-allowed disabled:bg-surface-disabled disabled:text-fg-disabled read-only:bg-surface-subtle`
  return (
    <div className="space-y-1.5">
      {labelAction
        ? <div className="flex items-center gap-2"><label htmlFor={id} className="text-control font-semibold text-fg-secondary">{label}</label>{labelAction}</div>
        : <label htmlFor={id} className="block text-control font-semibold text-fg-secondary">{label}</label>}
      {children({ id, 'aria-invalid': error ? true : undefined, 'aria-describedby': describedBy, readOnly: readOnly || undefined, disabled: disabled || undefined, className })}
      {description && <p id={descId} className="text-meta text-fg-secondary">{description}</p>}
      {error && <p id={errId} className="text-meta font-medium text-danger">{error}</p>}
    </div>
  )
}
