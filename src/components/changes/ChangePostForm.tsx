'use client'
// 변화관리 등록·수정 폼 — 목록 자리에 펼친다. 제목·내용만 필수, 첨부는 선택.
//
// 저장 순서: 화면 검증 → (새 파일이 있으면) 업로드 준비 → 업로드 → 모두 올라가면 등록/수정 한 번. 파일 하나라도 못 올리면 글은 저장하지 않고
// 실패한 파일 이름과 「실패한 파일만 다시 올리기」를 보인다. 실패해도 입력·고른 파일은 그대로 둔다.
// - 요청 키(requestId)는 폼이 열릴 때 한 번 만들고 같은 폼의 재시도에 그대로 쓴다 — 응답을 못 받은 재시도는 RPC 가 replayed 로 돌려준다.
// - 새 글의 id 도 저장 전에 prepareChangeUpload 로 받아(첨부가 없어도) 재시도에 그대로 쓴다 — 두 번 누름이 다른 글 id 로 가서 REQUEST_REUSED 가 되지 않게.
// - 다시 올릴 때는 실패한 파일만 다시 준비한다 — 수정은 그 글 id 로, 새 글은 앞서 받은 새 글 id 로(isNew — 서버가 그 id 의 글이 아직 없을 때만 받는다).
//   실패로 남은 객체는 연결 행이 없어 아무도 읽지 못하고 정리 잡이 지운다.
//
// 메일 알림(회의 안내와 같은 틀): 「메일로 알림」 체크(등록=켜짐, 수정=꺼짐) 아래에서 구성원(명단)과 추가 수신 이메일을 고른다. 수신자는 저장하지 않는다.
// 글이 저장된 뒤에만 notifyChangePostSaved 를 부른다 — 메일이 실패해도 글은 남는다. 전원 성공은 토스트 + 닫기, 일부 제외·실패는 폼을 잠근 채
// 결과 패널을 띄우고 「닫기」로 목록에 돌아간다(그때 onSaved). 추가 이메일의 형식·개수는 저장 전에 거른다(저장 뒤에 알면 고쳐 보낼 길이 수정 화면뿐이다).
import { useEffect, useId, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, File as FileIcon, Paperclip } from 'lucide-react'
import { useLocale } from '@/components/providers/LocaleProvider'
import { useToast } from '@/components/ui/Toast'
import { ProjectMemberMultiPicker } from '@/components/members/MemberPicker'
import type { ProjectMember } from '@/lib/domain/types'
import { notifyChangePostSaved } from '@/app/actions/changeNotify'
import { isValidEmail, MAX_EXTRA_EMAILS, parseExtraEmails } from '@/lib/mail/recipients'
import { CHANGE_NOTIFY_COPY, describeNotifyResult, type NotifyOutcome } from '@/lib/mail/outcome'
import type { DictKey } from '@/lib/i18n/dict'
import { fill } from '@/lib/i18n/translate'
import { formatBytes } from '@/lib/minutes/attachmentQueue'
import {
  createChangePost, prepareChangeUpload, updateChangePost, type ChangeSaveResult, type NewChangeFile,
} from '@/app/actions/changes'
import { uploadChangeFiles } from '@/lib/changes/uploadChangeFiles'
import {
  CHANGE_BODY_MAX, CHANGE_FILE_MAX_BYTES, CHANGE_FILE_MAX_COUNT, CHANGE_TITLE_MAX, checkNewFiles, validateChangeInput,
  type ChangeFileView, type ChangeInputError, type ChangePostView,
} from '@/lib/domain/changePosts'
import {
  CHANGE_FILE_ICON, CHANGE_FILE_ITEM, CHANGE_FILE_REMOVE, CHANGE_FILE_TEXT, ChangeAttachments, type ChangePreviewUrls,
} from './ChangeAttachments'

const INPUT_ERROR_KEY: Readonly<Record<ChangeInputError, DictKey>> = {
  titleRequired: 'changes.err.titleRequired', titleTooLong: 'changes.err.titleTooLong', titleNewline: 'changes.err.titleNewline',
  titleInvalid: 'changes.err.titleInvalid', bodyRequired: 'changes.err.bodyRequired', bodyTooLong: 'changes.err.bodyTooLong',
  bodyInvalid: 'changes.err.bodyInvalid',
}
const LABEL = 'mb-1.5 block text-sm font-semibold text-fg-secondary'

interface Picked { key: string; file: File }
/** 저장 성공의 상태 — created·replayed(등록), updated·unchanged·replayed(수정) */
export type ChangeSavedStatus = Extract<ChangeSaveResult, { ok: true }>['status']

export function ChangePostForm({ projectId, post, previews, members = [], rosterFailed = false, onCancel, onSaved, onConflict }: {
  projectId: string
  post: ChangePostView | null
  /** 메일 받을 사람을 고르는 프로젝트 명단(화면이 읽은 것). 비면 추가 수신 이메일로만 보낼 수 있다 */
  members?: ProjectMember[]
  /** 명단을 못 읽었다 — 빈 선택 목록이 '0명'으로 읽히지 않게 사유를 띄운다 */
  rosterFailed?: boolean
  /** 기존 첨부의 미리보기 URL(화면이 받아 둔 것). 없으면 기존 이미지는 내려받기 단추로 그린다 */
  previews?: ChangePreviewUrls
  onCancel(): void
  onSaved(r: { status: ChangeSavedStatus; post: ChangePostView | null }): void
  /** 수정이 버전 충돌로 거부됐다 — 화면은 폼을 닫을 때 목록을 다시 읽는다 */
  onConflict?(): void
}) {
  const { t } = useLocale()
  const { toast } = useToast()
  const ids = useId()
  const [title, setTitle] = useState(post?.title ?? '')
  const [body, setBody] = useState(post?.body ?? '')
  const [kept, setKept] = useState<ChangeFileView[]>(post?.files ?? [])
  const [picked, setPicked] = useState<Picked[]>([])
  const [errors, setErrors] = useState<string[]>([])
  const [failedKeys, setFailedKeys] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const [requestId] = useState(() => crypto.randomUUID())
  /** 새 글의 id — prepareChangeUpload 가 준 값. 수정이면 그 글 id */
  const postIdRef = useRef<string | null>(post?.id ?? null)
  /** 이미 올린 새 파일(고른 칸의 key → 등록에 실을 값) */
  const uploadedRef = useRef(new Map<string, NewChangeFile>())
  const keySeq = useRef(0)
  const titleRef = useRef<HTMLInputElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  // 메일 알림 — 등록은 켜짐, 수정은 꺼짐(수정의 대부분은 오타 고치기다 — 켜 두면 수정마다 메일이 나가 아무도 읽지 않게 된다)
  const [notify, setNotify] = useState(post === null)
  const [memberIds, setMemberIds] = useState<string[]>([])
  const [extraEmails, setExtraEmails] = useState('')
  const [sending, setSending] = useState(false)
  /** 저장은 끝났고 메일 결과를 읽게 붙잡아 둔 상태 — 폼을 잠그고 「닫기」만 남긴다 */
  const [outcome, setOutcome] = useState<NotifyOutcome | null>(null)
  const savedRef = useRef<{ status: ChangeSavedStatus; post: ChangePostView | null } | null>(null)
  const mountedRef = useRef(true)

  useEffect(() => { titleRef.current?.focus() }, [])
  // 결과 패널로 잠기면 누르던 저장 단추가 「닫기」로 바뀐다 — 초점이 본문으로 빠지지 않게 「닫기」로 옮긴다
  const closeRef = useRef<HTMLButtonElement>(null)
  useEffect(() => { if (outcome) closeRef.current?.focus() }, [outcome])
  useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false } }, [])

  const extraList = parseExtraEmails(extraEmails)
  const locked = outcome !== null

  // 받는 사람이 없으면 글만 저장한다(회의 안내에서 참석자가 없으면 체크가 잠기는 것과 같은 결과) — 그 사실은 고르는 칸 아래에 미리 보인다
  const hasRecipients = memberIds.length > 0 || extraList.length > 0
  const willNotify = notify && hasRecipients

  /** 저장 전 메일 입력 검사 — 추가 이메일이 잘못됐으면 저장하지 않고 알린다. 발송이 실제로 일어날 때만 본다. 통과하면 null */
  function notifyInputError(): string | null {
    if (!willNotify) return null
    if (extraList.length > MAX_EXTRA_EMAILS) return fill(t('changes.notify.extraEmailsMax'), { max: MAX_EXTRA_EMAILS })
    const bad = extraList.filter(e => !isValidEmail(e))
    return bad.length > 0 ? `${t('changes.notify.extraEmailsInvalid')} — ${bad.join(', ')}` : null
  }

  /** 저장 커밋 뒤의 발송 — 어떤 실패도 저장을 되돌리지 않는다. 전원 성공은 토스트 + onSaved, 그 밖은 결과 패널 */
  async function sendNotice(postId: string, saved: { status: ChangeSavedStatus; post: ChangePostView | null }) {
    let next: NotifyOutcome
    try {
      next = describeNotifyResult(
        await notifyChangePostSaved(postId, post === null ? 'created' : 'updated', memberIds, extraList), t, CHANGE_NOTIFY_COPY)
    } catch (e) {
      console.error('[changes] 메일 발송 결과를 받지 못했습니다:', e)
      next = { kind: 'panel', tone: 'error', message: t('changes.notify.unknown') }
    }
    if (next.kind === 'toast') {
      toast({ title: t('changes.notify.toastTitle'), description: next.message, variant: 'success' })
      if (mountedRef.current) onSaved(saved)
      return
    }
    // 폼이 이미 사라졌으면(다른 화면으로 이동) 패널을 그릴 자리가 없다 — 나쁜 소식을 토스트로 올린다
    if (!mountedRef.current) { toast({ title: next.message, variant: 'error' }); return }
    savedRef.current = saved
    setOutcome(next)
  }

  function onPick(list: FileList | null) {
    const chosen = Array.from(list ?? [])
    if (fileRef.current) fileRef.current.value = ''
    if (chosen.length === 0) return
    const errs: string[] = []
    const add: Picked[] = []
    let count = kept.length + picked.length
    for (const file of chosen) {
      if (count >= CHANGE_FILE_MAX_COUNT) { errs.push(t('changes.err.tooMany')); break }
      if (!(file.size <= CHANGE_FILE_MAX_BYTES)) { errs.push(fill(t('changes.err.tooLarge'), { name: file.name })); continue }
      add.push({ key: `f${++keySeq.current}`, file })
      count++
    }
    setPicked(prev => [...prev, ...add])
    setErrors(errs)
    setFailedKeys([])
  }

  function removePicked(key: string) {
    if (busyRef.current) return
    uploadedRef.current.delete(key)
    setPicked(prev => prev.filter(p => p.key !== key))
    setFailedKeys(prev => prev.filter(k => k !== key))
  }

  function removeKept(id: string) {
    if (busyRef.current) return
    setKept(prev => prev.filter(f => f.id !== id))
  }

  /** 준비받은 자리로 올리고, 올린 것은 기억한다. 하나라도 실패하면 false(실패 파일 이름을 보인다) */
  async function upload(slots: { fileId: string; objectKey: string; token: string }[], files: Picked[]): Promise<boolean> {
    const outcomes = await uploadChangeFiles(slots.map(s => ({ objectKey: s.objectKey, token: s.token })), files.map(p => p.file))
    const okIndex = new Set(outcomes.filter(o => o.ok).map(o => o.fileIndex))
    const failed: Picked[] = []
    files.forEach((p, i) => {
      const slot = slots[i]
      if (okIndex.has(i) && slot) uploadedRef.current.set(p.key, { fileId: slot.fileId, objectKey: slot.objectKey, name: p.file.name, mime: p.file.type })
      else failed.push(p)
    })
    if (failed.length === 0) return true
    for (const o of outcomes) if (!o.ok) console.error('[changes] 첨부를 올리지 못했습니다:', files[o.fileIndex]?.file.name, o.error)
    setFailedKeys(failed.map(p => p.key))
    setErrors(failed.map(p => fill(t('changes.err.uploadFailed'), { name: p.file.name })))
    return false
  }

  async function submit() {
    if (busyRef.current || locked) return
    const v = validateChangeInput({ title, body })
    if (!v.ok) {
      setErrors([t(INPUT_ERROR_KEY[v.error])])
      setFailedKeys([])
      return
    }
    const check = checkNewFiles(kept.length, picked.map(p => ({ name: p.file.name, size: p.file.size })))
    if (!check.ok) {
      setErrors([check.error === 'tooMany' ? t('changes.err.tooMany') : fill(t('changes.err.tooLarge'), { name: check.name })])
      return
    }
    const mailErr = notifyInputError()
    if (mailErr) {
      setErrors([mailErr])
      setFailedKeys([])
      return
    }
    busyRef.current = true
    setBusy(true)
    setErrors([])
    setFailedKeys([])
    try {
      const files = picked
      let pending = files.filter(p => !uploadedRef.current.has(p.key))
      const meta = (list: Picked[]) => list.map(p => ({ name: p.file.name, size: p.file.size }))
      if (post === null && postIdRef.current === null) {
        // 새 글 — 저장 전에 글 id 를 받는다(첨부가 없어도). 이 폼의 재시도는 이 id 를 그대로 쓴다
        uploadedRef.current.clear()
        pending = files
        const prep = await prepareChangeUpload(projectId, { postId: null, existingCount: 0, files: meta(pending) })
        if (!prep.ok) { setErrors([prep.error]); return }
        postIdRef.current = prep.postId
        if (pending.length > 0 && !(await upload(prep.uploads, pending))) return
      } else if (post === null && pending.length > 0) {
        // 새 글의 다시 올리기 — 앞서 받은 새 글 id 로 남은 파일만
        const prep = await prepareChangeUpload(projectId, {
          postId: postIdRef.current, isNew: true, existingCount: uploadedRef.current.size, files: meta(pending),
        })
        if (!prep.ok) { setErrors([prep.error]); return }
        if (!(await upload(prep.uploads, pending))) return
      } else if (post !== null && pending.length > 0) {
        const prep = await prepareChangeUpload(projectId, {
          postId: post.id, existingCount: kept.length + uploadedRef.current.size,
          files: meta(pending),
        })
        if (!prep.ok) { setErrors([prep.error]); return }
        if (!(await upload(prep.uploads, pending))) return
      }

      const newFiles = files.map(p => uploadedRef.current.get(p.key)).filter((f): f is NewChangeFile => !!f)
      const res = post === null
        ? await createChangePost(projectId, { requestId, postId: postIdRef.current, title: v.title, body: v.body, newFiles })
        : await updateChangePost(projectId, post.id, {
          expectedVersion: post.version, title: v.title, body: v.body, keepFileIds: kept.map(f => f.id), newFiles,
        })
      if (!res.ok) {
        // 올린 파일을 서버가 확인하지 못했다 — 다음 제출에서 다시 올린다
        if (res.code === 'fileMissing') uploadedRef.current.clear()
        if (res.code === 'conflict') onConflict?.()
        setErrors([res.code === 'conflict' ? t('changes.err.conflict') : res.error])
        return
      }
      const saved = { status: res.status, post: res.post }
      // 여기부터 글은 이미 저장됐다. 메일은 그 뒤의 일 — 실패해도 저장을 되돌리지 않는다
      const savedId = res.post?.id ?? post?.id ?? postIdRef.current
      if (willNotify && savedId) {
        setSending(true)
        await sendNotice(savedId, saved)
        return
      }
      onSaved(saved)
    } catch (e) {
      console.error('[changes] 저장하지 못했습니다:', e)
      setErrors([t('changes.err.saveFailed')])
    } finally {
      busyRef.current = false
      if (mountedRef.current) { setBusy(false); setSending(false) }
    }
  }

  const keptPreviews: ChangePreviewUrls = previews ?? Object.fromEntries(kept.map(f => [f.id, null]))
  const limitsId = `${ids}-limits`
  return (
    <form noValidate className="max-w-[800px] space-y-4 py-5" onSubmit={e => { e.preventDefault(); void submit() }}>
      {/* 결과 패널이 떠 있는 동안 글은 이미 저장됐다 — 입력을 잠가 다시 저장(중복 등록)하지 못하게 한다 */}
      <fieldset disabled={locked} className="min-w-0 space-y-4 border-0 p-0 disabled:opacity-60">
      <div>
        <label className={LABEL} htmlFor={`${ids}-title`}>{t('changes.field.title')}</label>
        <input ref={titleRef} id={`${ids}-title`} className="app-input" value={title} maxLength={CHANGE_TITLE_MAX}
          placeholder={t('changes.field.titlePlaceholder')} onChange={e => setTitle(e.target.value)} />
      </div>
      <div>
        <label className={LABEL} htmlFor={`${ids}-body`}>{t('changes.field.body')}</label>
        <textarea id={`${ids}-body`} className="app-textarea" rows={6} value={body} maxLength={CHANGE_BODY_MAX}
          placeholder={t('changes.field.bodyPlaceholder')} onChange={e => setBody(e.target.value)} />
      </div>
      <input ref={fileRef} type="file" multiple hidden tabIndex={-1} onChange={e => onPick(e.target.files)} data-change-file-input />
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn btn-ghost btn-sm" aria-describedby={limitsId} disabled={busy}
          onClick={() => fileRef.current?.click()}>
          <Paperclip size={16} strokeWidth={1.75} aria-hidden className="shrink-0" />{t('changes.attach')}
        </button>
        <small id={limitsId} className="text-meta text-fg-muted">{t('changes.limits')}</small>
      </div>
      {(kept.length > 0 || picked.length > 0) && (
        <div>
          <ChangeAttachments projectId={projectId} files={kept} previews={keptPreviews}
            editable={{ onRemove: removeKept, disabled: busy }} />
          {picked.length > 0 && (
            <div className="mt-2.5 flex flex-wrap gap-2">
              {picked.map(p => (
                <div key={p.key} className={CHANGE_FILE_ITEM} data-picked-file>
                  <span className={`${CHANGE_FILE_TEXT} px-3 py-2 text-fg-secondary`}>
                    <FileIcon {...CHANGE_FILE_ICON} className="shrink-0 text-fg-muted" />
                    <span className="min-w-0">{p.file.name}</span>
                    <small className="shrink-0 text-meta text-fg-muted">{formatBytes(p.file.size)}</small>
                  </span>
                  <button type="button" onClick={() => removePicked(p.key)} disabled={busy}
                    aria-label={fill(t('changes.removeAria'), { name: p.file.name })} className={CHANGE_FILE_REMOVE}>
                    {t('changes.remove')}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      {/* 메일 알림 — 수신자는 이 메일에만 쓰이고 글에 저장되지 않는다. 체크를 끄면 고르는 칸을 접는다 */}
      <div className="space-y-3" data-change-notify>
        <label className="flex min-h-6 w-fit items-center gap-2">
          <input type="checkbox" checked={notify} disabled={busy} onChange={e => setNotify(e.target.checked)}
            className="h-4 w-4 accent-[var(--color-action)]" data-change-notify-toggle />
          {/* 문구를 종류에 맞춘다 — 수정 화면에서 '등록 안내'라고 적혀 있으면 새 글을 알린다고 읽는다 */}
          <span className="text-sm font-semibold text-fg-secondary">{t(post === null ? 'changes.notify.create' : 'changes.notify.update')}</span>
        </label>
        {notify && (
          <div className="space-y-3 pl-6">
            <div>
              <span className={LABEL}>{t('changes.notify.recipients')}</span>
              {rosterFailed && (
                <p className="mb-1.5 flex items-start gap-1.5 text-meta leading-5 text-fg-muted">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-pending" aria-hidden />{t('changes.notify.rosterFailed')}
                </p>
              )}
              <ProjectMemberMultiPicker members={members} selected={memberIds} onChange={setMemberIds} selectAll
                searchPlaceholder={t('changes.notify.search')} selectedSuffix={t('changes.notify.selectedSuffix')}
                missingEmailWarning={t('changes.notify.noEmailWarn')} />
            </div>
            <div>
              <label className={LABEL} htmlFor={`${ids}-extra`}>{t('changes.notify.extraEmails')}</label>
              <textarea id={`${ids}-extra`} className="app-textarea" rows={2} value={extraEmails} aria-describedby={`${ids}-extra-hint`}
                placeholder={t('changes.notify.extraEmailsPlaceholder')} onChange={e => setExtraEmails(e.target.value)} data-change-extra-emails />
              <small id={`${ids}-extra-hint`} className="mt-1 block text-meta text-fg-muted">{t('changes.notify.extraEmailsHint')}</small>
            </div>
            {!hasRecipients && (
              <p className="flex items-start gap-1.5 text-meta leading-5 text-fg-muted" data-change-notify-empty>
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-pending" aria-hidden />{t('changes.notify.noRecipients')}
              </p>
            )}
          </div>
        )}
      </div>
      </fieldset>
      {outcome?.kind === 'panel' && (
        // 글은 끊을 곳 없는 긴 이메일 주소도 줄바꿈한다(회의 안내 결과 패널과 같은 모양)
        <p role="alert" className={`flex items-start gap-1.5 rounded-lg px-3 py-2 text-sm font-medium ${
          outcome.tone === 'error' ? 'bg-danger-weak text-danger' : 'bg-pending-weak text-warning'
        }`} data-change-notify-result>
          {outcome.tone === 'error'
            ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            : <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />}
          <span className="min-w-0 [overflow-wrap:anywhere]">{outcome.message}</span>
        </p>
      )}
      {!locked && errors.length > 0 && (
        <div className="space-y-2">
          <p role="alert" className="whitespace-pre-line text-sm text-danger">{errors.join('\n')}</p>
          {failedKeys.length > 0 && (
            <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void submit()}>{t('changes.retryUpload')}</button>
          )}
        </div>
      )}
      <div className="flex items-center justify-end gap-2">
        {locked ? (
          <button ref={closeRef} type="button" className="btn btn-primary" onClick={() => { if (savedRef.current) onSaved(savedRef.current) }}>{t('changes.close')}</button>
        ) : (
          <>
            <button type="button" className="btn btn-ghost" disabled={busy} aria-busy={busy || undefined} onClick={onCancel}>{t('changes.cancel')}</button>
            <button type="submit" className="btn btn-primary" disabled={busy} aria-busy={busy || undefined}>
              {sending ? t('changes.notify.sending') : post === null ? t('changes.submit') : t('changes.saveEdit')}
            </button>
          </>
        )}
      </div>
    </form>
  )
}
