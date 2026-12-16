'use client'
import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Folder } from 'lucide-react'
import type { Minute, MinuteFolder, TeamCode } from '@/lib/domain/types'
import { NO_TEAM, folderTeamRule, isNoTeam } from '@/lib/domain/minutes'
import { pickDefaultProjectId, sortMyProjectsFirst } from '@/lib/domain/projectPick'
import {
  fetchMinuteFoldersLite, fetchProjectMeetingsLite, resetMinuteExternalId, updateMinuteMeta,
} from '@/app/actions/minutes'
import { useLocale } from '@/components/providers/LocaleProvider'
import { Modal } from '@/components/ui/Modal'
import { FolderPickModal } from './FolderPickModal'

export function MinuteMetaModal({
  open, onClose, onSaved, minute, projects, myProjectIds = null,
}: {
  open: boolean
  onClose: () => void
  onSaved: () => void
  minute: Minute
  projects: { id: string; name: string }[]
  /** 내가 멤버로 등록된 프로젝트 id — **비어 있는** 프로젝트를 채울 때만 쓴다. */
  myProjectIds?: string[] | null
}) {
  const { t } = useLocale()
  const [date, setDate] = useState(minute.minuteDate)
  // 열림 시점의 소속 폴더 — 변경 없는 저장이 커스텀 편철을 되돌리지 않게 더티 판정 기준으로 고정
  const initialFolderIdRef = useRef<string | null>(minute.folderId ?? null)
  const [folderId, setFolderId] = useState<string | null>(minute.folderId ?? null)
  const [folderPickOpen, setFolderPickOpen] = useState(false)
  // 폴더 선택에서 "팀 없음(미분류)"를 골랐는가(0052) — 그냥 "미분류"(폴더만 빼고 담당 유지)와 구분한다
  const [noTeam, setNoTeam] = useState(false)
  const [folders, setFolders] = useState<MinuteFolder[]>([])
  const [title, setTitle] = useState(minute.title)
  // 이미 귀속이 있으면 절대 건드리지 않는다 — 남의 회의록을 열었다는 이유만으로 프로젝트가
  // 조용히 바뀌면 위키 귀속까지 따라 움직인다. 비어 있을 때만 내 소속으로 채운다.
  const existingProjectId = minute.projectId ?? minute.meetingProjectId ?? ''
  const [projectId, setProjectId] = useState(
    existingProjectId || (pickDefaultProjectId(projects, myProjectIds) ?? ''),
  )
  const projectOptions = useMemo(
    () => sortMyProjectsFirst(projects, myProjectIds), [projects, myProjectIds],
  )
  const [meetingId, setMeetingId] = useState(minute.meetingId ?? '')
  const [meetings, setMeetings] = useState<{ id: string; title: string; meetingDate: string }[]>([])
  // 회의 목록 조회 실패 — 빈 드롭다운이 '연결할 회의 없음'으로 읽히지 않게 사유를 띄운다.
  const [meetingsFailed, setMeetingsFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  // 또박또박 연결 — 표시는 opaque 문자열 그대로(파싱·형식검증 금지). 초기화는 저장과 별개 즉시 액션.
  const [externalId, setExternalId] = useState(minute.externalId ?? null)
  const [extResetConfirm, setExtResetConfirm] = useState(false)
  const [extBusy, setExtBusy] = useState(false)
  const [extErr, setExtErr] = useState<string | null>(null)

  // 기존 연결이 있으면 열릴 때 해당 프로젝트의 회의 목록을 채워 현재 선택이 보이게 한다
  const initialProjectId = minute.projectId ?? minute.meetingProjectId ?? ''
  useEffect(() => {
    if (!open || !initialProjectId) return
    let alive = true
    void fetchProjectMeetingsLite(initialProjectId)
      .then(res => {
        if (!alive) return
        setMeetings(res.ok ? res.meetings : []); setMeetingsFailed(!res.ok)
      })
      .catch((e: unknown) => {
        if (!alive) return
        console.error('[MinuteMetaModal] 회의 목록 조회 실패:', e)
        setMeetingsFailed(true)
      })
    return () => { alive = false }
  }, [open, initialProjectId])

  // 폴더 선택 UI(트리 픽커) 자체는 최신 폴더 목록에서 그린다 — folderId 초기값은 위에서
  // minute 값으로 즉시 정해지므로(경합 없음) 이 조회는 목록 표시용일 뿐이다
  useEffect(() => {
    if (!open) return
    let alive = true
    // null = 조회 실패. 빈 트리와 구분되지 않으므로 최소한 원인은 남긴다(조용한 빈 화면 금지).
    // 보이는 폴더 행이 없을 때의 판정 워크스페이스 = 이 회의록의 것(상세·탐색기 어디서 열든 같은 값, 계획 V13)
    void fetchMinuteFoldersLite(minute.workspaceId ?? undefined)
      .then(fs => {
        if (!alive) return
        if (fs === null) { console.error('[MinuteMetaModal] 폴더 목록 조회 실패'); return }
        setFolders(fs)
      })
      .catch((e: unknown) => {
        if (!alive) return
        console.error('[MinuteMetaModal] 폴더 목록 조회 실패:', e)
        setFolders([])
      })
    return () => { alive = false }
  }, [open, minute.workspaceId])

  // 담당(teamCode)은 선택 폴더에서 파생 — "팀 없음"을 골랐으면 빈 값(해제), 팀 루트 아래면 그 팀,
  // 그 밖(미분류·지정 루트 아래·판정 불가)이면 기존 담당 유지
  const team: TeamCode = useMemo(() => {
    if (noTeam) return NO_TEAM
    const rule = folderId ? folderTeamRule(folders, folderId) : null
    return rule?.kind === 'team' ? rule.team : minute.teamCode
  }, [noTeam, folders, folderId, minute.teamCode])
  const folderName = folderId === null
    ? t(team === NO_TEAM ? 'min.fold.noTeam' : 'min.fold.unfiled')
    : folders.find(f => f.id === folderId)?.name ?? '…'

  async function onProject(pid: string) {
    setProjectId(pid); setMeetingId(''); setMeetings([]); setMeetingsFailed(false)
    // 사용자가 프로젝트를 바꾸면 고른 폴더가 새 스코프 밖일 수 있다 — 해제(미분류)한다.
    // 초기값(minute.folderId)은 여기서 건드리지 않는다 — 커스텀 편철 존중은 이 모달의 핵심 계약
    // (위 save() 참조). folders 가 아직 비어 있으면(재조회 경합) 판정 불가이므로 손대지 않는다.
    if (folderId !== null && folders.length > 0) {
      const f = folders.find(x => x.id === folderId)
      if (!f || (f.projectId ?? null) !== (pid || null)) setFolderId(null)
    }
    if (!pid) return
    try {
      const res = await fetchProjectMeetingsLite(pid)
      setMeetings(res.ok ? res.meetings : []); setMeetingsFailed(!res.ok)
    } catch (e) {
      console.error('[MinuteMetaModal] 회의 목록 조회 실패:', e)
      setMeetingsFailed(true)
    }
  }

  async function save() {
    setBusy(true); setErr(null)
    // 폴더 선택을 안 바꿨으면 undefined(무접촉, 커스텀 편철 존중). 바꿨으면 미분류(null)
    // 포함해 그 값 그대로 전달 — 명시적 미분류 이동도 지원한다.
    const fid = folderId !== initialFolderIdRef.current ? folderId : undefined
    const res = await updateMinuteMeta(minute.id, {
      minuteDate: date, teamCode: team, title, meetingId: meetingId || null,
      projectId: projectId || null, meetingOccurrenceDate: meetingId ? date : null,
    }, fid)
    setBusy(false)
    if (!res.ok) { setErr(res.error ?? 'error'); return }
    onSaved()
  }

  async function doResetExternalId() {
    setExtBusy(true); setExtErr(null)
    const res = await resetMinuteExternalId(minute.id)
    setExtBusy(false)
    if (!res.ok) { setExtErr(res.error ?? t('min.ext.resetFailed')); return }
    setExternalId(null)
    setExtResetConfirm(false)
  }

  return (
    <Modal open={open} onClose={onClose} title={t('min.meta.title')} size="sm"
      footer={<div className="flex justify-end"><button onClick={save} disabled={busy} className="btn btn-primary">{t('min.meta.save')}</button></div>}>
      <div className="space-y-3">
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('min.form.date')}</span>
          <input type="date" value={date} onChange={e => setDate(e.target.value)} className="app-input" />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('min.form.folder')}</span>
          <button type="button" onClick={() => setFolderPickOpen(true)}
            className="app-input flex w-full items-center justify-between gap-2 text-left">
            <span className="truncate">{folderName}</span>
            <Folder aria-hidden className="h-4 w-4 shrink-0 text-fg-muted" />
          </button>
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('min.form.title')}</span>
          <input value={title} onChange={e => setTitle(e.target.value)} maxLength={200} className="app-input" />
        </label>
        {/* 폰(sm 미만)에서는 한 칸씩 — 두 칸이면 320px 에서 칸이 115px 라 선택값('프로젝트 없음'·회의 이름)이 잘렸다(2026-12-17 반응형 점검) */}
        <div className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
          <label className="block">
            <span className="mb-1 block font-medium">{t('min.form.project')}</span>
            <select value={projectId} onChange={e => void onProject(e.target.value)} className="app-input">
              <option value="">{t('min.form.projectNone')}</option>
              {projectOptions.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block font-medium">{t('min.form.meeting')}</span>
            <select value={meetingId} onChange={e => setMeetingId(e.target.value)} disabled={!projectId} className="app-input">
              <option value="">{t('min.form.meetingNone')}</option>
              {meetings.map(mt => <option key={mt.id} value={mt.id}>{mt.meetingDate} · {mt.title}</option>)}
            </select>
          </label>
        </div>
        {meetingsFailed && <p role="alert" className="flex items-center gap-1.5 text-xs text-fg"><AlertTriangle aria-hidden className="h-3.5 w-3.5 shrink-0 text-danger" />{t('min.meetingsLoadFailed')}</p>}
        {err && <p className="text-sm text-danger">{err}</p>}
        <div className="space-y-1.5 rounded-xl border border-border p-2.5 text-sm">
          <span className="block font-medium">{t('min.ext.title')}</span>
          <p className="truncate text-xs text-fg-muted">{externalId ?? t('min.ext.none')}</p>
          {externalId && (
            extResetConfirm ? (
              <div className="flex flex-wrap items-center justify-end gap-2 text-xs text-danger">
                {/* 문장이 한 줄을 다 쓰고 단추는 그 아래 오른쪽 — 단추 옆에 두면 320px 에서 세 글자 폭으로 아홉 줄이 됐다(2026-12-17 반응형 점검) */}
                <span className="min-w-0 basis-full">{t('min.ext.resetConfirm')}</span>
                <button type="button" onClick={() => void doResetExternalId()} disabled={extBusy}
                  className="btn text-danger">{t('min.ext.reset')}</button>
                <button type="button" onClick={() => setExtResetConfirm(false)} className="btn">{t('common.cancel')}</button>
              </div>
            ) : (
              <button type="button" onClick={() => setExtResetConfirm(true)} className="btn">
                {t('min.ext.reset')}
              </button>
            )
          )}
          {extErr && <p className="text-xs text-danger">{extErr}</p>}
        </div>
      </div>
      <FolderPickModal open={folderPickOpen} folders={folders} scopeProjectId={projectId || null}
        onClose={() => setFolderPickOpen(false)}
        onPickNoTeam={() => { setNoTeam(true); setFolderId(null); setFolderPickOpen(false) }}
        // 이미 팀 없는 회의록이면 "미분류"(담당 유지)는 "팀 없음(미분류)"와 같은 결과다 — 하나만 보인다
        hideUnfiled={isNoTeam(minute)}
        onPick={id => { setNoTeam(false); setFolderId(id); setFolderPickOpen(false) }} />
    </Modal>
  )
}
