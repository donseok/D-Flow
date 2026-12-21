'use client'
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { AlertTriangle, Folder } from 'lucide-react'
import type { MinuteFolder, TeamCode } from '@/lib/domain/types'
import {
  MINUTE_BODY_FILE_MAX, MINUTE_BODY_MAX, NO_TEAM, folderTeamRule, stampedFileName,
} from '@/lib/domain/minutes'
import { attachmentRejection, type AttachmentPolicy } from '@/lib/minutes/attachmentPolicy'
import type { DictKey } from '@/lib/i18n/dict'
import { makeStoragePath } from '@/lib/domain/storagePath'
import { pickDefaultProjectId, sortMyProjectsFirst } from '@/lib/domain/projectPick'
import {
  createMinute, fetchAttachmentPolicyForScope, fetchMinuteFoldersLite, fetchProjectMeetingsLite, recordMinuteFile,
} from '@/app/actions/minutes'
import { useLocale } from '@/components/providers/LocaleProvider'
import { useTeamCodes } from '@/components/app/TeamsProvider'
import { useToast } from '@/components/ui/Toast'
import { Modal } from '@/components/ui/Modal'
import { FolderPickModal } from './FolderPickModal'
import { useMinutesScope } from './MinutesScopeContext'

const BUCKET = 'minutes'

/** 부분 실패 후 재시도의 재개 지점 — 만든 회의록 id, 끝낸 파일 수(본문 포함), 생성 시점의 저장 경로 scope. */
type UploadProgress = { id: string; done: number; scope: { workspaceId: string; projectId: string | null } }

export function MinuteUploadModal({
  open, onClose, onSaved, todayIso, projects, defaultTeam, folders, defaultFolderId,
  myProjectIds = null, projectWorkspaces = {}, noProjectWorkspace = null,
}: {
  open: boolean
  onClose: () => void
  onSaved: () => void
  todayIso: string
  projects: { id: string; name: string }[]
  defaultTeam?: TeamCode | null
  folders: MinuteFolder[]
  defaultFolderId: string | null
  /** 내가 멤버로 등록된 프로젝트 id — 기본 선택의 근거. null = 조회 실패(소속 없음과 같은 폴백). */
  myProjectIds?: string[] | null
  /** 프로젝트 → 워크스페이스(서버의 actor.projectWorkspace) — 프로젝트 회의록의 저장 경로 scope. */
  projectWorkspaces?: Record<string, string>
  /** 프로젝트 미지정 회의록의 워크스페이스(화면의 슬러그 워크스페이스, D26). 실패면 사유를 보이고 저장을 막는다. */
  noProjectWorkspace?: { ok: true; workspaceId: string } | { ok: false; error: string } | null
}) {
  const { t } = useLocale()
  const { toast } = useToast()
  const teamCodes = useTeamCodes()
  // 화면의 범위(계획 V13) — 폴더 재조회와 프로젝트 없는 새 회의록의 워크스페이스. 없으면 서버가 null·ERR_WORKSPACE_REQUIRED 로 닫는다
  const minutesScope = useMinutesScope()
  // 팀 목록이 비어 있으면 지어낼 팀이 없다 — 팀 없음(빈 값)으로 등록한다(0052. 예전에는 저장을 막았다).
  const fallbackTeam = teamCodes[0] ?? NO_TEAM
  // 폴더 선택에서 "팀 없음(미분류)"를 골랐는가 — 폴더 없음(null)만으로는 "기본 팀 루트로 자동 편철"과 구분되지 않는다
  const [noTeam, setNoTeam] = useState(false)
  const [date, setDate] = useState(todayIso)
  // 올리는 사람의 프로젝트 소속에서 기본값을 유도한다(pickDefaultProjectId). 고르지 않고 올린
  // 회의록은 위키·이슈·대시보드 어디에도 잡히지 않는다.
  const defaultProjectId = pickDefaultProjectId(projects, myProjectIds) ?? ''
  // 탐색기에서 보던 폴더를 초기 선택으로 — 폴더가 곧 편철 대상이므로 팀은 여기서 파생된다.
  // 단, 그 폴더가 자동 선택된 프로젝트(defaultProjectId) 밖이면 쓰지 않는다 — 탐색기는
  // 프로젝트 그룹별 트리라 "보던 폴더"와 "자동 선택된 프로젝트"가 다를 수 있다(0076).
  // 어긋난 채로 보여주면 서버도 거부할 조합이 필드에 그대로 남는다.
  const [folderId, setFolderId] = useState<string | null>(() => {
    if (defaultFolderId === null) return null
    const f = folders.find(x => x.id === defaultFolderId)
    return f && (f.projectId ?? null) === (defaultProjectId || null) ? defaultFolderId : null
  })
  const [folderPickOpen, setFolderPickOpen] = useState(false)
  // 폴더 목록은 prop(탐색기 상태)으로 즉시 그리되 열림 시점에 재조회로 대체 — 하위 폴더가
  // 삭제 가능해지면서 타 세션의 삭제·개명을 모르는 stale 목록이면 죽은 폴더로의 업로드가
  // 새로고침 전까지 반복 실패한다(수정 모달의 열림 시 재조회와 동일 패턴, 리뷰 반영)
  const [liveFolders, setLiveFolders] = useState<MinuteFolder[]>(folders)
  const [title, setTitle] = useState('')
  const [bodyFile, setBodyFile] = useState<File | null>(null)
  const [bodyText, setBodyText] = useState('')
  const [attachments, setAttachments] = useState<File[]>([])
  const [projectId, setProjectId] = useState(defaultProjectId)
  // 여럿일 때 고르는 비용을 줄인다 — 내가 속한 프로젝트가 먼저 나온다
  const projectOptions = useMemo(
    () => sortMyProjectsFirst(projects, myProjectIds), [projects, myProjectIds],
  )
  const [meetingId, setMeetingId] = useState('')
  const [meetings, setMeetings] = useState<{ id: string; title: string; meetingDate: string }[]>([])
  // 회의 목록 조회 실패 — 빈 드롭다운이 '연결할 회의 없음'으로 읽히지 않게 사유를 띄운다.
  const [meetingsFailed, setMeetingsFailed] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let alive = true
    void fetchMinuteFoldersLite(minutesScope?.workspaceId).then(fs => {
      // null = 조회 실패. 빈 배열('고를 폴더가 없다')과 구분해 로깅하고 prop 목록을 유지한다.
      if (!alive) return
      if (fs === null) { console.error('[MinuteUploadModal] 폴더 재조회 실패(프리페치 목록 사용)'); return }
      // 재조회는 모든 소속 워크스페이스의 폴더를 준다 — 이 화면의 워크스페이스 것만 고르게 한다(D26 — 다른 워크스페이스 폴더는
      // 저장 때 MINUTE_FOLDER_WORKSPACE_MISMATCH 로 거절된다, U2a-3 리뷰 V5). 범위가 없는 호출부(메타 모달 등)는 행 기준 그대로
      const ws = minutesScope?.workspaceId
      const inScope = ws ? fs.filter(f => f.workspaceId === ws) : fs
      if (inScope.length === 0) return
      setLiveFolders(inScope)
    }).catch(err => console.error('[MinuteUploadModal] 폴더 재조회 실패(프리페치 목록 사용):', err))
    return () => { alive = false }
  }, [minutesScope?.workspaceId])

  // 프로젝트가 기본 선택된 채로 열리면 회의 셀렉트는 활성인데 목록이 비어 있다 — 사용자는
  // '연결할 회의가 없다'고 오인한다. 기본값일 때만 도는 1회 조회(사용자 변경은 onProject 담당).
  useEffect(() => {
    if (!defaultProjectId) return
    let alive = true
    void fetchProjectMeetingsLite(defaultProjectId)
      .then(res => {
        if (!alive) return
        setMeetings(res.ok ? res.meetings : []); setMeetingsFailed(!res.ok)
      })
      .catch(err => {
        console.error('[MinuteUploadModal] 회의 목록 조회 실패:', err)
        if (alive) setMeetingsFailed(true)
      })
    return () => { alive = false }
  }, [defaultProjectId])

  // "팀 없음"을 골랐으면 빈 값. 선택 폴더가 팀 루트 아래면 그 팀, 지정 루트 아래면(폴더가 팀을 정하지 않는다) 내 팀이 이 범위의 팀일 때만
  // 그 팀이고 아니면 팀 없음, 폴더 없음(미분류)·판정 불가면 지금처럼 defaultTeam → 활성 팀 1순위(팀이 하나도 없으면 팀 없음)
  const team: TeamCode = useMemo(() => {
    if (noTeam) return NO_TEAM
    const rule = folderId ? folderTeamRule(liveFolders, folderId) : null
    if (rule?.kind === 'team') return rule.team
    if (rule?.kind === 'free') return defaultTeam && teamCodes.includes(defaultTeam) ? defaultTeam : NO_TEAM
    return defaultTeam ?? fallbackTeam
  }, [noTeam, liveFolders, folderId, defaultTeam, fallbackTeam, teamCodes])
  const folderName = (folderId && liveFolders.find(f => f.id === folderId)?.name)
    || t(team === NO_TEAM ? 'min.fold.noTeam' : 'min.fold.unfiled')
  const [err, setErr] = useState<string | null>(null)
  // 부분 실패 후 재시도 시 회의록 재생성·파일 중복 기록 방지 (모달은 열 때마다 리마운트되므로 세션 단위).
  // scope 는 생성 시점의 저장 경로 scope — 재시도 사이에 프로젝트 셀렉트를 바꿔도 첨부 경로가 회의록 행과 어긋나지 않게 고정한다.
  const progressRef = useRef<UploadProgress | null>(null)
  // 저장 경로의 워크스페이스 — 프로젝트면 그 프로젝트의 것, 미지정이면 유일 소속. 못 정하면 저장을 막고 사유를 보인다.
  const targetWs: { ok: true; workspaceId: string } | { ok: false; error: string } = projectId
    ? (projectWorkspaces[projectId]
      ? { ok: true, workspaceId: projectWorkspaces[projectId] }
      : { ok: false, error: t('min.err.noWorkspace') })
    : (noProjectWorkspace ?? { ok: false, error: t('min.err.noWorkspace') })

  // 첨부 정책(D24) — 저장할 범위(워크스페이스 + 선택 프로젝트)의 유효 정책. 상세 패널과 같은 사전 확인을 하고, 최종 판정은 DB 가드다.
  // 못 읽으면 첨부만 막는다(기본값으로 열지 않는다) — 본문만 있는 회의록 저장은 막지 않는다.
  type PolicyState = { kind: 'loading' } | { kind: 'ok'; policy: AttachmentPolicy } | { kind: 'failed'; error: string }
  const [attPolicy, setAttPolicy] = useState<PolicyState>({ kind: 'loading' })
  const policyWs = targetWs.ok ? targetWs.workspaceId : null
  useEffect(() => {
    if (!policyWs) return
    let alive = true
    setAttPolicy({ kind: 'loading' })
    fetchAttachmentPolicyForScope({ workspaceId: policyWs, projectId: projectId || null })
      .then(res => { if (alive) setAttPolicy(res.ok ? { kind: 'ok', policy: res.policy } : { kind: 'failed', error: res.error }) })
      .catch(e => {
        console.error('[MinuteUploadModal] 첨부 정책 조회 실패:', e)
        if (alive) setAttPolicy({ kind: 'failed', error: '' })
      })
    return () => { alive = false }
  }, [policyWs, projectId])

  /** 첨부 목록 전체를 정책에 대 본다 — 새 회의록이라 확정 첨부는 0개. 첫 위반 사유를 문구로. 정책이 아직 없으면 null(저장 때 다시 본다). */
  function attachmentProblem(list: File[]): string | null {
    if (list.length === 0) return null
    if (attPolicy.kind === 'failed') return attPolicy.error || t('min.att.policyFailed')
    if (attPolicy.kind === 'loading') return null
    const usage = { count: 0, bytes: 0 }
    for (const f of list) {
      const r = attachmentRejection(attPolicy.policy, { fileName: f.name, size: f.size }, usage)
      if (r) return `${f.name}: ${t(`min.att.reject.${r}` as DictKey)}`
      usage.count++; usage.bytes += f.size
    }
    return null
  }

  /** 파일 일괄 선택(단일 입력 UX) — 본문이 비어 있으면 첫 .md가 본문, 나머지는 전부 첨부로 자동 분류.
   *  검증을 모두 통과한 뒤에만 상태를 반영해 부분 적용을 막는다. */
  async function onFiles(e: ChangeEvent<HTMLInputElement>) {
    const files = [...(e.target.files ?? [])]
    e.target.value = ''
    if (files.length === 0) return
    setErr(null)
    const isMd = (f: File) => /\.(md|markdown)$/i.test(f.name)
    const bodyCand = !bodyFile ? files.find(isMd) ?? null : null
    const rest = files.filter(f => f !== bodyCand)
    if (bodyCand && bodyCand.size > MINUTE_BODY_FILE_MAX) { setErr(t('min.err.bodyFileMax')); return }
    const problem = attachmentProblem([...attachments, ...rest])
    if (problem) { setErr(problem); return }
    if (bodyCand) {
      const text = await bodyCand.text()
      if (text.length > MINUTE_BODY_MAX) { setErr(t('min.err.bodyMax')); return }
      setBodyFile(bodyCand); setBodyText(text)
      if (!title.trim()) setTitle(bodyCand.name.replace(/\.(md|markdown)$/i, ''))
    }
    if (rest.length) setAttachments(prev => [...prev, ...rest])
  }

  async function onProject(pid: string) {
    setProjectId(pid); setMeetingId(''); setMeetings([]); setMeetingsFailed(false)
    // 고른 폴더가 새 프로젝트 스코프 밖이면 해제한다(미분류로) — 교차 프로젝트 폴더는 서버도
    // 거부한다. liveFolders 가 아직 비어 있으면(재조회 경합) 판정 불가이므로 손대지 않는다.
    if (folderId !== null && liveFolders.length > 0) {
      const f = liveFolders.find(x => x.id === folderId)
      if (!f || (f.projectId ?? null) !== (pid || null)) setFolderId(null)
    }
    if (!pid) return
    try {
      const res = await fetchProjectMeetingsLite(pid)
      setMeetings(res.ok ? res.meetings : []); setMeetingsFailed(!res.ok)
    } catch (e) {
      console.error('[MinuteUploadModal] 회의 목록 조회 실패:', e)
      setMeetingsFailed(true)
    }
  }

  /** 원본 .md 를 올리고 회의록을 만든다 — 실패는 사유를 보이고 null. */
  async function createWithBody(body: File): Promise<UploadProgress | null> {
    if (!targetWs.ok) { setErr(targetWs.error); return null }
    // 원본 .md를 먼저 Storage에 올리고, 그 경로와 client-generated UUID를 본체 생성과 함께
    // 전달한다. v1은 처음부터 파일 메타를 가진 불변 행으로 INSERT되며 사후 UPDATE하지 않는다.
    // 경로 scope = 확정할 워크스페이스·프로젝트 — 서버(createMinute·RPC)가 같은 값으로 대조한다.
    const candidateId = crypto.randomUUID()
    const scope = { workspaceId: targetWs.workspaceId, projectId: projectId || null }
    const bodyPath = makeStoragePath({
      ...scope, entity: 'minutes', entityId: candidateId, fileName: stampedFileName(body.name, Date.now()),
    })
    const { createBrowserClient } = await import('@/lib/supabase/client')
    const sb = createBrowserClient()
    const bodyUpload = await sb.storage.from(BUCKET).upload(bodyPath, body, { upsert: false })
    if (bodyUpload.error) { setErr(`${t('min.err.upload')}: ${bodyUpload.error.message}`); return null }
    // 편철 폴더 = 사용자가 고른 폴더 그대로. 미분류(null)면 서버가 팀 루트로 자동 편철
    const res = await createMinute({
      minuteDate: date, teamCode: team, title: title.trim() || body.name,
      bodyMd: bodyText, meetingId: meetingId || null, projectId: projectId || null,
      meetingOccurrenceDate: meetingId ? date : null,
    }, folderId, {
      minuteId: candidateId,
      file: {
        fileName: body.name,
        filePath: bodyPath,
        size: body.size,
        mime: body.type || 'text/markdown',
      },
    }, minutesScope?.workspaceId)
    if (!res.ok || !res.id) {
      await sb.storage.from(BUCKET).remove([bodyPath])
      setErr(res.error ?? t('min.err.upload'))
      return null
    }
    // body는 createMinute가 메타와 v1까지 함께 기록했으므로 첨부 루프에서는 건너뛴다.
    const progress = { id: res.id, done: 1, scope }
    progressRef.current = progress
    // 보정 대상이었는데 건너뛰었으면(업로드는 됐다) 경고 — 원문 시각 그대로라는 사실을 알린다(A-4 리뷰 N4)
    if (res.timeFixWarning) {
      toast({
        title: t('min.timeFix.skippedTitle'),
        description: t(res.timeFixWarning === 'invalid_time' ? 'min.timeFix.skippedInvalidTime' : 'min.timeFix.skippedCalendar'),
        variant: 'info',
      })
    }
    if (res.timeFix) {
      toast({
        title: t('min.timeFix.title'),
        description: `${t('min.timeFix.desc')}: ${res.timeFix.from} → ${res.timeFix.to} (${res.timeFix.tz})`,
        variant: 'info',
      })
    }
    return progress
  }

  async function save() {
    if (!bodyFile) { setErr(t('min.err.bodyRequired')); return }
    // 새로 만들 때만 경로 워크스페이스가 필요하다 — 재시도는 생성 시점 scope 를 쓴다.
    if (!progressRef.current && !targetWs.ok) { setErr(targetWs.error); return }
    // 회의록을 만들기 전에 첨부를 정책에 대 본다 — 프로젝트를 바꿨으면 범위 정책도 바뀌었다. 아직 못 읽었으면 기다리게 한다.
    if (!progressRef.current && attachments.length > 0) {
      if (attPolicy.kind === 'loading') { setErr(t('min.att.policyLoading')); return }
      const problem = attachmentProblem(attachments)
      if (problem) { setErr(problem); return }
    }
    setBusy(true); setErr(null)
    try {
      const progress = progressRef.current ?? await createWithBody(bodyFile)
      if (!progress) return   // createWithBody 가 사유를 이미 보였다
      const { id: minuteId, scope } = progress
      const { createBrowserClient } = await import('@/lib/supabase/client')
      const sb = createBrowserClient()
      const files: { role: 'body' | 'attachment'; f: File }[] = [
        { role: 'body', f: bodyFile },
        ...attachments.map(f => ({ role: 'attachment' as const, f })),
      ]
      // 파일 업로드 실패 시에도 회의록은 유지한다(body_md 가 원천 — 스펙 §7).
      // body 파일 실패면 뷰어가 '재업로드 유도' 상태를 안내하고, replaceMinuteBody 로 복구 가능.
      for (let i = progress.done; i < files.length; i++) {
        const { role, f } = files[i]
        // 본문은 minutes, 첨부는 minute-files — recordMinuteFile 이 role 로 같은 entity 를 요구한다.
        const path = makeStoragePath({
          ...scope, entity: role === 'body' ? 'minutes' : 'minute-files', entityId: minuteId,
          fileName: stampedFileName(f.name, Date.now()),
        })
        const up = await sb.storage.from(BUCKET).upload(path, f, { upsert: false })
        if (up.error) { setErr(`${t('min.err.upload')}: ${up.error.message}`); return }
        const rec = await recordMinuteFile(minuteId, {
          role, fileName: f.name, filePath: path,
          size: f.size, mime: f.type || 'application/octet-stream',
        })
        if (!rec.ok) {
          // 메타 기록 실패 → 방금 올린 객체 정리(보상). 회의록은 유지.
          await sb.storage.from(BUCKET).remove([path])
          setErr(rec.error ?? t('min.err.record')); return
        }
        progressRef.current = { id: minuteId, done: i + 1, scope }
      }
      onSaved()
    } catch (e) {
      // makeStoragePath 의 입력 거부(워크스페이스·회의록 id 가 uuid 가 아님 등)·네트워크 reject 가 표시 없이 새지 않게 한다.
      console.error('[MinuteUploadModal] 저장 실패:', e)
      setErr(`${t('min.err.upload')}: ${e instanceof Error ? e.message : String(e)}`)
    } finally { setBusy(false) }
  }

  return (
    <Modal open={open} onClose={onClose} title={t('min.upload')} size="md"
      footer={
        <div className="flex justify-end gap-2">
          <button onClick={save} disabled={busy || !bodyFile || !targetWs.ok} className="btn btn-primary">
            {busy ? t('min.form.saving') : t('min.form.save')}
          </button>
        </div>
      }>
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
          {folderId === null && team === NO_TEAM && (
            <span data-no-team-hint className="mt-1 block text-xs text-fg-muted">{t('min.fold.noTeamHint')}</span>
          )}
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('min.form.files')}</span>
          <input type="file" multiple onChange={e => void onFiles(e)} className="app-input pt-1.5" />
          <span className="mt-1 block text-xs text-fg-muted">{t('min.form.filesHint')}</span>
          {(bodyFile || attachments.length > 0) && (
            <ul className="mt-1.5 space-y-0.5 text-xs text-fg-muted">
              {bodyFile && (
                <li className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="shrink-0 rounded bg-progress-weak px-1 text-meta font-semibold text-action">{t('min.form.roleBody')}</span>
                    <span className="truncate">{bodyFile.name} · {t('min.form.charCount').replace('{n}', bodyText.length.toLocaleString())}</span>
                  </span>
                  {/* 빼기 단추 — 누르는 자리 24px(글자 ✕ 만으로는 12×16px 였다, 2026-12-17 반응형 점검), 낭독기에는 파일 이름과 함께 */}
                  <button type="button" aria-label={t('min.form.removeFile').replace('{name}', bodyFile.name)}
                    className="-my-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-danger hover:bg-surface-subtle"
                    onClick={() => { setBodyFile(null); setBodyText('') }}>✕</button>
                </li>
              )}
              {attachments.map((f, i) => (
                <li key={`${f.name}-${i}`} className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="shrink-0 rounded bg-surface-subtle px-1 text-meta font-semibold text-fg-secondary">{t('min.form.roleAttach')}</span>
                    <span className="truncate">{f.name}</span>
                  </span>
                  <button type="button" aria-label={t('min.form.removeFile').replace('{name}', f.name)}
                    className="-my-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-danger hover:bg-surface-subtle"
                    onClick={() => setAttachments(prev => prev.filter((_, j) => j !== i))}>✕</button>
                </li>
              ))}
            </ul>
          )}
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('min.form.title')}</span>
          <input value={title} onChange={e => setTitle(e.target.value)} maxLength={200} className="app-input" />
        </label>
        {/* 폰(sm 미만)에서는 한 칸씩 — 두 칸이면 320px 에서 칸이 115px 라 선택값이 잘렸다(2026-12-17 반응형 점검) */}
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
        {!targetWs.ok && <p role="alert" className="text-sm text-danger">{targetWs.error}</p>}
        {err && <p className="text-sm text-danger">{err}</p>}
      </div>
      <FolderPickModal open={folderPickOpen} folders={liveFolders} scopeProjectId={projectId || null}
        onClose={() => setFolderPickOpen(false)}
        onPickNoTeam={() => { setNoTeam(true); setFolderId(null); setFolderPickOpen(false) }}
        // 팀이 하나도 없으면 "미분류"는 곧 "팀 없음(미분류)"다 — 같은 뜻의 항목을 둘 보이지 않는다
        hideUnfiled={teamCodes.length === 0}
        onPick={id => { setNoTeam(false); setFolderId(id); setFolderPickOpen(false) }} />
    </Modal>
  )
}
