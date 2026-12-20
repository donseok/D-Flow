// 대화 유지(길잡이 2차 §7.1) — 지금 열린 대화 묶음을 탭의 sessionStorage 에 비추고, 새로 고침 뒤 한 번 되살린다.
// 열쇠에 사용자 id 를 넣어 같은 탭에서 다른 사용자로 들어오면 앞 사람의 대화가 보이지 않는다.
// 저장소 접근은 모두 감싼다 — 깨진 값·용량 초과·접근 거부는 그 열쇠를 버리고 경고 로그만 남기며, 절대 던지지 않는다.
import type { ConversationStateV1 } from '@/lib/ai/chat/protocol'
import type { TurnRecord } from '@/lib/ai/agent/types'
import type { Msg, SavedThread } from './chatTypes'

// 접두의 v1·저장본의 v 는 Msg(chatTypes)·저장 꼴이 바뀌면 함께 올린다 — 옛 꼴은 꼴 검사에서 버려진다
export const PERSIST_PREFIX = 'dflow.chat.v1'
export const PERSIST_MAX_MESSAGES = 30
export const PERSIST_MAX_BYTES = 200_000
/** AI 이력은 마지막 10턴만 — 화면 메시지와 함께 되살아나 "보이는데 AI 는 모르는 대화"가 되지 않게 */
const PERSIST_MAX_TURNS = 10

type StoredMsg = Omit<Msg, 'at' | 'images'> & { at?: string }
interface Stored {
  v: 1
  messages: StoredMsg[]
  state: ConversationStateV1
  agentHistory: TurnRecord[]
}

const warn = (what: string, e: unknown) => console.warn(`[chat-persist] ${what}`, e)

export function persistKey(viewerId: string, threadKey: string): string {
  return `${PERSIST_PREFIX}:${viewerId}:${threadKey}`
}

/** 탭의 sessionStorage — 접근이 막힌 환경(SecurityError)·서버에서는 null */
export function sessionStore(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage
  } catch (e) {
    warn('sessionStorage 에 접근할 수 없어 대화를 저장하지 않습니다', e)
    return null
  }
}

/** 한 열쇠 지우기 — [새 대화]. 던지지 않는다 */
export function removePersisted(storage: Storage, key: string): void {
  try {
    storage.removeItem(key)
  } catch (e) {
    warn('저장된 대화를 지우지 못했습니다', e)
  }
}

const bytes = (s: string) => new TextEncoder().encode(s).length

function toStored(m: Msg): StoredMsg {
  const { at, ...rest } = m
  const out: StoredMsg & { images?: unknown } = { ...rest }
  delete out.images   // 그림(첨부)은 저장하지 않는다
  if (at instanceof Date && !Number.isNaN(at.getTime())) out.at = at.toISOString()
  return out
}

/** 마지막 30개 메시지(할 일 칸·그림 제외)·AI 이력 10턴, JSON 이 200,000바이트를 넘으면 앞부터 버린다. 던지지 않는다 */
export function savePersisted(storage: Storage, key: string, t: SavedThread): void {
  try {
    const messages = t.messages.filter(m => m.kind !== 'tasks').slice(-PERSIST_MAX_MESSAGES).map(toStored)
    const agentHistory = t.agentHistory.slice(-PERSIST_MAX_TURNS)
    const encode = () => JSON.stringify({ v: 1, messages, state: t.state, agentHistory } satisfies Stored)
    let json = encode()
    while (messages.length > 0 && bytes(json) > PERSIST_MAX_BYTES) {
      // AI 이력이 절반 넘게 차지하거나 메시지가 하나만 남았으면 이력부터 덜어낸다 — 화면 메시지를 먼저 다 잃지 않게
      if (agentHistory.length > 0 && (messages.length <= 1 || bytes(JSON.stringify(agentHistory)) > PERSIST_MAX_BYTES / 2)) agentHistory.shift()
      else messages.shift()
      json = encode()
    }
    if (messages.length === 0) {
      removePersisted(storage, key)
      return
    }
    try {
      storage.setItem(key, json)
    } catch (e) {
      warn('대화를 저장하지 못해(용량 초과 등) 그 열쇠를 지웁니다', e)
      removePersisted(storage, key)
    }
  } catch (e) {
    // 직렬화 실패 등 — 옛 저장본이 지금 대화와 어긋난 채 남지 않게 그 열쇠도 지운다
    warn('대화를 저장하지 못해 그 열쇠를 지웁니다', e)
    removePersisted(storage, key)
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

function validMsg(v: unknown): v is StoredMsg {
  return isObj(v)
    && typeof v.id === 'number' && Number.isFinite(v.id)
    && (v.role === 'user' || v.role === 'assistant')
    && typeof v.content === 'string'
    && (v.at === undefined || typeof v.at === 'string')
}

function validTurn(v: unknown): v is TurnRecord {
  return isObj(v) && typeof v.question === 'string' && typeof v.answer === 'string' && Array.isArray(v.messages)
}

function validStored(v: unknown): v is Stored {
  if (!isObj(v) || v.v !== 1) return false
  const s = v.state
  return Array.isArray(v.messages) && v.messages.every(validMsg)
    && isObj(s) && s.version === 1 && Array.isArray(s.lastEntities) && Array.isArray(s.lastDomains)
    && Array.isArray(v.agentHistory) && v.agentHistory.every(validTurn)
}

/** 눌러야 하는 칸은 끝난 칸으로 — 새로 고침 전의 제안·작은 화면은 다시 요청해야 한다. 할 일 칸은 화면이 달라졌을 수 있어 버린다 */
function revive(m: StoredMsg): Msg {
  const { at, ...rest } = m
  const date = at ? new Date(at) : undefined
  const out: Msg = { ...rest, ...(date && !Number.isNaN(date.getTime()) ? { at: date } : {}) }
  if (out.proposalState === 'pending') out.proposalState = 'expired'
  if (out.ui) out.uiLocked = true
  return out
}

/** 없으면 null. 깨진 값·꼴 안 맞음은 열쇠를 지우고 경고 뒤 null. 던지지 않는다 */
export function loadPersisted(storage: Storage, key: string): SavedThread | null {
  let raw: string | null
  try {
    raw = storage.getItem(key)
  } catch (e) {
    warn('저장된 대화를 읽지 못했습니다', e)
    return null
  }
  if (raw === null) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (e) {
    warn('저장된 대화가 깨져 버립니다', e)
    removePersisted(storage, key)
    return null
  }
  if (!validStored(parsed)) {
    warn('저장된 대화의 꼴이 맞지 않아 버립니다', key)
    removePersisted(storage, key)
    return null
  }
  return {
    messages: parsed.messages.filter(m => m.kind !== 'tasks').map(revive),
    state: parsed.state,
    agentHistory: parsed.agentHistory,
  }
}

/** 그 사용자의 열쇠 전부 — 워크스페이스를 바꿀 때(테넌트 격리). 던지지 않는다 */
export function clearPersisted(storage: Storage, viewerId: string): void {
  clearByPrefix(storage, `${PERSIST_PREFIX}:${viewerId}:`)
}

function clearByPrefix(storage: Storage, prefix: string): void {
  try {
    const keys: string[] = []
    for (let i = 0; i < storage.length; i += 1) {
      const k = storage.key(i)
      if (k !== null && k.startsWith(prefix)) keys.push(k)
    }
    for (const k of keys) storage.removeItem(k)
  } catch (e) {
    warn('저장된 대화를 지우지 못했습니다', e)
  }
}

/** 모든 사용자의 대화 열쇠 — 로그아웃(공용 PC 에 앞 사용자의 대화가 남지 않게). 던지지 않는다 */
export function clearAllPersisted(storage: Storage): void {
  clearByPrefix(storage, `${PERSIST_PREFIX}:`)
}
