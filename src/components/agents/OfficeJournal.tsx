'use client'
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { getOfficeHandoffs, getOfficeJournal } from '@/app/actions/agentSeatmap'
import { useLocale } from '@/components/providers/LocaleProvider'
import type { OfficeEvidence } from '@/lib/domain/officeEvidence'
import type { Seat } from '@/lib/domain/seatmap'
import { formatStampIn } from '@/lib/i18n/format'
import { fill, wbsHref } from './labelKeys'

/**
 * stable — 본문이 백그라운드 갱신으로 바뀌는 자리(브리핑: 조회 시각이 본문에 든다)에서 켠다.
 * 복사가 거절돼 띄운 선택 창을 누른 시점의 본문으로 유지한다. 클립보드를 못 쓰는 환경(HTTP 자체 설치·권한 거부)에서는
 * 이 창이 유일한 복사 길이라, 30초 갱신이 지우면 복사할 수 없다. 끄면(기본) 본문이 바뀔 때 창을 닫는다 — 좌석 질문·주간 초안은 본문이 바뀌면 다른 내용이다.
 */
export function CopyText({ label, text, stable = false, primary = false, copied }: { label: string; text: string; stable?: boolean; primary?: boolean; copied?: string }) {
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
  const current = result && (stable || result.text === text) ? result : null
  return (
    <div className="min-w-0 text-xs">
      <button type="button" className={primary ? "btn btn-primary min-h-10 w-full px-3 py-2 text-sm" : "cursor-pointer py-1 font-semibold text-action hover:underline"} aria-live="polite" onClick={copy}>
        {current?.ok ? copied ?? t('agents.copy.done') : label}
      </button>
      {current && !current.ok && (
        <>
          <label className="block text-fg-secondary">
            {t('agents.copy.failed')}
            {/* 뜨는 즉시 포커스·전체 선택 — 바로 복사 단축키를 누를 수 있게 */}
            <textarea readOnly autoFocus rows={4} className="mt-1 w-full rounded-lg border border-border bg-surface p-2" onFocus={e => e.target.select()} value={current.text} />
          </label>
          <button type="button" className="cursor-pointer py-1 font-semibold text-action hover:underline" onClick={() => setResult(null)}>{t('common.close')}</button>
        </>
      )}
    </div>
  )
}

// 이 파일의 글자 단추·링크에 붙은 pointer-coarse:py-1 — 글 한 줄(16px)만 눌리던 것을 터치 기기에서 24px 로(2026-12-17 반응형 점검)
function Artifacts({ data }: { data: OfficeEvidence }) {
  const { t } = useLocale()
  if (!data.branch && !data.head && !data.links.length && !data.checks.length) return null
  return (
    <details className="mt-1 text-meta [overflow-wrap:anywhere]">
      <summary className="cursor-pointer font-medium text-action pointer-coarse:py-1">{t('agents.journal.artifacts')}</summary>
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
      <button type="button" className="cursor-pointer font-semibold text-action pointer-coarse:py-1" onClick={() => { setResult(null); setAttempt(n => n + 1) }}>{t('agents.journal.retry')}</button>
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

type HandoffsResult = Awaited<ReturnType<typeof getOfficeHandoffs>>

function HandoffList({ seat, timeZone }: { seat: Seat; timeZone: string }) {
  const { t } = useLocale()
  const [result, setResult] = useState<HandoffsResult | null>(null)
  const [attempt, setAttempt] = useState(0)
  const { projectId, orderId } = seat
  const failed = t('agents.handoff.failed')
  useEffect(() => {
    let ignore = false
    getOfficeHandoffs(projectId, orderId).then(
      data => { if (!ignore) setResult(data) },
      () => { if (!ignore) setResult({ ok: false, error: failed }) },
    )
    return () => { ignore = true }
  }, [projectId, orderId, attempt, failed])

  if (!result) return <p role="status">{t('agents.handoff.loading')}</p>
  if (!result.ok) return (
    <p role="alert">
      {result.error}{' '}
      <button type="button" className="cursor-pointer font-semibold text-action pointer-coarse:py-1" onClick={() => { setResult(null); setAttempt(n => n + 1) }}>{t('agents.journal.retry')}</button>
    </p>
  )
  if (!result.items.length) return <p>{t('agents.handoff.empty')}</p>
  return (
    <div className="mt-1 space-y-2">
      <p className="text-meta text-fg-muted">{fill(t('agents.handoff.count'), { total: result.totalDepends, ready: result.items.length })}</p>
      <ul className="max-h-64 space-y-2 overflow-y-auto pr-1">
        {result.items.map(card => (
          <li key={card.ref} className="rounded-lg border border-border bg-surface p-2">
            <div className="flex flex-wrap items-baseline justify-between gap-1 text-meta tabular-nums">
              <Link href={wbsHref(seat.projectId, card.itemId)} className="font-semibold text-action hover:underline pointer-coarse:py-1">
                {card.code} {card.name} ↗
              </Link>
              <span className="text-fg-muted">
                <time dateTime={card.reportedAt}>{formatStampIn(card.reportedAt, timeZone)}</time> · #{card.orderId.slice(0, 8)}
              </span>
            </div>
            <p className="mt-1 whitespace-pre-wrap text-fg [overflow-wrap:anywhere]">{card.summary}</p>
            <Artifacts data={card.artifacts} />
          </li>
        ))}
      </ul>
    </div>
  )
}

/** 선행 참조가 있는 작업에서만 펼칠 수 있는 인수인계 카드(3B). 주문이 바뀌면 요청·상태를 폐기한다. */
export function OfficeHandoffs({ seat, timeZone }: { seat: Seat; timeZone: string }) {
  const { t } = useLocale()
  const [open, setOpen] = useState(false)
  if (!seat.dependsCount) return null
  return (
    <section data-handoffs={seat.orderId} className="min-w-0 rounded-xl border border-border bg-surface-subtle px-3 py-2 text-xs leading-relaxed text-fg-secondary">
      <button type="button" aria-expanded={open} className="flex w-full cursor-pointer items-center justify-between gap-2 py-1" onClick={() => setOpen(v => !v)}>
        <strong className="text-fg">{t('agents.handoff.title')} · {seat.dependsCount}</strong>
        <span className="text-action">{t(open ? 'agents.journal.close' : 'agents.handoff.open')} {open ? '−' : '+'}</span>
      </button>
      {open && <HandoffList key={seat.orderId} seat={seat} timeZone={timeZone} />}
    </section>
  )
}
