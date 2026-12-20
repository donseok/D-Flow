'use client'
/**
 * 프로젝트 화면 위 '새 공지' 알림 줄 — 공지 메뉴를 누르지 않아도 새 공지를 바로 보게 한다(2026-12-20 요청).
 * 안읽음의 정의는 셸 배지와 같다(워터마크 이후 생성된 "오늘 게시중" — getUnreadAnnouncementPreview 가 배지와 한 조회를 쓴다).
 *  - 공지 화면에서는 그리지 않는다 — 그 화면을 여는 것이 곧 읽음 처리다. 다녀오면 새로 마운트돼 다시 조회한다.
 *  - 조회: 마운트·프로젝트 바뀜·셸 배지 값 바뀜(셸이 이동마다 다시 읽는 값 — 따로 폴링하지 않는다). 배지가 0 이면 조회 없이 내린다.
 *  - 실패({ ok:false }·예외)는 그리지 않는다 — 원인은 서버(또는 여기 예외)가 로그한다. '새 공지 없음'이라고 말하지 않는다(3원칙 ①).
 *  - 「확인」= 가장 최근 안읽음의 created_at 까지 읽음 처리(공지 화면 방문과 같은 액션). 낙관적으로 내리고, 실패하면 되살린다.
 */
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import { Megaphone, Pin } from 'lucide-react'
import { useLocale } from '@/components/providers/LocaleProvider'
import { useShellBadges, useShellState } from '@/components/app/ShellStateProvider'
import { getUnreadAnnouncementPreview, markAnnouncementsSeen, type UnreadAnnouncementPreviewItem } from '@/app/actions/announcements'
import { ANNOUNCEMENT_META } from '@/lib/domain/announcements'
import { formatYmd } from '@/lib/i18n/format'

/** enabled = 그 프로젝트 내비에 공지 메뉴가 있다(모듈 켜짐). 꺼졌으면 조회하지 않는다 — 서버 액션도 모듈 관문에서 빈 값을 준다 */
export function ProjectAnnouncementBar({ projectId, enabled }: { projectId: string; enabled: boolean }) {
  const pathname = usePathname() ?? ''
  if (!enabled) return null
  const annPath = `/p/${projectId}/announcements`
  if (pathname === annPath || pathname.startsWith(`${annPath}/`)) return null
  return <AnnouncementBarBody key={projectId} projectId={projectId} />
}

type Preview = { newest: UnreadAnnouncementPreviewItem; count: number }

function AnnouncementBarBody({ projectId }: { projectId: string }) {
  const { t } = useLocale()
  const badge = useShellBadges().projectUnreadAnnouncements
  const { refresh } = useShellState()
  const [preview, setPreview] = useState<Preview | null>(null)
  const [dismissed, setDismissed] = useState(false)
  const seq = useRef(0)

  useEffect(() => {
    const id = ++seq.current
    // 셸이 '안읽음 0'을 확인했다(null 은 모름 — 그때는 직접 읽는다)
    if (badge === 0) { setPreview(null); return }
    getUnreadAnnouncementPreview(projectId)
      .then((r) => {
        if (id !== seq.current) return
        setDismissed(false)
        setPreview(r.ok && r.newest ? { newest: r.newest, count: r.count } : null)
      })
      .catch((e: unknown) => {
        console.error('[announcements] 알림 줄 — 조회 실패:', { projectId, cause: e instanceof Error ? e.message : String(e) })
        if (id === seq.current) setPreview(null)
      })
  }, [projectId, badge])

  if (!preview || dismissed) return null
  const { newest, count } = preview
  const meta = ANNOUNCEMENT_META[newest.category]
  const date = formatYmd(newest.publishFrom, '')

  const acknowledge = () => {
    setDismissed(true)
    const mark = seq.current
    const restore = () => { if (seq.current === mark) setDismissed(false) }   // 그사이 새로 읽었으면 그 결과를 따른다
    markAnnouncementsSeen(projectId, newest.createdAt)
      .then((r) => { if (r.ok) refresh(); else restore() })
      .catch(restore)
  }

  // 문서형 화면은 main 의 위 간격 자리를 접는다(.app-main:has([data-frame-head]) — 제목 머리가 제 여백을 갖는다). 그때만 줄이 위 바에 붙지 않게 제 여백을 둔다
  return (
    <div role="status" aria-label={t('ann.bar.label')} data-announcement-bar
      className="mb-3 flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 rounded-(--radius-panel) border border-border bg-surface px-3 py-2 sm:flex-nowrap [.app-main:has([data-frame-head])_&]:mt-4">
      <div className="flex min-w-0 flex-1 basis-full items-center gap-2 sm:basis-auto">
        <Megaphone className="h-4 w-4 shrink-0 text-action" aria-hidden />
        <span className="shrink-0 text-meta font-semibold text-action">{t('ann.bar.label')}</span>
        <span className={`chip shrink-0 ${meta.chip}`}>{t(meta.labelKey)}</span>
        {newest.isPinned && <Pin data-announcement-pin className="h-3.5 w-3.5 shrink-0 text-warning" aria-label={t('ann.pinned')} />}
        <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-fg" title={newest.title}>{newest.title}</span>
      </div>
      {/* 좁은 화면에서는 날짜·건수·단추가 둘째 줄로 내려가 제목 자리를 넓힌다 */}
      <div className="flex w-full items-center gap-2 sm:w-auto sm:shrink-0">
        {date && <span className="shrink-0 text-meta tabular-nums text-fg-muted">{date}</span>}
        {count > 1 && <span className="shrink-0 text-meta text-fg-muted">{t('ann.bar.more').replace('{n}', String(count - 1))}</span>}
        <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:ml-1">
          <Link href={`/p/${projectId}/announcements?focus=${encodeURIComponent(newest.id)}`} className="btn btn-ghost btn-sm">{t('ann.bar.view')}</Link>
          <button type="button" onClick={acknowledge} className="btn btn-ghost btn-sm">{t('ann.bar.ack')}</button>
        </div>
      </div>
    </div>
  )
}
