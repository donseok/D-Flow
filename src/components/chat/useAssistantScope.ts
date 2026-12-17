'use client'
import { useEffect, useMemo, useState } from 'react'
import { useTeamCodes, useTeamLabel } from '@/components/app/TeamsProvider'
import { useMeetingAssistant, type AssistantMode, type MeetingContext } from './MeetingAssistant'
import type { ArchiveSelection } from './ArchiveFilters'

const EMPTY_FILTER: ArchiveSelection = { team: null, folderId: null }

export function useAssistantScope(
  workspaceId: string | null,
  workEnabled: boolean,
  opts?: { minutesEnabled?: boolean; projects?: { id: string; name: string }[] },
) {
  const { data, launch } = useMeetingAssistant()
  const teamCodes = useTeamCodes()
  const teamLabel = useTeamLabel()
  const pageMeeting = data && (!workspaceId || workspaceId === data.workspaceId) ? data : null

  // 포털 전역 승격: 회의록 화면 밖에서도 워크스페이스에 minutes 모듈이 켜져 있으면
  // 포털 통합 탭(포털 전체)과 함께 전체 회의록 검색 탭을 바로 사용할 수 있다.
  const portalMeeting = useMemo<MeetingContext | null>(() => {
    if (pageMeeting) return pageMeeting
    if (!opts?.minutesEnabled || !workspaceId) return null
    return {
      workspaceId,
      projects: opts.projects,
      team: null,
      from: null,
      to: null,
      teams: teamCodes.map(key => ({ key, label: teamLabel(key) })),
    }
  }, [pageMeeting, opts?.minutesEnabled, workspaceId, opts?.projects, teamCodes, teamLabel])

  const defaultMode: AssistantMode = pageMeeting?.minuteId ? 'doc' : pageMeeting ? 'archive' : 'work'
  const pageKey = JSON.stringify([pageMeeting?.workspaceId ?? workspaceId, pageMeeting?.minuteId ?? null])
  const [tab, setTab] = useState<{ pageKey: string; launch: number; mode: AssistantMode } | null>(null)
  const [filter, setFilter] = useState(EMPTY_FILTER)
  useEffect(() => { setFilter(EMPTY_FILTER) }, [pageKey])
  const mode: AssistantMode = tab?.pageKey === pageKey && tab.launch === launch && (tab.mode !== 'work' || workEnabled)
    ? tab.mode : defaultMode
  const showArchiveFilters = Boolean(pageMeeting?.minuteId || (!pageMeeting && portalMeeting))
  const selection = showArchiveFilters ? filter : { team: pageMeeting?.team ?? null, folderId: null }
  const filters = { ...selection, from: pageMeeting?.from ?? null, to: pageMeeting?.to ?? null }
  const target = !portalMeeting || mode === 'work' ? null
    : mode === 'doc' && pageMeeting?.minuteId ? { mode, minuteId: pageMeeting.minuteId }
    : { mode: 'archive' as const, workspaceId: portalMeeting.workspaceId, filters }
  const archiveLabel = [
    portalMeeting?.teams.find(team => team.key === selection.team)?.label ?? selection.team,
    pageMeeting?.from && pageMeeting?.to ? `${pageMeeting.from} – ${pageMeeting.to}` : null,
  ].filter(Boolean).join(' · ')
  return {
    meeting: portalMeeting,
    pageMeeting,
    showArchiveFilters,
    launch,
    mode,
    target,
    selection,
    setFilter,
    archiveLabel,
    selectMode: (next: AssistantMode) => setTab({ pageKey, launch, mode: next }),
  }
}
