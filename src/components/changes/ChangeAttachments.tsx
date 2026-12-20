'use client'
// 변화관리 글의 첨부 묶음 — 이미지(바이트로 판정된 PNG·JPEG·WebP·GIF)는 작은 미리보기와 확대 창, 그 밖은 내려받기 단추.
// 서명 URL 은 짧게 산다(60초) — 목록의 미리보기 URL 은 마운트 때 한 번 받고, 확대·내려받기는 누를 때마다 새로 받는다(오래 열어 둔 화면에서도 열린다).
// 미리보기가 실패하면(URL 없음·이미지 오류) 그 파일은 내려받기 단추로 바꿔 그린다 — 첨부가 사라진 것처럼 보이지 않게.
import { useEffect, useState } from 'react'
import { Download } from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { useLocale } from '@/components/providers/LocaleProvider'
import { fill } from '@/lib/i18n/translate'
import { formatBytes } from '@/lib/minutes/attachmentQueue'
import { getChangeFileUrl, getChangePreviewUrls } from '@/app/actions/changes'
import type { ChangeFileView } from '@/lib/domain/changePosts'

/** 파일 한 칸 — 앱 공통 컨트롤 곡률·경계·옅은 바탕. 긴 이름은 칸 안에서 줄바꿈한다 */
export const CHANGE_FILE_ITEM = 'inline-flex max-w-full min-w-0 items-center rounded-(--radius-control) border border-border bg-surface-subtle'
const FILE_TEXT = 'inline-flex min-w-0 cursor-pointer items-center gap-2 text-left text-sm text-action hover:underline [overflow-wrap:anywhere] disabled:cursor-not-allowed'
const ICON = { size: 16, strokeWidth: 1.75, 'aria-hidden': true } as const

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

export function ChangeAttachments({ workspaceId, files, editable }: {
  workspaceId: string
  files: ChangeFileView[]
  editable?: { onRemove(id: string): void }
}) {
  const { t } = useLocale()
  const previewKey = files.filter(f => f.preview).map(f => f.id).join(',')
  const [batch, setBatch] = useState<{ key: string; urls: Record<string, string> } | null>(null)
  const [broken, setBroken] = useState<ReadonlySet<string>>(() => new Set())
  const [linkError, setLinkError] = useState<string | null>(null)
  const [zoom, setZoom] = useState<Zoom | null>(null)
  const [zoomError, setZoomError] = useState<string | null>(null)

  useEffect(() => {
    if (!previewKey) return
    let live = true
    getChangePreviewUrls(workspaceId, previewKey.split(',')).then(
      r => { if (live) setBatch({ key: previewKey, urls: r.ok ? r.urls : {} }) },
      (e: unknown) => {
        console.error('[changes] 미리보기 링크를 받지 못했습니다:', e)
        if (live) setBatch({ key: previewKey, urls: {} })
      },
    )
    return () => { live = false }
  }, [workspaceId, previewKey])
  // 받기 전(null)에는 자리만 그린다. 다른 묶음의 응답은 쓰지 않는다
  const urls = !previewKey ? {} : batch?.key === previewKey ? batch.urls : null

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

  function markBroken(id: string) {
    setBroken(prev => (prev.has(id) ? prev : new Set(prev).add(id)))
  }

  const downloadButton = (f: ChangeFileView, inZoom = false) => (
    <button type="button" onClick={() => void download(f, inZoom)} className={`${FILE_TEXT} px-3 py-2`}>
      <Download {...ICON} className="shrink-0" />
      <span className="min-w-0">{f.name}</span>
      <small className="shrink-0 text-meta text-fg-muted">{formatBytes(f.size)}</small>
    </button>
  )

  if (files.length === 0) return null
  return (
    <>
      <div className="mt-2.5 flex flex-wrap gap-2">
        {files.map(f => {
          const url = urls?.[f.id]
          const asPreview = f.preview && !broken.has(f.id) && (urls === null || !!url)
          return (
            <div key={f.id} className={CHANGE_FILE_ITEM} data-change-file={f.id}>
              {asPreview ? (
                <button type="button" aria-label={fill(t('changes.previewAria'), { name: f.name })}
                  onClick={() => void openZoom(f)} className={`${FILE_TEXT} px-2 py-1`}>
                  {/* 서명 URL(60초) 이미지 — next/image 최적화를 거치지 않는다 */}
                  {url
                    // eslint-disable-next-line @next/next/no-img-element
                    ? <img src={url} alt="" className="h-11 w-16 shrink-0 rounded object-cover" onError={() => markBroken(f.id)} />
                    : <span aria-hidden className="h-11 w-16 shrink-0 rounded bg-surface-hover" />}
                  <span className="min-w-0">{f.name}</span>
                  <small className="shrink-0 text-meta text-fg-muted">{formatBytes(f.size)}</small>
                </button>
              ) : downloadButton(f)}
              {editable && (
                <button type="button" onClick={() => editable.onRemove(f.id)} aria-label={fill(t('changes.removeAria'), { name: f.name })}
                  className="btn btn-sm mr-1 shrink-0 text-danger">
                  {t('changes.remove')}
                </button>
              )}
            </div>
          )
        })}
      </div>
      {linkError && <p role="alert" className="mt-1.5 text-sm text-danger">{linkError}</p>}
      <Modal open={zoom !== null} onClose={() => { setZoom(null); setZoomError(null) }} title={zoom?.file.name} size="lg"
        notice={zoomError ? <p role="alert" className="text-sm text-danger">{zoomError}</p> : undefined}
        footer={zoom && typeof zoom.state === 'object' ? (
          <button type="button" className="btn btn-ghost" onClick={() => void download(zoom.file, true)}>
            <Download {...ICON} className="shrink-0" />{t('changes.downloadOriginal')}
          </button>
        ) : undefined}>
        {zoom && (typeof zoom.state === 'object' ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={zoom.state.url} alt={zoom.file.name} className="mx-auto max-h-[70vh] object-contain"
            onError={() => { markBroken(zoom.file.id); setZoom(z => (z ? { ...z, state: 'broken' } : z)) }} />
        ) : zoom.state === 'loading' ? (
          <div aria-hidden className="h-40" />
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
