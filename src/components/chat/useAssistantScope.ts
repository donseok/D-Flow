'use client'
import { useEffect, useState } from 'react'
import { useMeetingAssistant, type AssistantMode } from './MeetingAssistant'
import type { ArchiveSelection } from './ArchiveFilters'

const EMPTY_FILTER: ArchiveSelection = { team: null, folderId: null }

export function useAssistantScope(workspaceId: string | null, workEnabled: boolean) {
  const { data, launch } = useMeetingAssistant()
  const meeting = data && (!workspaceId || workspaceId === data.workspaceId) ? data : null
  const defaultMode = meeting?.minuteId ? 'doc' : meeting ? 'archive' : 'work'
  const pageKey = JSON.stringify([meeting?.workspaceId, meeting?.minuteId])
  const [tab, setTab] = useState<{ pageKey: string; launch: number; mode: AssistantMode } | null>(null)
  const [filter, setFilter] = useState(EMPTY_FILTER)
  useEffect(() => { setFilter(EMPTY_FILTER) }, [pageKey])
  const mode = tab?.pageKey === pageKey && tab.launch === launch && (tab.mode !== 'work' || workEnabled)
    ? tab.mode : defaultMode
  const selection = meeting?.minuteId ? filter : { team: meeting?.team ?? null, folderId: null }
  const filters = { ...selection, from: meeting?.from ?? null, to: meeting?.to ?? null }
  const target = !meeting || mode === 'work' ? null
    : mode === 'doc' ? { mode, minuteId: meeting.minuteId }
    : { mode, workspaceId: meeting.workspaceId, filters }
  const archiveLabel = [
    meeting?.teams.find(team => team.key === selection.team)?.label ?? selection.team,
    meeting?.from && meeting.to ? `${meeting.from} – ${meeting.to}` : null,
  ].filter(Boolean).join(' · ')
  return {
    meeting, launch, mode, target, selection, setFilter, archiveLabel,
    selectMode: (next: AssistantMode) => setTab({ pageKey, launch, mode: next }),
  }
}
