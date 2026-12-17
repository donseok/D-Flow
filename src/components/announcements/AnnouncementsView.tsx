'use client'

import { useEffect, useMemo, useState, useTransition } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { AlertTriangle, CalendarRange, Flag, Megaphone, Pencil, Pin, Plus, Trash2 } from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { useModalDirty } from '@/lib/ui/useModalDirty'
import { EmptyState } from '@/components/ui/EmptyState'
import { SegmentedTabs } from '@/components/ui/SegmentedTabs'
import { useLocale } from '@/components/providers/LocaleProvider'
import {
  ANNOUNCEMENT_CATEGORIES, ANNOUNCEMENT_META, ANNOUNCEMENT_STATUS_META,
  announcementStatus, isPublishedNow, isUnread, sortAnnouncements,
} from '@/lib/domain/announcements'
import {
  createAnnouncement, updateAnnouncement, deleteAnnouncement, markAnnouncementsSeen,
} from '@/app/actions/announcements'
import type { Announcement, AnnouncementCategory } from '@/lib/domain/types'
import { useBotPageContext } from '@/components/chat/BotPageContextProvider'
import { todayIn, ymdIn } from '@/lib/domain/calendar'
import { announcementsScreenAdapter, useScreenOps } from '@/lib/screen-ops'

type CategoryFilter = 'all' | AnnouncementCategory

/** 두 칸 짝(분류·고정, 게시 시작·종료) — 좁은 폰(384px 미만)에서는 한 칸씩 쌓는다. 두 칸이면 날짜 칸이 113px 이라 터치 기기의 16px 글자로
 *  날짜 값과 달력 아이콘이 잘렸다(2026-12-17 반응형 점검). 대화상자는 body 포털이라 384px 미만에서는 폭이 곧 화면 폭이다 */
const FIELD_PAIR = 'grid grid-cols-1 gap-3 min-[24rem]:grid-cols-2'

/** 'YYYY-MM-DD' — 그 프로젝트 tz 의 날짜(앱 날짜 표기 관례) */
function fmtDate(iso: string, timeZone: string): string {
  return ymdIn(timeZone, new Date(iso))
}

export function AnnouncementsView({
  announcements,
  lastSeenAt,
  canEdit,
  projectId,
  timeZone,
}: {
  announcements: Announcement[]
  lastSeenAt: string | null
  canEdit: boolean
  projectId: string
  /** 프로젝트 calendar.timezone — '오늘'(게시 판정·폼 기본값)과 날짜 표기의 기준. 서버가 내려준다 */
  timeZone: string
}) {
  const { t } = useLocale()
  const today = todayIn(timeZone, new Date())
  const searchParams = useSearchParams()
  const [filter, setFilter] = useState<CategoryFilter>('all')
  // 챗봇 딥링크 ?focus= — 최초 마운트에서 해당 공지의 상세를 연다.
  // 비관리자는 게시 중인 공지만(게시 스코프 밖 공지 노출 방지). 무효 id는 조용히 무시.
  const [reading, setReading] = useState<Announcement | null>(() => {
    const focus = searchParams.get('focus')
    if (!focus) return null
    const target = announcements.find((a) => a.id === focus)
    if (!target) return null
    return canEdit || isPublishedNow(target, today) ? target : null
  })
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Announcement | null>(null)
  const [deleting, setDeleting] = useState<Announcement | null>(null)
  useBotPageContext({
    domain: 'announcements',
    projectId,
    selectedEntity: reading ? { type: 'announcement', id: reading.id } : null,
    filters: filter === 'all' ? {} : { category: filter },
  })

  // 게시 기간 스코프: 관리자는 예정·게시중·만료 전부(상태 배지로 구분), 일반 사용자는
  // 오늘 게시중인 것만 본다. 이후 카테고리 필터·읽음 처리 모두 이 스코프 위에서 동작.
  const scoped = useMemo(
    () => (canEdit ? announcements : announcements.filter((a) => isPublishedNow(a, today))),
    [announcements, canEdit, today],
  )

  // 방문 = 확인 처리: 렌더에 실제로 보인 가장 최신 공지 시각까지 읽음 처리(스냅샷 기준 —
  // 렌더~호출 사이에 도착한 공지는 안읽음 유지). refresh 하지 않음 — NEW 칩은 이번 방문
  // 동안 유지되고, 사이드바 배지는 다음 네비게이션의 재조회에서 사라진다.
  useEffect(() => {
    if (scoped.length === 0) return
    const latest = scoped.reduce((max, a) =>
      Date.parse(a.createdAt) > Date.parse(max.createdAt) ? a : max,
    ).createdAt
    markAnnouncementsSeen(projectId, latest).catch(() => {})
  }, [projectId, scoped])

  const visible = useMemo(() => {
    const base = filter === 'all' ? scoped : scoped.filter((a) => a.category === filter)
    return sortAnnouncements(base)
  }, [scoped, filter])

  function openWrite() {
    setEditing(null)
    setFormOpen(true)
  }
  function openEdit(a: Announcement) {
    setReading(null)
    setEditing(a)
    setFormOpen(true)
  }

  const tabs: { key: CategoryFilter; label: string }[] = [
    { key: 'all', label: t('ann.filter.all') },
    ...ANNOUNCEMENT_CATEGORIES.map((c) => ({ key: c, label: t(ANNOUNCEMENT_META[c].labelKey) })),
  ]

  useScreenOps(announcementsScreenAdapter({
    filter,
    setFilter: v => setFilter(v as CategoryFilter),
    filterOptions: tabs.map(tab => ({ value: tab.key, label: tab.label })),
    rows: visible.map(a => ({
      id: a.id,
      title: a.title,
      category: a.category,
      pinned: a.isPinned,
      publishFrom: a.publishFrom,
      publishTo: a.publishTo,
    })),
    openRead: id => {
      const target = visible.find(a => a.id === id)
      if (target) setReading(target)
    },
    openCreate: canEdit ? openWrite : null,
  }))

  // 문서 스크롤을 그대로 사용해 분류 탭과 등록 버튼이 제목 아래에 붙는다.
  return (
    <div className="card">
      <div data-frame-filters className="sticky z-10 flex flex-wrap items-center justify-between gap-3 rounded-t-(--radius-panel) border-b border-border bg-surface px-5 py-3 sm:px-6">
        <div>
          <h2 className="text-sm font-semibold text-fg">
            {/* 분류로 거르면 그 분류의 건수를 보여준다 — 머리 건수가 전체 기준이라 목록과 어긋났다(2026-10-12 UAT NOTI-17) */}
            {t('ann.boardTitle')} · {filter === 'all' ? scoped.length : `${visible.length}/${scoped.length}`}{t('ann.unitCount')}
          </h2>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedTabs tabs={tabs} value={filter} onChange={setFilter} size="sm" />
          {canEdit && (
            <button onClick={openWrite} className="btn btn-primary">
              <Plus className="h-4 w-4" />
              {t('ann.write')}
            </button>
          )}
        </div>
      </div>

      <div className="p-5 sm:p-6">
        {visible.length === 0 ? (
          <EmptyState
            icon={Megaphone}
            title={filter === 'all' ? t('ann.empty.title') : t('ann.empty.filtered')}
            description={filter === 'all' ? t('ann.empty.desc') : undefined}
            action={
              canEdit && filter === 'all' ? (
                <button onClick={openWrite} className="btn btn-primary">
                  <Plus className="h-4 w-4" />
                  {t('ann.write')}
                </button>
              ) : undefined
            }
          />
        ) : (
          <ul className="space-y-3">
            {visible.map((a) => (
              <li key={a.id}>
                <AnnouncementRow
                  item={a}
                  unread={isUnread(a, lastSeenAt)}
                  canEdit={canEdit}
                  today={today}
                  timeZone={timeZone}
                  onRead={() => setReading(a)}
                  onEdit={() => openEdit(a)}
                  onDelete={() => setDeleting(a)}
                />
              </li>
            ))}
          </ul>
        )}
      </div>

      <ReadModal
        item={reading}
        canEdit={canEdit}
        timeZone={timeZone}
        onClose={() => setReading(null)}
        onEdit={() => reading && openEdit(reading)}
        onDelete={() => {
          if (!reading) return
          setDeleting(reading)
          setReading(null)
        }}
      />
      <AnnouncementFormModal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        projectId={projectId}
        initial={editing}
        today={today}
      />
      <DeleteAnnouncementModal item={deleting} onClose={() => setDeleting(null)} />
    </div>
  )
}

function AnnouncementRow({
  item,
  unread,
  canEdit,
  today,
  timeZone,
  onRead,
  onEdit,
  onDelete,
}: {
  item: Announcement
  unread: boolean
  canEdit: boolean
  today: string
  timeZone: string
  onRead: () => void
  onEdit: () => void
  onDelete: () => void
}) {
  const { t } = useLocale()
  const meta = ANNOUNCEMENT_META[item.category]
  const edited = item.updatedAt !== item.createdAt
  // 게시중이 아닌(예정·만료) 공지는 관리자만 보므로, 그 상태를 배지로 알린다.
  const status = announcementStatus(item, today)
  const statusMeta = status !== 'active' ? ANNOUNCEMENT_STATUS_META[status] : null
  const period = item.publishFrom && item.publishTo ? `${item.publishFrom} ~ ${item.publishTo}` : null

  return (
    <div
      className={`group flex items-start gap-3 rounded-2xl border bg-surface p-4 transition-colors duration-(--motion-fast) hover:border-border-input hover:shadow-[var(--shadow-md)] ${item.isPinned ? 'border-action/40 bg-action-soft/30' : 'border-border'} ${status === 'expired' ? 'opacity-60' : ''}`}
    >
      <button onClick={onRead} className="flex min-w-0 flex-1 items-start gap-3 text-left">
        <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${meta.dot}`} />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-1.5">
            <span className={`chip ${meta.chip}`}>{t(meta.labelKey)}</span>
            {item.isPinned && (
              <span className="chip bg-pending-weak text-warning">
                <Pin className="h-3 w-3" />
                {t('ann.pinned')}
              </span>
            )}
            {unread && <span className="chip bg-warning/15 text-warning">{t('ann.new')}</span>}
            {statusMeta && <span className={`chip ${statusMeta.chip}`}>{t(statusMeta.labelKey)}</span>}
          </span>
          <span className="mt-1.5 block truncate text-[15px] font-semibold text-fg" title={item.title}>
            {item.title}
          </span>
          {item.body && (
            // `block` 을 같이 쓰면 line-clamp 의 display(-webkit-box)를 덮어 말줄임이 풀린다 — 긴 본문이 카드 하나를 화면 몇 배로 늘렸다(2026-10-12 UAT NOTI-15)
            <span className="mt-1 line-clamp-3 whitespace-pre-line [overflow-wrap:anywhere] text-[13px] leading-5 text-fg-secondary">{item.body}</span>
          )}
          <span className="mt-1.5 flex flex-wrap items-center gap-x-2 text-meta tabular-nums text-fg-muted">
            <span>
              {fmtDate(item.createdAt, timeZone)}
              {edited && t('ann.updatedSuffix')}
            </span>
            {period && (
              <span className="inline-flex items-center gap-1">
                <CalendarRange className="h-3 w-3" />
                {period}
              </span>
            )}
          </span>
        </span>
      </button>

      {canEdit && (
        <div className="flex shrink-0 items-center gap-1">
          <button
            onClick={onEdit}
            aria-label={`${item.title} ${t('common.edit')}`}
            className="flex h-7 w-7 items-center justify-center rounded-lg border border-border text-fg-muted transition hover:border-border-input hover:text-fg"
          >
            <Pencil className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={onDelete}
            aria-label={`${item.title} ${t('common.delete')}`}
            className="flex h-7 w-7 items-center justify-center rounded-lg border border-border text-fg-muted transition hover:border-danger hover:text-danger"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  )
}

function ReadModal({
  item,
  canEdit,
  timeZone,
  onClose,
  onEdit,
  onDelete,
}: {
  item: Announcement | null
  canEdit: boolean
  timeZone: string
  onClose: () => void
  onEdit: () => void
  onDelete: () => void
}) {
  const { t } = useLocale()
  const meta = item ? ANNOUNCEMENT_META[item.category] : null

  return (
    <Modal
      open={!!item}
      onClose={onClose}
      eyebrow={t('nav.announcements')}
      title={item?.title ?? ''}
      size="lg"
      footer={
        <>
          {canEdit && (
            <button
              onClick={onDelete}
              className="btn bg-danger text-danger-fg transition hover:brightness-105"
            >
              <Trash2 className="h-4 w-4" />
              {t('common.delete')}
            </button>
          )}
          {canEdit && (
            <button onClick={onEdit} className="btn btn-ghost">
              <Pencil className="h-4 w-4" />
              {t('common.edit')}
            </button>
          )}
          <button onClick={onClose} className="btn btn-primary">
            {t('common.close')}
          </button>
        </>
      }
    >
      {item && meta && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={`chip ${meta.chip}`}>{t(meta.labelKey)}</span>
            {item.isPinned && (
              <span className="chip bg-pending-weak text-warning">
                <Pin className="h-3 w-3" />
                {t('ann.pinned')}
              </span>
            )}
            <span className="text-meta tabular-nums text-fg-muted">
              {fmtDate(item.createdAt, timeZone)}
              {item.updatedAt !== item.createdAt && t('ann.updatedSuffix')}
            </span>
          </div>
          {item.publishFrom && item.publishTo && (
            <div className="flex items-center gap-1.5 text-[12px] tabular-nums text-fg-secondary">
              <CalendarRange className="h-3.5 w-3.5 text-fg-muted" />
              <span className="font-medium text-fg-muted">{t('ann.periodLabel')}</span>
              {item.publishFrom} ~ {item.publishTo}
            </div>
          )}
          <p className="whitespace-pre-wrap [overflow-wrap:anywhere] text-sm leading-6 text-fg">{item.body || '—'}</p>
        </div>
      )}
    </Modal>
  )
}

export function AnnouncementFormModal({
  open,
  onClose,
  projectId,
  initial,
  today,
}: {
  open: boolean
  onClose: () => void
  projectId: string
  initial: Announcement | null
  /** 그 프로젝트 tz 의 오늘 — 게시 시작일·마일스톤 기본값(date-only) */
  today: string
}) {
  const router = useRouter()
  const { t } = useLocale()
  const isEdit = !!initial
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [category, setCategory] = useState<AnnouncementCategory>('general')
  const [isPinned, setIsPinned] = useState(false)
  const [publishFrom, setPublishFrom] = useState('')
  const [publishTo, setPublishTo] = useState('')
  // 마일스톤 표시(0091) — 체크가 켜져 있을 때만 milestoneDate 를 실어 보낸다(꺼지면 null 로 저장 → 타임라인에서 사라짐).
  const [showMilestone, setShowMilestone] = useState(false)
  const [milestoneDate, setMilestoneDate] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  useEffect(() => {
    if (!open) return
    setTitle(initial?.title ?? '')
    setBody(initial?.body ?? '')
    setCategory(initial?.category ?? 'general')
    setIsPinned(initial?.isPinned ?? false)
    // 신규·legacy(기간 없음) 공지는 시작일을 오늘로 기본, 종료일은 직접 지정하도록 비운다.
    setPublishFrom(initial?.publishFrom ?? today)
    setPublishTo(initial?.publishTo ?? '')
    setShowMilestone(!!initial?.milestoneDate)
    setMilestoneDate(initial?.milestoneDate ?? '')
    setError(null)
  }, [open, initial, today])

  const dirty = useModalDirty(open, { title, body, category, isPinned, publishFrom, publishTo, showMilestone, milestoneDate }, [initial, today])

  function submit() {
    if (!title.trim()) {
      setError(t('ann.err.titleRequired'))
      return
    }
    if (!publishFrom || !publishTo) {
      setError(t('ann.err.periodRequired'))
      return
    }
    if (publishFrom > publishTo) {
      setError(t('ann.err.periodOrder'))
      return
    }
    if (showMilestone && !milestoneDate) {
      setError(t('ann.err.milestoneDate'))
      return
    }
    const input = {
      title: title.trim(), body, category, isPinned, publishFrom, publishTo,
      milestoneDate: showMilestone ? milestoneDate : null,
    }
    startTransition(async () => {
      const res = isEdit
        ? await updateAnnouncement(initial!.id, input)
        : await createAnnouncement(projectId, input)
      if (res.ok) {
        onClose()
        router.refresh()
      } else {
        setError(res.error ?? t('ann.err.saveFailed'))
      }
    })
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={isEdit ? t('ann.edit') : t('ann.write')}
      size="lg"
      dirty={dirty && !pending}
      notice={error ? (
        <div role="alert" className="flex items-center gap-2 rounded-xl border border-danger/40 bg-danger-weak px-3 py-2.5 text-xs font-medium text-danger">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          {/* 서버 오류 문구에 끊을 곳 없는 긴 토큰이 들어도 대화상자 안에서 줄바꿈한다(2026-12-17 반응형 점검) */}
          <span className="min-w-0 [overflow-wrap:anywhere]">{error}</span>
        </div>
      ) : undefined}
      footer={
        <>
          <button onClick={onClose} className="btn btn-ghost" disabled={pending}>
            {t('common.cancel')}
          </button>
          <button onClick={submit} className="btn btn-primary" disabled={pending}>
            {pending ? t('ann.saving') : isEdit ? t('common.save') : t('ann.write')}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <label className="block">
          <span className="mb-1.5 block text-xs font-semibold text-fg-secondary">{t('ann.form.title')} *</span>
          <input
            className="app-input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={t('ann.form.titlePh')}
            maxLength={200}
            autoFocus
          />
        </label>

        <div className={FIELD_PAIR}>
          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold text-fg-secondary">{t('ann.form.category')}</span>
            <select
              className="app-input"
              value={category}
              onChange={(e) => setCategory(e.target.value as AnnouncementCategory)}
            >
              {ANNOUNCEMENT_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {t(ANNOUNCEMENT_META[c].labelKey)}
                </option>
              ))}
            </select>
          </label>

          <label className="flex items-end gap-2 pb-2.5">
            <input
              type="checkbox"
              checked={isPinned}
              onChange={(e) => setIsPinned(e.target.checked)}
              className="h-4 w-4 accent-action"
            />
            <span className="inline-flex items-center gap-1 text-sm font-medium text-fg">
              <Pin className="h-3.5 w-3.5 text-fg-muted" />
              {t('ann.form.pin')}
            </span>
          </label>
        </div>

        <div>
          <span className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-fg-secondary">
            <CalendarRange className="h-3.5 w-3.5" />
            {t('ann.form.period')}
          </span>
          <div className={FIELD_PAIR}>
            <label className="block">
              <span className="mb-1 block text-meta font-medium text-fg-muted">{t('ann.form.publishFrom')} *</span>
              <input
                type="date"
                className="app-input"
                value={publishFrom}
                max={publishTo || undefined}
                onChange={(e) => setPublishFrom(e.target.value)}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-meta font-medium text-fg-muted">{t('ann.form.publishTo')} *</span>
              <input
                type="date"
                className="app-input"
                value={publishTo}
                min={publishFrom || undefined}
                onChange={(e) => setPublishTo(e.target.value)}
              />
            </label>
          </div>
          <p className="mt-1.5 text-meta leading-4 text-fg-muted">{t('ann.form.periodHint')}</p>
        </div>

        {/* 마일스톤 표시 — 체크 시 날짜 입력이 열린다(기본값 = 게시 종료일: 행사 공지는 대개 행사일까지 게시한다).
            표시 토글은 JSX 조건부 렌더 — 상태 변형 display 유틸은 안전망에 진다. */}
        <div>
          {/* 줄 전체(최소 24px)가 누름 자리 — 글 한 줄(20px)만 눌렸다(2026-12-17 반응형 점검) */}
          <label className="flex min-h-6 w-fit items-center gap-2">
            <input
              type="checkbox"
              checked={showMilestone}
              onChange={(e) => {
                const on = e.target.checked
                setShowMilestone(on)
                if (on && !milestoneDate) setMilestoneDate(publishTo || publishFrom || today)
              }}
              className="h-4 w-4 accent-action"
            />
            <span className="inline-flex items-center gap-1 text-sm font-medium text-fg">
              <Flag className="h-3.5 w-3.5 text-fg-muted" />
              {t('ann.form.milestone')}
            </span>
          </label>
          {showMilestone && (
            <label className="mt-2 block">
              <span className="mb-1 block text-meta font-medium text-fg-muted">{t('ann.form.milestoneDate')}</span>
              <input
                type="date"
                className="app-input"
                value={milestoneDate}
                onChange={(e) => setMilestoneDate(e.target.value)}
              />
            </label>
          )}
          <p className="mt-1.5 text-meta leading-4 text-fg-muted">{t('ann.form.milestoneHint')}</p>
        </div>

        <label className="block">
          <span className="mb-1.5 block text-xs font-semibold text-fg-secondary">{t('ann.form.body')}</span>
          <textarea
            className="app-textarea"
            rows={8}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder={t('ann.form.bodyPh')}
          />
        </label>
      </div>
    </Modal>
  )
}

function DeleteAnnouncementModal({ item, onClose }: { item: Announcement | null; onClose: () => void }) {
  const router = useRouter()
  const { t } = useLocale()
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  useEffect(() => {
    if (item) setError(null)
  }, [item])

  function confirm() {
    if (!item) return
    startTransition(async () => {
      const res = await deleteAnnouncement(item.id)
      if (res.ok) {
        onClose()
        router.refresh()
      } else {
        setError(res.error ?? t('ann.err.deleteFailed'))
      }
    })
  }

  return (
    <Modal
      open={!!item}
      onClose={onClose}
      title={t('ann.deleteTitle')}
      footer={
        <>
          <button onClick={onClose} className="btn btn-ghost" disabled={pending}>
            {t('common.cancel')}
          </button>
          <button
            onClick={confirm}
            disabled={pending}
            className="btn bg-danger text-danger-fg transition hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {pending ? t('ann.deleting') : t('common.delete')}
          </button>
        </>
      }
    >
      <p className="text-sm leading-6 text-fg-secondary">
        <strong className="text-fg">{item?.title}</strong>
        {t('ann.deleteConfirmSuffix')}
      </p>
      {error && (
        <div className="mt-4 flex items-center gap-2 rounded-xl border border-danger/40 bg-danger-weak px-3 py-2.5 text-xs font-medium text-danger">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          {error}
        </div>
      )}
    </Modal>
  )
}
