import {
  createCompareWeeklySheetsTool,
  createFindWbsItemsTool,
  createGetAttendanceTool,
  createGetKanbanViewTool,
  createGetMeetingDetailTool,
  createGetMemberWorkloadTool,
  createGetMinuteDetailTool,
  createGetProjectDashboardTool,
  createGetSafeProjectSettingsTool,
  createGetWbsChangeLogTool,
  createGetWbsDependenciesTool,
  createGetWbsItemDetailTool,
  createGetWeeklySheetTool,
  createListAnnouncementsTool,
  createListMeetingsTool,
  createListMembersTool,
  createListMyMeetingsTool,
  createListWbsAttachmentsTool,
  createListWbsLeavesTool,
  createSearchAnnouncementsTool,
  createSearchMinutesTool,
  createSearchWikiTool,
  createGetWikiTopicTool,
} from '@/lib/ai/tools'
import { assistantIndexStatus } from '@/lib/ai/health'
import { createToolTeamSource } from '@/lib/ai/tools/teamSource'
import { createToolVocabSource } from '@/lib/ai/tools/vocabSource'
import { createToolFieldSource } from '@/lib/ai/tools/fieldSource'
import { createToolLevelSource } from '@/lib/ai/tools/levelSource'
import { createSupabaseCoreBotRepositories } from '@/lib/repositories/supabase'
import type { SupabaseServerClient } from '@/lib/repositories/supabase/common'
import { createChatToolRegistry, type ChatToolRegistry } from './registry'

/** 색인 상태는 부가 정보 — 조회 실패가 설정 답변 자체를 막지 않도록 null로 무해화한다. */
async function safeIndexStatusProbe(projectId: string): Promise<{ freshness: string; indexed: number } | null> {
  try {
    const status = await assistantIndexStatus(projectId)
    return { freshness: status.freshness, indexed: status.indexed }
  } catch {
    return null
  }
}

/** Composition root only: domain tools and repositories remain independently replaceable. */
export function createDefaultChatToolRegistry(client: SupabaseServerClient): ChatToolRegistry {
  const repositories = createSupabaseCoreBotRepositories(client)
  const teams = createToolTeamSource(client)
  const vocab = createToolVocabSource(client)
  const fields = createToolFieldSource(client)
  const levels = createToolLevelSource(client)
  return createChatToolRegistry([
    createFindWbsItemsTool(repositories.wbs, teams, levels),
    createGetWbsItemDetailTool(repositories.wbs, teams, fields, levels),
    createGetWbsDependenciesTool(repositories.wbs, teams),
    createGetWbsChangeLogTool(repositories.wbs),
    createListWbsAttachmentsTool(repositories.wbs),
    createListWbsLeavesTool(repositories.wbs, teams),
    createGetWeeklySheetTool(repositories.weekly, repositories.settings),
    createCompareWeeklySheetsTool(repositories.weekly, repositories.settings),
    createListMeetingsTool(repositories.meetings, vocab),
    createGetMeetingDetailTool(repositories.meetings, vocab),
    createListMyMeetingsTool(repositories.meetings, vocab),
    createGetAttendanceTool(repositories.attendance, teams, vocab),
    createListAnnouncementsTool(repositories.announcements),
    createSearchAnnouncementsTool(repositories.announcements),
    createSearchMinutesTool(repositories.minutes, teams),
    createGetMinuteDetailTool(repositories.minutes),
    createSearchWikiTool(repositories.wiki),
    createGetWikiTopicTool(repositories.wiki),
    createGetKanbanViewTool(repositories.wbs, teams),
    createGetProjectDashboardTool(repositories.wbs, repositories.meetings, repositories.settings, teams),
    createListMembersTool(repositories.members, teams),
    createGetMemberWorkloadTool(repositories.members, repositories.wbs, teams),
    createGetSafeProjectSettingsTool(repositories.settings, safeIndexStatusProbe),
  ])
}
