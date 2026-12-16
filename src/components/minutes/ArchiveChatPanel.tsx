'use client'
import { useEffect, useRef } from 'react'
import { Bot, RotateCcw, X } from 'lucide-react'
import type { TeamCode } from '@/lib/domain/types'
import { useLocale } from '@/components/providers/LocaleProvider'
import { ChatBubble, ChatComposer, TypingBubble, useMinutesChat } from './MinuteChatPanel'
import { linkifyMinutePaths } from './linkify'

export function ArchiveChatPanel({
  open, onClose, workspaceId, team, from, to,
}: {
  open: boolean
  onClose: () => void
  /** 보관함 Q&A 의 범위(D26, 과제 34) — 회의록 화면의 슬러그 워크스페이스. 서버가 소속을 확인한다 */
  workspaceId: string
  team: TeamCode | null
  from: string | null
  to: string | null
}) {
  const { t } = useLocale()
  const { messages, loading, send, reset } = useMinutesChat((message, history) => ({
    mode: 'archive', message, history, workspaceId, filters: { team, from, to },
  }))

  // onClose는 소비자가 인라인 화살표로 넘기는 게 보통이라 identity가 렌더마다 바뀐다 —
  // 최신 참조는 ref로 읽고 effect는 open 전환에만 반응한다(Modal과 동일 패턴).
  const onCloseRef = useRef(onClose)
  useEffect(() => { onCloseRef.current = onClose }, [onClose])
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onCloseRef.current() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open])

  if (!open) return null
  return (
    // 층 --z-modal(150, D56 — '--z-modal 계열'): 셸 70·팝오버 100·오버레이 110·전체 화면 120·AI 어시스턴트 120~130 위.
    // 이 패널 안에서 여는 모달은 body 끝에 포털되어 문서 순서로 이 패널 위에 온다(같은 층).
    <div className="fixed inset-0 z-(--z-modal)" role="dialog" aria-modal="true" aria-label={t('min.chat.archive.title')}>
      <div data-backdrop className="absolute inset-0 bg-black/30 backdrop-blur-[1px]" onClick={onClose} aria-hidden />
      <div className="absolute bottom-3 right-3 top-3 flex w-[min(28rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-3xl border border-border bg-surface shadow-[var(--shadow-xl)] animate-[slidein_.18s_ease-out]">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <span className="inline-flex items-center gap-1.5 text-sm font-semibold">
            <Bot className="h-4 w-4 text-action" />{t('min.chat.archive.title')}
          </span>
          {/* 초기화·닫기 — 누르는 자리 24px(전에는 16px, 2026-12-17 반응형 점검). -my-1 로 머리 줄 높이는 그대로 */}
          <span className="-my-1 inline-flex items-center gap-1">
            <button onClick={reset} disabled={loading || messages.length === 0}
              className="rounded-md p-1 text-fg-muted hover:text-fg disabled:opacity-40"
              title={t('min.chat.reset')} aria-label={t('min.chat.reset')}>
              <RotateCcw className="h-4 w-4" />
            </button>
            <button onClick={onClose} className="rounded-md p-1 text-fg-muted hover:text-fg" aria-label={t('common.close')}>
              <X className="h-4 w-4" />
            </button>
          </span>
        </div>
        <div className="flex-1 space-y-2 overflow-y-auto p-3">
          {messages.map(m => (
            <ChatBubble key={m.id} role={m.role} content={m.content} renderContent={linkifyMinutePaths} />
          ))}
          {loading && messages[messages.length - 1]?.role !== 'assistant' && <TypingBubble />}
        </div>
        <ChatComposer onSend={send} loading={loading} />
      </div>
    </div>
  )
}
