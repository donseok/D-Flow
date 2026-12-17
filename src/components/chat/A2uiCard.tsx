'use client'

import { useState } from 'react'
import { useLocale } from '@/components/providers/LocaleProvider'
import type { A2uiSpec } from '@/lib/ai/agent/a2ui'

function formatCell(val: unknown, format?: 'text' | 'number', unit?: string): string {
  if (val === null || val === undefined || val === '') return '-'
  if (typeof val === 'number' && format !== 'text') {
    return `${val.toLocaleString('ko-KR')}${unit ? ` ${unit}` : ''}`
  }
  return `${String(val)}${unit ? ` ${unit}` : ''}`
}

export function A2uiCard({
  spec,
  locked,
  lockedNote,
  onSubmit,
  onCancel,
}: {
  spec: A2uiSpec
  locked?: boolean
  lockedNote?: string
  onSubmit?: (summaryText: string, payload: Record<string, unknown>) => void
  onCancel?: () => void
}) {
  const { t } = useLocale()
  const [selected, setSelected] = useState<string[]>([])
  const [values, setValues] = useState<Record<string, unknown>>(() => {
    if (spec.kind !== 'FormCard') return {}
    const init: Record<string, unknown> = {}
    for (const f of spec.fields) {
      init[f.key] = f.value !== undefined ? f.value : f.type === 'checkbox' ? false : ''
    }
    return init
  })
  const [err, setErr] = useState<string | null>(null)

  if (spec.kind === 'ResultTable') {
    const hasSum = spec.columns.some(c => c.sum)
    return (
      <div className="mt-2.5 overflow-hidden rounded-(--radius-control) border border-border bg-surface" data-testid="chat-a2ui-table">
        <div className="border-b border-border bg-surface-subtle/60 px-3 py-2 text-xs font-semibold text-fg">{spec.title}</div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs tabular-nums">
            <thead className="bg-surface-subtle text-fg">
              <tr>
                {spec.columns.map(c => (
                  <th key={c.key} className="whitespace-nowrap border-b border-border px-2.5 py-1.5 text-meta font-semibold text-fg">{c.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {spec.rows.map((row, rIdx) => (
                <tr key={rIdx} className="border-b border-border/80 transition-colors last:border-b-0 hover:bg-surface-hover/60">
                  {spec.columns.map(c => (
                    <td key={c.key} className="px-2.5 py-1.5 text-fg-secondary [word-break:keep-all]">
                      {formatCell(row[c.key], c.format, c.unit)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
            {hasSum && spec.rows.length > 0 && (
              <tfoot className="bg-surface-subtle/80 font-semibold text-fg">
                <tr>
                  {spec.columns.map((c, idx) => {
                    if (!c.sum) {
                      return <td key={c.key} className="border-t border-border px-2.5 py-1.5">{idx === 0 ? t('chat.panel.a2ui.total') : ''}</td>
                    }
                    const sum = spec.rows.reduce((acc, row) => {
                      const n = Number(row[c.key])
                      return Number.isFinite(n) ? acc + n : acc
                    }, 0)
                    return (
                      <td key={c.key} className="border-t border-border px-2.5 py-1.5 text-fg">
                        {formatCell(sum, 'number', c.unit)}
                      </td>
                    )
                  })}
                </tr>
              </tfoot>
            )}
          </table>
        </div>
        {spec.note && <p className="border-t border-border/70 px-3 py-1.5 text-meta text-fg-muted">{spec.note}</p>}
      </div>
    )
  }

  if (spec.kind === 'PickList') {
    const toggle = (value: string) => {
      if (locked) return
      if (spec.multiple) {
        setSelected(prev => (prev.includes(value) ? prev.filter(v => v !== value) : [...prev, value]))
      } else {
        setSelected([value])
      }
    }
    const submitPick = () => {
      if (locked || selected.length === 0) return
      const titles = spec.options.filter(o => selected.includes(o.value)).map(o => o.title)
      const val = spec.multiple ? selected : selected[0]
      onSubmit?.(`${spec.label}: ${titles.join(', ')}`, { value: val })
    }
    return (
      <div className="mt-2.5 rounded-(--radius-control) border border-border bg-canvas/60 p-3" data-testid="chat-a2ui-pick">
        <div className="mb-2 text-xs font-semibold text-fg">{spec.label}</div>
        <div className="space-y-1.5">
          {spec.options.map(opt => {
            const active = selected.includes(opt.value)
            return (
              <button
                key={opt.value}
                type="button"
                disabled={locked}
                aria-pressed={active}
                onClick={() => toggle(opt.value)}
                className={`block w-full rounded-(--radius-control) border px-2.5 py-2 text-left text-xs transition disabled:opacity-60 ${
                  active
                    ? 'border-action bg-action-soft text-action'
                    : 'border-border bg-surface text-fg hover:border-border-input hover:bg-surface-hover'
                }`}
              >
                <div className="font-medium">{opt.title}</div>
                {opt.sub && <div className="mt-0.5 text-meta text-fg-muted">{opt.sub}</div>}
              </button>
            )
          })}
        </div>
        {!locked && onSubmit && (
          <div className="mt-2.5 flex items-center justify-end gap-1.5">
            {onCancel && (
              <button type="button" onClick={onCancel} className="rounded-(--radius-control) border border-border bg-surface px-2.5 py-1.5 text-xs font-medium text-fg-secondary transition hover:border-border-input hover:bg-surface-hover hover:text-fg">
                {t('chat.panel.a2ui.cancel')}
              </button>
            )}
            <button
              type="button"
              disabled={selected.length === 0}
              onClick={submitPick}
              className="rounded-(--radius-control) bg-action px-3 py-1.5 text-xs font-semibold text-action-fg transition hover:bg-action-hover disabled:opacity-40"
            >
              {spec.actionLabel ?? t('chat.panel.a2ui.apply')}
            </button>
          </div>
        )}
        {lockedNote && <p className="mt-2 text-meta text-fg-muted">{lockedNote}</p>}
      </div>
    )
  }

  const submitForm = () => {
    if (locked) return
    for (const f of spec.fields) {
      if (f.required) {
        const v = values[f.key]
        if (v === undefined || v === null || String(v).trim() === '') {
          setErr(t('chat.panel.a2ui.required'))
          return
        }
      }
    }
    setErr(null)
    const summary = spec.fields
      .map(f => `${f.label}=${values[f.key] ?? ''}`)
      .join(', ')
    onSubmit?.(`${spec.title}: ${summary}`, values)
  }

  return (
    <div className="mt-2.5 rounded-(--radius-control) border border-border bg-canvas/60 p-3" data-testid="chat-a2ui-form">
      <div className="mb-2 text-xs font-semibold text-fg">{spec.title}</div>
      <div className="space-y-2">
        {spec.fields.map(f => (
          <label key={f.key} className="block text-xs">
            <span className="mb-1 block font-medium text-fg-secondary">
              {f.label}{f.required ? ' *' : ''}
            </span>
            {f.type === 'checkbox' ? (
              <input
                type="checkbox"
                disabled={locked}
                checked={Boolean(values[f.key])}
                onChange={e => setValues(prev => ({ ...prev, [f.key]: e.target.checked }))}
              />
            ) : f.type === 'select' && f.options ? (
              <select
                disabled={locked}
                value={String(values[f.key] ?? '')}
                onChange={e => setValues(prev => ({ ...prev, [f.key]: e.target.value }))}
                className="w-full rounded-(--radius-control) border border-border-input bg-surface px-2.5 py-1.5 text-xs text-fg outline-none transition focus:border-border-focus focus:ring-2 focus:ring-border-focus/20"
              >
                <option value="">-</option>
                {f.options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            ) : f.type === 'longText' ? (
              <textarea
                rows={2}
                disabled={locked}
                placeholder={f.placeholder}
                value={String(values[f.key] ?? '')}
                onChange={e => setValues(prev => ({ ...prev, [f.key]: e.target.value }))}
                className="w-full rounded-(--radius-control) border border-border-input bg-surface px-2.5 py-1.5 text-xs text-fg outline-none transition focus:border-border-focus focus:ring-2 focus:ring-border-focus/20"
              />
            ) : (
              <input
                type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : f.type === 'time' ? 'time' : 'text'}
                disabled={locked}
                placeholder={f.placeholder}
                value={String(values[f.key] ?? '')}
                onChange={e => setValues(prev => ({ ...prev, [f.key]: e.target.value }))}
                className="w-full rounded-(--radius-control) border border-border-input bg-surface px-2.5 py-1.5 text-xs text-fg outline-none transition focus:border-border-focus focus:ring-2 focus:ring-border-focus/20"
              />
            )}
          </label>
        ))}
      </div>
      {err && <p role="alert" className="mt-2 text-meta text-danger">{err}</p>}
      {!locked && onSubmit && (
        <div className="mt-2.5 flex items-center justify-end gap-1.5">
          {onCancel && (
            <button type="button" onClick={onCancel} className="rounded-(--radius-control) border border-border bg-surface px-2.5 py-1.5 text-xs font-medium text-fg-secondary transition hover:border-border-input hover:bg-surface-hover hover:text-fg">
              {t('chat.panel.a2ui.cancel')}
            </button>
          )}
          <button
            type="button"
            onClick={submitForm}
            className="rounded-(--radius-control) bg-action px-3 py-1.5 text-xs font-semibold text-action-fg transition hover:bg-action-hover"
          >
            {spec.actionLabel ?? t('chat.panel.a2ui.submit')}
          </button>
        </div>
      )}
      {lockedNote && <p className="mt-2 text-meta text-fg-muted">{lockedNote}</p>}
    </div>
  )
}
