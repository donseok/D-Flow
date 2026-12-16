'use client'

import { useState, useRef, useEffect, type DragEvent, type KeyboardEvent } from 'react'
import { CalendarRange, GripVertical, Minus, Plus, Check, RotateCcw, Play, Loader2, AlertCircle, RotateCw, X, ArrowRightLeft } from 'lucide-react'
import type { ComputedItem } from '@/lib/domain/types'
import type { DueSignal, ProgressBucket } from '@/lib/domain/kanban'
import { ProgressBar } from '@/components/ui/ProgressBar'
import { OwnerBadges, STATUS } from '@/components/wbs/shared'
import { useLocale } from '@/components/providers/LocaleProvider'

/** 이동 메뉴의 어림 높이(항목 다섯 × 32 + 여백)와 최소 폭 — 열 방향(아래·위)과 화면 끝 맞춤에 쓴다 */
const MENU_EST_H = 176
const MENU_MIN_W = 130

/** 칸반 카드 — 실행 보드용. 본문 클릭=WBS 딥링크, 진행중은 +/− 스텝퍼, 시작전=착수, 완료=재개.
 *  드래그(진행 뷰·편집권한)로 버킷 이동. 이동 실패 시 의도한 위치 보존 및 재시도 액션 제공(D6-§2-kanban).
 *  흐름/진행 뷰 키보드·접근성 지원 카드 이동 메뉴 지원. */
export function KanbanCard({
  card, bucket, pathLabel, due,
  draggable = false, dragging = false, editable = false, saving = false, failed,
  stageOptions, onMoveStage,
  bucketOptions, onMoveBucket,
  onApprove,
  onOpen, onStart, onStep, onComplete, onReopen, onDragStart, onDragEnd,
}: {
  card: ComputedItem
  bucket: ProgressBucket
  pathLabel?: string
  due?: DueSignal
  draggable?: boolean
  dragging?: boolean
  editable?: boolean
  saving?: boolean
  /** 이동 실패 상태 및 재시도/취소 액션 (D6-§2-kanban) */
  failed?: {
    error: string
    onRetry: () => void
    onDismiss: () => void
  }
  /** 단계 이동 옵션 (흐름 뷰) */
  stageOptions?: { key: string; label: string; current: boolean }[]
  onMoveStage?: (key: string) => void
  /** 진행 버킷 이동 옵션 (진행 뷰) */
  bucketOptions?: { key: ProgressBucket; label: string; current: boolean }[]
  onMoveBucket?: (key: ProgressBucket) => void
  /** 승인 액션 (im 단계) */
  onApprove?: () => void
  onOpen?: () => void
  onStart?: () => void
  onStep?: (delta: number) => void
  onComplete?: () => void
  onReopen?: () => void
  onDragStart?: (e: DragEvent<HTMLDivElement>) => void
  onDragEnd?: (e: DragEvent<HTMLDivElement>) => void
}) {
  const { t } = useLocale()
  const accent = STATUS[card.status].bar
  const pct = Math.round(card.rolledActualPct)
  const stop = (e: { stopPropagation: () => void }) => e.stopPropagation()
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const popRef = useRef<HTMLDivElement>(null)
  // 메뉴는 화면 좌표(fixed)에 띄운다 — 카드(overflow-hidden)·기둥(세로 스크롤 상자) 안의 absolute 메뉴는 그 상자에 잘려
  // 기둥 맨 위 카드에서는 위로 연 메뉴가 통째로 보이지 않았다(2026-12-17 반응형 점검). 열 때 트리거 자리를 재고, 아래 자리가
  // 모자라면 위로 연다. 창 크기·스크롤이 바뀌면 트리거를 따라가지 않고 닫는다(잰 좌표가 낡는다)
  const [menuPos, setMenuPos] = useState<React.CSSProperties | null>(null)
  // 열 때의 트리거 자리 — 스크롤이 와도 트리거가 실제로 움직였을 때만 닫는다. 누르기 직전에 생긴 스크롤(초점이 단추를 화면 안으로
  // 끌어온 것)의 이벤트는 메뉴가 열린 뒤에 도착해, 열자마자 닫혔다
  const anchorRef = useRef<DOMRect | null>(null)
  const openMenu = () => {
    const r = triggerRef.current?.getBoundingClientRect()
    anchorRef.current = r ?? null
    if (!r) { setMenuOpen(true); return }
    const vw = window.innerWidth, vh = window.innerHeight
    const below = vh - r.bottom, above = r.top
    const down = below >= MENU_EST_H || below >= above
    setMenuPos({
      position: 'fixed',
      // 오른쪽 끝을 트리거에 맞추되 화면 양끝 8px 안에 둔다
      right: Math.min(Math.max(8, vw - r.right), Math.max(8, vw - 8 - MENU_MIN_W)),
      ...(down ? { top: r.bottom + 4 } : { bottom: vh - r.top + 4 }),
      maxHeight: Math.max(96, (down ? below : above) - 12),
      maxWidth: vw - 16,
    })
    setMenuOpen(true)
  }

  useEffect(() => {
    if (!menuOpen) return
    const handleClickOutside = (e: MouseEvent | TouchEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false)
      }
    }
    const handleKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpen(false)
      }
    }
    const close = () => setMenuOpen(false)
    // 메뉴 자신의 스크롤(항목이 많아 max-height 에 걸린 경우)은 닫는 이유가 아니다. 그 밖의 스크롤은 트리거가 움직였을 때만 닫는다
    const onScroll = (e: Event) => {
      if (popRef.current?.contains(e.target as Node)) return
      const was = anchorRef.current
      const now = triggerRef.current?.getBoundingClientRect()
      if (!was || !now || Math.abs(now.top - was.top) > 2 || Math.abs(now.left - was.left) > 2) setMenuOpen(false)
    }
    document.addEventListener('mousedown', handleClickOutside)
    document.addEventListener('keydown', handleKeyDown)
    window.addEventListener('resize', close)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      document.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('resize', close)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [menuOpen])

  const openKey = onOpen
    ? (e: KeyboardEvent<HTMLDivElement>) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen() } }
    : undefined

  const dueBadge = due && (
    <span className={`badge ${due.kind === 'overdue' ? 'bg-danger-weak text-danger font-semibold' : 'bg-surface-subtle text-fg-secondary'}`}>
      {due.kind === 'overdue'
        ? `${t('kanban.overduePrefix')}${due.days}${t('kanban.overdueSuffix')}`
        : due.days === 0 ? t('kanban.ddayToday') : `${t('kanban.ddayPrefix')}${due.days}`}
    </span>
  )

  return (
    <div
      draggable={draggable}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      className={`group relative shrink-0 overflow-hidden rounded-xl border p-3.5 transition duration-(--motion-fast)
        ${failed ? 'border-warning/80 bg-warning/5 ring-1 ring-warning/30' : 'border-border/80 bg-surface'}
        ${draggable ? 'cursor-grab select-none hover:border-border-input active:cursor-grabbing' : ''}
        ${dragging ? 'opacity-40' : ''}`}
    >
      <span className={`absolute inset-y-0 left-0 w-1 ${accent}`} aria-hidden />
      {draggable && (
        <GripVertical className="pointer-events-none absolute right-2 top-2 h-3.5 w-3.5 text-fg-muted opacity-0 transition group-hover:opacity-100" aria-hidden />
      )}

      {/* 본문(클릭=WBS 딥링크) */}
      <div
        data-card-body
        role={onOpen ? 'button' : undefined}
        tabIndex={onOpen ? 0 : undefined}
        aria-label={onOpen ? `${card.name} — ${t('kanban.card.actual')} ${pct}%. ${t('kanban.openInWbs')}` : undefined}
        onClick={onOpen}
        onKeyDown={openKey}
        className={`pl-1.5 ${onOpen ? 'cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus rounded' : ''}`}
      >
        {pathLabel && <p className="mb-1 truncate text-meta font-medium text-fg-muted" title={pathLabel}>{pathLabel}</p>}
        <p className="line-clamp-2 text-[13px] font-semibold leading-snug text-fg" title={card.name}>{card.name}</p>

        <div className="mt-2 flex items-center gap-2 text-meta text-fg-muted">
          <CalendarRange className="h-3 w-3 shrink-0" />
          <span className="tabular-nums">{card.plannedEnd ?? '—'}</span>
          {dueBadge}
        </div>

        <div className="mt-3 flex items-center gap-2">
          <ProgressBar value={card.rolledActualPct} tone={accent} height="h-1.5" label={`${card.name} ${t('kanban.card.actual')}`} />
          <span className="shrink-0 text-meta font-semibold tabular-nums text-fg-secondary">{pct}%</span>
        </div>

        <div className="mt-3 flex items-center justify-between gap-2">
          <OwnerBadges owners={card.owners} />
          {saving && <Loader2 className="h-3.5 w-3.5 animate-spin text-fg-muted" aria-label={t('kanban.saving')} />}
        </div>
      </div>

      {/* 액션 행(편집 권한 · 진행 뷰 또는 흐름 뷰). 본문 클릭과 분리 위해 stopPropagation. */}
      {editable && (
        <div className="mt-2.5 flex items-center gap-1.5 border-t border-border/60 pt-2.5" onClick={stop}>
          {bucket === 'not_started' && onStart && (
            <button className="btn btn-ghost h-7 px-2 text-[12px] gap-1" disabled={saving} onClick={onStart}><Play className="h-3.5 w-3.5" />{t('kanban.start')}</button>
          )}
          {bucket === 'in_progress' && (
            <>
              {onStep && <button className="btn btn-ghost h-7 px-2 text-[12px]" aria-label={t('kanban.decrease')} disabled={saving} onClick={() => onStep(-10)}><Minus className="h-3.5 w-3.5" /></button>}
              {onStep && <button className="btn btn-ghost h-7 px-2 text-[12px]" aria-label={t('kanban.increase')} disabled={saving} onClick={() => onStep(10)}><Plus className="h-3.5 w-3.5" /></button>}
              {onComplete && <button className="btn btn-ghost h-7 px-2 text-[12px] gap-1 text-success" disabled={saving} onClick={onComplete}><Check className="h-3.5 w-3.5" />{t('kanban.complete')}</button>}
            </>
          )}
          {bucket === 'done' && onReopen && (
            <button className="btn btn-ghost h-7 px-2 text-[12px] gap-1" disabled={saving} onClick={onReopen}><RotateCcw className="h-3.5 w-3.5" />{t('kanban.reopen')}</button>
          )}

          {/* 흐름 뷰 im 단계 전용 승인 버튼 */}
          {onApprove && (
            <button
              type="button"
              className="btn btn-ghost h-7 px-2 text-[12px] gap-1 text-action font-medium"
              disabled={saving}
              onClick={onApprove}
              data-testid="kanban-card-approve-btn"
            >
              <Check className="h-3.5 w-3.5" />
              <span>{t('wbs.approveStepDefault')}</span>
            </button>
          )}

          {/* 이동 드롭다운 메뉴 (흐름 단계 이동 또는 진행 버킷 이동) */}
          {((stageOptions && onMoveStage) || (bucketOptions && onMoveBucket)) && (
            <div className="relative ml-auto inline-block" ref={menuRef}>
              <button
                ref={triggerRef}
                type="button"
                className="btn btn-ghost h-7 px-2 text-[12px] gap-1 text-fg-secondary hover:text-fg"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                aria-label={t('kanban.moveMenuAria').replace('{name}', () => card.name)}
                disabled={saving}
                onClick={() => (menuOpen ? setMenuOpen(false) : openMenu())}
                data-testid="kanban-card-move-trigger"
              >
                <ArrowRightLeft className="h-3.5 w-3.5" />
                <span>{t('kanban.move')}</span>
              </button>
              {menuOpen && (
                <div
                  ref={popRef}
                  role="menu"
                  aria-label={t('kanban.moveSelectAria').replace('{name}', () => card.name)}
                  // 좌표를 못 쟀으면(테스트 환경 등) 종전 자리(트리거 위)에 그린다
                  style={menuPos ?? undefined}
                  className={`${menuPos ? '' : 'absolute right-0 bottom-full mb-1'} z-30 min-w-[130px] overflow-y-auto rounded-xl border border-border bg-surface p-1 shadow-lg`}
                >
                  {stageOptions && onMoveStage && stageOptions.map(opt => (
                    <button
                      key={opt.key}
                      type="button"
                      role="menuitem"
                      disabled={opt.current || saving}
                      aria-current={opt.current ? 'true' : undefined}
                      className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition
                        ${opt.current ? 'bg-surface-subtle font-medium text-fg-muted cursor-default' : 'text-fg hover:bg-surface-hover hover:text-fg'}`}
                      onClick={() => {
                        setMenuOpen(false)
                        onMoveStage(opt.key)
                      }}
                      data-testid={`kanban-card-move-stage-${opt.key}`}
                    >
                      <span>{opt.label}</span>
                      {opt.current && <Check className="h-3.5 w-3.5 text-action" />}
                    </button>
                  ))}
                  {bucketOptions && onMoveBucket && bucketOptions.map(opt => (
                    <button
                      key={opt.key}
                      type="button"
                      role="menuitem"
                      disabled={opt.current || saving}
                      aria-current={opt.current ? 'true' : undefined}
                      className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition
                        ${opt.current ? 'bg-surface-subtle font-medium text-fg-muted cursor-default' : 'text-fg hover:bg-surface-hover hover:text-fg'}`}
                      onClick={() => {
                        setMenuOpen(false)
                        onMoveBucket(opt.key)
                      }}
                      data-testid={`kanban-card-move-bucket-${opt.key}`}
                    >
                      <span>{opt.label}</span>
                      {opt.current && <Check className="h-3.5 w-3.5 text-action" />}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* 이동 실패 및 재시도 액션 (D6-§2-kanban) */}
      {failed && (
        <div data-testid="kanban-failed-move" className="mt-2.5 rounded-lg bg-surface border border-warning/30 p-2 text-xs" onClick={stop}>
          <div className="flex items-start gap-1.5 text-warning font-medium">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span className="leading-tight">{failed.error || t('kanban.moveSaveFailed')}</span>
          </div>
          <div className="mt-2 flex items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={failed.onDismiss}
              className="inline-flex items-center gap-1 rounded px-2 py-1 text-fg-secondary hover:bg-surface-hover text-xs"
            >
              <X className="h-3 w-3" />
              <span>{t('kanban.moveRevert')}</span>
            </button>
            <button
              type="button"
              onClick={failed.onRetry}
              disabled={saving}
              className="inline-flex items-center gap-1 rounded bg-warning text-warning-fg font-medium px-2 py-1 text-xs hover:bg-warning/90"
            >
              <RotateCw className={`h-3 w-3 ${saving ? 'animate-spin' : ''}`} />
              <span>{t('kanban.moveRetry')}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
