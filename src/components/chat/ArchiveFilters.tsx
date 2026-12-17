'use client'
import { useEffect, useState } from 'react'
import { useLocale } from '@/components/providers/LocaleProvider'
import { SegmentedTabs } from '@/components/ui/SegmentedTabs'
import { isTeamRootFolder, teamChildFoldersOf } from '@/lib/domain/minutes'
import type { MinuteFolder, TeamCode } from '@/lib/domain/types'
import type { MeetingContext } from './MeetingAssistant'

export type ArchiveSelection = { team: TeamCode | null; folderId: string | null }

export function ArchiveFilters({ meeting, selection, onChange }: {
  meeting: MeetingContext
  selection: ArchiveSelection
  onChange: (value: ArchiveSelection) => void
}) {
  const { t } = useLocale()
  const { projects = [], workspaceId, teams } = meeting
  const { team, folderId } = selection
  const [folders, setFolders] = useState<MinuteFolder[] | 'error' | null>(null)
  useEffect(() => {
    let alive = true
    import('@/app/actions/minutes').then(m => m.fetchMinuteFoldersLite(workspaceId))
      .then(rows => { if (alive) setFolders(rows ?? 'error') })
      .catch(() => { if (alive) setFolders('error') })
    return () => { alive = false }
  }, [workspaceId])
  const subFolders = team && Array.isArray(folders) ? teamChildFoldersOf(folders, team) : []
  // teamChildFoldersOf(→teamRootFolderIdOf)는 팀 code 가 일치하는 팀 루트 중 첫 번째 것만 본다 —
  // 0076 이후 같은 팀 이름의 루트가 프로젝트마다 있을 수 있어(각 프로젝트의 같은 이름 팀 등), 어느
  // 프로젝트 것이 뽑혔는지 화면에서 알 길이 없었다. 동명 루트가 하나뿐일 때(지금의 보통 상태)는
  // 종전과 똑같이 보이고, 여럿일 때만 지금 뽑힌 루트의 프로젝트 이름을 칩에 붙인다.
  const ambiguousTeamRoot = Array.isArray(folders)
    && folders.filter(f => isTeamRootFolder(f) && f.teamCode === team).length > 1
  const pickedRootProjectId = Array.isArray(folders)
    ? folders.find(f => isTeamRootFolder(f) && f.teamCode === team)?.projectId ?? null
    : null
  const subFolderProjectLabel = ambiguousTeamRoot
    ? (pickedRootProjectId ? (projects.find(p => p.id === pickedRootProjectId)?.name ?? null) : t('min.grp.unassigned'))
    : null
  const subFolderLabel = (f: MinuteFolder) =>
    subFolderProjectLabel ? `${subFolderProjectLabel} · ${f.name}` : f.name

  return (
    <div className="space-y-1.5">
      <SegmentedTabs<string>
        tabs={[{ key: 'ALL', label: t('min.team.all') }, ...teams]}
        value={team ?? 'ALL'} onChange={key => onChange({ team: key === 'ALL' ? null : key, folderId: null })} size="sm" />
      {subFolders.length > 0 && (
        <SegmentedTabs<string>
          tabs={[{ key: 'ALL', label: t('min.team.all') }, ...subFolders.map(f => ({ key: f.id, label: subFolderLabel(f) }))]}
          value={folderId ?? 'ALL'} onChange={key => onChange({ team, folderId: key === 'ALL' ? null : key })} size="sm" />
      )}
      {team && folders === 'error' && <p className="text-xs text-fg-muted">{t('min.chat.folder.error')}</p>}
    </div>
  )
}
