'use client'

import { useEffect, useState } from 'react'
import { pairAgentPc } from '@/app/actions/agentTokens'
import { installerArchive, type InstallerOS } from '@/lib/domain/pcInstaller'
import { PAIR_MS, pairingCommand, pairingKey, parsePairing } from '@/lib/domain/agentConnect'
import { useLocale } from '@/components/providers/LocaleProvider'
import { CopyText } from '@/components/agents/OfficeJournal'
import { Modal } from '@/components/ui/Modal'

const restart = 'node "$HOME/.dflow/agent.mjs"'

function commandFor(project: string, renew = false) {
  try {
    const key = pairingKey(project)
    const [saved, time] = (localStorage.getItem(key) ?? '').split('.')
    const fresh = saved && Date.now() - Number(time) < PAIR_MS
    const nonce = fresh && !renew ? saved : crypto.randomUUID().replaceAll('-', '')
    const command = pairingCommand(location.origin, project, nonce)
    if (command && (!fresh || renew)) localStorage.setItem(key, nonce + '.' + Date.now())
    return command
  } catch { return null }
}

export function PcLauncher({ projectId }: { projectId: string }) {
  const { t } = useLocale()
  const [command, setCommand] = useState<string | null>(null)
  const [downloading, setDownloading] = useState(false)
  const [failed, setFailed] = useState(false)
  async function download(os: InstallerOS) {
    if (downloading) return
    setDownloading(true)
    setFailed(false)
    try {
      const response = await fetch('/api/kit/agent.mjs', { redirect: 'error', cache: 'no-store' })
      if (!response.ok || !response.headers.get('content-type')?.includes('javascript')) throw Error()
      const source = new Uint8Array(await response.arrayBuffer())
      const next = commandFor(projectId, true)
      setCommand(next)
      if (!next) throw Error()
      const nonce = localStorage.getItem(pairingKey(projectId))?.split('.')[0]
      if (!nonce) throw Error()
      const bytes = await installerArchive(os, location.origin, projectId, nonce, source)
      const a = document.createElement('a')
      a.download = 'D-Flow-' + os + '.zip'
      a.href = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'application/zip' }))
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(a.href), 60_000)
    } catch { setFailed(true) } finally { setDownloading(false) }
  }
  useEffect(() => {
    const update = () => setCommand(commandFor(projectId))
    update()
    const timer = setInterval(update, 30_000)
    return () => clearInterval(timer)
  }, [projectId])
  return (
    <section className="space-y-2 rounded-xl bg-surface-subtle p-4 text-xs">
      <h3 className="text-sm font-semibold">{t('agentStart.install')}</h3>

      {command ? <>
        <p>{t('agentStart.paste')}</p>
        <CopyText primary label={t('agentStart.copySetup')} copied={t('agentStart.copied')}
          text={t('agentStart.setupPrompt') + '\n' + command + ' --guided'} />
        <p>{t('agentStart.allow')}</p>
        <p>{t('pcLab.privacy')}</p>
        <details className="space-y-2 border-t border-border pt-2">
          <summary className="cursor-pointer font-medium text-fg-secondary">{t('pcLab.download')}</summary>
          <p>{t('agentStart.require')}</p>
          <p>{t('pcLab.installHelp')}</p>
          <div className="flex flex-wrap gap-2">
            {(['macos', 'windows'] as const).map(os => <button type="button" key={os} className="btn btn-ghost px-3"
              disabled={downloading} onClick={() => download(os)}>{os === 'macos' ? 'macOS' : 'Windows (WSL)'} ↓ .zip</button>)}
          </div>
          {failed && <p role="alert" className="text-danger">{t('pcLab.failed')}</p>}
        </details>
        <CopyText stable label={t('pcLab.copy')} text={restart + ' --diagnose'} />
        <details className="space-y-2 border-t border-border pt-2">
          <summary className="cursor-pointer font-medium text-fg-secondary">{t('agentStart.direct')}</summary>
          <p>{t('agentStart.require')}</p>
          <p>{t('agentStart.launch')}</p>
          <code className="block break-all rounded-lg bg-surface p-2">{command}</code>
          <div className="flex flex-wrap items-center gap-3">
            <CopyText stable label={t('agentStart.copy')} text={command} />
            <button type="button" className="text-action" onClick={() => setCommand(commandFor(projectId, true))}>{t('agentStart.retry')}</button>
          </div>
          <p>{t('agentStart.reuse')}</p>
          <code>{restart}</code>
        </details>
      </> : <p>{t('agentStart.restricted')}</p>}
    </section>
  )
}

export function PairPc({ projectId, workspaceId }: { projectId: string; workspaceId: string | null }) {
  const { t } = useLocale()
  const [name, setName] = useState('')
  const [fragment, setFragment] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState('')
  const key = pairingKey(projectId)
  useEffect(() => {
    if (!location.hash.startsWith('#dflow-pair=')) return
    const hash = location.hash
    history.replaceState(history.state, '', location.pathname + location.search)
    setFragment(hash)
  }, [projectId])
  if (!fragment) return null
  function readRequest() {
    try { return parsePairing(fragment, localStorage.getItem(key), Date.now()) } catch { return null }
  }
  const request = readRequest()
  async function confirm() {
    const pair = readRequest()
    if (busy) return
    if (!pair) { setError(t('agentStart.expired')); return }
    setBusy(true)
    setError('')
    try {
      const result = await pairAgentPc({
        projectId, workspaceId: workspaceId ?? undefined, name: (name.trim() || t('agentHub.connect.defaultName')) + ' ' + pair.prefix,
        prefix: pair.prefix, hash: pair.hash,
      })
      if (!result.ok) { setError(result.error); return }
      setDone(true)
      if (readRequest()) localStorage.removeItem(key)
    } catch { setError(t('agentHub.connect.requestFailed')) } finally { setBusy(false) }
  }
  return (
    <Modal open title={t('agentStart.pair')} onClose={() => { if (!busy) setFragment('') }}>
      <div className="space-y-4 text-sm">
        {done ? <p role="status">{t('agentStart.paired')}</p> : !request ? <p role="alert">{t('agentStart.expired')}</p> : <>
          <p>{t('agentStart.confirm')}</p>
          <p className="text-xs text-fg-secondary">{t('pcLab.privacy')}</p>
          <label className="block">{t('pcLab.name')}
            <input value={name} onChange={e => setName(e.target.value)} className="app-input mt-1 w-full" maxLength={51}
              placeholder={t('pcLab.placeholder')} disabled={busy} />
          </label>
          <p className="rounded-lg bg-surface-subtle p-4 text-center font-mono text-xl">{request.prefix}</p>
          <button type="button" className="btn btn-primary px-4" disabled={busy} onClick={confirm}>{t('agentStart.pair')}</button>
          {error && <p role="alert" className="text-danger">{error}</p>}
        </>}
      </div>
    </Modal>
  )
}
