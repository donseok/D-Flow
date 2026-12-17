'use client'

import { useState } from 'react'
import { CheckCircle2, Undo2 } from 'lucide-react'
import { useLocale } from '@/components/providers/LocaleProvider'
import type { ScreenChange } from '@/lib/screen-ops'

const SHOWN_MAX = 5

export function ChangesCard({
  changes,
  undone,
  note,
  onUndo,
}: {
  changes: readonly ScreenChange[]
  undone?: boolean
  note?: string
  onUndo: () => void
}) {
  const { t } = useLocale()
  const [showAll, setShowAll] = useState(false)
  const shown = showAll ? changes : changes.slice(0, SHOWN_MAX)
  const editableCount = changes.filter(c => !c.fixed).length
  const hasUndo = changes.some(c => !c.fixed && typeof c.undo === 'function')
  const emptyVal = t('chat.panel.changesEmptyVal')

  return (
    <div
      className="rounded-(--radius-panel) border border-border border-l-[3px] border-l-action bg-surface p-3 text-xs text-fg shadow-(--shadow-card)"
      data-testid="chat-changes"
    >
      {editableCount > 0 && (
        <div className="flex items-center gap-1.5 font-semibold text-fg">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-action" aria-hidden />
          <span>{t('chat.panel.changesCount').replace('{n}', String(editableCount))}</span>
        </div>
      )}
      <ul className="mt-2 space-y-1.5 text-fg-secondary">
        {shown.map((c, idx) => (
          <li key={idx} className="flex flex-wrap items-center gap-1.5 [overflow-wrap:anywhere]">
            {c.fixed ? (
              <span>{t('chat.panel.changesFixed').replace('{label}', () => c.label)}</span>
            ) : (
              <>
                <span className="font-medium text-fg">{c.label}</span>
                <span className="rounded bg-surface-subtle px-1.5 py-0.5 text-fg-muted line-through">{c.before || emptyVal}</span>
                <span className="text-fg-muted" aria-hidden>→</span>
                <span className="rounded bg-action-soft px-1.5 py-0.5 font-semibold text-action">{c.after || emptyVal}</span>
              </>
            )}
          </li>
        ))}
      </ul>
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        {changes.length > shown.length && (
          <button
            type="button"
            onClick={() => setShowAll(true)}
            className="rounded-(--radius-control) border border-border bg-surface px-2 py-1 text-xs font-medium text-fg-secondary transition hover:border-border-input hover:bg-surface-hover hover:text-fg"
          >
            {t('chat.panel.changesMore').replace('{n}', String(changes.length - shown.length))}
          </button>
        )}
        {hasUndo && (
          undone ? (
            <span className="text-meta text-fg-muted">{note ?? t('chat.panel.changesUndone')}</span>
          ) : (
            <button
              type="button"
              onClick={onUndo}
              data-testid="chat-undo"
              className="inline-flex items-center gap-1 rounded-(--radius-control) border border-border bg-surface px-2.5 py-1 text-xs font-medium text-fg-secondary transition hover:border-action/40 hover:bg-action-soft/50 hover:text-action"
            >
              <Undo2 className="h-3 w-3" aria-hidden />
              {t('chat.panel.changesUndo')}
            </button>
          )
        )}
        {!undone && note && <span className="text-meta text-fg-muted">{note}</span>}
      </div>
    </div>
  )
}
