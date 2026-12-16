'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { wsHref } from '@/lib/workspace/paths'
import { InboxPanel } from '@/components/app/InboxPanel'
import { useShellState } from '@/components/app/ShellStateProvider'
import { useLocale } from '@/components/providers/LocaleProvider'
import { markAllInboxRead, markInboxItemRead, type InboxItem } from '@/app/actions/inbox'

export type MyWorkTabId = 'work' | 'review' | 'inbox'

export function MyWorkTabNav({
  slug,
  currentTab,
  reviewCount,
}: {
  slug: string
  currentTab: MyWorkTabId
  reviewCount?: number
}) {
  const { t } = useLocale()
  const tabs: { id: MyWorkTabId; label: string; count?: number }[] = [
    { id: 'work', label: t('portalUi.tabs.work') },
    { id: 'review', label: t('portalUi.tabs.review'), count: reviewCount },
    { id: 'inbox', label: t('portalUi.tabs.inbox') },
  ]

  return (
    <nav aria-label={t('portalUi.tabs.aria')} className="flex border-b border-border gap-6">
      {tabs.map((tab) => {
        const active = currentTab === tab.id
        return (
          <Link
            key={tab.id}
            href={wsHref(slug, 'my-work', { tab: tab.id === 'work' ? null : tab.id })}
            aria-current={active ? 'page' : undefined}
            className={`flex min-h-11 items-center gap-1.5 text-sm font-medium border-b-2 transition-colors ${
              active
                ? 'border-action text-fg font-semibold'
                : 'border-transparent text-fg-secondary hover:text-fg'
            }`}
          >
            <span>{tab.label}</span>
            {tab.count !== undefined && tab.count > 0 && (
              <span className="tabular-nums text-sm text-fg-secondary">
                {tab.count}
              </span>
            )}
          </Link>
        )
      })}
    </nav>
  )
}

export function MyWorkInboxView() {
  const router = useRouter()
  const state = useShellState()
  const { inbox, setInbox, inboxLoading, inboxFailed, notifs } = state

  const onItemClick = (item: InboxItem) => {
    const snapshot = inbox
    setInbox((ns) => ns.map((n) => (n.recipientId === item.recipientId ? { ...n, read: true, seen: true } : n)))
    markInboxItemRead(item.recipientId)
      .then((r) => {
        if (!r.ok) setInbox(snapshot)
      })
      .catch(() => setInbox(snapshot))

    if (item.href) {
      router.push(item.href)
    }
  }

  const onMarkAllRead = () => {
    const snapshot = inbox
    setInbox((ns) => ns.map((n) => ({ ...n, read: true, seen: true })))
    markAllInboxRead()
      .then((r) => {
        if (!r.ok) setInbox(snapshot)
      })
      .catch(() => setInbox(snapshot))
  }

  return (
    <div className="overflow-hidden rounded-(--radius-panel) border border-border bg-surface shadow-(--shadow-card)">
      <InboxPanel
        items={inbox}
        derived={notifs.filter((n) => !n.read)}
        unreadAnnouncements={null}
        projectId={null}
        loading={inboxLoading}
        failed={inboxFailed}
        onItemClick={onItemClick}
        onMarkAllRead={onMarkAllRead}
        embedded
      />
    </div>
  )
}
