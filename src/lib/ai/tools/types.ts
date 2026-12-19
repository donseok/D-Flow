import type {
  BotSource,
  PageContextV1,
} from '@/lib/ai/chat/protocol'
import type { RepositoryErrorCode } from '@/lib/repositories/types'

export type { BotSource } from '@/lib/ai/chat/protocol'

export const BOT_READ_CAPABILITIES = [
  'wbs:read',
  'weekly:read',
  'meetings:read',
  'attendance:read',
  'announcements:read',
  'minutes:read',
  'wiki:read',
  'kanban:read',
  'dashboard:read',
  'members:read',
  'settings:read',
] as const

export type BotReadCapability = (typeof BOT_READ_CAPABILITIES)[number]

export type CoreBotToolName =
  | 'find_wbs_items'
  | 'list_wbs_leaves'
  | 'get_wbs_item_detail'
  | 'get_wbs_dependencies'
  | 'get_wbs_change_log'
  | 'list_wbs_attachments'
  | 'get_weekly_sheet'
  | 'compare_weekly_sheets'
  | 'list_meetings'
  | 'get_meeting_detail'
  | 'list_my_meetings'
  | 'get_attendance'
  | 'list_announcements'
  | 'search_announcements'
  | 'search_minutes'
  | 'get_minute_detail'
  | 'search_wiki'
  | 'get_wiki_topic'
  | 'get_kanban_view'
  | 'get_project_dashboard'
  | 'list_members'
  | 'get_member_workload'
  | 'get_safe_project_settings'

/** 포털 조회(screen.portal)만 쓰는 읽기 도구 — 채팅 플래너 카탈로그에 싣지 않는다(사용자 의도로 고르는 도구가 아니다) */
export type PortalOnlyBotToolName = 'list_wbs_leaves'

export interface ToolExecutionContext {
  userId: string
  capabilities: readonly string[]
  allowedProjectIds: readonly string[]
  /** 호출자의 소속 워크스페이스(accessScope). 프로젝트 축 없는 입력(회의록 담당 팀 등)을 이 범위로 검증한다 —
   *  없으면 빈 범위로 본다(fail-closed). */
  workspaceIds?: readonly string[]
  /** 플랫폼 관리자(accessScope) — 워크스페이스 축 입력을 전 워크스페이스로 본다. 없으면 거짓(fail-closed). */
  isSuperuser?: boolean
  pageContext: PageContextV1 | null
  now: string
  /** 요청 범위 달력의 IANA 시간대(SP5 D13 ③) — 도구의 '오늘'은 이것 하나다 */
  timezone: string
}

export interface ToolResult<T> {
  status: 'ok' | 'partial'
  facts: Record<string, string | number | boolean | null>
  records: T[]
  sources: BotSource[]
  asOf: string
  truncated: boolean
  warnings: string[]
}

export type ToolErrorCode = 'INVALID_ARGUMENT' | 'ACCESS_DENIED' | 'DATA_SOURCE_ERROR'

export interface ToolExecutionError {
  code: ToolErrorCode
  message: string
  retryable: boolean
  /** Internal, storage-neutral operation code. It is safe for structured logs. */
  repositoryErrorCode?: RepositoryErrorCode
}

export type ToolExecutionResult<T> =
  | { ok: true; result: ToolResult<T> }
  | { ok: false; error: ToolExecutionError }

/** Runtime arguments remain unknown until each tool applies its own whitelist. */
export interface ReadOnlyBotTool<TRecord = unknown> {
  name: CoreBotToolName
  requiredCapability: BotReadCapability
  execute(args: unknown, context: ToolExecutionContext): Promise<ToolExecutionResult<TRecord>>
}
