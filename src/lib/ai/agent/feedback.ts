/**
 * AI 도우미 만족도(피드백) 판단 및 요청 페이로드 생성 순수 함수.
 */
import { QUESTION_MAX, TOOL_CODE, TOOL_MENU, type TurnRecord } from './types'

export const FEEDBACK_KEEP_CONV_MAX_SCORE = 3
export const FEEDBACK_CONV_MAX = 1024 * 1024
export const FEEDBACK_COMMENT_MAX = 500
export type FeedbackSource = 'ASKED' | 'USER'

export function didWork(record: Pick<TurnRecord, 'messages'>): boolean {
  return record.messages.some(
    m =>
      m.role === 'assistant'
      && (m.toolCalls ?? []).some(
        c => c.name === TOOL_CODE || (c.name === TOOL_MENU && /^\s*menu\s+open\b/.test(String(c.input.command ?? ''))),
      ),
  )
}

export function shouldAskFeedback(o: {
  didWork: boolean
  askedThisConversation: boolean
  rate: number
  random: number
  alreadyRated?: boolean
}): boolean {
  if (!o.didWork || o.askedThisConversation || o.alreadyRated) return false
  const rate = Number.isFinite(o.rate) ? Math.min(1, Math.max(0, o.rate)) : 0
  return rate > 0 && o.random < rate
}

export function buildConversationJson(o: {
  ratedItemId: string
  items: readonly Record<string, unknown>[]
  history: readonly TurnRecord[]
  max?: number
}): string {
  const max = o.max ?? FEEDBACK_CONV_MAX
  let items = [...o.items]
  let transcript = [...o.history]
  let truncated = false
  const serialize = () => JSON.stringify({ v: 1, ratedItemId: o.ratedItemId, truncated, items, transcript })
  let s = serialize()
  while (s.length > max && transcript.length > 0) {
    transcript = transcript.slice(1)
    truncated = true
    s = serialize()
  }
  while (s.length > max && items.length > 1) {
    items = items.slice(1)
    truncated = true
    s = serialize()
  }
  if (s.length <= max) return s
  const head = JSON.stringify({ v: 1, ratedItemId: o.ratedItemId, truncated: true, tail: '' })
  const tail = s.slice(-(max - head.length - 64))
  let out = JSON.stringify({ v: 1, ratedItemId: o.ratedItemId, truncated: true, tail })
  for (let cut = tail.length; out.length > max && cut > 0;) {
    cut = Math.floor(cut * 0.9)
    out = JSON.stringify({ v: 1, ratedItemId: o.ratedItemId, truncated: true, tail: tail.slice(-cut) })
  }
  return out
}

export function buildFeedbackPayload(o: {
  workspaceId: string | null
  projectId: string | null
  turnId: string
  mode: 'work' | 'doc' | 'archive'
  pagePath: string | null
  modelLabel: string | null
  score: number
  source: FeedbackSource
  question: string
  comment?: string
  ratedItemId: string
  items: readonly Record<string, unknown>[]
  history: readonly TurnRecord[]
}): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    workspaceId: o.workspaceId,
    projectId: o.projectId,
    turnId: o.turnId,
    mode: o.mode,
    score: o.score,
    source: o.source,
    question: o.question.slice(0, QUESTION_MAX),
    ...(o.pagePath ? { pagePath: o.pagePath } : {}),
    ...(o.modelLabel ? { modelLabel: o.modelLabel } : {}),
  }
  if (o.score <= FEEDBACK_KEEP_CONV_MAX_SCORE) {
    const comment = (o.comment ?? '').trim().slice(0, FEEDBACK_COMMENT_MAX)
    if (comment) payload.commentTxt = comment
    payload.convJson = buildConversationJson({ ratedItemId: o.ratedItemId, items: o.items, history: o.history })
  }
  return payload
}
