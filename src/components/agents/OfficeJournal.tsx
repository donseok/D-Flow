'use client'
import { useEffect, useState } from 'react'
import { getOfficeJournal } from '@/app/actions/agentSeatmap'
import { useLocale } from '@/components/providers/LocaleProvider'
import type { OfficeEvidence } from '@/lib/domain/officeEvidence'
import type { Seat } from '@/lib/domain/seatmap'
import { formatStampIn } from '@/lib/i18n/format'

export function CopyText({ label, text }: { label: string; text: string }) {
  const { t } = useLocale()
  const [result, setResult] = useState<{ text: string; ok: boolean } | null>(null)
  useEffect(() => {
    if (!result?.ok) return
    const timer = window.setTimeout(() => setResult(null), 2000)
    return () => window.clearTimeout(timer)
  }, [result])
  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      setResult({ text, ok: true })
    } catch {
      setResult({ text, ok: false })
    }
  }
  const current = result?.text === text ? result : null
  return (
    <div className="min-w-0 text-xs">
      <button type="button" className="cursor-pointer py-1 font-semibold text-action hover:underline" aria-live="polite" onClick={copy}>
        {current?.ok ? t('agents.copy.done') : label}
      </button>
      {current && !current.ok && (
        <label className="block text-fg-secondary">
          {t('agents.copy.failed')}
          <textarea readOnly rows={4} className="mt-1 w-full rounded-lg border border-border bg-surface p-2" onFocus={e => e.target.select()} value={text} />
        </label>
      )}
    </div>
  )
}

function Artifacts({ data }: { data: OfficeEvidence }) {
  const { t } = useLocale()
  if (!data.branch && !data.head && !data.links.length && !data.checks.length) return null
  return (
    <details className="mt-1 text-meta [overflow-wrap:anywhere]">
      <summary className="cursor-pointer font-medium text-action">{t('agents.journal.artifacts')}</summary>
      <p className="my-1 text-fg-muted">{t('agents.journal.submitted')}</p>
      {(data.branch || data.head) && <p className="font-mono">{[data.branch, data.head].filter(Boolean).join(' · ')}</p>}
      {data.checks.map((c, i) => <p key={i}>{c.name} · {c.status}</p>)}
      {data.links.map(link => <a key={link.url} className="block py-1 text-action underline" target="_blank" rel="noopener noreferrer" href={link.url}>{link.label} ↗</a>)}
    </details>
  )
}

type JournalResult = Awaited<ReturnType<typeof getOfficeJournal>>

/** 선택한 주문의 보고와 현재 상태만 인용한다. PC 세션으로 메시지를 보내지 않는다. */
function TaskQuestions({ seat, latest }: { seat: Seat; latest?: string }) {
  const { t } = useLocale()
  const [question, setQuestion] = useState<'latest' | 'issue' | 'next' | null>(null)
  const answers = {
    latest: latest ?? t('agents.journal.empty'),
    issue: t('agents.ask.none'),
    next: t('agents.ask.unknown'),
  }
  if (seat.state === 'BLOCKED') {
    answers.issue = seat.note ?? t('agents.roster.noBlockNote')
    answers.next = seat.note ? t('agents.ask.answer') + '\n' + seat.note : t('agents.roster.answerWhere')
  } else if (seat.state === 'READY' && seat.waitReason) {
    answers.next = seat.waitReason.text
    if (seat.waitReason.kind !== 'pickup') answers.issue = seat.waitReason.text
  } else if (seat.state === 'STALE' || seat.state === 'OFFLINE') {
    answers.next = answers.issue = t('agents.ask.signal')
  } else if (seat.state === 'REJECTED') {
    answers.issue = seat.reviewNote || t('agents.state.rejected')
    answers.next = t('agents.ask.rework')
  } else if (seat.state === 'WAIT') answers.next = t('agents.ask.wait')
  else if (seat.state === 'DONE') answers.next = t('agents.ask.done')
  return (
    <div className="my-2">
      <div role="group" aria-label={t('agents.ask.title')} className="flex flex-wrap gap-1">
        {(['latest', 'issue', 'next'] as const).map(q => (
          <button key={q} type="button" className="cursor-pointer rounded-full border border-border px-2 py-1 text-meta font-medium aria-pressed:border-action aria-pressed:text-action"
            aria-pressed={q === question} onClick={() => setQuestion(q === question ? null : q)}>{t(`agents.ask.${q}`)}</button>
        ))}
      </div>
      {question && <p role="status" className="mt-2 max-h-36 overflow-auto rounded-lg bg-surface p-2 whitespace-pre-wrap [overflow-wrap:anywhere]">{answers[question]}</p>}
    </div>
  )
}

function Reports({ seat, timeZone }: { seat: Seat; timeZone: string }) {
  const { t } = useLocale()
  const [result, setResult] = useState<JournalResult | null>(null)
  const [attempt, setAttempt] = useState(0)
  const { projectId, orderId, reportId, lastReport } = seat
  const failed = t('agents.journal.failed')
  useEffect(() => {
    let ignore = false
    getOfficeJournal(projectId, orderId).then(
      data => { if (!ignore) setResult(data) },
      () => { if (!ignore) setResult({ ok: false, error: failed }) },
    )
    return () => { ignore = true }
  }, [projectId, orderId, reportId, lastReport?.at, attempt, failed])

  if (!result) return <p role="status">{t('agents.journal.loading')}</p>
  if (!result.ok) return (
    <p role="alert">
      {result.error}{' '}
      <button type="button" className="cursor-pointer font-semibold text-action" onClick={() => { setResult(null); setAttempt(n => n + 1) }}>{t('agents.journal.retry')}</button>
    </p>
  )
  return (
    <>
      <TaskQuestions seat={seat} latest={result.entries[0]?.summary} />
      {!result.entries.length && <p>{t('agents.journal.empty')}</p>}
      <div className="max-h-64 overflow-y-auto pr-1">
        <ol className="ml-1 border-l border-border">
          {result.entries.map(entry => (
            <li key={entry.id} className="relative pb-3 pl-3 last:pb-0">
              <i aria-hidden className="absolute top-1 -left-1 size-2 rounded-full bg-action" />
              <div className="flex flex-wrap justify-between gap-1 text-meta tabular-nums">
                <b className="text-action">{t(entry.kind === 'completion' ? 'agents.journal.completion' : 'agents.journal.progress')} · {entry.percent}%</b>
                <time dateTime={entry.created_at}>{formatStampIn(entry.created_at, timeZone)}</time>
              </div>
              <p className="mt-1 whitespace-pre-wrap text-fg [overflow-wrap:anywhere]">{entry.summary}</p>
              {entry.artifacts && <Artifacts data={entry.artifacts} />}
            </li>
          ))}
        </ol>
        {result.hasMore && <p className="mt-2 text-meta">{t('agents.journal.limit')}</p>}
      </div>
    </>
  )
}

/** 열려 있는 주문만 읽는다. 주문이 바뀌면 로컬 상태와 요청도 함께 폐기한다. */
export function OfficeJournal({ seat, timeZone }: { seat: Seat; timeZone: string }) {
  const { t } = useLocale()
  const [open, setOpen] = useState(false)
  const latest = seat.lastReport
  return (
    <section data-journal={seat.orderId} className="min-w-0 rounded-xl border border-border bg-surface-subtle px-3 py-2 text-xs leading-relaxed text-fg-secondary">
      <button type="button" aria-expanded={open} className="flex w-full cursor-pointer items-center justify-between gap-2 py-1" onClick={() => setOpen(v => !v)}>
        <strong className="text-fg">{t('agents.journal.title')}</strong>
        <span className="text-action">{t(open ? 'agents.journal.close' : 'agents.journal.open')} {open ? '−' : '+'}</span>
      </button>
      {open ? <Reports key={seat.orderId} seat={seat} timeZone={timeZone} /> : latest && (
        <>
          <p className="text-meta">{t('agents.journal.latest')} · <time dateTime={latest.at}>{formatStampIn(latest.at, timeZone)}</time></p>
          <p className="mt-1 line-clamp-3 whitespace-pre-wrap [overflow-wrap:anywhere]">{latest.summary}</p>
        </>
      )}
    </section>
  )
}
