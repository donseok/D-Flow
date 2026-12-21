'use client'

import type { ReactNode } from 'react'
import { useRightRailOptional } from '@/components/app/RightRail'
import { useLocale } from '@/components/providers/LocaleProvider'
import { RobotMascot } from './RobotMascot'

let preloaded = false
/** AI 버튼에 마우스를 올리거나 초점을 둘 때 본체 청크를 미리 받아 클릭 직후 지연을 없앤다. */
export function preloadAssistantChat(): void {
  if (preloaded) return
  preloaded = true
  void import('./AssistantChat')
}

/**
 * 전역 바의 AI 아이콘(1024 이상 — D33). 탐침이 통과했을 때만 버튼을 내고, 누르면 레일 점유자를 'ai' 로 바꾼다.
 * AssistantChat 본체(2,400줄+)를 AppShell 공통 번들에 끌어들이지 않으려고 가벼운 모듈로 분리했다.
 */
export function useAiRailButton(): ReactNode | null {
  const rail = useRightRailOptional()
  const { t } = useLocale()
  if (!rail?.aiAvailable) return null
  const active = rail.occupant === 'ai'
  return (
    <button
      type="button"
      data-ai-open
      aria-label={t('chat.open')}
      aria-expanded={active}
      onMouseEnter={preloadAssistantChat}
      onFocus={preloadAssistantChat}
      onClick={() => (active ? rail.close('ai') : rail.open('ai'))}
      className={`inline-flex h-8 items-center gap-1.5 rounded-(--radius-control) border px-2.5 text-xs font-semibold transition duration-(--motion-fast) ${
        active
          ? 'border-action/30 bg-action-soft text-action'
          : 'border-border bg-surface text-fg-secondary hover:border-border-input hover:bg-surface-hover hover:text-fg'
      }`}
    >
      <RobotMascot className="h-5 w-5 shrink-0 ring-1 ring-action/20" label={t('chat.open')} />
      <span>{t('chat.panel.aiBadge')}</span>
    </button>
  )
}
