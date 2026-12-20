'use client'
// 변화관리 글의 첨부 묶음 — 이미지(바이트로 판정된 PNG·JPEG·WebP·GIF)는 작은 미리보기와 확대 창, 그 밖은 내려받기 단추.
// 미리보기 URL 은 화면(ChangesView)이 읽은 쪽마다 한 번에 받아 내려 준다(previews) — 글마다 따로 부르지 않는다(서버 액션은 하나씩 돈다).
// 서명 URL 은 짧게 산다(60초) — 확대·내려받기는 누를 때마다 새로 받는다(오래 열어 둔 화면에서도 열린다).
// 미리보기가 실패하면(URL 없음·이미지 오류) 그 파일은 내려받기 단추로 바꿔 그린다 — 첨부가 사라진 것처럼 보이지 않게.
import { useEffect, useRef, useState } from 'react'
import { Download } from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { useLocale } from '@/components/providers/LocaleProvider'
import { fill } from '@/lib/i18n/translate'
import { formatBytes } from '@/lib/minutes/attachmentQueue'
import { getChangeFileUrl } from '@/app/actions/changes'
import type { ChangeFileView } from '@/lib/domain/changePosts'

/** 파일 한 칸 — 앱 공통 컨트롤 곡률·경계·옅은 바탕. 긴 이름은 칸 안에서 줄바꿈한다 */
export const CHANGE_FILE_ITEM = 'inline-flex max-w-full min-w-0 items-center rounded-(--radius-control) border border-border bg-surface-subtle'
/** 칸 안의 글자 줄(아이콘 + 이름 + 크기) */
export const CHANGE_FILE_TEXT = 'inline-flex min-w-0 items-center gap-2 text-left text-sm [overflow-wrap:anywhere]'
const FILE_LINK = `${CHANGE_FILE_TEXT} cursor-pointer text-action hover:underline`
/** 칸의 「제거」 — 경계 없는 작은 단추 */
export const CHANGE_FILE_REMOVE = 'btn btn-sm mr-1 shrink-0 text-danger'
export const CHANGE_FILE_ICON = { size: 16, strokeWidth: 1.75, 'aria-hidden': true } as const

/** 파일 id → 미리보기 URL. 열쇠가 없으면 아직 받는 중, null 이면 URL 없음(내려받기 단추로) */
export type ChangePreviewUrls = Readonly<Record<string, string | null>>

/** 서명 URL 로 내려받는다 — URL 이 첨부(Content-Disposition)로 서명돼 있어 화면을 떠나지 않는다 */
function startDownload(url: string) {
  const a = document.createElement('a')
  a.href = url
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  a.remove()
}

type Zoom = { file: ChangeFileView; state: 'loading' | 'failed' | 'broken' | { url: string } }

export function ChangeAttachments({ workspaceId, files, previews, editable }: {
  workspaceId: string
  files: ChangeFileView[]
  previews: ChangePreviewUrls
  editable?: { onRemove(id: string): void; disabled?: boolean }
}) {
  const { t } = useLocale()
  /** 깨진 미리보기 URL — URL 단위로 기억한다(새로 받은 URL 은 다시 그려 본다) */
  const [broken, setBroken] = useState<ReadonlySet<string>>(() => new Set())
  const [linkError, setLinkError] = useState<string | null>(null)
  const [zoom, setZoom] = useState<Zoom | null>(null)
  const [zoomError, setZoomError] = useState<string | null>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  /** 확대 창이 닫힌 뒤 포커스를 돌려줄 파일 — 미리보기가 깨져 단추가 바뀌었어도 그 칸의 단추로 */
  const returnTo = useRef<string | null>(null)

  useEffect(() => {
    if (zoom !== null || returnTo.current === null) return
    const id = returnTo.current
    returnTo.current = null
    const cell = Array.from(boxRef.current?.querySelectorAll<HTMLElement>('[data-change-file]') ?? []).find(el => el.dataset.changeFile === id)
    cell?.querySelector<HTMLElement>('button')?.focus()
  }, [zoom])

  async function download(file: ChangeFileView, inZoom: boolean) {
    const setErr = inZoom ? setZoomError : setLinkError
    setErr(null)
    try {
      const r = await getChangeFileUrl(workspaceId, file.id, 'download')
      if (r.ok) startDownload(r.url)
      else setErr(r.error)
    } catch (e) {
      console.error('[changes] 내려받기 링크를 받지 못했습니다:', e)
      setErr(t('changes.err.linkFailed'))
    }
  }

  async function openZoom(file: ChangeFileView) {
    setZoomError(null)
    setZoom({ file, state: 'loading' })
    let state: Zoom['state']
    try {
      // 확대는 목록의 URL 을 다시 쓰지 않는다 — 60초가 지나 있을 수 있다
      const r = await getChangeFileUrl(workspaceId, file.id, 'preview')
      state = r.ok ? { url: r.url } : 'failed'
    } catch (e) {
      console.error('[changes] 확대 링크를 받지 못했습니다:', e)
      state = 'failed'
    }
    setZoom(z => (z && z.file.id === file.id && z.state === 'loading' ? { file, state } : z))
  }

  function closeZoom() {
    if (zoom) returnTo.current = zoom.file.id
    setZoom(null)
    setZoomError(null)
  }

  function markBroken(url: string) {
    setBroken(prev => (prev.has(url) ? prev : new Set(prev).add(url)))
  }

  const downloadButton = (f: ChangeFileView, inZoom = false) => (
    <button type="button" onClick={() => void download(f, inZoom)} className={`${FILE_LINK} px-3 py-2`}>
      <Download {...CHANGE_FILE_ICON} className="shrink-0" />
      <span className="min-w-0">{f.name}</span>
      <small className="shrink-0 text-meta text-fg-muted">{formatBytes(f.size)}</small>
    </button>
  )

  if (files.length === 0) return null
  return (
    <>
      <div ref={boxRef} className="mt-2.5 flex flex-wrap gap-2">
        {files.map(f => {
          const url = f.preview ? previews[f.id] : null
          const loading = f.preview && url === undefined
          const asPreview = loading || (!!url && !broken.has(url))
          return (
            <div key={f.id} className={CHANGE_FILE_ITEM} data-change-file={f.id}>
              {asPreview ? (
                <button type="button" aria-label={fill(t('changes.previewAria'), { name: f.name })}
                  onClick={() => void openZoom(f)} className={`${FILE_LINK} px-2 py-1`}>
                  {/* 서명 URL(60초) 이미지 — next/image 최적화를 거치지 않는다 */}
                  {url
                    // eslint-disable-next-line @next/next/no-img-element
                    ? <img src={url} alt="" className="h-11 w-16 shrink-0 rounded object-cover" onError={() => markBroken(url)} />
                    : <span aria-hidden className="h-11 w-16 shrink-0 rounded bg-surface-hover" />}
                  <span className="min-w-0">{f.name}</span>
                  <small className="shrink-0 text-meta text-fg-muted">{formatBytes(f.size)}</small>
                </button>
              ) : downloadButton(f)}
              {editable && (
                <button type="button" onClick={() => editable.onRemove(f.id)} disabled={editable.disabled}
                  aria-label={fill(t('changes.removeAria'), { name: f.name })} className={CHANGE_FILE_REMOVE}>
                  {t('changes.remove')}
                </button>
              )}
            </div>
          )
        })}
      </div>
      {linkError && <p role="alert" className="mt-1.5 text-sm text-danger">{linkError}</p>}
      <Modal open={zoom !== null} onClose={closeZoom} title={zoom?.file.name} size="lg"
        notice={zoomError ? <p role="alert" className="text-sm text-danger">{zoomError}</p> : undefined}
        footer={zoom && typeof zoom.state === 'object' ? (
          <button type="button" className="btn btn-ghost" onClick={() => void download(zoom.file, true)}>
            <Download {...CHANGE_FILE_ICON} className="shrink-0" />{t('changes.downloadOriginal')}
          </button>
        ) : undefined}>
        {zoom && (typeof zoom.state === 'object' ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={zoom.state.url} alt={zoom.file.name} className="mx-auto max-h-[70vh] object-contain"
            onError={() => setZoom(z => (z ? { ...z, state: 'broken' } : z))} />
        ) : zoom.state === 'loading' ? (
          <div role="status" className="h-40"><span className="sr-only">{t('changes.previewLoading')}</span></div>
        ) : (
          // 미리보기를 못 그리면 파일 링크로 — 원본은 여전히 받을 수 있다
          <div className="space-y-2">
            {zoom.state === 'failed' && <p role="alert" className="text-sm text-danger">{t('changes.err.linkFailed')}</p>}
            <div className={CHANGE_FILE_ITEM}>{downloadButton(zoom.file, true)}</div>
          </div>
        ))}
      </Modal>
    </>
  )
}
