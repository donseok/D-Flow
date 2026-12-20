// 길잡이 대화 메시지·대화 묶음 꼴 — AssistantChat 과 대화 유지(chatPersist)가 함께 쓴다.
import type { FeedbackState } from './FeedbackRow'
import type { AssistantLink } from '@/lib/ai/chat/screen'
import type { BotSource, ConversationStateV1 } from '@/lib/ai/chat/protocol'
import type { CommandProposal } from '@/lib/ai/commands/types'
import type { BulkApplyResult } from '@/lib/ai/commands/apply'
import type { ScreenChange } from '@/lib/screen-ops'
import type { A2uiSpec } from '@/lib/ai/agent/a2ui'
import type { ScreenTaskItem } from '@/lib/ai/hints/screen-tasks'
import type { NavItemId } from '@/lib/nav/ids'
import type { TurnRecord } from '@/lib/ai/agent/types'

export type Role = 'user' | 'assistant'
/** tasks = 「이 화면 할 일」 목록 칸(AI 를 부르지 않고 넣는다 — AI 로 가는 이력에 들어가지 않는다) */
export type MsgKind = 'user' | 'assistant' | 'error' | 'changes' | 'code' | 'tasks'

export interface Msg {
  id: number
  kind?: MsgKind
  role: Role
  content: string
  at?: Date
  screen?: string | null
  images?: readonly { id: string; name: string; url: string }[]
  links?: AssistantLink[]
  proposal?: CommandProposal
  command?: string
  /** expired — 대화를 되살릴 때 누를 수 없게 닫은 제안(새로 고침 전의 제안은 다시 요청해야 한다) */
  proposalState?: 'pending' | 'applied' | 'cancelled' | 'expired'
  /** 펼친 제안(bulk)의 적용 결과 — 카드가 건수·실패 까닭을 보인다 */
  bulkResult?: BulkApplyResult
  sources?: BotSource[]
  asOf?: string
  asOfTimezone?: string
  tools?: string[]
  truncated?: boolean
  suggestions?: readonly string[]
  ui?: A2uiSpec
  uiLocked?: boolean
  uiNote?: string
  changes?: readonly ScreenChange[]
  undone?: boolean
  changeNote?: string
  feedback?: FeedbackState
  turnId?: string
  question?: string
  modelLabel?: string
  /** screenId — 목록을 만든 화면. 지금 화면과 다르면 카드 단추를 막는다 */
  tasks?: { screenId: NavItemId | null; screenName: string; items: readonly ScreenTaskItem[] }
}

export interface SavedThread {
  messages: Msg[]
  state: ConversationStateV1
  agentHistory: TurnRecord[]
}
