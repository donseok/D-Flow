'use client'

import { useState } from 'react'
import { getAgentPcChecks } from '@/app/actions/agentHub'
import { CopyText } from '@/components/agents/OfficeJournal'
import { fill } from '@/components/agents/labelKeys'
import { useLocale } from '@/components/providers/LocaleProvider'
import { Modal } from '@/components/ui/Modal'
import { formatStampIn } from '@/lib/i18n/format'
import type { ProjectMember } from '@/lib/domain/types'
import type { ProjectPc } from '@/lib/domain/agentPc'
import { labSteps, parsePcCounts, runPcLab } from '@/lib/domain/pcLab'

function PcLab({ team }: { team: number[] }) {
  const { t } = useLocale()
  const [value, setValue] = useState('2,1,3')
  const [result, setResult] = useState<ReturnType<typeof runPcLab>>([])
  const counts = parsePcCounts(value)
  const set = (s: string) => { setValue(s); setResult([]) }
  const total = counts?.reduce((a,b) => a+b, 0) ?? 0
  const passed = result.filter(r => r.ok).length
  return <div className="space-y-3">
    <p>{t('pcLab.safe')}</p>
    <label className="block font-medium" htmlFor="pc-counts">{t('pcLab.counts')}</label>
    <div className="flex flex-wrap items-center gap-2">
      <input id="pc-counts" value={value} className="app-input min-w-0 flex-1 basis-40" onChange={e => set(e.target.value)} />
      {team.length > 0 && <button type="button" className="btn btn-ghost px-3" onClick={() => set(team.join(','))}>{t('pcLab.team')}</button>}
      <button type="button" className="btn btn-primary px-4" disabled={!counts}
        onClick={() => { if (counts) setResult(runPcLab(counts)) }}>{t('pcLab.run')}</button>
    </div>
    {counts ? <p>{fill(t('pcLab.total'), { people: counts.length, total })}</p> : <p role="alert" className="text-danger">{t('pcLab.invalid')}</p>}
    {!!result.length && <div className="space-y-2 rounded-lg border border-border p-3">
      <strong role="status" className={passed === total ? 'text-action' : 'text-danger'}>{fill(t('pcLab.passed'), { passed, total })}</strong>
      {labSteps.map(step => {
        const errors = result.filter(r => !r.steps[step])
        return <p key={step} className={errors.length ? 'text-danger' : ''}>{errors.length ? '✗' : '✓'} {t(`pcLab.${step}`)}
          {!!errors.length && ' · ' + errors.map(r => r.key).join(', ')}</p>
      })}
      <details>
        <summary className="cursor-pointer text-action">{t('pcLab.detail')}</summary>
        <ul className="max-h-48 overflow-auto">{result.map(r => <li key={r.key}>{fill(t('pcLab.device'), { owner: r.owner, pc: r.pc })} {r.ok ? '✓' : '✗'}</li>)}</ul>
      </details>
    </div>}
    {counts && <details>
      <summary className="cursor-pointer text-action">{t('pcLab.docker')}</summary>
      <p className="py-2">{t('pcLab.cli')}</p>
      <CopyText stable label={t('agentStart.copy')} text={'npm run test:pcs -- --docker ' + counts.join(',')} />
    </details>}
  </div>
}

export function AgentTestCenter({ projectId, members, timeZone }: { projectId: string; members: ProjectMember[]; timeZone: string }) {
  const { t } = useLocale()
  const [open, setOpen] = useState(false)
  const [lab, setLab] = useState(false)
  const [pcs, setPcs] = useState<ProjectPc[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  async function refresh() {
    if (loading) return
    setLoading(true)
    setError('')
    try {
      const result = await getAgentPcChecks(projectId)
      if (result.ok) setPcs(result.pcs)
      else setError(result.error)
    } catch { setError(t('agentHub.connect.requestFailed')) } finally { setLoading(false) }
  }
  const grouped = new Map<string, { name: string; list: ProjectPc[] }>()
  if (open) {
    for (const m of members) if (m.active && m.userId) grouped.set(m.userId, { name: m.name, list: [] })
    for (const pc of pcs) {
      if (!grouped.has(pc.owner)) grouped.set(pc.owner, { name: t('pcLab.other') + ' ' + pc.owner.slice(0, 6), list: [] })
      grouped.get(pc.owner)!.list.push(pc)
    }
  }
  return <>
    <button type="button" className="font-semibold text-action" onClick={() => { setOpen(true); setLab(false); void refresh() }}>{t('pcLab.title')}</button>
    <Modal open={open} title={t('pcLab.title')} size="lg" onClose={() => setOpen(false)}>
      <div className="space-y-4 text-sm">
        <div className="flex flex-wrap gap-2">
          {[false,true].map(v => <button key={String(v)} type="button" aria-pressed={lab === v} onClick={() => setLab(v)}
            className={'btn px-4 ' + (lab === v ? 'btn-primary' : 'btn-ghost')}>{t(v ? 'pcLab.lab' : 'pcLab.real')}</button>)}
        </div>
        {lab ? <PcLab team={error || loading ? [] : [...grouped.values()].map(g => g.list.length || 1)} /> : <>
          <p className="text-xs leading-relaxed text-fg-secondary">{t('pcLab.explain')}</p>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="btn btn-ghost px-3" disabled={loading} onClick={refresh}>{t(loading ? 'pcLab.loading' : 'pcLab.refresh')}</button>
            <CopyText stable label={t('pcLab.copy')} text={'node "$HOME/.dflow/agent.mjs" --diagnose'} />
          </div>
          {error ? <p role="alert" className="text-danger">{error}</p> : !loading && <>
            <strong>{fill(t('pcLab.total'), { people: grouped.size, total: pcs.length })} · {fill(t('pcLab.readyCount'), { n: pcs.filter(p => p.state === 'ready').length })}</strong>
            {[...grouped].map(([id, { name, list }]) => <section key={id} className="space-y-2 border-t border-border pt-3">
              <h3 className="font-semibold">{name} · {list.length ? fill(t('pcLab.n'), { n: list.length }) : t('pcLab.none')}</h3>
              {list.map((pc, i) => <div key={i} className="rounded-lg bg-surface-subtle p-3 text-xs leading-relaxed">
                <div className="flex flex-wrap justify-between gap-2">
                  <b className="break-all">{pc.name || 'PC ' + (i+1)} · {pc.os === 'wsl' ? 'Windows (WSL)' : pc.os === 'macos' ? 'macOS' : 'Linux'}</b>
                  <span className="text-fg-secondary">{formatStampIn(pc.checkedAt, timeZone)}</span>
                </div>
                <p>{t(`pcLab.${pc.state}`)}{pc.state === 'missing' && ' · ' + pc.missing.map(m => m === 'repo' ? t('pcLab.repo') : m === 'kit' ? t('pcLab.kit') : m).join(', ')}
                  {' · '}{fill(t('pcLab.running'), { n: pc.running })}</p>
                {pc.stranded > 0 && <p className="text-danger">{fill(t('pcLab.stranded'), { n: pc.stranded })}</p>}
              </div>)}
            </section>)}
          </>}
        </>}
      </div>
    </Modal>
  </>
}
