'use client'

import { useState } from 'react'
import Link from 'next/link'
import { GraduationCap } from 'lucide-react'
import type { AgentHub } from '@/lib/domain/agentHub'
import { useLocale } from '@/components/providers/LocaleProvider'
import { Modal } from '@/components/ui/Modal'
import { CopyText } from '@/components/agents/OfficeJournal'

const lessons = [
  ['agentStart.request', 'wbs.specAgentDelegateLabel'],
  ['agentStart.first', 'wbs.agentOrderReject'],
  ['agentStart.second', 'agentStart.approve'],
  ['agentStart.done', 'common.done'],
] as const

export function AgentGuide({ hub, onSelect }: { hub: AgentHub; onSelect: (id: string) => void }) {
  const { t } = useLocale()
  const [lesson, setLesson] = useState<number | null>(null)
  const [expanded, setExpanded] = useState(false)
  const tasks = hub.rows.filter(r => r.assigneeMine && r.canToggle && !r.done && r.stage !== 'xx')
  const waiting = hub.rows.find(r => r.assigneeMine && r.waitReason)
  const stopped = !hub.enabled && hub.registered
  const review = hub.queue.find(q => q.canApprove || q.assigneeMine || q.canManage || hub.viewer.isAdmin)
  const next = stopped ? t('agentStart.off')
    : review ? t('agentStart.step4')
    : waiting?.waitReason?.kind === 'agent_off' ? t('agentStart.needPc')
    : waiting?.waitReason ? `${waiting.code} · ${waiting.waitReason.text}`
    : tasks.length ? t('agentStart.choose') : t('agentStart.step2')
  return (
    <section className="card shrink-0 px-4 py-2.5 text-xs text-fg-secondary">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}
          className="inline-flex items-center gap-1.5 font-semibold text-action">
          <GraduationCap size={16} aria-hidden />{t('agentStart.instructions')} {expanded ? '−' : '+'}
        </button>
        <span className="min-w-0 flex-1 basis-56 [overflow-wrap:anywhere]">{next}</span>
        {review ? <button type="button" className="btn btn-primary h-8 px-3 text-xs"
          onClick={() => document.getElementById('report-' + review.orderId)?.scrollIntoView({ block: 'center' })}>{t('agentStart.review')}</button>
          : !stopped && (tasks.length ? (
            <select aria-label={t('agentStart.myWork')} value="" className="app-input h-8 max-w-full text-xs sm:max-w-64"
              onChange={e => { if (e.target.value) onSelect(e.target.value) }}>
              <option value="" disabled>{t('agentStart.myWork')}</option>
              {tasks.map(r => <option key={r.itemId} value={r.itemId}>{r.code} · {r.name}</option>)}
            </select>
          ) : <Link className="font-semibold text-action" href={`/p/${hub.projectId}/wbs`}>{t('agentStart.wbs')} →</Link>)}
        <button type="button" className="btn btn-ghost h-7 px-2 text-xs" onClick={() => setLesson(0)}>{t('agentStart.practice')}</button>
      </div>
      {expanded && (
        <ol className="mt-2 grid gap-3 border-t border-border pt-3 sm:grid-cols-2 xl:grid-cols-4">
          {(['agentStart.step1','agentStart.step2','agentStart.step3','agentStart.step4'] as const).map((k,i) => (
            <li key={k} className="flex gap-2 leading-relaxed">
              <span className="h-5 w-5 shrink-0 rounded-full bg-action-soft text-center font-semibold text-action">{i+1}</span>
              <div>{t(k)}
                {i === 1 && <Link className="block font-semibold text-action" href={`/p/${hub.projectId}/wbs`}>{t('agentStart.wbs')} →</Link>}
                {i === 2 && <div><CopyText stable label={t('agentStart.auto')} text="/dflow-poll" /></div>}
              </div>
            </li>
          ))}
        </ol>
      )}
      <Modal open={lesson !== null} onClose={() => setLesson(null)} title={t('agentStart.sample')}>
        {lesson !== null && <div className="space-y-4 text-sm">
          <p className="text-xs text-fg-secondary">{t('agentStart.safe')}</p>
          <progress className="w-full accent-action" value={lesson+1} max={lessons.length} />
          {lesson > 0 && <p>{t('agentStart.request')}</p>}
          <p role="status" className="rounded-lg bg-surface-subtle p-4">{t(lessons[lesson][0])}</p>
          {lesson === 1 && <p>{t('agentStart.fix')}</p>}
          <button type="button" className="btn btn-primary px-4" onClick={() => setLesson(lesson === lessons.length-1 ? null : lesson+1)}>{t(lessons[lesson][1])}</button>
        </div>}
      </Modal>
    </section>
  )
}
