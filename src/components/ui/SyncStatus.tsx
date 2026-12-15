'use client'

import { useSyncExternalStore, useCallback } from 'react'
import { Loader2, AlertCircle, WifiOff, Check, PencilLine } from 'lucide-react'
import { editSessionStore, type SyncSummary } from '@/lib/sync/editSession'
import { useLocale } from '@/components/providers/LocaleProvider'
import { KO_LOCALE } from '@/lib/i18n/format'

const SERVER_SUMMARY: SyncSummary = {
  connectionState: 'online', editingCount: 0, savingCount: 0, failedCount: 0, conflictCount: 0,
  outcomeUnknownCount: 0, lastSavedAt: null, needsAttentionCount: 0, isFullySynced: true,
}

export function useSyncStatus(): SyncSummary {
  const subscribe = useCallback((onStoreChange: () => void) => {
    return editSessionStore.subscribe(onStoreChange)
  }, [])

  const getSnapshot = useCallback(() => {
    return editSessionStore.getSummary()
  }, [])

  const getServerSnapshot = useCallback(() => {
    return SERVER_SUMMARY
  }, [])

  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)
}

// 시간대를 주지 않으면 보는 사람 브라우저의 시간대다 — 방금 저장한 시각은 그 사람의 시계와 맞아야 한다(UTC 로 적으면 한국에서 9시간 어긋난다).
// 서버는 lastSavedAt 이 없어 시각을 그리지 않으므로 수화 불일치가 생기지 않는다.
function formatTime(timestamp: number | null, timeZone?: string): string {
  if (!timestamp) return ''
  return new Intl.DateTimeFormat(KO_LOCALE, {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone,
  }).format(new Date(timestamp))
}

export function SyncStatus({ className = '', timeZone }: { className?: string; timeZone?: string }) {
  const summary = useSyncStatus()
  const { t } = useLocale()

  // 1. 오프라인 상태
  if (summary.connectionState === 'offline') {
    const timeStr = formatTime(summary.lastSavedAt, timeZone)
    return (
      <div
        role="status"
        aria-live="polite"
        className={`flex items-center gap-1.5 text-xs text-warning ${className}`}
        title={t('ui.sync.offlineTitle')}
      >
        <WifiOff size={14} className="shrink-0 text-warning" aria-hidden="true" />
        <span>{t('ui.sync.offline')}{timeStr && <span className="sr-only sm:not-sr-only">{t('ui.sync.lastChecked').replace('{time}', timeStr)}</span>}</span>
      </div>
    )
  }

  // 2. 오류 / 충돌 / 확인 필요 상태
  if (summary.needsAttentionCount > 0) {
    return (
      <div
        role="status"
        aria-live="assertive"
        className={`flex items-center gap-1.5 text-xs font-medium text-warning ${className}`}
        title={t('ui.sync.attentionTitle')}
      >
        <AlertCircle size={14} className="text-warning shrink-0" aria-hidden="true" />
        <span>{t('ui.sync.attention').replace('{n}', String(summary.needsAttentionCount))}</span>
      </div>
    )
  }

  // 3. 저장 중 상태
  if (summary.savingCount > 0) {
    return (
      <div
        role="status"
        aria-live="polite"
        className={`flex items-center gap-1.5 text-xs text-fg-secondary ${className}`}
      >
        <Loader2 size={13} className="animate-spin text-fg-secondary" aria-hidden="true" />
        <span>{t('ui.sync.saving')}</span>
      </div>
    )
  }

  // 4. 저장 전 초안 — 미저장이 남아 있는 동안은 '동기화됨'을 보이지 않는다(§5.8.3)
  if (summary.editingCount > 0) {
    return (
      <div
        role="status"
        aria-live="polite"
        className={`flex items-center gap-1.5 text-xs text-fg-secondary ${className}`}
        title={t('ui.sync.editingTitle')}
      >
        <PencilLine size={13} className="text-fg-secondary" aria-hidden="true" />
        <span>{t('ui.sync.editing').replace('{n}', String(summary.editingCount))}</span>
      </div>
    )
  }

  // 5. 동기화 완료 상태
  if (summary.isFullySynced && summary.lastSavedAt) {
    const timeStr = formatTime(summary.lastSavedAt, timeZone)
    return (
      <div
        role="status"
        aria-live="polite"
        className={`flex items-center gap-1.5 text-xs text-fg-muted ${className}`}
      >
        <Check size={13} className="text-success" aria-hidden="true" />
        {/* 좁은 화면(640 미만)에서는 표시만 남긴다 — 글자가 전역 바의 범위 이름 자리를 다 가져간다. 주의가 필요한 상태(저장 전·확인 필요·오프라인)는 글자를 그대로 둔다 */}
        <span className="sr-only sm:not-sr-only">{t('ui.sync.synced')}{timeStr ? ` · ${timeStr}` : ''}</span>
      </div>
    )
  }

  return null
}
