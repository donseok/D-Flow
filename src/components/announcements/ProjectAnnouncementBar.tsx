'use client'
/**
 * 프로젝트 화면 위 '새 공지' 알림 줄 — 공지 메뉴를 누르지 않아도 새 공지를 바로 보게 한다(2026-12-20 요청).
 * 내용은 셸 상태에서만 읽는다(/api/shell 의 공지 안읽음 수 + 최신 1건 — 배지와 한 조회, 이동마다 갱신). 따로 조회하지 않는다.
 *  - 공지 화면에서는 그리지 않는다 — 그 화면을 여는 것이 곧 읽음 처리라, 그때 셸이 실은 최신 건까지 이 탭에서 확인한 것으로 둔다.
 *  - 셸이 모르면(첫 조회 전·실패 — null) 그리지 않는다. '새 공지 없음'이라고 말하지 않는다(3원칙 ①).
 *  - 「확인」= 최신 안읽음의 created_at 까지 읽음 처리(공지 화면 방문과 같은 액션). 낙관적으로 내리고 초점을 본문(#main-content)으로 옮긴다.
 *    성공하면 셸을 다시 읽어(배지·그사이 온 더 새 공지), 실패하면 줄을 되살리고 초점을 「확인」으로 돌려놓는다(로그).
 *  - 개요의 공지 띠(AnnouncementStrip)는 같은 판정으로 줄이 보이는 동안 숨는다 — 공지 줄은 하나만.
 */
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import { Megaphone, Pin } from 'lucide-react'
import { useLocale } from '@/components/providers/LocaleProvider'
import { useShellState } from '@/components/app/ShellStateProvider'
import { markAnnouncementsSeen } from '@/app/actions/announcements'
import { ANNOUNCEMENT_META } from '@/lib/domain/announcements'
import { formatDayIn, formatYmd } from '@/lib/i18n/format'
import { ackAnnouncements, restoreAck, useUnreadAnnouncementBar } from './announcementBarState'

/** 게시 시작일, 없으면(옛 행) 등록 시각의 날짜(이 브라우저 시간대) */
function displayDate(publishFrom: string | null, createdAt: string): string {
  if (publishFrom) return formatYmd(publishFrom, '')
  return formatDayIn(createdAt, Intl.DateTimeFormat().resolvedOptions().timeZone, '')
}

/** enabled = 그 프로젝트 내비에 공지 메뉴가 있다(모듈 켜짐). 꺼졌으면 그리지 않는다 — 셸도 모듈 관문 뒤에서 0건을 싣는다 */
export function ProjectAnnouncementBar({ projectId, enabled }: { projectId: string; enabled: boolean }) {
  const { t } = useLocale()
  const pathname = usePathname() ?? ''
  const { refresh } = useShellState()
  const bar = useUnreadAnnouncementBar(projectId)
  const ackRef = useRef<HTMLButtonElement>(null)
  const [refocusAck, setRefocusAck] = useState(false)
  const annPath = `/p/${projectId}/announcements`
  const onAnnouncementsPage = pathname === annPath || pathname.startsWith(`${annPath}/`)
  const newestAt = bar?.newest.createdAt ?? null

  // 공지 화면 방문 = 읽음 처리(그 화면이 한다) — 셸이 다음 이동에서 따라오기 전에 돌아와도 줄이 다시 번쩍이지 않게
  useEffect(() => {
    if (enabled && onAnnouncementsPage && newestAt) ackAnnouncements(projectId, newestAt)
  }, [enabled, onAnnouncementsPage, newestAt, projectId])

  useEffect(() => {
    if (!refocusAck || !bar) return
    ackRef.current?.focus()
    setRefocusAck(false)
  }, [refocusAck, bar])

  if (!enabled || onAnnouncementsPage || !bar) return null
  const { newest, count } = bar
  const meta = ANNOUNCEMENT_META[newest.category]
  const date = displayDate(newest.publishFrom, newest.createdAt)
  const ackLabel = count > 1 ? t('ann.bar.ackAll').replace('{n}', String(count)) : t('ann.bar.ackOne')

  const acknowledge = () => {
    const prev = ackAnnouncements(projectId, newest.createdAt)
    // 줄이 사라지며 초점을 잃지 않게 본문으로(스킵 링크 대상 — tabIndex -1)
    document.getElementById('main-content')?.focus({ preventScroll: true })
    const fail = (cause: unknown) => {
      console.error('[announcements] 알림 줄 — 확인 저장 실패:', { projectId, cause })
      restoreAck(projectId, prev)
      setRefocusAck(true)
    }
    markAnnouncementsSeen(projectId, newest.createdAt)
      .then((r) => { if (r.ok) refresh(); else fail(r.error) })
      .catch((e: unknown) => fail(e instanceof Error ? e.message : String(e)))
  }

  // 문서형 화면은 main 의 위 간격 자리를 접는다(.app-main:has([data-frame-head]) — 제목 머리가 제 여백을 갖는다). 그때만 줄이 위 바에 붙지 않게 제 여백을 둔다
  return (
    <section aria-label={t('ann.bar.label')} data-announcement-bar
      className="mb-3 flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 rounded-(--radius-panel) border border-border bg-surface px-3 py-2 sm:flex-nowrap [.app-main:has([data-frame-head])_&]:mt-4">
      <div className="flex min-w-0 flex-1 basis-full items-center gap-2 sm:basis-auto">
        <Megaphone className="h-4 w-4 shrink-0 text-action" aria-hidden />
        <span className="shrink-0 text-meta font-semibold text-action">{t('ann.bar.label')}</span>
        <span className={`chip shrink-0 ${meta.chip}`}>{t(meta.labelKey)}</span>
        {newest.isPinned && <Pin data-announcement-pin className="h-3.5 w-3.5 shrink-0 text-warning" aria-hidden />}
        <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-fg" title={newest.title}>{newest.title}</span>
      </div>
      {/* 좁은 화면에서는 날짜·건수·단추가 둘째 줄로 내려가 제목 자리를 넓힌다 */}
      <div className="flex w-full items-center gap-2 sm:w-auto sm:shrink-0">
        {date && <span className="shrink-0 text-meta tabular-nums text-fg-muted">{date}</span>}
        {count > 1 && <span className="shrink-0 text-meta text-fg-muted">{t('ann.bar.more').replace('{n}', String(count - 1))}</span>}
        <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:ml-1">
          <Link href={`/p/${projectId}/announcements?focus=${encodeURIComponent(newest.id)}`} className="btn btn-ghost btn-sm">{t('ann.bar.view')}</Link>
          <button ref={ackRef} type="button" onClick={acknowledge} title={ackLabel} aria-label={ackLabel} className="btn btn-ghost btn-sm">{t('ann.bar.ack')}</button>
        </div>
      </div>
    </section>
  )
}

/** 개요의 공지 띠 자리 — 알림 줄이 보이는 동안은 숨는다(공지 줄은 하나만). 셸이 모르거나 안읽음이 없으면 그대로 보인다 */
export function HideWhileAnnouncementBar({ projectId, children }: { projectId: string; children: React.ReactNode }) {
  return useUnreadAnnouncementBar(projectId) ? null : <>{children}</>
}
