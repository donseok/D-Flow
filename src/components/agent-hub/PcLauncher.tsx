'use client'

import { useEffect, useState } from 'react'
import { pairAgentPc } from '@/app/actions/agentTokens'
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
  useEffect(() => {
    const update = () => setCommand(commandFor(projectId))
    update()
    const timer = setInterval(update, 30_000)
    return () => clearInterval(timer)
  }, [projectId])
  return (
    <section className="space-y-2 rounded-xl bg-surface-subtle p-4 text-xs">
      <h3 className="text-sm font-semibold">{t('agentStart.install')}</h3>

      {/* 한 길: 요청 복사 → AI CLI 에 붙여 넣기 → 브라우저에서 허용. 나머지 두 길은 접어 둔다 */}
      {command ? <>
        <CopyText primary label={t('agentStart.copySetup')} copied={t('agentStart.copied')}
          text={t('agentStart.setupPrompt') + '\n' + command + ' --guided'} />
        <ol className="list-decimal space-y-1 pl-4">
          <li>{t('agentStart.paste')}</li>
          <li>{t('agentStart.allow')}</li>
        </ol>
        <p>{t('pcLab.privacy')}</p>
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
        <details className="space-y-2 border-t border-border pt-2">
          <summary className="cursor-pointer font-medium text-fg-secondary">{t('agentStart.check')}</summary>
          <p>{t('agentStart.checkHelp')}</p>
          <CopyText stable label={t('pcLab.copy')} text={restart + ' --diagnose'} />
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
          {request.repo && <p data-pair-repo className="rounded-lg border border-border p-3">
            {t('agentStart.repo')} <strong className="font-mono">{request.repo}</strong><br />{t('agentStart.repoCheck')}
          </p>}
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
