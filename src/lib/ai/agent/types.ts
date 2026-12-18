/**
 * AI 도우미 에이전트 루프 공용 타입 및 상수(서버·클라이언트 공유).
 */

export const MAX_STEPS = 16
export const QUESTION_MAX = 2_000
export const TOOL_RESULT_MAX = 8_000
export const RESULT_MAX = 4_000
export const BODY_MAX_BYTES = 200 * 1024
export const BODY_WITH_IMAGES_MAX_BYTES = 4608 * 1024
export const SCREEN_MARKER = '\n\n[화면 설명]\n'

export const TOOL_MENU = 'menu_cli'
export const TOOL_CODE = 'run_code'
export const TOOL_UI = 'show_ui'

export interface AgentToolCall {
  id: string
  name: string
  input: Record<string, unknown>
  invalid?: boolean
  /** Gemini 3.x 멀티스텝 함수 호출 시 반환되어 다음 턴에 그대로 회신해야 하는 불투명 서명. */
  thoughtSignature?: string
}

export interface AgentToolResult {
  toolCallId: string
  content: string
  error?: boolean
}

export type AgentMessage =
  | { role: 'user'; text: string; images?: string[] }
  | { role: 'assistant'; text: string; toolCalls?: AgentToolCall[] }
  | { role: 'tool'; toolResults: AgentToolResult[] }

export interface AgentStepReply {
  text: string
  toolCalls: AgentToolCall[]
  finish: 'stop' | 'tool' | 'truncated'
  thinking: boolean
  modelLabel: string
  remainingToday: number
}

export interface ToolOutcome {
  content: string
  error?: boolean
  /** 도구 실행 후 갱신된 화면 설명(JSON). */
  screen?: string | null
  /** 이번 호출에서 화면에 실제로 수행한 일 요약. */
  done?: string
  /** help read 로 실제로 읽은 절(`<장>#<절id>`, 조각 표시 ~N 없음) — 답의 근거 링크는 이것만 인정한다. */
  helpRefs?: string[]
}

export interface TurnRecord {
  question: string
  messages: AgentMessage[]
  answer: string
  imageCount?: number
}

export interface AgentCapabilities {
  enabled: boolean
  thinkingSelectable: boolean
  imageInput: boolean
  feedbackRate: number
}
