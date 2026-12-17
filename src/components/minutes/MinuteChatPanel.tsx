'use client'
import { useRegisterMeeting } from '@/components/chat/MeetingAssistant'
import { useMinutesScope } from './MinutesScopeContext'

/** 최신 문서를 보고 있을 때만 등록한다. 문서 본문은 채팅 UI에 전달하지 않는다. */
export function MinuteChatPanel({ minuteId, title, projects, workspaceId }: {
  minuteId: string
  title?: string
  projects?: { id: string; name: string }[]
  workspaceId?: string
}) {
  const scope = useMinutesScope()
  useRegisterMeeting({ minuteId, title, projects, workspaceId: scope?.workspaceId ?? workspaceId ?? '',
    team: null, from: null, to: null })
  return null
}
