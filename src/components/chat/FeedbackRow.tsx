'use client'

import { useState } from 'react'
import { X } from 'lucide-react'
import { useLocale } from '@/components/providers/LocaleProvider'
import { FEEDBACK_COMMENT_MAX, FEEDBACK_KEEP_CONV_MAX_SCORE } from '@/lib/ai/agent/feedback'

export interface FeedbackState {
  asked?: boolean
  status?: 'sending' | 'sent' | 'failed'
  conversationSaved?: boolean
  error?: string
}

export interface FeedbackRating {
  score: number
  comment?: string
}

const SCORES = [1, 2, 3, 4, 5] as const

export function FeedbackRow({
  itemId,
  feedback,
  onFeedback,
}: {
  itemId: number
  feedback: FeedbackState
  onFeedback: (itemId: number, rating: FeedbackRating | null) => void
}) {
  const { t } = useLocale()
  const [open, setOpen] = useState(feedback.asked === true)
  const [score, setScore] = useState<number | null>(null)
  const [comment, setComment] = useState('')
  const status = feedback.status

  if (status === 'sent') {
    return (
      <div className="mt-2 text-xs text-fg-muted" data-testid="chat-feedback-sent">
        {feedback.conversationSaved ? t('chat.panel.feedback.sentConv') : t('chat.panel.feedback.sent')}
      </div>
    )
  }

  if (!open) {
    return (
      <div className="mt-1.5">
        <button
          type="button"
          onClick={() => setOpen(true)}
          data-testid="chat-feedback-open"
          className="text-xs text-fg-muted transition hover:text-fg"
        >
          {t('chat.panel.feedback.open')}
        </button>
      </div>
    )
  }

  const sending = status === 'sending'
  const pick = (s: number) => {
    setScore(s)
    if (s > FEEDBACK_KEEP_CONV_MAX_SCORE) onFeedback(itemId, { score: s })
  }
  const close = () => {
    setOpen(false)
    setScore(null)
    setComment('')
    onFeedback(itemId, null)
  }
  const askComment = score != null && score <= FEEDBACK_KEEP_CONV_MAX_SCORE
  const send = () => {
    if (score != null) onFeedback(itemId, { score, comment })
  }

  return (
    <div
      role="group"
      aria-label={t('chat.panel.feedback.ask')}
      data-testid="chat-feedback"
      className="mt-2 space-y-2 rounded-xl border border-border bg-surface p-2.5 text-xs"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-fg-secondary">{t('chat.panel.feedback.ask')}</span>
        {SCORES.map(s => (
          <button
            key={s}
            type="button"
            disabled={sending}
            aria-pressed={score === s}
            aria-label={
              s === 5
                ? t('chat.panel.feedback.scoreBest').replace('{s}', String(s))
                : s === 1
                  ? t('chat.panel.feedback.scoreWorst').replace('{s}', String(s))
                  : t('chat.panel.feedback.scoreAria').replace('{s}', String(s))
            }
            onClick={() => pick(s)}
            className={`flex h-7 w-7 items-center justify-center rounded-lg border text-xs font-medium transition disabled:opacity-50 ${
              score === s
                ? 'border-action bg-action text-action-fg'
                : 'border-border bg-canvas text-fg-secondary hover:border-border-focus hover:text-fg'
            }`}
          >
            {s}
          </button>
        ))}
        <button
          type="button"
          aria-label={t('common.close')}
          disabled={sending}
          onClick={close}
          className="ml-auto flex h-7 w-7 items-center justify-center rounded-lg text-fg-muted hover:bg-surface-hover hover:text-fg"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      {askComment && (
        <div className="flex items-center gap-1.5">
          <input
            type="text"
            value={comment}
            onChange={e => setComment(e.target.value)}
            placeholder={t('chat.panel.feedback.placeholder')}
            aria-label={t('chat.panel.feedback.commentAria')}
            maxLength={FEEDBACK_COMMENT_MAX}
            disabled={sending}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) send()
            }}
            className="min-w-0 flex-1 rounded-lg border border-border-input bg-canvas px-2.5 py-1.5 text-xs text-fg outline-none focus:border-action"
          />
          <button
            type="button"
            disabled={sending}
            onClick={send}
            data-testid="chat-feedback-send"
            className="shrink-0 rounded-lg bg-action px-2.5 py-1.5 text-xs font-medium text-action-fg hover:bg-action-hover disabled:opacity-50"
          >
            {t('chat.panel.sendLabel')}
          </button>
        </div>
      )}
      {sending && <div className="text-fg-muted">{t('chat.panel.feedback.sending')}</div>}
      {status === 'failed' && (
        <div role="alert" className="text-danger">
          {feedback.error || t('chat.panel.feedback.failed')}
        </div>
      )}
    </div>
  )
}
