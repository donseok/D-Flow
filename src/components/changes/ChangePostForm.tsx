'use client'
// 변화관리 등록·수정 폼 — 목록 자리에 펼친다. 제목·내용만 필수, 첨부는 선택.
//
// 저장 순서: 화면 검증 → (새 파일이 있으면) 업로드 준비 → 업로드 → 모두 올라가면 등록/수정 한 번. 파일 하나라도 못 올리면 글은 저장하지 않고
// 실패한 파일 이름과 「실패한 파일만 다시 올리기」를 보인다. 실패해도 입력·고른 파일은 그대로 둔다.
// - 요청 키(requestId)는 폼이 열릴 때 한 번 만들고 같은 폼의 재시도에 그대로 쓴다 — 응답을 못 받은 재시도는 RPC 가 replayed 로 돌려준다.
// - 새 글의 id 도 저장 전에 prepareChangeUpload 로 받아(첨부가 없어도) 재시도에 그대로 쓴다 — 두 번 누름이 다른 글 id 로 가서 REQUEST_REUSED 가 되지 않게.
// - 다시 올릴 때는 실패한 파일만 다시 준비한다 — 수정은 그 글 id 로, 새 글은 앞서 받은 새 글 id 로(isNew — 서버가 그 id 의 글이 아직 없을 때만 받는다).
//   실패로 남은 객체는 연결 행이 없어 아무도 읽지 못하고 정리 잡이 지운다.
import { useEffect, useId, useRef, useState } from 'react'
import { File as FileIcon, Paperclip } from 'lucide-react'
import { useLocale } from '@/components/providers/LocaleProvider'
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

export function ChangePostForm({ workspaceId, post, previews, onCancel, onSaved, onConflict }: {
  workspaceId: string
  post: ChangePostView | null
  /** 기존 첨부의 미리보기 URL(화면이 받아 둔 것). 없으면 기존 이미지는 내려받기 단추로 그린다 */
  previews?: ChangePreviewUrls
  onCancel(): void
  onSaved(r: { status: ChangeSavedStatus; post: ChangePostView | null }): void
  /** 수정이 버전 충돌로 거부됐다 — 화면은 폼을 닫을 때 목록을 다시 읽는다 */
  onConflict?(): void
}) {
  const { t } = useLocale()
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

  useEffect(() => { titleRef.current?.focus() }, [])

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
    if (busyRef.current) return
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
        const prep = await prepareChangeUpload(workspaceId, { postId: null, existingCount: 0, files: meta(pending) })
        if (!prep.ok) { setErrors([prep.error]); return }
        postIdRef.current = prep.postId
        if (pending.length > 0 && !(await upload(prep.uploads, pending))) return
      } else if (post === null && pending.length > 0) {
        // 새 글의 다시 올리기 — 앞서 받은 새 글 id 로 남은 파일만
        const prep = await prepareChangeUpload(workspaceId, {
          postId: postIdRef.current, isNew: true, existingCount: uploadedRef.current.size, files: meta(pending),
        })
        if (!prep.ok) { setErrors([prep.error]); return }
        if (!(await upload(prep.uploads, pending))) return
      } else if (post !== null && pending.length > 0) {
        const prep = await prepareChangeUpload(workspaceId, {
          postId: post.id, existingCount: kept.length + uploadedRef.current.size,
          files: meta(pending),
        })
        if (!prep.ok) { setErrors([prep.error]); return }
        if (!(await upload(prep.uploads, pending))) return
      }

      const newFiles = files.map(p => uploadedRef.current.get(p.key)).filter((f): f is NewChangeFile => !!f)
      const res = post === null
        ? await createChangePost(workspaceId, { requestId, postId: postIdRef.current, title: v.title, body: v.body, newFiles })
        : await updateChangePost(workspaceId, post.id, {
          expectedVersion: post.version, title: v.title, body: v.body, keepFileIds: kept.map(f => f.id), newFiles,
        })
      if (!res.ok) {
        // 올린 파일을 서버가 확인하지 못했다 — 다음 제출에서 다시 올린다
        if (res.code === 'fileMissing') uploadedRef.current.clear()
        if (res.code === 'conflict') onConflict?.()
        setErrors([res.code === 'conflict' ? t('changes.err.conflict') : res.error])
        return
      }
      onSaved({ status: res.status, post: res.post })
    } catch (e) {
      console.error('[changes] 저장하지 못했습니다:', e)
      setErrors([t('changes.err.saveFailed')])
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  const keptPreviews: ChangePreviewUrls = previews ?? Object.fromEntries(kept.map(f => [f.id, null]))
  const limitsId = `${ids}-limits`
  return (
    <form noValidate className="max-w-[800px] space-y-4 py-5" onSubmit={e => { e.preventDefault(); void submit() }}>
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
          <ChangeAttachments workspaceId={workspaceId} files={kept} previews={keptPreviews}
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
      {errors.length > 0 && (
        <div className="space-y-2">
          <p role="alert" className="whitespace-pre-line text-sm text-danger">{errors.join('\n')}</p>
          {failedKeys.length > 0 && (
            <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void submit()}>{t('changes.retryUpload')}</button>
          )}
        </div>
      )}
      <div className="flex items-center justify-end gap-2">
        <button type="button" className="btn btn-ghost" disabled={busy} aria-busy={busy || undefined} onClick={onCancel}>{t('changes.cancel')}</button>
        <button type="submit" className="btn btn-primary" disabled={busy} aria-busy={busy || undefined}>
          {post === null ? t('changes.submit') : t('changes.saveEdit')}
        </button>
      </div>
    </form>
  )
}
