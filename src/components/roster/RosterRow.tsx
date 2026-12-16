'use client'

import { useEffect, useState, useTransition } from 'react'
import { Trash2, Unlink } from 'lucide-react'
import { upsertRosterMember, removeRosterMember } from '@/app/actions/roster'
import type { EffectiveRoleView } from '@/lib/domain/authz'
import type { RosterMember } from '@/lib/data/memberSelect'
import {
  accessRoleLabelKey, draftFromMember, isDraftDirty, rosterDraftErrorText, validateDraft, type AccessRole, type RosterDraft,
} from '@/lib/domain/roster'
import { TeamMultiSelect, type TeamOption } from './TeamMultiSelect'
import { useTeamLabel } from '@/components/app/TeamsProvider'
import { useLocale } from '@/components/providers/LocaleProvider'
import type { DictKey } from '@/lib/i18n/dict'
import { useLeaveGuard } from '@/lib/ui/useLeaveGuard'
import { Modal } from '@/components/ui/Modal'

export const ROSTER_COLUMNS = 9

/** 외부 인력 안내 — 배지 title 과 권한 셀이 같은 문구를 쓴다. */
const UNLINKED_HINT_KEY = 'roster.unlinkedHint' satisfies DictKey

/** 계정이 연결되지 않은 사람(외부 인력) — 권한을 받을 수 없고, 로그인해도 '나'로 이어지지 않는다. */
function UnlinkedBadge() {
  const { t: tr } = useLocale()
  return (
    <span className="chip shrink-0 bg-surface-subtle text-fg-secondary" data-unlinked-badge title={tr(UNLINKED_HINT_KEY)}>
      <Unlink className="h-3 w-3" aria-hidden />{tr('roster.unlinked')}
    </span>
  )
}

function NameCell({ member, children }: { member: RosterMember; children?: React.ReactNode }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      {children ?? <span className="font-medium text-fg">{member.name}</span>}
      {member.kind === 'external' && <UnlinkedBadge />}
    </span>
  )
}

function EffectiveRoleCell({ member, effective }: { member: RosterMember; effective: EffectiveRoleView }) {
  const { t: tr } = useLocale()
  // '워크스페이스 관리자에서 상속' 알약은 역할 글 아래 제 줄에 한 줄로(flex w-fit whitespace-nowrap) — 글 옆에 두면 표가 이 열을 최소 폭(56px)으로
  // 줄여 알약이 두 글자씩 일곱 줄로 쌓였다. 모자란 폭은 표의 가로 스크롤이 받는다(2026-12-17 반응형 점검)
  return <td data-effective-role={member.id} className="py-2.5 pr-3 text-xs text-fg-secondary">
    {effective.kind === 'unknown' ? tr('roster.effective.unknown') : effective.kind === 'external' ? tr(accessRoleLabelKey(member.accessRole))
      : <>{({ admin: tr('roster.effective.admin'), member: tr('roster.effective.member'), viewer: tr('roster.effective.viewer') })[effective.role]}
        {effective.inherited && <span className="chip mt-1 flex w-fit whitespace-nowrap text-fg-secondary">{tr('roster.inherited')}</span>}</>}
  </td>
}

/** 읽기 전용 행 — 비관리자 화면, 또는 관리자 행을 고칠 수 없는 프로젝트 관리자. */
export function RosterReadRow({ member, note, effective = { kind: 'unknown' } }: { member: RosterMember; note?: string; effective?: EffectiveRoleView }) {
  const teamLabelOf = useTeamLabel()   // 칩 글자는 팀 이름(범위 밖·비활성 팀은 code 그대로)
  const { t: tr } = useLocale()
  return (
    <tr className={`border-b border-border/60 align-top ${member.active ? '' : 'opacity-60'}`} data-roster-row={member.id}>
      <td className="py-2.5 pr-3"><NameCell member={member} /></td>
      <td className="py-2.5 pr-3 text-fg-secondary">{member.email ?? '—'}</td>
      <td className="py-2.5 pr-3">
        {member.teams.length === 0 ? <span className="text-fg-muted">—</span> : (
          <span className="flex flex-wrap gap-1">
            {member.teams.map((t, i) => (
              <span key={t.id} title={teamLabelOf(t.code)} className={`chip max-w-[12rem] truncate bg-surface-subtle ${i === 0 ? 'font-semibold text-fg' : 'text-fg-secondary'}`}>{teamLabelOf(t.code)}</span>
            ))}
          </span>
        )}
      </td>
      <td className="py-2.5 pr-3 text-xs text-fg-secondary">{member.roleLabel ?? '—'}</td>
      <td className="py-2.5 pr-3 text-xs text-fg-secondary">{member.title ?? '—'}</td>
      <td className="py-2.5 pr-3 text-xs text-fg-secondary">{tr(accessRoleLabelKey(member.accessRole))}</td>
      <EffectiveRoleCell member={member} effective={effective} />
      <td className="py-2.5 pr-3 text-xs text-fg-secondary">{member.active ? tr('roster.active') : tr('roster.inactive')}</td>
      <td className="py-2.5 text-xs text-fg-muted">{note ?? ''}</td>
    </tr>
  )
}

/**
 * 편집 행 — 초안을 들고 있다가 저장 한 번에 upsertRosterMember(RPC 한 트랜잭션)로 보낸다.
 * 이메일은 인물의 신원이라 여기서 바꾸지 않는다(RPC 가 기존 인물의 이메일을 무시한다).
 */
export function RosterEditRow({ projectId, member, effective = { kind: 'unknown' }, teamOptions, canGrantAdmin, highlighted, onChanged }: {
  projectId: string
  member: RosterMember
  effective?: EffectiveRoleView
  teamOptions: readonly TeamOption[]
  canGrantAdmin: boolean
  highlighted: boolean
  onChanged: () => void
}) {
  const base = draftFromMember(member)
  const baseKey = JSON.stringify(base)
  const [draft, setDraft] = useState<RosterDraft>(base)
  const [error, setError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [pending, startTransition] = useTransition()

  // 저장·새로고침으로 원본이 바뀌면 초안을 다시 맞춘다. 다른 행 저장으로 인한 재렌더는 원본 키가 같아
  // 돌지 않으므로 이 행의 편집 중 값은 남는다.
  useEffect(() => { setDraft(JSON.parse(baseKey) as RosterDraft) }, [baseKey])

  const set = <K extends keyof RosterDraft>(k: K, v: RosterDraft[K]) => { setDraft(d => ({ ...d, [k]: v })); setError(null) }
  const dirty = isDraftDirty(draft, member)
  // 팀 후보 = 이 프로젝트의 활성 팀 + 이미 소속된 팀(비활성이어도 저장 때 조용히 빠지지 않게).
  const options = [
    ...teamOptions,
    ...member.teams.filter(t => !teamOptions.some(o => o.id === t.id)).map(t => ({ id: t.id, code: t.code })),
  ]

  function save() {
    const v = validateDraft(draft)
    if (!v.ok) { setError(rosterDraftErrorText(tr, v.error)); return }
    startTransition(async () => {
      const res = await upsertRosterMember(projectId, v.input)
      if (!res.ok) { setError(res.error); return }
      setError(null)
      onChanged()
    })
  }

  function remove() {
    startTransition(async () => {
      const res = await removeRosterMember(member.id)
      setConfirmDelete(false)
      if (!res.ok) { setError(res.error); return }
      onChanged()
    })
  }

  const who = member.name
  const { t: tr } = useLocale()
  // 행마다 저장 버튼이 따로라 입력만 하고 떠나면 조용히 사라졌다 — 저장 전 이탈을 묻는다
  useLeaveGuard(dirty, tr('common.unsavedChangesDesc'))
  const unlinked = member.kind === 'external'
  return (
    <>
      <tr
        id={`roster-row-${member.id}`}
        data-roster-row={member.id}
        className={`border-b border-border/60 align-top ${draft.active ? '' : 'opacity-60'} ${highlighted ? 'bg-action-soft/40' : ''}`}
      >
        {/* 입력칸 폭은 터치 기기에서 넓힌다(pointer-coarse:w-*) — 터치 기기는 입력 글자가 16px 로 커져(globals.css) 이름·라벨이 대여섯 자만
            보였다. 표는 가로로 스크롤한다(2026-12-17 반응형 점검) */}
        <td className="py-2 pr-3">
          <NameCell member={member}>
            <input className="app-input h-8 w-28 text-xs pointer-coarse:w-36" aria-label={tr('roster.aria.name').replace('{who}', () => String(who))} value={draft.name}
              disabled={pending} onChange={e => set('name', e.target.value)} />
          </NameCell>
        </td>
        <td className="py-2 pr-3 text-fg-secondary">{member.email ?? '—'}</td>
        <td className="py-2 pr-3">
          <TeamMultiSelect options={options} value={draft.teamIds} label={tr('roster.aria.teams').replace('{who}', () => String(who))} disabled={pending}
            onChange={ids => set('teamIds', ids)} />
        </td>
        <td className="py-2 pr-3">
          <input className="app-input h-8 w-24 text-xs pointer-coarse:w-32" aria-label={tr('roster.aria.roleLabel').replace('{who}', () => String(who))} placeholder={tr('roster.rolePlaceholder')} value={draft.roleLabel}
            disabled={pending} onChange={e => set('roleLabel', e.target.value)} />
        </td>
        <td className="py-2 pr-3">
          <input className="app-input h-8 w-24 text-xs pointer-coarse:w-32" aria-label={tr('roster.aria.title').replace('{who}', () => String(who))} placeholder={tr('roster.col.title')} value={draft.title}
            disabled={pending} onChange={e => set('title', e.target.value)} />
        </td>
        <td className="py-2 pr-3">
          <select className="app-input h-8 w-auto text-xs" aria-label={tr('roster.aria.access').replace('{who}', () => String(who))} value={draft.accessRole ?? ''}
            disabled={pending} title={unlinked ? tr(UNLINKED_HINT_KEY) : undefined}
            onChange={e => set('accessRole', (e.target.value || null) as AccessRole | null)}>
            <option value="">{tr(accessRoleLabelKey(null))}</option>
            {/* 외부 인력은 계정이 없어 권한을 받을 수 없다 — 트리거(PROJECT_MEMBER_ACCESS_REQUIRES_ACCOUNT)가 거부하기 전에 막는다. */}
            <option value="member" disabled={unlinked}>{tr(accessRoleLabelKey('member'))}</option>
            <option value="admin" disabled={unlinked || !canGrantAdmin}>
              {tr(accessRoleLabelKey('admin'))}{!unlinked && !canGrantAdmin ? tr('roster.wsAdminOnly') : ''}
            </option>
          </select>
          {unlinked && <p className="mt-1 max-w-[12rem] text-meta leading-4 text-fg-muted" data-unlinked-access-hint>{tr(UNLINKED_HINT_KEY)}</p>}
        </td>
        <EffectiveRoleCell member={member} effective={effective} />
        <td className="py-2 pr-3">
          {/* 줄 높이(h-8)만큼 누름 자리 — 글 한 줄(16px)만 눌렸다(2026-12-17 반응형 점검) */}
          <label className="inline-flex min-h-8 items-center gap-1.5 whitespace-nowrap text-xs text-fg-secondary">
            <input type="checkbox" aria-label={tr('roster.aria.active').replace('{who}', () => String(who))} checked={draft.active} disabled={pending}
              onChange={e => set('active', e.target.checked)} />
            {tr('roster.active')}
          </label>
        </td>
        {/* 표가 좁은 화면에서 가로로 스크롤돼도 저장 버튼은 오른쪽에 붙어 보인다 — 스크롤 밖에 있어 저장을 놓치던 자리 */}
        <td data-roster-actions className="sticky right-0 border-l border-border bg-surface py-2 pl-2">
          <span className="flex items-center gap-1.5">
            <button type="button" className="btn btn-primary h-8 px-3 text-xs whitespace-nowrap" disabled={pending || !dirty} onClick={save}>
              {pending ? tr('roster.saving') : tr('common.save')}
            </button>
            <button type="button" className="btn btn-ghost h-8 px-2 text-xs" aria-label={tr('roster.aria.delete').replace('{who}', () => String(who))} disabled={pending}
              onClick={() => setConfirmDelete(true)}>
              <Trash2 className="h-3.5 w-3.5" aria-hidden />
            </button>
          </span>
        </td>
      </tr>
      {error && (
        <tr data-roster-error={member.id}>
          <td colSpan={ROSTER_COLUMNS} className="pb-2 pt-0">
            <p role="alert" className="text-xs font-medium text-danger">{error}</p>
          </td>
        </tr>
      )}
      {/* 누구를 지우고 무엇이 따라가는지 적어 묻는다 — 줄 안의 '삭제 확인' 두 글자만으로는 대상·영향을 알 수 없었다(2026-10-12 UAT TEAM-10) */}
      <Modal
        open={confirmDelete}
        onClose={() => { if (!pending) setConfirmDelete(false) }}
        size="sm"
        title={tr('roster.delete.title')}
        footer={
          <>
            <button type="button" className="btn btn-ghost" disabled={pending} onClick={() => setConfirmDelete(false)}>{tr('common.cancel')}</button>
            <button type="button" data-roster-delete-confirm className="btn bg-danger text-danger-fg hover:brightness-105 disabled:opacity-50" disabled={pending} onClick={remove}>{tr('roster.confirmDelete')}</button>
          </>
        }
      >
        <p className="text-sm leading-6 text-fg-secondary">
          <strong className="break-words text-fg">{who}</strong>{tr('roster.delete.desc')}
        </p>
      </Modal>
    </>
  )
}
