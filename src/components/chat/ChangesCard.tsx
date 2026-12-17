'use client'

import { useState } from 'react'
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
    <div className="rounded-xl border border-border bg-surface p-3 text-xs text-fg" data-testid="chat-changes">
      {editableCount > 0 && (
        <div className="font-semibold text-fg">
          {t('chat.panel.changesCount').replace('{n}', String(editableCount))}
        </div>
      )}
      <ul className="mt-1.5 space-y-1 text-fg-secondary">
        {shown.map((c, idx) => (
          <li key={idx} className="[overflow-wrap:anywhere]">
            {c.fixed
              ? t('chat.panel.changesFixed').replace('{label}', () => c.label)
              : `${c.label}: ${c.before || emptyVal} → ${c.after || emptyVal}`}
          </li>
        ))}
      </ul>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {changes.length > shown.length && (
          <button
            type="button"
            onClick={() => setShowAll(true)}
            className="rounded-lg border border-border bg-canvas px-2 py-1 text-xs text-fg-secondary hover:bg-surface-hover"
          >
            {t('chat.panel.changesMore').replace('{n}', String(changes.length - shown.length))}
          </button>
        )}
        {hasUndo && (
          undone ? (
            <span className="text-fg-muted">{note ?? t('chat.panel.changesUndone')}</span>
          ) : (
            <button
              type="button"
              onClick={onUndo}
              data-testid="chat-undo"
              className="rounded-lg border border-border bg-canvas px-2.5 py-1 text-xs font-medium text-fg hover:border-border-focus hover:text-action"
            >
              {t('chat.panel.changesUndo')}
            </button>
          )
        )}
        {!undone && note && <span className="text-fg-muted">{note}</span>}
      </div>
    </div>
  )
}
