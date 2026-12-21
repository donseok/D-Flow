'use client'
// 「내 PC 연결」 — 키 만들기 → 명령 실행 → 연결 확인 세 단계를 한 창에 모은다(스펙 2026-12-15 §6.4 a).
// 기본 경로는 PC 키 등록, 수동 경로는 기존 키 발급·조회다.
// 연결 키는 만든 직후 이 창에서 한 번만 보인다 — state 에만 두고(창을 닫으면 본문이 내려가며 사라진다) 로그·주소·저장소에 쓰지 않는다.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { PairPc, PcLauncher } from './PcLauncher'
import { Laptop } from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { CopyText } from '@/components/agents/OfficeJournal'
import { fill } from '@/components/agents/labelKeys'
import { useLocale } from '@/components/providers/LocaleProvider'
import { createAgentToken, listMyAgentTokens } from '@/app/actions/agentTokens'
import { connectCommand, envExample, latestSeenKey, suggestKeyName } from '@/lib/domain/agentConnect'
import { formatStampIn } from '@/lib/i18n/format'

type KeyList = Awaited<ReturnType<typeof listMyAgentTokens>>
type Status = { kind: 'seen'; name: string; at: string } | { kind: 'none' } | { kind: 'error'; message: string }

const noSubscribe = () => () => {}
const readOrigin = () => window.location.origin
const noOrigin = () => null

/** 서버 렌더·하이드레이션 첫 그림에는 null — 주소는 클라이언트에서만 읽는다(명령이 서버 HTML 에 들어가지 않게) */
function useOrigin(): string | null {
  return useSyncExternalStore<string | null>(noSubscribe, readOrigin, noOrigin)
}

export function ConnectPcPanel({ projectId, workspaceId, timeZone }: { projectId: string; workspaceId: string | null; timeZone: string }) {
  const { t } = useLocale()
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" data-connect-open onClick={() => setOpen(true)} className="btn btn-primary h-8 shrink-0 gap-1.5 px-2.5 text-xs">
        <Laptop className="h-3.5 w-3.5" aria-hidden />{t('agentHub.connect.open')}
      </button>
      <PairPc projectId={projectId} workspaceId={workspaceId} />
      <Modal open={open} onClose={() => setOpen(false)} title={t('agentHub.connect.title')} size="lg">
        {/* 열려 있을 때만 그린다 — 닫으면 이 본문의 상태(만든 키 포함)가 통째로 내려간다 */}
        {open && <PanelBody projectId={projectId} workspaceId={workspaceId} timeZone={timeZone} />}
      </Modal>
    </>
  )
}

function PanelBody({ projectId, workspaceId, timeZone }: { projectId: string; workspaceId: string | null; timeZone: string }) {
  const { t } = useLocale()
  const origin = useOrigin()
  const [name, setName] = useState(() => t('agentHub.connect.defaultName'))
  const nameTouched = useRef(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)
  const issuedPrefix = useRef<string | null>(null)
  const [issuedKey, setIssuedKey] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)
  const [status, setStatus] = useState<Status | null>(null)

  // 열 때 내 키 이름을 읽어 겹치지 않는 이름을 채운다 — 읽기 실패는 사유를 보이되 기본 이름으로 계속 쓸 수 있다.
  useEffect(() => {
    let alive = true
    void (async () => {
      let r: KeyList
      try { r = await listMyAgentTokens() } catch { r = { ok: false, error: t('agentHub.connect.requestFailed') } }
      if (!alive) return
      if (!r.ok) { setLoadError(r.error); return }
      if (!nameTouched.current) setName(suggestKeyName(t('agentHub.connect.defaultName'), r.tokens.map(k => k.name)))
    })()
    return () => { alive = false }
  }, [t])

  async function createKey() {
    setCreateError(null)
    setCreating(true)
    try {
      const r = await createAgentToken({
        name: name.trim(), ...(workspaceId ? { workspaceId } : {}),
        projectIds: [projectId], scopes: ['work:read', 'work:claim'], expiresDays: 90,
      })
      if (!r.ok) { setCreateError(r.error); return }
      issuedPrefix.current = r.prefix
      setStatus(null)
      setIssuedKey(r.token)
    } catch {
      setCreateError(t('agentHub.connect.requestFailed'))
    } finally {
      setCreating(false)
    }
  }

  async function checkConnection() {
    setChecking(true)
    try {
      let r: KeyList
      try { r = await listMyAgentTokens() } catch { r = { ok: false, error: t('agentHub.connect.requestFailed') } }
      if (!r.ok) { setStatus({ kind: 'error', message: r.error }); return }   // 읽기 실패를 "접속 기록 없음"으로 위장하지 않는다
      const seen = latestSeenKey(r.tokens.filter(k => !issuedPrefix.current || k.token_prefix === issuedPrefix.current), projectId, workspaceId, Date.now())
      setStatus(seen ? { kind: 'seen', name: seen.name, at: seen.lastSeenAt } : { kind: 'none' })
    } finally {
      setChecking(false)
    }
  }

  return (
    <div data-connect-panel className="space-y-5 text-sm text-fg">
      <p className="text-fg-secondary">{t('agentHub.connect.lede')}</p>

      <PcLauncher projectId={projectId} />
      <details className="text-xs text-fg-secondary">
        <summary className="cursor-pointer font-semibold">{t('agentStart.linked')}</summary>
        <p className="mt-2">{t('agentStart.after')}</p>
      </details>
      <details className="rounded-lg border border-border p-3">
        <summary className="cursor-pointer font-semibold">{t('agentStart.manual')}</summary>
        <section className="mt-3 space-y-2">
          <h3 className="text-xs font-semibold text-fg-secondary">{t('agentHub.connect.step1')}</h3>
          {loadError && <p role="alert" className="text-xs font-medium text-danger">{t('agentHub.connect.loadFailed')}{loadError}</p>}
          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold text-fg-secondary">{t('agentHub.connect.nameLabel')}</span>
            <input className="app-input" value={name} maxLength={64} disabled={creating || issuedKey !== null}
              onChange={e => { nameTouched.current = true; setName(e.target.value) }} />
          </label>
          {issuedKey === null ? (
            <button type="button" data-connect-create className="btn btn-primary" disabled={creating || !name.trim()} onClick={() => { void createKey() }}>
              {creating ? t('agentHub.connect.creating') : t('agentHub.connect.create')}
            </button>
          ) : (
            <div className="rounded-xl border border-border bg-surface-subtle px-3.5 py-3">
              <p className="text-xs font-medium text-danger">{t('agentHub.connect.keyOnce')}</p>
              <code data-connect-key className="mt-2 block break-all rounded-lg bg-surface px-2.5 py-1.5 font-mono text-xs text-fg">{issuedKey}</code>
              <CopyText stable label={t('agentHub.connect.copyKey')} text={issuedKey} />
            </div>
          )}
          {createError && <p role="alert" className="text-xs font-medium text-danger">{createError}</p>}
          {issuedKey === null && <p className="text-xs text-fg-muted">{t('agentHub.connect.haveKey')}</p>}
        </section>

        <section className="space-y-2">
          <h3 className="text-xs font-semibold text-fg-secondary">{t('agentHub.connect.step2')}</h3>
          {origin !== null && (
            <>
              <code data-connect-command className="block break-all rounded-lg bg-surface-subtle px-3 py-2 font-mono text-xs text-fg">{connectCommand(origin, projectId)}</code>
              <CopyText stable label={t('agentHub.connect.copyCommand')} text={connectCommand(origin, projectId)} />
            </>
          )}
          <p className="text-xs text-fg-muted">{t('agentHub.connect.windows')}</p>
        </section>

        <section className="space-y-2">
          <h3 className="text-xs font-semibold text-fg-secondary">{t('agentHub.connect.step3')}</h3>
          <button type="button" data-connect-check className="btn btn-ghost" disabled={checking} onClick={() => { void checkConnection() }}>
            {checking ? t('agentHub.connect.checking') : t('agentHub.connect.check')}
          </button>
          {status && (
            <p data-connect-status role={status.kind === 'error' ? 'alert' : 'status'}
              className={`text-xs font-medium ${status.kind === 'seen' ? 'text-success' : status.kind === 'error' ? 'text-danger' : 'text-fg-secondary'}`}>
              {status.kind === 'seen' && fill(t('agentHub.connect.seen'), { name: status.name, time: formatStampIn(status.at, timeZone) })}
              {status.kind === 'none' && t('agentHub.connect.notSeen')}
              {status.kind === 'error' && <>{t('agentHub.connect.loadFailed')}{status.message}</>}
            </p>
          )}
        </section>

      </details>
      <details data-connect-manual className="rounded-xl border border-border px-3.5 py-2.5">
        {/* 터치 기기에서는 누르는 높이를 24px 로(pointer-coarse:py-1) — 글 한 줄(16px)만 눌렸다(2026-12-17 반응형 점검) */}
        <summary className="cursor-pointer text-xs font-semibold text-fg-secondary pointer-coarse:py-1">{t('agentHub.connect.manual')}</summary>
        {origin !== null && (
          <dl className="mt-3 space-y-3 text-xs">
            <div>
              <dt className="font-semibold text-fg-secondary">{t('agentHub.connect.server')}</dt>
              <dd><code className="break-all font-mono text-fg">{origin}</code><CopyText stable label={t('agentHub.connect.copyServer')} text={origin} /></dd>
            </div>
            <div>
              <dt className="font-semibold text-fg-secondary">{t('agentHub.connect.project')}</dt>
              <dd><code className="break-all font-mono text-fg">{projectId}</code><CopyText stable label={t('agentHub.connect.copyProject')} text={projectId} /></dd>
            </div>
            <div>
              <dt className="font-semibold text-fg-secondary">{t('agentHub.connect.envLabel')}</dt>
              <dd>
                <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded-lg bg-surface-subtle px-3 py-2 font-mono text-fg">{envExample(origin, projectId)}</pre>
                <CopyText stable label={t('agentHub.connect.copyEnv')} text={envExample(origin, projectId)} />
              </dd>
            </div>
          </dl>
        )}
      </details>
    </div>
  )
}
