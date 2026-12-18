'use client'

import { useEffect, useMemo, useState } from 'react'
import { Binoculars, ChevronDown, ChevronUp, X } from 'lucide-react'
import { useLocale } from '@/components/providers/LocaleProvider'

type Task = { id: string; name: string; parentId: string | null }

export function useTaskFinder(tasks: Task[], numbers: ReadonlyMap<string, string>) {
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return needle ? tasks.filter(task => task.name.toLowerCase().includes(needle)
      || numbers.get(task.id)?.includes(needle)) : []
  }, [tasks, numbers, query])
  const count = matches.length
  const position = count ? index % count : 0
  const current = matches[position]
  const open = useMemo(() => {
    const ids = new Set<string>()
    if (current?.parentId) {
      const parents = new Map(tasks.map(task => [task.id, task.parentId]))
      let id: string | null = current.parentId
      while (id && !ids.has(id)) {
        ids.add(id)
        id = parents.get(id) ?? null
      }
    }
    return ids
  }, [current, tasks])
  return {
    id: current?.id, open, query, position, count,
    change(value: string) { setQuery(value); setIndex(0) },
    move(delta: number) { if (count) setIndex(i => (i + delta + count) % count) },
  }
}

export function TaskFinder({ finder, scope }: {
  finder: ReturnType<typeof useTaskFinder>
  scope: { current: HTMLElement | null }
}) {
  const { t } = useLocale()
  const { id, query, position, count, move, change } = finder
  useEffect(() => {
    if (id) scope.current?.querySelector('[data-task-match]')?.scrollIntoView?.({ block: 'center', inline: 'nearest' })
  }, [id, scope])
  const button = 'flex h-full w-7 items-center justify-center rounded-lg hover:bg-action-soft disabled:opacity-40'
  return (
    <div role="search" className="flex h-9 max-w-full items-center rounded-xl border border-border bg-surface pl-2 text-xs text-fg focus-within:border-border-focus">
      <Binoculars size={16} aria-hidden className="shrink-0 text-action" />
      <input aria-label={t('wbs.findTask')} placeholder={t('wbs.findTask')} title={t('wbs.findHint')}
        className="h-full w-24 min-w-0 bg-transparent px-2 outline-none" value={query}
        onChange={e => change(e.target.value)}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Escape' && query) {
            e.stopPropagation()
            change('')
          }
          if (e.key === 'Enter') {
            e.preventDefault()
            move(e.shiftKey ? -1 : 1)
          }
        }} />
      {query && <>
        <span role="status" className="whitespace-nowrap px-1 tabular-nums text-fg-secondary">{count ? `${position + 1}/${count}` : t('wbs.findNone')}</span>
        <button type="button" className={button} disabled={count < 2} aria-label={t('wbs.findPrev')} onClick={() => move(-1)}><ChevronUp size={15} /></button>
        <button type="button" className={button} disabled={count < 2} aria-label={t('wbs.findNext')} onClick={() => move(1)}><ChevronDown size={15} /></button>
        <button type="button" className={button} aria-label={t('wbs.findClear')} onClick={() => change('')}><X size={15} /></button>
      </>}
    </div>
  )
}
