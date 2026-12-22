'use client'
// 승인 대기 큐 — 완료 보고(reported)가 올라온 주문을 카드로. 승인은 관리자 또는 서브트리 관리자
// (대상 리프의 strict 조상 중 담당자가 나, HubQueueEntry.canManage — 트랙 B, 2026-09-15). 단 비관리자는
// 자기 담당·자기 착수 항목의 완료를 승인하지 못한다(HubQueueEntry.canApprove — 제7부 AUTH-07a).
// 처리는 runHubProcessOp 1건으로 끝나고 응답의 허브로 화면을 바꾼다(§10·§11) — 재조회 요청 없음.
// 승인·반려는 카드가 보여 준 보고 id 를 싣는다 — 그 사이 재보고됐으면 서버가 stale 로 거부하고, 카드는 허브를
// 다시 읽어 새 보고를 보여 준다(H1 Task 11).
import { useEffect, useState } from 'react'
import { checkFailed, officeEvidence } from '@/lib/domain/officeEvidence'
import type { AgentHub, HubQueueEntry } from '@/lib/domain/agentHub'
import { HUB_ROW_PEERS_MAX, type HubActivityKind, type HubPresencePeer } from '@/lib/domain/hubPresence'
import { presenceStyle } from '@/lib/domain/sheetPresence'
import { editSessionStore } from '@/lib/sync/editSession'
import { runHubProcessOp, type HubProcessOp } from '@/app/actions/agentHub'
import { useLocale } from '@/components/providers/LocaleProvider'
import { formatStampIn } from '@/lib/i18n/format'
import { fill } from '@/components/agents/labelKeys'
import { NOTE_PLACEHOLDER_KEY, OP_LABEL_KEY, OP_TITLE_KEY } from './labelKeys'

type Props = {
  queue: HubQueueEntry[]
  projectId: string
  isAdmin: boolean
  /** 처리 응답의 허브로 화면 교체. */
  onHub: (hub: AgentHub) => void
  /** 처리는 됐는데 재조회만 실패했을 때의 재시도(refreshAgentHub 1회). */
  onChanged: () => Promise<void> | void
  /** 보고 시각을 찍을 시간대(프로젝트 calendar.timezone) — 서버가 내려준다(기본값 없음) */
  timeZone: string
  /** 시각 뒤에 시간대 이름 — 프로젝트 달력을 못 읽어 UTC 로 찍을 때(허브 머리와 같은 표기, A-4 리뷰 N3·A-5 리뷰 O6) */
  showTimeZone?: boolean
  /** 행(itemId) 단위 타인 편집·검토 프레즌스. */
  rowPeers?: ReadonlyMap<string, HubPresencePeer[]>
  /** 카드에서 반려 사유 작성 중일 때 상위 프레즌스 훅으로 활동을 전달한다. */
  onActivityChange?: (activity: { itemId: string; activity: HubActivityKind } | null) => void
  /** 진척 돋보기가 켜져 있다 — 카드가 화면 아래를 덮으므로 마지막 보고를 그 위로 올려 볼 여백을 둔다 */
  lensOn?: boolean
}

const when = (iso: string, timeZone: string) => formatStampIn(iso, timeZone, iso)

function QueueCard({ q, projectId, isAdmin, onHub, onChanged, timeZone, showTimeZone = false, rowPeers, onActivityChange }: { q: HubQueueEntry } & Omit<Props, 'queue' | 'lensOn'>) {
  const { t } = useLocale()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [warn, setWarn] = useState<string | null>(null)
  const [rejecting, setRejecting] = useState(false)
  const [note, setNote] = useState('')
  const sid = `agent_hub:queue:${q.orderId}`
  const peers = q.itemId ? rowPeers?.get(q.itemId) ?? null : null

  useEffect(() => {
    if (busy) {
      editSessionStore.setSession(sid, 'agent_hub', q.orderId, 'saving')
    } else if (rejecting && note.trim() !== '') {
      editSessionStore.setSession(sid, 'agent_hub', q.orderId, 'editing')
    } else {
      const cur = editSessionStore.getSession(sid)
      if (cur && cur.status === 'editing') editSessionStore.removeSession(sid)
    }
    return () => {
      const cur = editSessionStore.getSession(sid)
      if (cur && cur.status !== 'saved' && cur.status !== 'saving') editSessionStore.removeSession(sid)
    }
  }, [sid, q.orderId, busy, rejecting, note])

  useEffect(() => {
    if (!onActivityChange || !q.itemId) return
    if (rejecting) {
      onActivityChange({ itemId: q.itemId, activity: 'note' })
      return () => { onActivityChange(null) }
    }
  }, [rejecting, q.itemId, onActivityChange])

  const evidence = q.evidence ?? officeEvidence(null, q.links)
  const run = async (op: HubProcessOp) => {
    setBusy(true); setErr(null); setWarn(null)
    editSessionStore.setSession(sid, 'agent_hub', q.orderId, 'saving')
    try {
      const r = await runHubProcessOp(projectId, op)
      if (!r.ok) {
        editSessionStore.setSession(sid, 'agent_hub', q.orderId, r.stale ? 'conflict' : 'failed', {
          error: { kind: r.stale ? 'conflict' : 'server_reject', message: r.error },
        })
        setErr(r.error)
        if (r.stale) await onChanged() // 새 보고를 보여 준다 — 쓰던 반려 사유는 그대로 둔다.
        return
      }
      editSessionStore.setSession(sid, 'agent_hub', q.orderId, 'saved')
      if (r.warning) setWarn(r.warning)
      setRejecting(false); setNote('')
      if (r.hub) onHub(r.hub)
      else { setErr(r.hubError ?? t('agentHub.refetchFailed')); await onChanged() }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      editSessionStore.setSession(sid, 'agent_hub', q.orderId, 'failed', { error: { kind: 'network', message: msg } })
      setErr(msg)
    } finally { setBusy(false) }
  }

  return (
    <li id={'report-' + q.orderId} data-queue-card={q.orderId} className="rounded-(--radius-control) border border-border bg-surface p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        {/* 끊을 곳 없는 긴 이름·주소·에이전트 id 는 아무 데서나 줄을 바꾼다 — 카드 목록이 옆으로 밀리지 않게(2026-12-17 반응형 점검) */}
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span className="font-mono text-meta text-fg-secondary">{q.code}</span>
          <span className="min-w-0 text-sm font-semibold text-fg [overflow-wrap:anywhere]">{q.name}</span>
          {peers && peers.length > 0 && (
            <span data-queue-peers={q.orderId} className="inline-flex shrink-0 items-center gap-1">
              {peers.slice(0, HUB_ROW_PEERS_MAX).map(peer => (
                <span key={peer.connKey}
                  title={fill(t(peer.activity === 'note' ? 'agentHub.peer.note' : peer.activity === 'prompt' ? 'agentHub.peer.prompt' : 'agentHub.peer.detail'), { name: peer.name })}
                  className="inline-flex h-5 max-w-[84px] items-center gap-0.5 truncate rounded-full px-1.5 text-meta font-semibold leading-none"
                  style={presenceStyle(peer.userId)}>
                  <span className="truncate">{peer.name}</span>
                  {peer.activity !== 'detail' && <span aria-hidden>✎</span>}
                </span>
              ))}
            </span>
          )}
        </div>
        <span className="min-w-0 text-meta text-fg-muted [overflow-wrap:anywhere]">{q.agent} · {when(q.reportedAt, timeZone)}{showTimeZone ? ` (${timeZone})` : ''} · {q.percent}%</span>
      </div>
      {/* SP5b W1 — 승인 단계가 둘 이상이면 지금 기다리는 단계를 보인다("1/2 · 내부 검토") */}
      {q.approval && q.approval.total >= 2 && (
        <p data-queue-step={q.approval.step} className="mt-1 text-meta font-medium text-progress">
          {t('agent.queue.step').replace('{i}', String(q.approval.index)).replace('{n}', String(q.approval.total))
            .replace('{label}', q.approval.label ?? t('wbs.approveStepDefault'))}
        </p>
      )}
      <h3 className="mt-3 text-xs font-semibold text-fg-secondary">{t('agentStart.report')}</h3>
      {q.summary && <p className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere] text-xs text-fg">{q.summary}</p>}
      <div className="mt-2 rounded-lg bg-surface-subtle p-2.5 text-xs text-fg-secondary [overflow-wrap:anywhere]">
        <strong>{t('agentStart.evidence')}</strong>
        {(evidence.branch || evidence.head) && <code className="ml-2">{[evidence.branch, evidence.head?.slice(0, 10)].filter(Boolean).join(' · ')}</code>}
        {evidence.checks.length ? <ul className="mt-1 flex flex-wrap gap-2">
          {evidence.checks.map((c, i) => checkFailed(c.status)
            ? <li key={i} data-check-failed className="rounded border border-danger bg-surface px-2 py-1 font-semibold text-danger">{c.name} · {c.status}</li>
            : <li key={i} className="rounded border border-border bg-surface px-2 py-1">{c.name} · {c.status}</li>)}
        </ul> : <p className="mt-1">{t('agentStart.noChecks')}</p>}
        {evidence.checks.some(c => checkFailed(c.status)) && (
          <p data-checks-failed role="alert" className="mt-1 font-semibold text-danger">
            {t('agentStart.failedChecks').replace('{n}', String(evidence.checks.filter(c => checkFailed(c.status)).length))}
          </p>
        )}
        {evidence.links.length > 0 && (
          <ul className="mt-1 flex min-w-0 flex-wrap gap-2 text-meta [overflow-wrap:anywhere]">
            {evidence.links.map((l, i) => <li key={i}><a href={l.url} target="_blank" rel="noreferrer" className="text-action underline-offset-2 hover:underline">{l.label ?? l.url}</a></li>)}
          </ul>
        )}
        {!evidence.links.length && <p className="mt-1">{t('agentStart.noLinks')}</p>}
      </div>
      <p className="mt-2 text-meta text-fg-secondary">{t(q.approval && q.approval.index < q.approval.total ? 'agentStart.nextReview' : 'agentStart.merge')}</p>
      {(isAdmin || q.assigneeMine || q.canManage) ? (
        // 승인은 canApprove(관리자, 또는 자기 담당·자기 착수가 아닌 서브트리 관리자), 반려는 +담당자 본인도
        // (2026-09-14 §11, 2026-09-15 트랙 B). 담당자는 자기 완료 보고를 스스로 물릴 수 있다 — 분리 원칙은
        // 승인에만 걸린다(자기 완료를 자기가 승인 못 함, AUTH-07a).
        <div className="mt-2 flex flex-col gap-2">
          <div className="flex flex-wrap gap-2">
            {q.canApprove && (
              <button type="button" data-queue-approve disabled={busy} title={t(OP_TITLE_KEY.approve)}
                onClick={() => { void run({ kind: 'approve', orderId: q.orderId, expectedReportId: q.reportId, ...(q.approval ? { expectedStep: q.approval.step } : {}) }) }} className="btn btn-primary h-8 px-3 text-xs">{t('agentStart.approve')}</button>
            )}
            <button type="button" data-queue-reject-open disabled={busy} aria-expanded={rejecting} title={t(OP_TITLE_KEY.reject)}
              onClick={() => setRejecting(v => !v)} className="btn btn-ghost h-8 px-3 text-xs">{t(OP_LABEL_KEY.reject)}</button>
          </div>
          {!q.canApprove && (
            <p className="text-meta text-fg-muted">{t(q.canManage ? 'agent.queue.selfApprovalHint' : 'agent.queue.adminApprovesHint')}</p>
          )}
          {rejecting && (
            <div className="flex flex-col gap-1">
              {/* app-textarea — app-input 의 고정 높이(36px)가 rows 를 이겨 두 줄 칸이 한 줄 남짓으로 보였다(2026-12-17 반응형 점검) */}
              <p className="text-meta text-fg-secondary">{t('agentStart.feedback')}</p>
              <textarea value={note} onChange={e => setNote(e.target.value)} rows={2} placeholder={t(NOTE_PLACEHOLDER_KEY.reject)} className="app-textarea text-xs" />
              <div>
                <button type="button" data-queue-reject disabled={busy || note.trim() === ''}
                  onClick={() => { void run({ kind: 'reject', orderId: q.orderId, note: note.trim(), expectedReportId: q.reportId }) }} className="btn btn-ghost h-8 px-3 text-xs">{fill(t('agents.op.confirmGo'), { label: t(OP_LABEL_KEY.reject) })}</button>
              </div>
            </div>
          )}
        </div>
      ) : <p className="mt-2 text-meta text-fg-muted">{t('agentHub.queue.adminOnly')}</p>}
      {err && <p data-queue-error className="mt-1 text-meta text-warning">{err}</p>}
      {warn && <p data-queue-warning className="mt-1 text-meta text-pending">{warn}</p>}
    </li>
  )
}

export function ApprovalQueue({ queue, lensOn = false, ...rest }: Props) {
  const { t } = useLocale()
  if (queue.length === 0) {
    return (
      <section aria-label={t('agents.state.wait')} className="card flex shrink-0 items-center justify-between gap-2 px-4 py-2.5">
        <h2 className="text-xs font-semibold text-fg-secondary">{t('agents.state.wait')}</h2>
        <p className="text-xs text-fg-muted">{t('agentHub.queue.empty')}</p>
      </section>
    )
  }
  return (
    <section aria-label={t('agents.state.wait')} className="card shrink-0 overflow-hidden">
      <div className="flex items-center gap-2 border-b border-border bg-surface-subtle px-4 py-2">
        <h2 className="text-xs font-semibold text-fg-secondary">{t('agents.state.wait')}</h2>
        <span className="rounded-full bg-surface px-1.5 py-px text-meta font-semibold tabular-nums text-fg ring-1 ring-inset ring-border">{queue.length}</span>
      </div>
      <div className="max-h-[30vh] overflow-y-auto p-3">
        <ul className="space-y-2">{queue.map(q => <QueueCard key={q.orderId} q={q} {...rest} />)}</ul>
        {lensOn && <div aria-hidden data-lens-clearance className="h-96 lg:h-52" />}
      </div>
    </section>
  )
}
