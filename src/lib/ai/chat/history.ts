/* ── 옛 스트림(/api/chat/v2/stream·/api/chat/stream)·회의록 채팅에 보내는 대화 이력(순수).
   AI 가 한 말이 아닌 칸 — 코드·바뀐 내용·오류·「이 화면 할 일」 목록(스펙 2026-12-20 §5) — 은 넣지 않는다.
   에이전트 경로의 이력은 턴 기록(agentHistoryRef)이라 화면 메시지와 따로다. ── */

/** 이력에 넣지 않는 메시지 종류 */
const NOT_TALK: ReadonlySet<string> = new Set(['code', 'changes', 'error', 'tasks'])

export interface ChatHistoryItem { role: 'user' | 'assistant'; content: string }

export function chatRequestHistory(
  messages: readonly { kind?: string; role: 'user' | 'assistant'; content: string }[],
): ChatHistoryItem[] {
  return messages
    .filter((m) => m.kind === undefined || !NOT_TALK.has(m.kind))
    .map((m) => ({ role: m.role, content: m.content }))
}
