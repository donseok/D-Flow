'use client'

/* ── 펼침 확인 카드(길잡이 2차 §6.1) — 상위 작업 명령을 그 아래 최하위 작업으로 펼친 제안. 「자동」이어도, 전에 승인했어도 늘 보인다.
   줄마다 체크칸(기본 전부 체크)·이름·팀·before → after, 아래에 이미 같은 값·바꿀 수 없음(까닭별) 건수. 바꿀 줄이 없으면 적용 단추가 없다.
   적용·취소는 호출부가 한다(옛 길은 바로 적용, 에이전트 길은 기다리던 도구 호출에 넘긴다). ── */
import { useState } from 'react'
import { Layers } from 'lucide-react'
import { useLocale } from '@/components/providers/LocaleProvider'
import type { BulkApplyResult } from '@/lib/ai/commands/apply'
import { blockedCounts, bulkFailText } from '@/lib/ai/commands/bulk-summary'
import type { BulkProposal } from '@/lib/ai/commands/types'

export type BulkCardState = 'pending' | 'applied' | 'cancelled' | 'expired'

export function BulkProposalCard({ proposal, state, result, onApply, onCancel }: {
  proposal: BulkProposal
  state: BulkCardState
  /** 적용 결과 — applied 일 때 건수와 실패 줄의 까닭을 보인다(되살린 카드에는 없다) */
  result?: BulkApplyResult
  /** 체크된 줄의 id(줄 순서) */
  onApply: (ids: string[]) => void
  onCancel: () => void
}) {
  const { t } = useLocale()
  const { parent, rows, unchanged, blocked } = proposal
  const [checked, setChecked] = useState<ReadonlySet<string>>(() => new Set(rows.map(r => r.id)))
  // 한 번 누르면 호출부가 상태를 바꿀 때까지 잠근다(두 번 적용 방지)
  const [sent, setSent] = useState(false)
  const locked = state !== 'pending' || sent
  const picked = rows.filter(r => checked.has(r.id)).map(r => r.id)
  const { notOwner, locked: lockedCount } = blockedCounts(blocked)
  const reasons = [
    notOwner ? t('chat.bulk.blocked.notOwner').replace('{n}', String(notOwner)) : '',
    lockedCount ? t('chat.bulk.blocked.locked').replace('{n}', String(lockedCount)) : '',
  ].filter(Boolean).join(' · ')

  const toggle = (id: string) => setChecked(prev => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })
  const allOn = picked.length === rows.length

  return (
    <div
      data-testid="chat-bulk-card"
      data-state={state}
      className="rounded-(--radius-panel) border border-action/25 bg-surface px-3.5 py-2.5 text-[13px] leading-relaxed text-fg shadow-(--shadow-card)"
    >
      <div className="flex items-center gap-1.5 font-semibold text-fg">
        <Layers className="h-3.5 w-3.5 shrink-0 text-action" aria-hidden />
        <span className="[overflow-wrap:anywhere]">
          {t('chat.bulk.heading').replace('{parent}', () => parent.name).replace('{n}', String(parent.leafCount))}
        </span>
      </div>

      {rows.length > 0 ? (
        <>
          <label className="mt-2 flex items-center gap-1.5 text-meta text-fg-secondary">
            <input
              type="checkbox"
              checked={allOn}
              disabled={locked}
              onChange={() => setChecked(allOn ? new Set() : new Set(rows.map(r => r.id)))}
              className="h-3.5 w-3.5 accent-action"
            />
            {t('chat.bulk.all')}
          </label>
          <ul className="mt-1 max-h-64 space-y-1 overflow-y-auto pr-1">
            {rows.map(r => (
              <li key={r.id} data-bulk-row={r.id}>
                <label className="flex items-start gap-1.5 text-xs">
                  <input
                    type="checkbox"
                    checked={checked.has(r.id)}
                    disabled={locked}
                    onChange={() => toggle(r.id)}
                    className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-action"
                  />
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                    <span className="font-medium text-fg">{r.name}</span>
                    {r.ownersText && <span className="text-fg-muted"> · {r.ownersText}</span>}
                  </span>
                  <span className="shrink-0 tabular-nums">
                    <span className="line-through opacity-60">{r.displayActual}%</span>
                    {' → '}<span className="font-semibold text-action">{r.after}%</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <div className="mt-2 text-xs text-fg-secondary">{t('chat.bulk.none')}</div>
      )}

      {(unchanged > 0 || blocked.length > 0) && (
        <div className="mt-2 space-y-0.5 text-meta text-fg-muted">
          {unchanged > 0 && <div>{t('chat.bulk.unchanged').replace('{n}', String(unchanged))}</div>}
          {blocked.length > 0 && (
            <div title={blocked.map(b => b.name).join(', ')}>
              {t('chat.bulk.blocked').replace('{n}', String(blocked.length))}{reasons ? ` — ${reasons}` : ''}
            </div>
          )}
        </div>
      )}

      <div className="mt-2.5 flex gap-1.5">
        {rows.length > 0 && (
          <button
            type="button"
            data-testid="chat-bulk-apply"
            disabled={locked || picked.length === 0}
            onClick={() => { setSent(true); onApply(picked) }}
            className="inline-flex h-7 items-center gap-1 rounded-(--radius-control) bg-action px-3 text-xs font-semibold text-action-fg transition hover:bg-action-hover disabled:opacity-50"
          >
            {t('chat.bulk.apply').replace('{n}', String(picked.length))}
          </button>
        )}
        <button
          type="button"
          data-testid="chat-bulk-cancel"
          disabled={locked}
          onClick={() => { setSent(true); onCancel() }}
          className="inline-flex h-7 items-center rounded-(--radius-control) border border-border bg-surface px-3 text-xs font-medium text-fg-secondary transition hover:border-border-input hover:bg-surface-hover disabled:opacity-50"
        >
          {t('common.cancel')}
        </button>
      </div>

      {state === 'applied' && (
        result ? (
          <div className="mt-1.5 text-meta text-fg-muted">
            <div>{t('chat.bulk.result').replace('{a}', String(result.applied.length)).replace('{f}', String(result.failed.length))}</div>
            {result.failed.length > 0 && (
              <ul className="mt-0.5 space-y-0.5 text-danger">
                {result.failed.map(f => <li key={f.id} className="[overflow-wrap:anywhere]">{f.name}: {bulkFailText(f, t)}</li>)}
              </ul>
            )}
          </div>
        ) : <div className="mt-1.5 text-meta text-fg-muted">{t('chat.proposal.applied')}</div>
      )}
      {state === 'cancelled' && rows.length > 0 && <div className="mt-1.5 text-meta text-fg-muted">{t('chat.proposal.cancelled')}</div>}
      {state === 'expired' && <div className="mt-1.5 text-meta text-fg-muted">{t('chat.proposal.expired')}</div>}
    </div>
  )
}
