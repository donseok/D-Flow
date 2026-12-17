'use client'
import { Bot } from 'lucide-react'
import { useLocale } from '@/components/providers/LocaleProvider'
import { useRegisterMeeting, type MeetingContext } from '@/components/chat/MeetingAssistant'

/** 목록의 조회 조건을 통합 어시스턴트가 그대로 사용한다. */
export function ArchiveChatPanel(props: Pick<MeetingContext, 'workspaceId' | 'team' | 'from' | 'to'>) {
  const { t } = useLocale()
  const open = useRegisterMeeting(props)
  return (
    <button onClick={open} className="btn">
      <Bot className="h-4 w-4" />{t('min.chat.archive.title')}
    </button>
  )
}
