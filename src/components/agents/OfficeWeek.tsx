'use client'
import { useState } from 'react'
import { getOfficeWeek } from '@/app/actions/agentSeatmap'
import { useLocale } from '@/components/providers/LocaleProvider'
import type { SeatmapScope } from '@/lib/domain/seatmap'
import { CopyText } from './OfficeJournal'
import { fill, wbsHref, type Translate } from './labelKeys'

type Week = Extract<Awaited<ReturnType<typeof getOfficeWeek>>, { ok: true }>

function asDraft(week: Week, projectId: string, scope: SeatmapScope, t: Translate) {
  const results: string[] = []
  const plans: string[] = []
  for (const task of week.tasks) {
    const title = `${task.code} ${task.name}`
    const label = fill(t(`agents.week.${task.result}`), { pct: task.percent })
    const href = new URL(wbsHref(projectId, task.itemId), window.location.origin)
    results.push(`- [${label}] ${title} · ${task.summary}\n  ${href}`)
    if (task.result !== 'approved') {
      const plan = t(task.result === 'submitted' ? 'agents.week.check' : task.result === 'rework' ? 'agents.week.revise' : 'agents.week.continue')
      plans.push(`- ${title} · ${plan}`)
    }
  }
  return [
    `${week.start} ~ ${week.end} · ${t(scope === 'mine' ? 'agents.scope.mine' : 'agents.scope.all')}`,
    ...(week.truncated ? [t('agents.week.limit')] : []),
    '', t('agents.week.results'), ...results, '', t('agents.week.plans'), ...(plans.length ? plans : [t('agents.week.none')]),
  ].join('\n')
}

/** 원본 주간보고 시트를 변경하지 않는 복사용 초안. 좌석표 갱신과 무관하게 편집을 유지한다. */
export function OfficeWeek({ projectId, day, scope }: { projectId: string; day: string; scope: SeatmapScope }) {
  const { t } = useLocale()
  const [date, setDate] = useState(day)
  const [busy, setBusy] = useState(false)
  const [draft, setDraft] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  async function prepare() {
    setBusy(true)
    setMessage('')
    try {
      const week = await getOfficeWeek(projectId, date, scope)
      if (!week.ok) setMessage(week.error)
      else if (!week.tasks.length) {
        setDraft(null)
        setMessage(week.truncated ? t('agents.week.limit') : t('agents.week.empty'))
      }
      else setDraft(asDraft(week, projectId, scope, t))
    } catch {
      setMessage(t('agents.week.fail'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <details data-week-draft className="mb-3 border-t border-border pt-2 text-xs text-fg-secondary">
      <summary className="cursor-pointer font-semibold text-action pointer-coarse:py-1">{t('agents.week.title')}</summary>
      <p className="my-2">{t('agents.week.hint')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <label>{t('agents.week.day')} <input type="date" disabled={busy} className="rounded-lg border border-border bg-surface p-1"
          value={date} onChange={e => { setDate(e.target.value); setMessage('') }} /></label>
        <button type="button" className="btn btn-primary text-xs" disabled={busy || !date} onClick={prepare}>{t(busy ? 'agents.week.busy' : draft !== null ? 'agents.week.recreate' : 'agents.week.create')}</button>
      </div>
      {message && <p className="mt-2" role="status">{message}</p>}
      {draft !== null && (
        <>
          <textarea aria-label={t('agents.week.title')} rows={8} disabled={busy} value={draft} onChange={e => setDraft(e.target.value)} className="app-textarea mt-2 text-xs" />
          {draft.trim() && <CopyText text={draft} label={t('agents.week.copy')} />}
        </>
      )}
    </details>
  )
}
