'use client'
// 변화관리 화면 — 프로젝트 열람 사용자가 같은 글을 최신 등록 순으로 읽는다. 목록에서 제목·본문·첨부·작성/최종 수정을 바로 읽고(상세 화면 없음),
// 프로젝트 멤버 이상이 같은 자리에 폼을 펼쳐 등록하고, 수정·삭제는 작성자 본인만 할 수 있다. 검색은 제목·본문(서버, 300ms 디바운스) — 늦게 온 옛 응답은 버린다(요청 순번).
// 조회 실패는 빈 목록으로 위장하지 않는다(LoadErrorNotice + 다시 시도).
// 미리보기 URL 은 읽은 쪽마다 한 번에 받는다(글마다 부르면 서버 액션이 하나씩 돌아 줄을 선다). URL 은 60초라 50초가 지난 것만 목록이 다시
// 그려질 때(폼을 닫을 때 등) 새로 받는다.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Plus, Search } from 'lucide-react'
import { ProjectPageShell } from '@/components/app/ProjectPageShell'
import { PageHeader } from '@/components/app/PageHeader'
import { LoadErrorNotice } from '@/components/ui/LoadErrorNotice'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import { useLocale } from '@/components/providers/LocaleProvider'
import { fill } from '@/lib/i18n/translate'
import { formatStampIn } from '@/lib/i18n/format'
import { deleteChangePost, fetchChangePosts, getChangePreviewUrls } from '@/app/actions/changes'
import { canManageChangePost, type ChangeListResult, type ChangePostView } from '@/lib/domain/changePosts'
import type { ProjectMember } from '@/lib/domain/types'
import { ChangeAttachments, type ChangePreviewUrls } from './ChangeAttachments'
import { ChangePostForm, type ChangeSavedStatus } from './ChangePostForm'

const SEARCH_DEBOUNCE_MS = 300
/** 미리보기 URL 을 다시 받는 나이 — 서명 수명(60초)보다 조금 앞 */
const PREVIEW_STALE_MS = 50_000
/** getChangePreviewUrls 한 번에 넣는 id 수(액션 상한 200) */
const PREVIEW_BATCH = 200
const ICON = { size: 16, strokeWidth: 1.75, 'aria-hidden': true } as const

type Mode = { kind: 'list' } | { kind: 'create' } | { kind: 'edit'; post: ChangePostView }
type LoadOutcome = 'ok' | 'failed' | 'stale'

export function ChangesView({ projectId, timeZone, canWrite, currentUserId, initial, members = [], rosterFailed = false }: {
  projectId: string; timeZone: string; canWrite: boolean; currentUserId: string; initial: ChangeListResult
  /** 메일 받을 사람을 고르는 명단(쓰기 자격이 있을 때만 페이지가 읽는다) */
  members?: ProjectMember[]
  /** 명단을 못 읽었다 — 폼의 수신자 칸이 사유를 띄운다 */
  rosterFailed?: boolean
}) {
  const { t } = useLocale()
  const [mode, setMode] = useState<Mode>({ kind: 'list' })
  const [query, setQuery] = useState('')
  /** 지금 보이는 목록의 검색어 — 빈 상태 문구(빈 목록/검색 결과 없음)와 「더 보기」가 이 값을 쓴다 */
  const [shownQuery, setShownQuery] = useState('')
  const [posts, setPosts] = useState<ChangePostView[]>(initial.ok ? initial.posts : [])
  const [nextCursor, setNextCursor] = useState<string | null>(initial.ok ? initial.nextCursor : null)
  const [loadError, setLoadError] = useState<string | null>(initial.ok ? null : initial.error)
  const [loading, setLoading] = useState(false)
  const [moreError, setMoreError] = useState<string | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<ChangePostView | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const deletingRef = useRef(false)
  const seq = useRef(0)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const addRef = useRef<HTMLButtonElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  /** 폼이 닫힌 뒤 포커스를 돌려줄 곳 — 'add'(등록 단추) 또는 글 id(그 글의 「수정」). 목록을 읽는 중이면 다 읽은 뒤에 옮긴다 */
  const focusAfter = useRef<string | null>(null)
  /** 수정 충돌을 겪었다 — 폼을 닫을 때 목록을 다시 읽어 다음 수정이 새 버전을 싣게 한다 */
  const staleAfterConflict = useRef(false)
  const [previews, setPreviews] = useState<Readonly<Record<string, { url: string | null; at: number }>>>({})
  const previewInflight = useRef(new Set<string>())

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current)
    seq.current++
  }, [])

  /** 첫 쪽을 다시 읽는다. 더 늦게 시작한 요청이 있으면 결과를 버린다(stale) */
  const load = useCallback(async (q: string): Promise<LoadOutcome> => {
    const my = ++seq.current
    setLoading(true)
    let res: ChangeListResult
    try {
      res = await fetchChangePosts(projectId, q, null)
    } catch (e) {
      console.error('[changes] 목록을 불러오지 못했습니다:', e)
      res = { ok: false, error: t('changes.loadFailed') }
    }
    if (my !== seq.current) return 'stale'
    setLoading(false)
    setShownQuery(q)
    setMoreError(null)
    if (res.ok) {
      setPosts(res.posts)
      setNextCursor(res.nextCursor)
      setLoadError(null)
      return 'ok'
    }
    setPosts([])
    setNextCursor(null)
    setLoadError(res.error)
    return 'failed'
  }, [projectId, t])

  // 미리보기 URL — 보이는 글의 이미지 가운데 아직 없거나 오래된 것만 묶어서 받는다
  useEffect(() => {
    const now = Date.now()
    const need = [...new Set(posts.flatMap(p => p.files.filter(f => f.preview).map(f => f.id)))]
      .filter(id => !previewInflight.current.has(id) && (!previews[id] || now - previews[id].at >= PREVIEW_STALE_MS))
    if (need.length === 0) return
    for (let i = 0; i < need.length; i += PREVIEW_BATCH) {
      const ids = need.slice(i, i + PREVIEW_BATCH)
      for (const id of ids) previewInflight.current.add(id)
      const settle = (urls: Record<string, string>) => {
        const at = Date.now()
        for (const id of ids) previewInflight.current.delete(id)
        setPreviews(prev => {
          const next = { ...prev }
          for (const id of ids) next[id] = { url: urls[id] ?? null, at }   // 없는 URL 은 내려받기 단추로
          return next
        })
      }
      getChangePreviewUrls(projectId, ids).then(
        r => settle(r.ok ? r.urls : {}),
        (e: unknown) => { console.error('[changes] 미리보기 링크를 받지 못했습니다:', e); settle({}) },
      )
    }
  }, [posts, mode, previews, projectId])
  const previewUrls = useMemo<ChangePreviewUrls>(
    () => Object.fromEntries(Object.entries(previews).map(([id, v]) => [id, v.url])), [previews])

  async function loadMore() {
    if (!nextCursor || loadingMore) return
    const my = seq.current
    setLoadingMore(true)
    setMoreError(null)
    let res: ChangeListResult
    try {
      res = await fetchChangePosts(projectId, shownQuery, nextCursor)
    } catch (e) {
      console.error('[changes] 다음 글을 불러오지 못했습니다:', e)
      res = { ok: false, error: t('changes.loadFailed') }
    }
    setLoadingMore(false)
    if (my !== seq.current) return   // 그사이 검색어가 바뀌었다 — 다른 목록에 붙이지 않는다
    if (!res.ok) { setMoreError(res.error); return }
    setPosts(prev => {
      const seen = new Set(prev.map(p => p.id))
      return [...prev, ...res.posts.filter(p => !seen.has(p.id))]
    })
    setNextCursor(res.nextCursor)
  }

  function onQuery(value: string) {
    setQuery(value)
    setMessage(null)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => { timer.current = null; void load(value) }, SEARCH_DEBOUNCE_MS)
  }

  function openForm(next: Mode) {
    setMessage(null)
    setMode(next)
  }

  function closeForm(focus: string) {
    focusAfter.current = focus
    setMode({ kind: 'list' })
    if (staleAfterConflict.current) {
      staleAfterConflict.current = false
      void load(query)
    }
  }

  // 읽는 중에는 「수정」이 잠겨 있으니(아래) 다 읽은 뒤에 옮긴다. 다시 읽은 첫 쪽에 그 글이 없으면(둘째 쪽 이후 글·조회 실패·삭제 직후) 검색칸으로 —
  // 사라진 단추에 포커스를 두려다 문서 맨 앞으로 떨어지지 않게.
  useEffect(() => {
    if (mode.kind !== 'list' || loading || deleteTarget !== null || focusAfter.current === null) return
    const target = focusAfter.current
    focusAfter.current = null
    if (target === 'add' && addRef.current) { addRef.current.focus(); return }
    if (target === 'search') { searchRef.current?.focus(); return }
    const edit = Array.from(listRef.current?.querySelectorAll<HTMLElement>('[data-edit-for]') ?? []).find(el => el.dataset.editFor === target)
    if (edit) edit.focus()
    else searchRef.current?.focus()
  }, [mode, loading, deleteTarget])

  function openDelete(post: ChangePostView) {
    setMessage(null)
    setDeleteError(null)
    setDeleteTarget(post)
  }

  function closeDelete() {
    if (deletingRef.current) return
    setDeleteTarget(null)
    setDeleteError(null)
  }

  async function confirmDelete() {
    if (!deleteTarget || deletingRef.current) return
    const target = deleteTarget
    deletingRef.current = true
    setDeleting(true)
    setDeleteError(null)
    try {
      const res = await deleteChangePost(projectId, target.id)
      if (!res.ok) {
        setDeleteError(res.error)
        return
      }
      setPosts(prev => prev.filter(p => p.id !== target.id))
      focusAfter.current = 'search'
      setDeleteTarget(null)
      setMessage(t('changes.deleted'))
    } catch (e) {
      console.error('[changes] 삭제하지 못했습니다:', e)
      setDeleteError(t('changes.err.deleteFailed'))
    } finally {
      deletingRef.current = false
      setDeleting(false)
    }
  }

  async function onSaved(r: { status: ChangeSavedStatus; post: ChangePostView | null }) {
    if (mode.kind === 'edit') {
      const id = mode.post.id
      closeForm(id)
      if (r.status === 'unchanged') { setMessage(t('changes.unchanged')); return }
      const saved = r.post
      if (saved) {
        setPosts(prev => prev.map(p => (p.id === saved.id ? saved : p)))   // 제자리 교체 — 수정은 순서를 바꾸지 않는다
        setMessage(t('changes.updated'))
      } else {
        setMessage(t('changes.updatedReload'))
      }
      return
    }
    // 등록 — 검색을 풀고 첫 쪽을 다시 읽어 새 글을 맨 위에. 다시 읽기가 실패해도 다시 등록하지 않는다
    closeForm('add')
    if (timer.current) { clearTimeout(timer.current); timer.current = null }
    setQuery('')
    const outcome = await load('')
    setMessage(outcome === 'failed' ? t('changes.createdReload') : t('changes.created'))
  }

  const add = canWrite && mode.kind === 'list'
    ? (
      <button ref={addRef} type="button" className="btn btn-primary" onClick={() => openForm({ kind: 'create' })}>
        <Plus {...ICON} className="shrink-0" />{t('changes.add')}
      </button>
    )
    : undefined

  const stamp = (label: string, name: string | null, at: string) => (
    <span className="text-meta tabular-nums text-fg-muted">
      {label} <b className="font-medium text-fg-secondary">{name === null ? t('changes.deletedUser') : name || '—'}</b> · {formatStampIn(at, timeZone)}
    </span>
  )

  return (
    <ProjectPageShell hero={<PageHeader title={t('nav.changes')} primaryAction={add} />}>
      {mode.kind === 'list' ? (
        <div data-frame-filters className="sticky z-10 flex flex-wrap items-center justify-between gap-3 rounded-t-(--radius-panel) border-b border-border bg-surface px-5 py-3 sm:px-6">
          <h2 className="text-sm font-semibold text-fg">{t('nav.changes')}</h2>
          <label className="relative block w-full sm:w-64">
            <Search {...ICON} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-fg-muted" />
            <input ref={searchRef} type="search" className="app-input pl-9" value={query} onChange={e => onQuery(e.target.value)}
              aria-label={t('changes.searchPlaceholder')} placeholder={t('changes.searchPlaceholder')} />
          </label>
        </div>
      ) : (
        <ChangePostForm key={mode.kind === 'edit' ? mode.post.id : 'new'} projectId={projectId}
          post={mode.kind === 'edit' ? mode.post : null}
          previews={previewUrls}
          members={members} rosterFailed={rosterFailed}
          onConflict={() => { staleAfterConflict.current = true }}
          onCancel={() => closeForm(mode.kind === 'edit' ? mode.post.id : 'add')}
          onSaved={r => void onSaved(r)} />
      )}
      <div role="status">{message && <p className="py-2 text-sm text-success">{message}</p>}</div>
      {mode.kind === 'list' && (
        loadError ? (
          <div className="py-4">
            <LoadErrorNotice message={loadError} busy={loading} onRetry={() => void load(query)} />
          </div>
        ) : posts.length === 0 ? (
          <p className="py-8 text-center text-sm text-fg-muted">{shownQuery.trim() ? t('changes.noResults') : t('changes.empty')}</p>
        ) : (
          <div ref={listRef} className="card mt-4 p-5 sm:p-6">
            <ul className="space-y-3">
            {posts.map(p => (
              <li key={p.id}>
              <article className="rounded-(--radius-panel) border border-border bg-surface p-4 [overflow-wrap:anywhere] sm:p-5">
                <h2 className="text-base font-semibold text-fg">{p.title}</h2>
                <p className="mt-1.5 whitespace-pre-wrap text-sm leading-6 text-fg-secondary">{p.body}</p>
                <ChangeAttachments projectId={projectId} files={p.files} previews={previewUrls} />
                <div className="mt-2 flex items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-x-4 gap-y-1">
                    {stamp(t('changes.stamp.created'), p.createdByName, p.createdAt)}
                    {p.updatedAt && stamp(t('changes.stamp.updated'), p.updatedByName, p.updatedAt)}
                  </div>
                  {canManageChangePost(p, { userId: currentUserId, canWrite }) && (
                    // 목록을 읽는 동안은 잠근다 — 충돌 뒤 다시 읽기가 끝나기 전에 옛 버전(스냅숏)으로 폼이 다시 열리지 않게
                    <div className="flex shrink-0 items-center gap-1">
                      <button type="button" data-edit-for={p.id} className="btn btn-ghost btn-sm shrink-0" disabled={loading || deleting}
                        aria-label={fill(t('changes.editAria'), { title: p.title })} onClick={() => openForm({ kind: 'edit', post: p })}>
                        {t('changes.edit')}
                      </button>
                      <button type="button" data-delete-for={p.id} className="btn btn-ghost btn-sm shrink-0 text-danger hover:bg-danger-weak" disabled={loading || deleting}
                        aria-label={fill(t('changes.deleteAria'), { title: p.title })} onClick={() => openDelete(p)}>
                        {t('changes.delete')}
                      </button>
                    </div>
                  )}
                </div>
              </article>
              </li>
            ))}
            </ul>
            {moreError && <div className="pt-4"><LoadErrorNotice message={moreError} busy={loadingMore} onRetry={() => void loadMore()} /></div>}
            {nextCursor && !moreError && (
              <div className="flex justify-center py-4">
                <button type="button" className="btn btn-ghost" disabled={loadingMore} aria-busy={loadingMore || undefined}
                  onClick={() => void loadMore()}>
                  {t('changes.more')}
                </button>
              </div>
            )}
          </div>
        )
      )}
      <Modal
        open={deleteTarget !== null}
        onClose={closeDelete}
        size="sm"
        title={t('changes.deleteConfirmTitle')}
        notice={deleteError && <p role="alert" className="text-sm text-danger">{deleteError}</p>}
        footer={(
          <>
            <Button variant="ghost" data-delete-cancel disabled={deleting} onClick={closeDelete}>{t('changes.cancel')}</Button>
            <Button variant="danger" data-delete-confirm busy={deleting} onClick={() => void confirmDelete()}>{t('changes.delete')}</Button>
          </>
        )}
      >
        <p className="text-sm leading-6 text-fg-secondary [overflow-wrap:anywhere]">
          {deleteTarget ? fill(t('changes.deleteConfirmBody'), { title: deleteTarget.title }) : ''}
        </p>
      </Modal>
    </ProjectPageShell>
  )
}
