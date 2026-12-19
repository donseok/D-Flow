'use client'

/* ── 「이 화면 할 일」 목록 칸(스펙 2026-12-20 §5) — AI 를 부르지 않고 넣는 채팅 칸이다(이력에도 들어가지 않는다).
   줄마다 제목 + [따라하기](각본이 있을 때) + [대신 해 줘], 마지막 줄 「이 화면 설명해 줘」. 보내기·따라하기는 호출부가 한다. ── */
import { ListChecks } from 'lucide-react'
import { useLocale } from '@/components/providers/LocaleProvider'
import type { ScreenTaskItem } from '@/lib/ai/hints/screen-tasks'
import type { ScreenGuide } from '@/lib/manual/hints'

const BTN =
  'shrink-0 rounded-(--radius-control) border border-border bg-surface px-2 py-1 text-xs font-medium text-fg-secondary transition duration-(--motion-fast) hover:border-border-input hover:bg-surface-hover hover:text-fg disabled:opacity-50'

export function ScreenTasksCard({ screenName, items, disabled, stale = false, onSend, onGuide }: {
  screenName: string
  items: readonly ScreenTaskItem[]
  /** 응답 중 — 모든 단추를 막는다 */
  disabled: boolean
  /** 다른 화면에서 만든 목록 — 모든 단추를 막고 다시 누르라고 알린다(그 화면의 각본·일이 지금 화면에 맞지 않는다) */
  stale?: boolean
  /** 입력칸에서 보내기와 같은 길로 보낸다 */
  onSend: (text: string) => void
  onGuide: (guide: ScreenGuide) => void
}) {
  const { t } = useLocale()
  const off = disabled || stale
  const title = stale ? t('chat.tasks.otherScreen') : undefined
  return (
    <div
      data-testid="chat-screen-tasks-card"
      data-stale={stale || undefined}
      className="rounded-(--radius-panel) border border-border border-l-[3px] border-l-action bg-surface p-3 text-xs text-fg shadow-(--shadow-card)"
    >
      <div className="flex items-center gap-1.5 font-semibold text-fg">
        <ListChecks className="h-3.5 w-3.5 shrink-0 text-action" aria-hidden />
        <span className="[overflow-wrap:anywhere]">{t('chat.tasks.heading').replace('{screen}', () => screenName)}</span>
      </div>
      <ul className="mt-2 space-y-1.5">
        {items.map((item) => {
          const guide = item.guide
          return (
            <li key={item.ref} data-screen-task={item.title} className="flex flex-wrap items-center gap-1.5">
              <span aria-hidden className="text-fg-muted">•</span>
              <span className="min-w-0 flex-1 text-fg-secondary [overflow-wrap:anywhere]">{item.title}</span>
              {guide && (
                <button type="button" disabled={off} title={title} onClick={() => onGuide(guide)} className={BTN}>
                  {t('chat.tasks.guide')}
                </button>
              )}
              <button
                type="button"
                disabled={off} title={title}
                onClick={() => onSend(t('chat.tasks.doItSend').replace('{task}', () => item.title))}
                className={BTN}
              >
                {t('chat.tasks.doIt')}
              </button>
            </li>
          )
        })}
        <li className="flex items-center gap-1.5">
          <span aria-hidden className="text-fg-muted">•</span>
          <button
            type="button"
            disabled={off} title={title}
            onClick={() => onSend(t('chat.tasks.explain'))}
            className="rounded-(--radius-control) px-0.5 py-0.5 text-left text-xs font-medium text-action transition duration-(--motion-fast) hover:underline disabled:opacity-50"
          >
            {t('chat.tasks.explain')}
          </button>
        </li>
      </ul>
    </div>
  )
}
