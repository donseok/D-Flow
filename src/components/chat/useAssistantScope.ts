'use client'
import { useMeetingAssistant, type AssistantMode } from './MeetingAssistant'

export function useAssistantScope(workspaceId: string | null, workEnabled: boolean) {
  const { data, launch } = useMeetingAssistant()
  const pageMeeting = data && (!workspaceId || workspaceId === data.workspaceId) ? data : null
  // 통합 도우미를 쓸 수 없는 워크스페이스에서도 회의록 자체의 접근 경로를 보존한다.
  const mode: AssistantMode = workEnabled || !pageMeeting ? 'work' : pageMeeting.minuteId ? 'doc' : 'archive'
  const target = !pageMeeting || mode === 'work' ? null
    : mode === 'doc' ? { mode, minuteId: pageMeeting.minuteId }
    : {
        mode, workspaceId: pageMeeting.workspaceId,
        filters: { team: pageMeeting.team, from: pageMeeting.from, to: pageMeeting.to, folderId: null },
      }
  return { pageMeeting, launch, mode, target }
}
