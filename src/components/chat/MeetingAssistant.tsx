'use client'
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useTeamCodes, useTeamLabel } from '@/components/app/TeamsProvider'
import type { TeamCode } from '@/lib/domain/types'

export type AssistantMode = 'work' | 'doc' | 'archive'
export interface MeetingContext {
  workspaceId: string
  minuteId?: string
  title?: string
  projects?: { id: string; name: string }[]
  team: TeamCode | null
  from: string | null
  to: string | null
  teams: { key: TeamCode; label: string }[]
}

interface Controls {
  publish: (data: MeetingContext | null) => void
  open: () => void
}
const ControlsContext = createContext<Controls | null>(null)
const Meeting = createContext<{ data: MeetingContext | null; launch: number }>({ data: null, launch: 0 })

// 화면에는 등록·열기 API만 준다. 본문과 검색 결과는 서버에서 요청자 권한으로 읽는다.
export function MeetingAssistantProvider({ children }: { children: ReactNode }) {
  const [data, publish] = useState<MeetingContext | null>(null)
  const [launch, setLaunch] = useState(0)
  const controls = useMemo(() => ({ publish, open: () => setLaunch(n => n + 1) }), [])
  return (
    <ControlsContext.Provider value={controls}>
      <Meeting.Provider value={{ data, launch }}>{children}</Meeting.Provider>
    </ControlsContext.Provider>
  )
}

export const useMeetingAssistant = () => useContext(Meeting)
export const useOpenMeetingAssistant = () => useContext(ControlsContext)?.open

export function useRegisterMeeting({ workspaceId, minuteId, title, projects, team, from, to }: Omit<MeetingContext, 'teams'>) {
  const controls = useContext(ControlsContext)
  const codes = useTeamCodes()
  const label = useTeamLabel()
  useEffect(() => {
    if (!controls || !workspaceId) return
    controls.publish({ workspaceId, minuteId, title, projects, team, from, to,
      teams: codes.map(key => ({ key, label: label(key) })) })
    return () => controls.publish(null)
  }, [controls, workspaceId, minuteId, title, projects, team, from, to, codes, label])
  return controls?.open
}
