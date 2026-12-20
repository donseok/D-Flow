'use client'

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { useRouter } from 'next/navigation'
import {
  AlertTriangle,
  ArrowUp,
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  Download,
  ListChecks,
  Loader2,
  Sparkles,
  SquarePen,
  Terminal,
  X,
  Zap,
} from 'lucide-react'
import { RightRail, useRailHost, useRightRailOptional, useShellSidebarWidth } from '@/components/app/RightRail'
import { useShellScope } from '@/components/app/ShellScope'
import { useAssistantScope } from './useAssistantScope'
import { RobotMascot } from './RobotMascot'
import { ChatText } from './ChatText'
import { A2uiCard } from './A2uiCard'
import { FeedbackRow, type FeedbackRating, type FeedbackState } from './FeedbackRow'
import { ChangesCard } from './ChangesCard'
import { GuideTour } from './GuideTour'
import { ScreenTasksCard } from './ScreenTasksCard'
import { BulkProposalCard } from './BulkProposalCard'
import type { Msg, Role, SavedThread } from './chatTypes'
import { clearPersisted, loadPersisted, persistKey, removePersisted, savePersisted, sessionStore } from './chatPersist'
import { VoiceInputButton, type VoiceInputButtonHandle } from './VoiceInputButton'
import { ASSISTANT_NAME } from '@/lib/branding'
import { useCurrentBotPageContext } from './BotPageContextProvider'
import { consumeChatNdjson, isSafeInternalBotHref } from './chatStream'
import { screenRequest, type AssistantLink } from '@/lib/ai/chat/screen'
import { splitFollowups } from '@/lib/ai/chat/followups'
import { activeNavItem, parseScopePath } from '@/lib/nav/active'
import { useLocale } from '@/components/providers/LocaleProvider'
import { formatStampIn } from '@/lib/i18n/format'
import type { DictKey } from '@/lib/i18n/dict'
import type { ManualHit } from '@/lib/manual/search'
import { QUICK_SUGGESTIONS } from '@/lib/ai/intent'
import { isCommandUtterance } from '@/lib/ai/commands/cue'
import type { BulkProposal, CommandProposal, CommandCandidate } from '@/lib/ai/commands/types'
import type {
  BotDomain,
  BotSource,
  ChatRequestV2,
  ChatStreamEvent,
  ConversationStateV1,
} from '@/lib/ai/chat/protocol'
import { updateActual, updateWbsFields } from '@/app/actions/wbs'
import { applyBulkProposal, applyCommandProposal } from '@/lib/ai/commands/apply'
import { agentBulkOutcome, disambiguateAgentMessage, leafDatesText, pickLeafAgentMessage } from '@/lib/ai/commands/bulk-summary'
import { describeCurrentScreen } from '@/lib/screen-ops'
import { confirmAnswer, isUiCancelWord, type A2uiSpec } from '@/lib/ai/agent/a2ui'
import { downloadChat, type ExportChatItem } from '@/lib/ai/agent/chat-export'
import { buildFeedbackPayload, didWork, shouldAskFeedback, type FeedbackSource } from '@/lib/ai/agent/feedback'
import { IMAGES_MAX, prepareImages, type PreparedImage } from '@/lib/ai/agent/image-input'
import { findProjectRef, flattenMenuEntries, resolveProjectSection, runMenuCli, type MenuEntry } from '@/lib/ai/agent/menu-cli'
import {
  labelOfGroups, openedScreenPayload, questionScreenPayload, scopedHints, screenIdForHref, type ScreenPayloadInput,
} from '@/lib/ai/hints/render'
import { screenTasksFor } from '@/lib/ai/hints/screen-tasks'
import { chatRequestHistory } from '@/lib/ai/chat/history'
import type { ScreenGuide, ScreenHint } from '@/lib/manual/hints'
import { runScreenCode, type ConfirmRequest } from '@/lib/ai/agent/code-runner'
import { runAgentTurn, type AgentPhase } from '@/lib/ai/agent/loop'
import type { AgentCapabilities, AgentStepReply, TurnRecord } from '@/lib/ai/agent/types'
import {
  AI_AUTORUN_STORAGE_KEY,
  AI_RAIL_DEFAULT,
  AI_RAIL_MAX,
  AI_RAIL_MIN,
  AI_THINKING_STORAGE_KEY,
  clampAiRailWidth,
  readStoredBool,
  readStoredWidth,
  writeStoredBool,
  writeStoredWidth,
} from '@/lib/ai/agent/panel-width'

interface ChatModel { id: number; name: string; model: string }
interface BotContext {
  models?: ChatModel[]
  minutesEnabled?: boolean
  agent?: AgentCapabilities
  currentProject: { id: string; name: string; taskCount: number; donePct: number } | null
  totalProjects: number
  weekStartCount: number
  /** 이 사용자가 볼 수 있는 화면의 힌트(AI 도우미 화면 안내) */
  hints?: ScreenHint[]
  /** 대화 유지 열쇠의 사용자 id — null 이면 저장·복원하지 않는다 */
  viewerId?: string | null
}

interface ActiveConfirm {
  text: string
  note?: string
  onYes: () => void
  onNo: () => void
}

const EMPTY_CONVERSATION_STATE: ConversationStateV1 = {
  version: 1,
  lastEntities: [],
  lastDomains: [],
}

const VOICE_AUTO_SEND_MS = 3_000
const VOICE_SHORTCUT_LABEL = 'Ctrl+Shift+Space'
const MAX_INPUT_LENGTH = 2_000
const RESIZE_KEY_STEP = 16


// 빠른 질문 칩의 표시 라벨 매핑 — 전송 문구(한국어, 서버 인텐트 매칭용)는 그대로 두고 표시만 번역한다.
const SUGGESTION_LABEL_KEY: Record<string, DictKey> = {
  '전체 프로젝트 현황 알려줘': 'chat.suggestion.allStatus',
  '지연된 작업이 뭐야?': 'chat.suggestion.delayed',
  '이번 주 작업 알려줘': 'chat.suggestion.thisWeek',
  '멤버별 업무 정리해줘': 'chat.suggestion.byMember',
  '완료된 작업 목록 보여줘': 'chat.suggestion.doneList',
}

const PAGE_QUESTION: Partial<Record<BotDomain, DictKey>> = {
  issues: 'chat.suggestion.issues',
  meetings: 'chat.suggestion.meetings',
  attendance: 'chat.suggestion.attendance',
  announcements: 'chat.suggestion.announcements',
  weekly: 'chat.chip.weeklySummary',
  wiki: 'chat.suggestion.wiki',
  wbs: 'chat.suggestion.delayed',
  kanban: 'chat.suggestion.byMember',
}

const PHASE_KEY: Readonly<Record<AgentPhase, DictKey>> = {
  ai: 'chat.panel.phase.ai',
  think: 'chat.panel.phase.think',
  menu: 'chat.panel.phase.menu',
  help: 'chat.panel.phase.help',
  code: 'chat.panel.phase.code',
  confirm: 'chat.panel.phase.confirm',
}

/** 따라하기를 시작할 때 채팅 패널을 접는 화면 폭(px 미만) — 떠 있는 패널이 짚은 곳을 가리지 않게 */
const NARROW_SCREEN_PX = 768
/** 따라하기가 끝난 까닭 → 채팅에 남기는 한 줄 */
const GUIDE_END_KEY: Readonly<Record<'done' | 'stopped' | 'screenChanged', DictKey>> = {
  done: 'chat.guide.done',
  stopped: 'chat.guide.stopped',
  screenChanged: 'chat.guide.screenChanged',
}

function appendSpokenText(base: string, spoken: string, maxLength: number): string {
  const joined = base && !/\s$/.test(base) ? `${base} ${spoken}` : base + spoken
  return joined.slice(0, maxLength)
}

function isLocalImage(url: string): boolean {
  return /^(data:image\/|blob:)/i.test(url)
}

function pastedImages(data: DataTransfer): File[] {
  if (data.getData('text/plain')) return []
  return Array.from(data.files).filter(f => f.type.startsWith('image/'))
}

function hasFiles(e: DragEvent): boolean {
  return Array.from(e.dataTransfer.types).includes('Files')
}

function useMinWidth(rem: number): boolean {
  const [hit, setHit] = useState(false)
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia(`(min-width: ${rem}rem)`)
    const on = () => setHit(mq.matches)
    on()
    mq.addEventListener?.('change', on)
    return () => mq.removeEventListener?.('change', on)
  }, [rem])
  return hit
}

function useFabSuppressed(active: boolean): boolean {
  const [hidden, setHidden] = useState(false)
  useEffect(() => {
    if (!active) { setHidden(false); return }
    const vv = window.visualViewport
    const calc = () => setHidden(!!document.querySelector('[data-save-bar]') || (!!vv && vv.height < window.innerHeight * 0.75))
    calc()
    const mo = new MutationObserver(calc)
    mo.observe(document.body, { subtree: true, childList: true })
    vv?.addEventListener('resize', calc)
    return () => { mo.disconnect(); vv?.removeEventListener('resize', calc) }
  }, [active])
  return hidden
}

function useBusySeconds(busy: boolean): number {
  const [sec, setSec] = useState(0)
  useEffect(() => {
    if (!busy) { setSec(0); return }
    const start = Date.now()
    const timer = setInterval(() => setSec(Math.floor((Date.now() - start) / 1000)), 1000)
    return () => clearInterval(timer)
  }, [busy])
  return sec
}

/**
 * 전역 바의 AI 아이콘(1024 이상 — D33). 탐침이 통과했을 때만 버튼을 내고, 누르면 레일 점유자를 'ai' 로 바꾼다.
 */
export function useAiRailButton(): ReactNode | null {
  const rail = useRightRailOptional()
  const { t } = useLocale()
  if (!rail?.aiAvailable) return null
  const active = rail.occupant === 'ai'
  return (
    <button
      type="button"
      data-ai-open
      aria-label={t('chat.open')}
      aria-expanded={active}
      onClick={() => (active ? rail.close('ai') : rail.open('ai'))}
      className={`inline-flex h-8 items-center gap-1.5 rounded-(--radius-control) border px-2.5 text-xs font-semibold transition duration-(--motion-fast) ${
        active
          ? 'border-action/30 bg-action-soft text-action'
          : 'border-border bg-surface text-fg-secondary hover:border-border-input hover:bg-surface-hover hover:text-fg'
      }`}
    >
      <RobotMascot className="h-5 w-5 shrink-0 ring-1 ring-action/20" label={t('chat.open')} />
      <span>{t('chat.panel.aiBadge')}</span>
    </button>
  )
}

export function AssistantChat({ model = '' }: { model?: string }) {
  const { t } = useLocale()
  const assistantName = ASSISTANT_NAME.ko
  const router = useRouter()
  const pageContext = useCurrentBotPageContext()
  const currentProjectId = pageContext.projectId
  const currentWorkspaceId = pageContext.workspaceId ?? null
  const scopeQuery = `projectId=${currentProjectId ?? ''}${currentWorkspaceId ? `&workspaceId=${encodeURIComponent(currentWorkspaceId)}` : ''}`
  const noScope = !currentProjectId && !currentWorkspaceId && parseScopePath(pageContext.pathname) === null
  const shellScope = useShellScope()
  const projectList = shellScope?.projects ?? []
  const currentProjectName = projectList.find(p => p.id === currentProjectId)?.name ?? null
  const scopeWorkspaceId = currentWorkspaceId ?? shellScope?.workspace?.id ?? null

  const rail = useRightRailOptional()
  const railHost = useRailHost()
  const sidebarWidth = useShellSidebarWidth()
  const wide = useMinWidth(64)
  const railActive = !!rail && !!railHost && wide
  const fsHost = !railActive && railHost?.getAttribute('data-rail-host') === 'fullscreen' ? railHost : null
  const [openLocal, setOpenLocal] = useState(false)
  const open = railActive ? rail.occupant === 'ai' : openLocal
  const setOpen = useCallback((v: boolean) => {
    setOpenLocal(v)
    if (!rail) return
    if (v) rail.open('ai')
    else rail.close('ai')
  }, [rail])
  const setOpenRef = useRef(setOpen)
  setOpenRef.current = setOpen

  useEffect(() => {
    if (railActive && rail.occupant !== 'ai') setOpenLocal(false)
    if (railActive && rail.occupant === 'ai') setOpenLocal(true)
  }, [railActive, rail?.occupant])
  useEffect(() => {
    if (fsHost && rail) setOpenLocal(rail.occupant === 'ai')
  }, [fsHost, rail, rail?.occupant])

  const fabHidden = useFabSuppressed(!railActive && !fsHost)
  const [collapsed, setCollapsed] = useState(false)
  const [ctx, setCtx] = useState<BotContext | null>(null)
  const [messages, setMessages] = useState<Msg[]>([])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [streamStatus, setStreamStatus] = useState<string | null>(null)
  const [available, setAvailable] = useState<boolean | null>(null)

  // 패널 폭·생각·자동 토글(수화 안전: 마운트 후 localStorage 복원)
  const [railWidth, setRailWidth] = useState(AI_RAIL_DEFAULT)
  const [dragging, setDragging] = useState(false)
  const dragRef = useRef<{ x: number; width: number } | null>(null)
  const [thinking, setThinking] = useState(false)
  const [autoRun, setAutoRun] = useState(false)
  useEffect(() => {
    setRailWidth(clampAiRailWidth(readStoredWidth(), window.innerWidth, sidebarWidth))
    setThinking(readStoredBool(AI_THINKING_STORAGE_KEY))
    setAutoRun(readStoredBool(AI_AUTORUN_STORAGE_KEY))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 최초 마운트 시 1회 복원
  }, [])
  const toggleThinking = () => {
    setThinking(prev => {
      const next = !prev
      writeStoredBool(AI_THINKING_STORAGE_KEY, next)
      return next
    })
  }
  const toggleAutoRun = () => {
    setAutoRun(prev => {
      const next = !prev
      writeStoredBool(AI_AUTORUN_STORAGE_KEY, next)
      return next
    })
  }

  // 이미지 첨부·드래그·음성·확인 카드 상태
  const [draftImages, setDraftImages] = useState<PreparedImage[]>([])
  const [imageError, setImageError] = useState<string | null>(null)
  const [dropping, setDropping] = useState(false)
  const [voiceError, setVoiceError] = useState<string | null>(null)
  const [listening, setListening] = useState(false)
  const [confirm, setConfirm] = useState<ActiveConfirm | null>(null)
  const [confirmHint, setConfirmHint] = useState(false)
  const voiceRef = useRef<VoiceInputButtonHandle>(null)
  const voiceBaseRef = useRef<string | null>(null)
  const spokenRef = useRef<string | null>(null)
  const silenceRef = useRef(false)
  const lastQuestionRef = useRef<{ text: string; images: PreparedImage[] } | null>(null)
  const approvedRef = useRef(new Set<string>())
  const askedFeedbackRef = useRef(false)
  const agentHistoryRef = useRef<TurnRecord[]>([])
  const autoRunRef = useRef(autoRun)
  autoRunRef.current = autoRun
  const thinkingRef = useRef(thinking)
  thinkingRef.current = thinking

  const { pageMeeting, launch, mode, target } = useAssistantScope(scopeWorkspaceId, available !== false)
  const enabled = available === true || !!pageMeeting
  const [models, setModels] = useState<ChatModel[]>([])
  const requestHeaders = useMemo<Record<string, string>>(() => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (model) headers['X-DFlow-Model'] = model
    if (thinking) headers['X-DFlow-Thinking'] = '1'
    return headers
  }, [model, thinking])

  // 세션 경계는 워크스페이스 단위 — 같은 워크스페이스 안에서 프로젝트·화면·회의록을 이동해도 대화와 실행 중인 에이전트가 유지된다.
  const resolvedWorkspaceId = scopeWorkspaceId ?? pageMeeting?.workspaceId ?? null
  const workspaceSessionKey = JSON.stringify([resolvedWorkspaceId])
  const threadKey = JSON.stringify([workspaceSessionKey, target, model])
  const threads = useRef(new Map<string, SavedThread>())
  const fetchedKey = useRef<string | null>(null)
  const contextKey = useRef<string | null>(null)
  const lastLaunch = useRef(launch)

  useEffect(() => {
    if (launch === lastLaunch.current) return
    lastLaunch.current = launch
    setCollapsed(false)
    setOpenRef.current(true)
  }, [launch])

  const idRef = useRef(0)
  const nextId = () => (idRef.current += 1)
  const loadedKeyRef = useRef<string | null>(null)
  const genRef = useRef(0)
  const scrollRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const applyingRef = useRef<Set<number>>(new Set())
  /** 에이전트 길에서 사용자의 선택을 기다리는 펼침 카드(메시지 id → 고른 줄 id, 취소·중단은 null) */
  const bulkWaitRef = useRef(new Map<number, (ids: string[] | null) => void>())
  const conversationStateRef = useRef<ConversationStateV1>(EMPTY_CONVERSATION_STATE)
  // 대화 유지(스펙 2026-12-20 §7.1) — 열쇠의 사용자 id(/api/chat/context 의 viewerId)와 이미 되살린(또는 되살리지 않기로 한) 대화 열쇠
  const [viewerId, setViewerId] = useState<string | null>(null)
  const viewerIdRef = useRef<string | null>(null)
  viewerIdRef.current = viewerId
  /** 마지막으로 알았던 사용자 id — 응답에 id 가 없어(null) 지워지지 않는다. u1 → 없음 → u2 로 와도 바뀐 사용자를 알아본다 */
  const lastKnownViewerRef = useRef<string | null>(null)
  const restoredKeysRef = useRef(new Set<string>())
  const streamAbortRef = useRef<AbortController | null>(null)
  const fabRef = useRef<HTMLButtonElement | null>(null)
  const wasOpenRef = useRef(false)

  // 현재 화면 이름(헤더 부제 및 화면 설명용)
  const currentScreenName = useMemo(() => {
    const groups = shellScope?.groups ?? []
    const activeId = activeNavItem(pageContext.pathname, groups)
    const entries = flattenMenuEntries(groups, t)
    const found = entries.find(e => e.id === activeId)
    return found?.title ?? currentProjectName ?? t('nav.allProjects')
  }, [shellScope?.groups, pageContext.pathname, currentProjectName, t])
  const latestNavRef = useRef({
    pathname: pageContext.pathname,
    screenName: currentScreenName,
    groups: shellScope?.groups ?? [],
    projects: projectList,
    projectId: currentProjectId,
    workspaceId: resolvedWorkspaceId,
    minuteId: pageMeeting?.minuteId ?? null,
    archiveFilters: pageMeeting && !pageMeeting.minuteId
      ? { team: pageMeeting.team, from: pageMeeting.from, to: pageMeeting.to } : null,
  })
  latestNavRef.current = {
    pathname: pageContext.pathname,
    screenName: currentScreenName,
    groups: shellScope?.groups ?? [],
    projects: projectList,
    projectId: currentProjectId,
    workspaceId: resolvedWorkspaceId,
    minuteId: pageMeeting?.minuteId ?? null,
    archiveFilters: pageMeeting && !pageMeeting.minuteId
      ? { team: pageMeeting.team, from: pageMeeting.from, to: pageMeeting.to } : null,
  }
  // 화면 힌트(/api/chat/context 의 hints) — 에이전트 콜백이 턴 중에도 최신 셸 그룹·힌트로 [화면 목록]·[지금 화면 안내]를 그리도록 ref 로 읽는다
  const hintsRef = useRef<readonly ScreenHint[]>([])
  hintsRef.current = ctx?.hints ?? []
  const hintInput = useCallback((screenId: ScreenPayloadInput['screenId'], screenJson: string): ScreenPayloadInput => ({
    hints: hintsRef.current,
    groups: latestNavRef.current.groups,
    labelOf: labelOfGroups(latestNavRef.current.groups, t),
    screenId,
    screenJson,
  }), [t])
  // 사전 지름길(screenRequest)용 찾는 말 — 힌트의 id·keywords 만 쓴다
  const hintKeywords = useMemo(() => new Map((ctx?.hints ?? []).map(h => [h.id, h.keywords] as const)), [ctx?.hints])

  // 글로벌 음성 단축키(Ctrl+Shift+Space)
  useEffect(() => {
    if (!enabled) return
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.shiftKey && e.code === 'Space') {
        e.preventDefault()
        if (!open) { setCollapsed(false); setOpenRef.current(true) }
        setTimeout(() => voiceRef.current?.toggle(), 30)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [enabled, open])

  // ScreenOpsBridge(RSC 스냅샷) 항목 열기 요청을 SPA 라우터로 처리해 워크스페이스 대화를 유지한다.
  useEffect(() => {
    const onNav = (e: Event) => {
      const href = (e as CustomEvent<unknown>).detail
      if (typeof href === 'string' && href.startsWith('/')) {
        e.preventDefault()
        router.push(href)
      }
    }
    window.addEventListener('dflow:navigate', onNav)
    return () => window.removeEventListener('dflow:navigate', onNav)
  }, [router])

  // 대화 유지 — 지금 열린 묶음(loadedKeyRef)만, 답을 기다리는 동안은 쓰지 않는다. 아래 두 effect(워크스페이스 초기화·스레드 전환)보다
  // 먼저 둔다: 스레드가 바뀌는 커밋에서 이 effect 는 아직 바뀌기 전 열쇠·메시지를 짝으로 본다.
  useEffect(() => {
    const key = loadedKeyRef.current
    if (!viewerId || !key || loading || messages.length === 0) return
    const store = sessionStore()
    if (!store) return
    savePersisted(store, persistKey(viewerId, key), {
      // 적용 중인 제안은 결과를 모른 채 새로 고침될 수 있다 — 취소로 남겨 다시 누르지 못하게 한다
      messages: messages.map(m => (applyingRef.current.has(m.id) && m.proposalState === 'pending' ? { ...m, proposalState: 'cancelled' as const } : m)),
      state: conversationStateRef.current,
      agentHistory: agentHistoryRef.current,
    })
  }, [messages, loading, viewerId])

  /** 그 대화 열쇠의 저장본을 한 번만 꺼낸다(사용자 id 를 모르면 아직 꺼내지 않는다) */
  const takePersisted = useCallback((key: string): SavedThread | null => {
    const viewer = viewerIdRef.current
    if (!viewer || restoredKeysRef.current.has(key)) return null
    restoredKeysRef.current.add(key)
    const store = sessionStore()
    const saved = store ? loadPersisted(store, persistKey(viewer, key)) : null
    if (!saved || saved.messages.length === 0) return null
    idRef.current = Math.max(idRef.current, ...saved.messages.map(m => m.id))
    return saved
  }, [])

  /** 메모리 대화 세션 전체를 비운다 — 워크스페이스가 바뀔 때·한 탭에서 사용자가 바뀔 때(테넌트 격리). 저장본은 건드리지 않는다 */
  const resetConversationSession = useCallback(() => {
    restoredKeysRef.current.clear()
    threads.current.clear()
    loadedKeyRef.current = null
    approvedRef.current.clear()
    askedFeedbackRef.current = false
    agentHistoryRef.current = []
    conversationStateRef.current = EMPTY_CONVERSATION_STATE
    setMessages([])
    setInput('')
    setDraftImages([])
    setImageError(null)
    setConfirm(null)
    setLoading(false)
    setStreamStatus(null)
    genRef.current += 1
    streamAbortRef.current?.abort()
    streamAbortRef.current = null
  }, [])

  // 워크스페이스가 바뀔 때만 대화 세션을 초기화한다(테넌트 격리). 같은 워크스페이스 내 화면/프로젝트 이동은 대화를 유지한다.
  useEffect(() => {
    if (contextKey.current === workspaceSessionKey) return
    const previousKey = contextKey.current
    contextKey.current = workspaceSessionKey
    // 저장본도 지운다 — 처음 마운트(null)와 범위가 아직 잡히지 않은 키([null])에서 넘어올 때는 새로 고침 직후라 지우지 않는다.
    // 격리 자체는 열쇠가 워크스페이스(threadKey)와 사용자(viewerId)를 담는 데 기댄다 — 이 지우기는 정리일 뿐이다
    if (previousKey !== null && previousKey !== JSON.stringify([null]) && viewerIdRef.current) {
      const store = sessionStore()
      if (store) clearPersisted(store, viewerIdRef.current)
    }
    resetConversationSession()
    fetchedKey.current = null
    setCtx(null)
  }, [workspaceSessionKey, resetConversationSession])

  // 모델·접근 범위 변경 시 스레드 분리 보관
  useEffect(() => {
    if (!open || loadedKeyRef.current === threadKey) return
    const previous = loadedKeyRef.current
    if (previous) {
      threads.current.set(previous, {
        // 에이전트 길에서 기다리던 펼침 카드는 아래 abort 로 취소된다 — 보관본도 취소로 닫아 돌아왔을 때 누를 수 없게 한다.
        // 적용 중인 카드(applyingRef)도 결과가 이 묶음에 적히지 않으니 저장 effect 처럼 취소로 닫는다(돌아와서 다시 적용하지 못하게)
        messages: messages.map(m => ((bulkWaitRef.current.has(m.id) || applyingRef.current.has(m.id)) && m.proposalState === 'pending'
          ? { ...m, proposalState: 'cancelled' as const } : m)),
        state: conversationStateRef.current,
        agentHistory: agentHistoryRef.current,
      })
      if (threads.current.size > 12) threads.current.delete(threads.current.keys().next().value!)
    }
    loadedKeyRef.current = threadKey
    genRef.current += 1
    streamAbortRef.current?.abort()
    streamAbortRef.current = null
    const inMemory = threads.current.get(threadKey)
    threads.current.delete(threadKey)
    // 메모리에 있는 묶음이 먼저다 — 그때는 저장본을 꺼내지 않는다
    if (inMemory) restoredKeysRef.current.add(threadKey)
    const saved = inMemory ?? takePersisted(threadKey)
    conversationStateRef.current = saved?.state ?? EMPTY_CONVERSATION_STATE
    agentHistoryRef.current = saved?.agentHistory ?? []
    setMessages(saved?.messages ?? [])
    setConfirm(null)
    setLoading(false)
    setStreamStatus(null)
    setInput('')
  }, [open, threadKey, messages, takePersisted])

  // 새로 고침 뒤 — 사용자 id 가 늦게 오면(컨텍스트 응답) 지금 열쇠를 한 번 되살린다. 이미 메시지가 있으면 되살리지 않는다
  useEffect(() => {
    if (!open || !viewerId || loading) return
    const key = loadedKeyRef.current
    if (!key || key !== threadKey || restoredKeysRef.current.has(key)) return
    if (messages.length > 0) { restoredKeysRef.current.add(key); return }
    const saved = takePersisted(key)
    if (!saved) return
    conversationStateRef.current = saved.state
    agentHistoryRef.current = saved.agentHistory
    setMessages(saved.messages)
  }, [open, viewerId, loading, threadKey, messages.length, takePersisted])

  // 컨텍스트 및 모델 목록 로드
  const meetingWorkspace = pageMeeting?.workspaceId
  const bootstrapKey = available ? scopeQuery : meetingWorkspace
  useEffect(() => {
    if (!open || !bootstrapKey || available === null || (!currentProjectId && !currentWorkspaceId && !meetingWorkspace)) return
    if (fetchedKey.current === bootstrapKey) return
    fetchedKey.current = bootstrapKey
    const load = available
      ? fetch(`/api/chat/context?${scopeQuery}`, { cache: 'no-store' })
      : fetch('/api/minutes/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode: 'models', workspaceId: meetingWorkspace }),
        })
    load
      .then(r => (r.ok ? (r.json() as Promise<BotContext>) : null))
      .then(c => {
        if (fetchedKey.current !== bootstrapKey || contextKey.current !== workspaceSessionKey) return
        if (!c) { fetchedKey.current = null; return }
        if (available) {
          const nextViewer = typeof c.viewerId === 'string' && c.viewerId ? c.viewerId : null
          // 한 탭에 마운트된 채 사용자가 바뀌면 워크스페이스 바뀜처럼 메모리 대화를 먼저 비운다 — 앞 사용자의 대화가 새 사용자 열쇠로 써지지 않게.
          // 사이에 id 없는 응답이 끼어도(u1 → 없음 → u2) 마지막으로 알았던 사용자와 견준다
          if (nextViewer) {
            if (lastKnownViewerRef.current && lastKnownViewerRef.current !== nextViewer) resetConversationSession()
            lastKnownViewerRef.current = nextViewer
          }
          setViewerId(nextViewer)
        }
        setModels(c.models ?? [])
        setCtx(available ? c : null)
      })
      .catch(() => {
        if (fetchedKey.current === bootstrapKey) fetchedKey.current = null
      })
  }, [open, bootstrapKey, available, scopeQuery, currentProjectId, currentWorkspaceId, meetingWorkspace, workspaceSessionKey, resetConversationSession])

  useEffect(() => () => streamAbortRef.current?.abort(), [])

  // 모듈 관문 탐침
  useEffect(() => {
    if (noScope) { if (!meetingWorkspace) setOpenRef.current(false); setAvailable(false); return }
    if (!currentProjectId && !currentWorkspaceId) return
    let alive = true
    fetch(`/api/chat/context?${scopeQuery}&probe=1`, { cache: 'no-store' })
      .then(response => {
        if (!alive) return
        if (response.status === 404) {
          if (!meetingWorkspace) {
            streamAbortRef.current?.abort()
            setOpenRef.current(false)
          }
          setAvailable(false)
        } else {
          setAvailable(true)
        }
      })
      .catch(() => { if (alive) setAvailable(true) })
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- scopeQuery 는 두 값에서 만든다
  }, [currentProjectId, currentWorkspaceId, noScope, meetingWorkspace])

  const setAiAvailable = rail?.setAiAvailable
  const viaRailApi = railActive || !!fsHost
  useEffect(() => { setAiAvailable?.(enabled && viaRailApi) }, [setAiAvailable, enabled, viaRailApi])

  const fabSpot = enabled && !railActive && !fsHost && !fabHidden && (!open || collapsed)
  useEffect(() => {
    if (!fabSpot) return
    document.documentElement.setAttribute('data-ai-fab', '')
    return () => document.documentElement.removeAttribute('data-ai-fab')
  }, [fabSpot])

  const stop = useCallback(() => {
    genRef.current += 1
    streamAbortRef.current?.abort()
    streamAbortRef.current = null
    setConfirm(null)
    setLoading(false)
    setStreamStatus(null)
  }, [])

  const close = useCallback(() => {
    stop()
    setOpen(false)
    setCollapsed(false)
  }, [setOpen, stop])

  useEffect(() => {
    if (!open && wasOpenRef.current) {
      stop()
      fabRef.current?.focus()
    }
    wasOpenRef.current = open
  }, [open, stop])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, close])

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' })
  }, [messages, loading, confirm])
  useEffect(() => {
    if (open && !collapsed) inputRef.current?.focus()
  }, [open, collapsed])
  useEffect(() => {
    if (open && !collapsed) scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight })
  }, [open, collapsed])

  const clearInput = useCallback(() => {
    const el = inputRef.current
    if (el) {
      el.blur()
      el.value = ''
      el.style.height = 'auto'
      el.focus()
    }
    setInput('')
  }, [])

  const cutVoice = useCallback(() => {
    silenceRef.current = false
    spokenRef.current = null
    if (voiceBaseRef.current == null) return
    voiceBaseRef.current = null
    voiceRef.current?.stop()
  }, [])

  const addImages = useCallback(async (files: File[]) => {
    setImageError(null)
    const { images, errors } = await prepareImages(files, { existing: draftImages.length, max: IMAGES_MAX })
    if (images.length > 0) setDraftImages(prev => [...prev, ...images].slice(0, IMAGES_MAX))
    if (errors.length > 0) setImageError(errors[0])
  }, [draftImages.length])

  const removeImage = useCallback((id: string) => {
    setDraftImages(prev => prev.filter(i => i.id !== id))
    setImageError(null)
  }, [])

  // WBS 명령 제안 요청
  const requestProposal = useCallback(
    async (message: string, targetId?: string) => {
      const gen = genRef.current
      const controller = new AbortController()
      streamAbortRef.current = controller
      setLoading(true)
      try {
        const res = await fetch('/api/chat/command', {
          method: 'POST',
          headers: requestHeaders,
          signal: controller.signal,
          body: JSON.stringify({ projectId: currentProjectId, workspaceId: currentWorkspaceId, message, targetId }),
        })
        if (genRef.current !== gen) return 'stale' as const
        if (!res.ok) {
          if (res.status === 409) {
            const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string }
            if (genRef.current !== gen) return 'stale' as const
            if (data.code === 'MODEL_UNAVAILABLE') {
              fetchedKey.current = null
              setModels(prev => prev.filter(m => String(m.id) !== model))
              setMessages(prev => [...prev, { id: nextId(), kind: 'error', role: 'assistant', content: data.error ?? t('chat.error.generic') }])
              return 'handled' as const
            }
          }
          return 'not_command' as const
        }
        const proposal = (await res.json()) as CommandProposal
        if (genRef.current !== gen) return 'stale' as const
        if (proposal.kind === 'not_command') return 'not_command' as const
        const content =
          proposal.kind === 'proposal' ? t('chat.cmd.confirm')
          : proposal.kind === 'disambiguate' ? t('chat.cmd.disambiguate')
          : proposal.kind === 'not_found' ? t('chat.cmd.notFound').replace('{q}', () => proposal.targetQuery)
          : proposal.kind === 'error' ? proposal.message
          // 상위 작업 펼침(§6.1) — bulk 는 펼침 카드, pick_leaf 는 최하위 고르기 단추, too_many 는 안내 글만
          : proposal.kind === 'bulk' ? t('chat.cmd.confirm')
          : proposal.kind === 'pick_leaf' ? t('chat.bulk.pickLeaf').replace('{parent}', () => proposal.parent.name)
          : t('chat.bulk.tooMany').replace('{parent}', () => proposal.parent.name).replace('{n}', String(proposal.parent.leafCount))
        setMessages(prev => [...prev, {
          id: nextId(),
          kind: 'assistant',
          role: 'assistant',
          content,
          ...(proposal.kind === 'proposal' || proposal.kind === 'disambiguate' || proposal.kind === 'bulk' || proposal.kind === 'pick_leaf'
            ? { proposal, command: message, proposalState: 'pending' as const } : {}),
        }])
        return 'handled' as const
      } catch {
        if (genRef.current !== gen) return 'stale' as const
        return 'not_command' as const
      } finally {
        if (streamAbortRef.current === controller) streamAbortRef.current = null
        if (genRef.current === gen) setLoading(false)
      }
    },
    [currentProjectId, currentWorkspaceId, model, requestHeaders, t],
  )

  const handleModelUnavailable = useCallback(() => {
    fetchedKey.current = null
    setModels(prev => prev.filter(m => String(m.id) !== model))
  }, [model])

  // 서버 데이터 조회(에이전트 run_code 의 screen.queryData 브리지)
  const queryDflowData = useCallback(async (question: string, signal: AbortSignal): Promise<string> => {
    const request: ChatRequestV2 = {
      projectId: currentProjectId,
      workspaceId: currentWorkspaceId,
      message: question,
      history: [],
      pageContext,
      conversationState: conversationStateRef.current,
    }
    let res = await fetch('/api/chat/v2/stream', {
      method: 'POST',
      headers: { ...requestHeaders, Accept: 'application/x-ndjson' },
      body: JSON.stringify(request),
      signal,
    })
    if ([404, 405, 501].includes(res.status)) {
      res = await fetch('/api/chat/stream', {
        method: 'POST',
        headers: requestHeaders,
        body: JSON.stringify({ projectId: currentProjectId, workspaceId: currentWorkspaceId, message: question, history: [] }),
        signal,
      })
    }
    if (!res.ok || !res.body) {
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      return data.error ?? t('chat.error.generic')
    }
    const contentType = res.headers?.get('content-type') ?? ''
    if (contentType.includes('application/x-ndjson')) {
      let acc = ''
      await consumeChatNdjson(res.body, ev => {
        if (ev.type === 'delta') acc += ev.text
        if (ev.type === 'state') conversationStateRef.current = ev.conversationState
      })
      return acc.trim() || t('chat.error.empty')
    }
    return (await res.text()).trim() || t('chat.error.empty')
  }, [currentProjectId, currentWorkspaceId, pageContext, requestHeaders, t])

  // 화면 이동 및 어댑터 안정화 대기
  const navigateAndWait = useCallback(async (entry: MenuEntry): Promise<{ ok: boolean; error?: string; screen?: string | null }> => {
    if (!isSafeInternalBotHref(entry.href)) return { ok: false, error: t('chat.screen.none') }
    router.push(entry.href)
    await new Promise(r => setTimeout(r, 350))
    const desc = describeCurrentScreen(entry.href, entry.title)
    // 새 화면 카드 + JSON — [화면 목록]은 질문에만 붙인다(§5.3)
    const screenId = screenIdForHref(entry.href, latestNavRef.current.groups)
    return { ok: true, screen: openedScreenPayload(hintInput(screenId, JSON.stringify(desc))) }
  }, [router, t, hintInput])

  // 에이전트 확인 카드 프롬프트
  const askConfirm = useCallback((req: ConfirmRequest, signal: AbortSignal): Promise<boolean> => {
    return new Promise<boolean>(resolve => {
      if (signal.aborted) return resolve(false)
      setStreamStatus(t('chat.panel.phase.confirm'))
      const finish = (yes: boolean) => {
        signal.removeEventListener('abort', onAbort)
        setConfirm(null)
        resolve(yes)
      }
      const onAbort = () => finish(false)
      signal.addEventListener('abort', onAbort, { once: true })
      setConfirm({
        text: req.text,
        note: req.remember ? t('chat.panel.confirmOnceNote') : req.note,
        onYes: () => finish(true),
        onNo: () => finish(false),
      })
    })
  }, [t])

  // 에이전트 길의 펼침 카드 — 카드 메시지의 [적용]/[취소]를 기다린다. 「자동」·이전 승인과 무관하게 늘 기다린다(§6.1). 중단되면 취소로 닫는다
  const waitBulk = useCallback((msgId: number, signal: AbortSignal): Promise<string[] | null> => {
    return new Promise<string[] | null>(resolve => {
      const finish = (ids: string[] | null) => {
        signal.removeEventListener('abort', onAbort)
        bulkWaitRef.current.delete(msgId)
        resolve(ids)
      }
      const onAbort = () => {
        setMessages(prev => prev.map(m => (m.id === msgId && m.proposalState === 'pending' ? { ...m, proposalState: 'cancelled' } : m)))
        finish(null)
      }
      // 사용자가 고르면 "확인 대기"를 거두고 코드 실행 중으로 돌린다(wbsCommand 는 run_code 안에서 불린다)
      const choose = (ids: string[] | null) => {
        setStreamStatus(t('chat.panel.phase.code'))
        finish(ids)
      }
      if (signal.aborted) return onAbort()
      setStreamStatus(t('chat.panel.phase.confirm'))
      signal.addEventListener('abort', onAbort, { once: true })
      bulkWaitRef.current.set(msgId, choose)
    })
  }, [t])

  // 마지막 열린 A2UI 카드 ID
  const liveUiId = useMemo(() => {
    const lastTalk = [...messages].reverse().find(m => m.kind !== 'code' && m.kind !== 'changes' && m.kind !== 'tasks')
    return lastTalk && lastTalk.role === 'assistant' && lastTalk.ui && !lastTalk.uiLocked ? lastTalk.id : null
  }, [messages])

  const lockUiCard = useCallback((msgId: number, note: string) => {
    setMessages(prev => prev.map(m => (m.id === msgId ? { ...m, uiLocked: true, uiNote: note } : m)))
  }, [])

  const send = useCallback(
    async (raw: string, opts?: { reuseImages?: PreparedImage[]; skipImages?: boolean }) => {
      const text = raw.trim()
      if (!text) return

      // 1) 확인 카드가 떠 있으면 '계속'/'아니요' 로 응답
      if (confirm) {
        cutVoice()
        const ans = confirmAnswer(text)
        if (!ans) { setConfirmHint(true); return }
        setConfirmHint(false)
        setVoiceError(null)
        clearInput()
        if (ans === 'yes') confirm.onYes()
        else confirm.onNo()
        return
      }
      if (loading) return

      // 2) 열린 A2UI 카드에서 '취소'/'그만' 입력 시 카드만 닫기
      if (liveUiId !== null && isUiCancelWord(text)) {
        cutVoice()
        clearInput()
        lockUiCard(liveUiId, t('chat.panel.a2ui.cancelled'))
        return
      }

      cutVoice()
      setVoiceError(null)
      setConfirmHint(false)
      if (liveUiId !== null) lockUiCard(liveUiId, '')

      const gen = genRef.current
      const attached = opts?.skipImages ? [] : (opts?.reuseImages ?? draftImages)
      const imageDataUrls = attached.map(img => img.dataUrl)
      lastQuestionRef.current = { text, images: attached }

      const history = chatRequestHistory(messages)

      setMessages(prev => [
        ...prev,
        {
          id: nextId(),
          kind: 'user',
          role: 'user',
          content: text,
          at: new Date(),
          screen: latestNavRef.current.screenName,
          ...(attached.length ? { images: attached.map(i => ({ id: i.id, name: i.name, url: i.dataUrl })) } : {}),
        },
      ])
      clearInput()
      if (!opts?.reuseImages && attached.length > 0) {
        setDraftImages([])
        setImageError(null)
      }

      if (!target && !currentProjectId && !currentWorkspaceId) {
        setMessages(prev => [...prev, { id: nextId(), kind: 'error', role: 'assistant', content: t('chat.error.noScope') }])
        return
      }

      // 선택 모델은 서버의 요청별 검증을 거친다. 기본 모델이 없는 경우에도 요청할 수 있다.
      const useAgent = !target && (!!model || !ctx || ctx.agent?.enabled === true)

      const screen = target || attached.length ? null : screenRequest(text, pageContext.pathname, shellScope?.groups ?? [], t, hintKeywords)
      if (screen?.kind === 'navigate' && (screen.links.length || !useAgent || /(?:메뉴|페이지)/.test(text))) {
        const destination = screen.links.length === 1 ? screen.links[0] : null
        if (destination && isSafeInternalBotHref(destination.href)) {
          router.push(destination.href)
          setMessages(prev => [...prev, { id: nextId(), kind: 'assistant', role: 'assistant', content: `${destination.title} 화면으로 이동합니다.` }])
        } else {
          setMessages(prev => [...prev, {
            id: nextId(), kind: 'assistant', role: 'assistant', links: screen.links,
            content: t(screen.links.length ? 'chat.screen.open' : 'chat.screen.none'),
          }])
        }
        return
      }

      // 기존 결정형/레거시 경로(에이전트 미활성화 또는 단위 테스트 목)
      if (!useAgent) {
        if (!screen && !target && isCommandUtterance(text)) {
          const outcome = await requestProposal(text)
          if (outcome !== 'not_command') return
        }

        setLoading(true)
        let asstId: number | null = null
        const abortController = new AbortController()
        streamAbortRef.current = abortController
        try {
          if (screen?.kind === 'help') {
            const query = encodeURIComponent(screen.query)
            const response = await fetch(`/api/chat/context?${scopeQuery}&help=${query}`, { signal: abortController.signal })
            if (!response.ok) throw new Error('manual')
            const { hits } = (await response.json()) as { hits: ManualHit[] }
            if (genRef.current !== gen) return
            const links = hits
              .map(hit => ({
                title: hit.sectionTitle || hit.chapterTitle,
                href: `/help/${hit.slug}${hit.sectionId ? '#' + hit.sectionId : ''}`,
              }))
              .filter((link, idx, arr) => arr.findIndex(item => item.href === link.href) === idx)
            if (!links.length) links.push({ title: t('manual.title'), href: '/help' })
            setMessages(prev => [...prev, {
              id: nextId(),
              kind: 'assistant',
              role: 'assistant',
              links,
              content: hits[0]?.excerpt || t('chat.screen.noHelp'),
            }])
            return
          }

          const request: ChatRequestV2 = {
            projectId: currentProjectId,
            workspaceId: currentWorkspaceId,
            message: text,
            history,
            pageContext,
            conversationState: conversationStateRef.current,
          }
          const post = (url: string, body: object, ndjson = false) => fetch(url, {
            method: 'POST',
            headers: ndjson ? { ...requestHeaders, Accept: 'application/x-ndjson' } : requestHeaders,
            body: JSON.stringify(body),
            signal: abortController.signal,
          })
          const imageField = imageDataUrls.length ? { images: imageDataUrls } : {}
          let res = target
            ? await post('/api/minutes/chat', { ...target, message: text, history, ...imageField })
            : await post('/api/chat/v2/stream', request, true)
          if (!target && [404, 405, 501].includes(res.status)) {
            res = await post('/api/chat/stream', {
              projectId: currentProjectId,
              workspaceId: currentWorkspaceId,
              message: text,
              history,
              ...imageField,
            })
          }
          if (!res.ok || !res.body) {
            const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string }
            if (genRef.current !== gen) return
            if (data.code === 'MODEL_UNAVAILABLE') handleModelUnavailable()
            setMessages(prev => [...prev, { id: nextId(), kind: 'error', role: 'assistant', content: data.error ?? t('chat.error.generic') }])
            return
          }

          let acc = ''
          let sources: BotSource[] = []
          let asOf: string | undefined
          let asOfTimezone: string | undefined
          let tools: string[] | undefined
          let truncated: boolean | undefined
          const turnId = `t_${Date.now().toString(36)}_${nextId()}`

          const ensureAssistant = () => {
            if (asstId !== null) return asstId
            const id = nextId()
            asstId = id
            setMessages(prev => [...prev, {
              id,
              kind: 'assistant',
              role: 'assistant',
              content: acc,
              turnId,
              question: text,
              ...(available ? { feedback: {} } : {}),
              ...(sources.length ? { sources } : {}),
              ...(asOf ? { asOf, asOfTimezone } : {}),
              ...(tools ? { tools } : {}),
              ...(truncated !== undefined ? { truncated } : {}),
            }])
            return id
          }
          const patchAssistant = () => {
            if (asstId === null) return
            const id = asstId
            const split = splitFollowups(acc)
            setMessages(prev => prev.map(m => (m.id === id ? {
              ...m,
              content: split.text,
              ...(split.suggestions.length ? { suggestions: split.suggestions } : {}),
              ...(sources.length ? { sources } : {}),
              ...(asOf ? { asOf, asOfTimezone } : {}),
              ...(tools ? { tools } : {}),
              ...(truncated !== undefined ? { truncated } : {}),
            } : m)))
          }
          const mergeSources = (items: BotSource[]) => {
            const byId = new Map(sources.map(source => [source.id, source]))
            for (const source of items) byId.set(source.id, source)
            sources = [...byId.values()]
            patchAssistant()
          }
          const onEvent = (event: ChatStreamEvent) => {
            if (genRef.current !== gen) throw new DOMException('Stale chat request', 'AbortError')
            switch (event.type) {
              case 'status': setStreamStatus(event.message); break
              case 'delta': acc += event.text; ensureAssistant(); patchAssistant(); break
              case 'sources': mergeSources(event.items); break
              case 'state': conversationStateRef.current = event.conversationState; break
              case 'done':
                asOf = event.asOf; asOfTimezone = event.timezone; tools = event.tools; truncated = event.truncated
                patchAssistant()
                break
              case 'error': break
            }
          }

          const contentType = res.headers?.get('content-type') ?? ''
          if (contentType.includes('application/x-ndjson')) {
            const terminal = await consumeChatNdjson(res.body, onEvent)
            if (genRef.current !== gen) return
            if (terminal.type === 'error') {
              setMessages(prev => [...prev, { id: nextId(), kind: 'error', role: 'assistant', content: terminal.message }])
            } else if (asstId === null && genRef.current === gen) {
              setMessages(prev => [...prev, { id: nextId(), kind: 'error', role: 'assistant', content: t('chat.error.empty') }])
            }
          } else {
            const reader = res.body.getReader()
            const decoder = new TextDecoder()
            while (true) {
              const { done, value } = await reader.read()
              if (done) break
              if (genRef.current !== gen) { await reader.cancel(); return }
              acc += decoder.decode(value, { stream: true })
              ensureAssistant()
              patchAssistant()
            }
            acc += decoder.decode()
            patchAssistant()
            if (asstId === null && genRef.current === gen) {
              setMessages(prev => [...prev, { id: nextId(), kind: 'error', role: 'assistant', content: t('chat.error.empty') }])
            }
          }
        } catch (error) {
          if (genRef.current !== gen) return
          if (error instanceof DOMException && error.name === 'AbortError') return
          setMessages(prev => [...prev, { id: nextId(), kind: 'error', role: 'assistant', content: t('chat.error.retry') }])
        } finally {
          if (streamAbortRef.current === abortController) streamAbortRef.current = null
          if (genRef.current === gen) { setLoading(false); setStreamStatus(null) }
        }
        return
      }

      // 3) 풀 에이전트 모드(dmes-standard AI 도우미: menu_cli + run_code 샌드박스 + show_ui + 확인 카드 + 되돌리기 + 추천 질문 + 피드백)
      setLoading(true)
      setStreamStatus(t(thinkingRef.current ? 'chat.panel.phase.think' : 'chat.panel.phase.ai'))
      const abortController = new AbortController()
      streamAbortRef.current = abortController
      const turnId = `t_${Date.now().toString(36)}_${nextId()}`

      try {
        const outcome = await runAgentTurn(text, {
          history: agentHistoryRef.current,
          images: imageDataUrls,
          signal: abortController.signal,
          describe: () => questionScreenPayload(hintInput(
            activeNavItem(latestNavRef.current.pathname, latestNavRef.current.groups),
            JSON.stringify({
              ...describeCurrentScreen(latestNavRef.current.pathname, latestNavRef.current.screenName),
              minuteId: latestNavRef.current.minuteId,
              archiveFilters: latestNavRef.current.archiveFilters,
            }),
          )),
          onPhase: phase => {
            if (genRef.current !== gen) return
            const effective = phase === 'ai' && thinkingRef.current ? 'think' : phase
            setStreamStatus(t(PHASE_KEY[effective]))
          },
          step: async (stepMessages, stepNo) => {
            const res = await fetch('/api/chat/agent/step', {
              method: 'POST',
              headers: requestHeaders,
              signal: abortController.signal,
              body: JSON.stringify({
                projectId: latestNavRef.current.projectId,
                workspaceId: latestNavRef.current.workspaceId,
                turnId,
                stepNo,
                pagePath: latestNavRef.current.pathname,
                thinking: thinkingRef.current,
                messages: stepMessages,
              }),
            })
            if (!res.ok) {
              const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string }
              if (data.code === 'MODEL_UNAVAILABLE') handleModelUnavailable()
              throw new Error(data.error ?? t('chat.error.generic'))
            }
            return (await res.json()) as AgentStepReply
          },
          runMenu: cmd => runMenuCli(cmd, {
            groups: latestNavRef.current.groups,
            projects: latestNavRef.current.projects,
            t,
            openPage: navigateAndWait,
            // 보낼 때 잡은 ctx 가 아니라 최신 힌트 — 턴 중 범위가 바뀌면 다시 받은 힌트(그 전에는 render 가 낡은 projectOnly 를 뗀다)
            hints: hintsRef.current,
            labelOf: labelOfGroups(latestNavRef.current.groups, t),
            helpText: async (kind, arg) => {
              const res = await fetch(`/api/chat/context?${scopeQuery}&help=${encodeURIComponent(arg)}&helpKind=${kind}`, { signal: abortController.signal })
              // 실패는 던져서 runMenuCli 의 catch 가 error: true 와 같은 실패 글로 돌려주게 한다(성공 글처럼 보이지 않게)
              if (!res.ok) throw new Error(`help ${res.status}`)
              const { text } = (await res.json()) as { text?: unknown }
              if (typeof text !== 'string') throw new Error('help: no text')
              return text
            },
          }),
          runCode: async code => {
            const before = latestNavRef.current.pathname
            const out = await runScreenCode(code, {
              getPathname: () => latestNavRef.current.pathname,
              getScreenTitle: () => latestNavRef.current.screenName,
              getCurrentMinuteId: () => {
                if (latestNavRef.current.minuteId) return latestNavRef.current.minuteId
                const m = /^(?:\/w\/[^/]+)?\/minutes\/([^/?#]+)/.exec(latestNavRef.current.pathname)
                return m ? m[1] : null
              },
              openMenu: async idOrName => {
                const entries = flattenMenuEntries(latestNavRef.current.groups, t, latestNavRef.current.projects)
                const norm = (s: string) => s.toLowerCase().replace(/\s+/g, '')
                const found = entries.find(e => e.id === idOrName || norm(e.title) === norm(idOrName) || e.id.split('.')[1]?.toLowerCase() === idOrName.toLowerCase())
                if (!found) return { ok: false, error: t('chat.screen.none') }
                const opened = await navigateAndWait(found)
                return { ...opened, title: found.title }
              },
              openProject: async (projectIdOrName, section) => {
                const found = findProjectRef(latestNavRef.current.projects, projectIdOrName)
                if (!found) return { ok: false, error: t('chat.screen.none') }
                const seg = resolveProjectSection(section)
                const href = `/p/${found.id}/${seg}`
                const opened = await navigateAndWait({ id: `proj.${found.id}.${seg}`, title: found.name, href, group: 'projects' })
                return { ...opened, title: found.name }
              },
              portalQuery: async (action, params) => {
                const res = await fetch('/api/chat/agent/portal', {
                  method: 'POST',
                  headers: requestHeaders,
                  signal: abortController.signal,
                  body: JSON.stringify({
                    projectId: latestNavRef.current.projectId,
                    workspaceId: latestNavRef.current.workspaceId,
                    action,
                    params,
                  }),
                })
                if (!res.ok) {
                  const err = (await res.json().catch(() => ({}))) as { error?: string }
                  throw new Error(err.error ?? t('chat.error.generic'))
                }
                const data = (await res.json()) as { ok: boolean; data?: unknown; error?: string }
                if (!data.ok) throw new Error(data.error ?? t('chat.error.generic'))
                return data.data
              },
              queryData: q => queryDflowData(q, abortController.signal),
              wbsCommand: async cmd => {
                const res = await fetch('/api/chat/command', {
                  method: 'POST',
                  headers: requestHeaders,
                  signal: abortController.signal,
                  body: JSON.stringify({ projectId: latestNavRef.current.projectId, workspaceId: latestNavRef.current.workspaceId, message: cmd }),
                })
                if (!res.ok) return { ok: false, message: t('chat.error.generic') }
                const proposal = (await res.json()) as CommandProposal
                // 상위 작업 펼침(§6.1) — 펼침 카드는 「자동」(autoRunRef)·이전 승인(approvedRef)과 상관없이 늘 사용자에게 묻고, 이 승인은 기억하지 않는다
                if (proposal.kind === 'bulk') {
                  if (genRef.current !== gen) return { ok: false, message: t('chat.proposal.cancelled') }
                  const msgId = nextId()
                  // 바꿀 줄이 없으면 기다리지 않는다 — 건수만 보이는 닫힌 카드를 남기고 AI 에게 건수를 돌려준다
                  const nothing = proposal.rows.length === 0
                  setMessages(prev => [...prev, {
                    id: msgId, kind: 'assistant', role: 'assistant', content: t('chat.cmd.confirm'),
                    proposal, command: cmd, proposalState: nothing ? 'cancelled' : 'pending',
                  }])
                  const choice = nothing ? [] : await waitBulk(msgId, abortController.signal)
                  // applyBulk 가 고른 줄을 넘길 때 applyingRef 에 msgId 를 넣었다 — 다시 그린 카드가 끝나기 전에 또 적용하지 못하게
                  try {
                    const { result, out } = await agentBulkOutcome(proposal, choice, ids => applyBulkProposal(proposal, ids, { updateActual }), t)
                    if (result) {
                      setMessages(prev => prev.map(m => (m.id === msgId ? { ...m, proposalState: 'applied', bulkResult: result } : m)))
                      router.refresh()
                    }
                    return out
                  } finally {
                    applyingRef.current.delete(msgId)
                  }
                }
                if (proposal.kind === 'too_many') {
                  return { ok: false, message: t('chat.bulk.tooMany').replace('{parent}', () => proposal.parent.name).replace('{n}', String(proposal.parent.leafCount)) }
                }
                if (proposal.kind === 'pick_leaf') return { ok: false, message: pickLeafAgentMessage(proposal.parent, proposal.leaves, t) }
                // 후보 여럿 — 상위도 후보라 부분 이름이면 자주 온다. "찾지 못함"이 아니라 후보를 돌려주고 AI 가 PickList 로 묻게 한다(지시문)
                if (proposal.kind === 'disambiguate') return { ok: false, message: disambiguateAgentMessage(proposal.targetQuery || cmd, proposal.candidates, t) }
                if (proposal.kind !== 'proposal') {
                  return { ok: false, message: proposal.kind === 'error' ? proposal.message : t('chat.cmd.notFound').replace('{q}', () => cmd) }
                }
                const summary = `${proposal.target.name}\n${proposal.changes.map(c => `${c.label}: ${c.before} → ${c.after}`).join('\n')}`
                const approvalKey = `wbs::${proposal.target.id}`
                const yes = autoRunRef.current || approvedRef.current.has(approvalKey) || await askConfirm({ text: summary, remember: true }, abortController.signal)
                if (!yes) return { ok: false, message: t('chat.proposal.cancelled') }
                approvedRef.current.add(approvalKey)
                const applied = await applyCommandProposal(proposal, { updateActual, updateWbsFields })
                if (!applied.ok) {
                  const msg = applied.conflict
                    ? t('chat.cmd.conflict').replace('{name}', () => proposal.target.name).replace('{latest}', () => applied.latestText ? t('chat.cmd.conflictLatest').replace('{v}', () => applied.latestText) : '')
                    : (applied.error ?? t('chat.cmd.unknownError'))
                  return { ok: false, message: msg }
                }
                router.refresh()
                return {
                  ok: true,
                  message: t('chat.cmd.applied')
                    .replace('{name}', () => proposal.target.name)
                    .replace('{changes}', () => proposal.changes.map(c => `${c.label} ${c.after}`).join(', ')),
                  changes: proposal.changes.map(c => ({ label: `${proposal.target.name} · ${c.label}`, before: c.before, after: c.after, fixed: true })),
                }
              },
              askConfirm: req => askConfirm(req, abortController.signal),
              isAutoRun: () => autoRunRef.current,
              approvedSet: approvedRef.current,
              onCode: ranCode => {
                if (genRef.current !== gen) return
                setMessages(prev => [...prev, { id: nextId(), kind: 'code', role: 'assistant', content: ranCode }])
              },
              onChanges: changes => {
                if (genRef.current !== gen) return
                setMessages(prev => [...prev, { id: nextId(), kind: 'changes', role: 'assistant', content: '', changes }])
              },
              signal: abortController.signal,
              })
            // screen.open·openProject 로 화면이 바뀌었으면 새 화면 카드를 JSON 앞에 붙인다(필터·입력만 바뀐 결과에는 붙이지 않는다)
            const after = latestNavRef.current.pathname
            if (!out.screen || after === before) return out
            return { ...out, screen: openedScreenPayload(hintInput(screenIdForHref(after, latestNavRef.current.groups), out.screen)) }
          },
        })

        if (genRef.current !== gen) return
        agentHistoryRef.current = [...agentHistoryRef.current, outcome.record].slice(-12)

        if (outcome.kind === 'aborted') return
        if (outcome.kind === 'error') {
          setMessages(prev => [...prev, { id: nextId(), kind: 'error', role: 'assistant', content: outcome.text }])
          return
        }

        const worked = didWork(outcome.record)
        const askRate = ctx?.agent?.feedbackRate ?? 0
        const asked = shouldAskFeedback({
          didWork: worked,
          askedThisConversation: askedFeedbackRef.current,
          rate: askRate,
          random: Math.random(),
        })
        if (asked) askedFeedbackRef.current = true

        setMessages(prev => [...prev, {
          id: nextId(),
          kind: 'assistant',
          role: 'assistant',
          content: outcome.text,
          suggestions: outcome.suggestions,
          ui: outcome.ui,
          turnId,
          question: text,
          modelLabel: outcome.modelLabel,
          feedback: { asked },
        }])
      } catch (error) {
        if (genRef.current !== gen) return
        if (error instanceof DOMException && error.name === 'AbortError') return
        setMessages(prev => [...prev, { id: nextId(), kind: 'error', role: 'assistant', content: t('chat.error.retry') }])
      } finally {
        if (streamAbortRef.current === abortController) streamAbortRef.current = null
        if (genRef.current === gen) { setLoading(false); setStreamStatus(null); setConfirm(null) }
      }
    },
    [
      confirm, cutVoice, clearInput, loading, liveUiId, lockUiCard, t, draftImages, messages,
      target, currentProjectId, currentWorkspaceId, ctx, model,
      pageContext, shellScope?.groups, requestProposal, scopeQuery, requestHeaders,
      handleModelUnavailable, available, navigateAndWait, queryDflowData, askConfirm, waitBulk, router, hintInput, hintKeywords,
    ],
  )

  // ── 「이 화면 할 일」·따라하기(스펙 2026-12-20 §4.5·§5) — 목록은 AI 를 부르지 않는다. 보내는 말은 입력칸 보내기와 같은 send 로 간다 ──
  const screenTasks = useMemo(() => {
    const groups = shellScope?.groups ?? []
    const screenId = screenIdForHref(pageContext.pathname, groups)
    // 프로젝트 안이면 낡은 projectOnly 를 뗀 힌트로 본다(범위를 건너온 직후 힌트를 다시 받기 전)
    const items = screenTasksFor(scopedHints(groups, ctx?.hints ?? []), screenId)
    return { screenId, screenName: screenId ? labelOfGroups(groups, t)(screenId) : currentScreenName, items }
  }, [shellScope?.groups, pageContext.pathname, ctx?.hints, t, currentScreenName])

  const showScreenTasks = () => {
    if (loading || screenTasks.items.length === 0) return
    setMessages(prev => [...prev, { id: nextId(), kind: 'tasks', role: 'assistant', content: '', tasks: screenTasks }])
  }

  /** 진행 중인 따라하기 — 한 번에 하나. key 로 새 각본마다 새로 그린다(guide 는 힌트의 객체 그대로라 응답 중 다시 그려도 같은 참조) */
  const [tour, setTour] = useState<{ key: number; guide: ScreenGuide } | null>(null)
  const tourRef = useRef(tour)
  /** 좁은 화면에서 따라하기가 패널을 접었다 — 끝나면 이때만 다시 편다 */
  const tourCollapsedRef = useRef(false)
  const sayGuideLine = (content: string) =>
    setMessages(prev => [...prev, { id: nextId(), kind: 'assistant', role: 'assistant', content }])
  const finishTour = () => {
    tourRef.current = null
    setTour(null)
    if (tourCollapsedRef.current) {
      tourCollapsedRef.current = false
      setCollapsed(false)
    }
  }
  const startTour = (guide: ScreenGuide) => {
    // 앞 것을 멈춘 것으로 끝낸다 — 내리면 GuideTour 는 onEnd 를 부르지 않으므로 여기서 한 줄을 남긴다
    const prev = tourRef.current
    if (prev) sayGuideLine(t('chat.guide.stopped').replace('{task}', () => prev.guide.task))
    const next = { key: nextId(), guide }
    tourRef.current = next
    setTour(next)
    if (window.innerWidth < NARROW_SCREEN_PX && !collapsed) {
      tourCollapsedRef.current = true
      setCollapsed(true)
    }
  }
  const endTour = (task: string, reason: 'done' | 'stopped' | 'screenChanged') => {
    sayGuideLine(t(GUIDE_END_KEY[reason]).replace('{task}', () => task))
    finishTour()
  }
  // [대신 해 줘] — 말풍선은 스스로 숨고 onEnd 를 부르지 않는다. 먼저 내린 뒤 보낸다
  const handOffTour = (task: string, stepNo: number) => {
    finishTour()
    void send(t('chat.guide.handOffSend').replace('{task}', () => task).replace('{n}', String(stepNo)), { skipImages: true })
  }
  // 응답 중·확인 대기에는 send 가 말을 버리거나 확인 답으로 읽으므로 말풍선의 [대신 해 줘]를 막는다(따라하기는 이어진다).
  // 업무 길이 아니면(회의록 길) 보낸 말이 회의록 대화로 가므로 그때도 막는다
  const tourEl = tour
    ? <GuideTour key={tour.key} guide={tour.guide} onHandOff={handOffTour} onEnd={endTour} handOffDisabled={loading || !!confirm || mode !== 'work'} />
    : null

  const handleUndo = useCallback(async (msgId: number) => {
    const found = messages.find(m => m.id === msgId)
    if (!found?.changes?.length || found.undone) return
    for (const c of [...found.changes].reverse()) {
      if (!c.fixed && c.undo) await c.undo()
    }
    setMessages(prev => prev.map(m => (m.id === msgId ? { ...m, undone: true, changeNote: t('chat.panel.changesUndone') } : m)))
  }, [messages, t])

  const handleFeedback = useCallback(async (msgId: number, rating: FeedbackRating | null) => {
    if (!rating) return
    const targetMsg = messages.find(m => m.id === msgId)
    if (!targetMsg) return
    const source: FeedbackSource = targetMsg.feedback?.asked ? 'ASKED' : 'USER'
    setMessages(prev => prev.map(m => (m.id === msgId ? { ...m, feedback: { ...m.feedback, status: 'sending', error: undefined } } : m)))
    try {
      const payload = buildFeedbackPayload({
        workspaceId: resolvedWorkspaceId,
        projectId: currentProjectId,
        turnId: targetMsg.turnId ?? `t_${msgId}`,
        mode,
        pagePath: latestNavRef.current.pathname,
        modelLabel: targetMsg.modelLabel ?? (models.find(m => String(m.id) === model)?.model ?? null),
        score: rating.score,
        source,
        question: targetMsg.question ?? '',
        comment: rating.comment,
        ratedItemId: String(msgId),
        items: messages.map(m => ({ id: m.id, kind: m.kind ?? m.role, content: m.content })),
        history: agentHistoryRef.current,
      })
      const res = await fetch('/api/chat/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { error?: string }
        setMessages(prev => prev.map(m => (m.id === msgId ? { ...m, feedback: { ...m.feedback, status: 'failed', error: d.error } } : m)))
        return
      }
      const d = (await res.json()) as { conversationSaved?: boolean }
      setMessages(prev => prev.map(m => (m.id === msgId ? {
        ...m,
        feedback: { ...m.feedback, status: 'sent', conversationSaved: d.conversationSaved === true },
      } : m)))
    } catch {
      setMessages(prev => prev.map(m => (m.id === msgId ? { ...m, feedback: { ...m.feedback, status: 'failed' } } : m)))
    }
  }, [messages, resolvedWorkspaceId, currentProjectId, mode, models, model])

  const handleDownload = useCallback(() => {
    if (messages.length === 0) return
    // 「이 화면 할 일」 목록 칸은 대화가 아니라 단추 묶음이라 내려받기에서 뺀다
    const exportItems: ExportChatItem[] = messages.flatMap(m => (m.kind === 'tasks' ? [] : [{
      id: String(m.id),
      kind: m.kind ?? m.role,
      text: m.content,
      at: m.at,
      screen: m.screen,
      images: m.images?.map(i => ({ name: i.name, url: i.url })),
      links: m.links?.map(l => ({ title: l.title })),
      changes: m.changes?.map(c => ({ label: c.label, before: c.before, after: c.after, fixed: c.fixed })),
      note: m.changeNote,
    }]))
    downloadChat(exportItems)
  }, [messages])

  const applyProposal = useCallback(
    async (msgId: number, p: Extract<CommandProposal, { kind: 'proposal' }>) => {
      if (applyingRef.current.has(msgId)) return
      const gen = genRef.current
      applyingRef.current.add(msgId)
      try {
        const mark = (state: 'applied' | 'cancelled') =>
          setMessages(prev => prev.map(m => (m.id === msgId ? { ...m, proposalState: state } : m)))
        const say = (content: string) =>
          setMessages(prev => [...prev, { id: nextId(), kind: 'assistant', role: 'assistant', content }])
        const result = await applyCommandProposal(p, { updateActual, updateWbsFields })
        if (gen !== genRef.current) { if (result.ok) router.refresh(); return }
        if (result.ok) {
          mark('applied')
          say(t('chat.cmd.applied').replace('{name}', () => p.target.name).replace('{changes}', () => p.changes.map(c => `${c.label} ${c.after}`).join(', ')))
          router.refresh()
        } else if (result.conflict) {
          mark('cancelled')
          const latest = result.latestText ?? ''
          say(t('chat.cmd.conflict').replace('{name}', () => p.target.name)
            .replace('{latest}', () => (latest ? t('chat.cmd.conflictLatest').replace('{v}', () => latest) : '')))
          router.refresh()
        } else {
          mark('cancelled')
          say(t('chat.cmd.failed').replace('{error}', () => result.error ?? t('chat.cmd.unknownError')))
        }
      } finally {
        applyingRef.current.delete(msgId)
      }
    },
    [router, t],
  )

  const pickCandidate = useCallback((msg: Msg, c: CommandCandidate) => {
    if (loading || !msg.command) return
    void requestProposal(msg.command, c.id)
  }, [loading, requestProposal])

  const cancelProposal = useCallback((msgId: number) => {
    // 적용 중인 카드(다시 그려져 단추가 살아난 카드 포함)는 취소로 바꾸지 않는다 — 결과가 곧 카드에 적힌다
    if (applyingRef.current.has(msgId)) return
    setMessages(prev => prev.map(m => (m.id === msgId ? { ...m, proposalState: 'cancelled' } : m)))
    // 에이전트 길에서 기다리던 펼침 카드면 그 도구 호출에 취소를 넘긴다
    bulkWaitRef.current.get(msgId)?.(null)
  }, [])

  // 펼침 카드 [적용] — 에이전트 길이 기다리던 카드면 고른 줄을 넘기고(적용·결과 표시는 그쪽), 아니면(옛 길) 여기서 줄마다 적용한다
  const applyBulk = useCallback(
    async (msgId: number, p: BulkProposal, ids: string[]) => {
      // 적용 중 표시는 메시지 단위다 — 카드가 다시 그려져(접었다 펴기 등) 로컬 잠금이 풀려도 두 번 적용하지 않는다
      if (applyingRef.current.has(msgId)) return
      applyingRef.current.add(msgId)
      const waiter = bulkWaitRef.current.get(msgId)
      if (waiter) { waiter(ids); return }   // 에이전트 길 — 적용이 끝나면 그쪽이 applyingRef 에서 뺀다
      const gen = genRef.current
      try {
        const result = await applyBulkProposal(p, ids, { updateActual })
        router.refresh()
        if (gen !== genRef.current) return
        setMessages(prev => prev.map(m => (m.id === msgId ? { ...m, proposalState: 'applied', bulkResult: result } : m)))
      } finally {
        applyingRef.current.delete(msgId)
      }
    },
    [router],
  )

  const reset = () => {
    const key = loadedKeyRef.current
    const viewer = viewerIdRef.current
    if (key && viewer) {
      const store = sessionStore()
      if (store) removePersisted(store, persistKey(viewer, key))
    }
    genRef.current += 1
    streamAbortRef.current?.abort()
    streamAbortRef.current = null
    conversationStateRef.current = EMPTY_CONVERSATION_STATE
    agentHistoryRef.current = []
    approvedRef.current.clear()
    askedFeedbackRef.current = false
    setConfirm(null)
    setLoading(false)
    setStreamStatus(null)
    setDraftImages([])
    setImageError(null)
    clearInput()
    setMessages([])
  }

  const onInputKey = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key.length === 1 || e.key === 'Backspace' || e.key === 'Delete' || e.key === 'Enter' || e.nativeEvent.isComposing) {
      cutVoice()
    }
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      void send(input)
    }
  }
  const onInputChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    cutVoice()
    setConfirmHint(false)
    setInput(e.target.value)
    const el = e.target
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`
  }
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    if (loading) return
    const files = pastedImages(e.clipboardData)
    if (files.length === 0) return
    e.preventDefault()
    void addImages(files)
  }
  const onDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (!hasFiles(e)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = loading ? 'none' : 'copy'
    setDropping(!loading)
  }
  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    setDropping(false)
    if (!hasFiles(e)) return
    e.preventDefault()
    const files = Array.from(e.dataTransfer.files)
    if (!loading && files.length > 0) void addImages(files)
  }

  // 레일 폭 드래그 조절
  const onGripDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.currentTarget.setPointerCapture?.(e.pointerId)
    dragRef.current = { x: e.clientX, width: railWidth }
    setDragging(true)
    document.body.style.userSelect = 'none'
  }
  const onGripMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current
    if (!d) return
    const next = clampAiRailWidth(d.width + d.x - e.clientX, window.innerWidth, sidebarWidth)
    setRailWidth(next)
  }
  const onGripUp = () => {
    if (!dragRef.current) return
    dragRef.current = null
    setDragging(false)
    document.body.style.userSelect = ''
    writeStoredWidth(railWidth)
  }
  const onGripKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const delta = e.key === 'ArrowLeft' ? RESIZE_KEY_STEP : e.key === 'ArrowRight' ? -RESIZE_KEY_STEP : 0
    if (!delta) return
    e.preventDefault()
    const next = clampAiRailWidth(railWidth + delta, window.innerWidth, sidebarWidth)
    setRailWidth(next)
    writeStoredWidth(next)
  }

  const busySec = useBusySeconds(loading)
  const elapsedLabel = busySec < 3
    ? ''
    : busySec < 60
      ? t('chat.panel.elapsedSec').replace('{s}', String(busySec))
      : t('chat.panel.elapsedMinSec').replace('{m}', String(Math.floor(busySec / 60))).replace('{s}', String(busySec % 60))

  if (!enabled) return null

  const question = PAGE_QUESTION[pageContext.domain]
  const quickQuestion = pageMeeting?.minuteId ? t('chat.suggestion.summary')
    : pageMeeting ? t('chat.suggestion.archive')
    : question ? t(question) : QUICK_SUGGESTIONS[0]

  const subtitle = mode === 'doc'
    ? pageMeeting?.title || t('min.chat.scope.doc')
    : mode === 'archive'
      ? t('min.chat.scope.all')
      : `${t('chat.panel.screenPrefix')}${currentScreenName}`

  const lastTalk = [...messages].reverse().find(m => m.kind !== 'code' && m.kind !== 'changes' && m.kind !== 'tasks')
  const suggestMsgId = !loading && lastTalk?.role === 'assistant' && lastTalk.kind !== 'error' ? lastTalk.id : null
  const lastMsgId = messages[messages.length - 1]?.id

  /** 「이 화면 할 일」 단추 — 도구 줄의 작은 단추, 빈 대화에서는 환영 글 아래 큰 단추.
   *  도구 줄에서는 그 줄의 안쪽 폭이 21.5rem(344px) 미만이면(폰 폭의 떠 있는 패널·가장 좁힌 레일) 아이콘만 보인다 — 글자를 다 보일 때 단추들이
   *  차지하는 폭은 331px 이다(2026-12-20 Chrome 실측). 이름은 aria-label·title 로 남는다 */
  const screenTasksButton = (big: boolean) => {
    const none = screenTasks.items.length === 0
    return (
      <button
        type="button"
        onClick={showScreenTasks}
        disabled={loading || none}
        aria-label={big ? undefined : t('chat.tasks.button')}
        title={none ? t('chat.tasks.none') : big ? undefined : t('chat.tasks.button')}
        data-testid={big ? 'chat-screen-tasks-welcome' : 'chat-screen-tasks'}
        className={big
          ? 'flex w-full items-center justify-center gap-1.5 rounded-(--radius-control) border border-action/30 bg-action-soft px-3 py-2.5 text-sm font-semibold text-action transition duration-(--motion-fast) hover:border-action/50 hover:bg-action-soft/70 disabled:opacity-50'
          : 'inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-(--radius-control) border border-border bg-surface px-2 text-xs font-medium text-fg-secondary transition duration-(--motion-fast) hover:border-border-input hover:bg-surface-hover hover:text-fg disabled:opacity-50'}
      >
        <ListChecks className={big ? 'h-4 w-4 shrink-0' : 'h-3 w-3 shrink-0'} aria-hidden />
        {/* 도구 줄의 글자는 도구 줄 폭(컨테이너 쿼리)으로만 접는다 — 반응형 display·상태 변형 display 와 섞지 않는다(반응형 안전망) */}
        <span className={big ? undefined : 'hidden @[21.5rem]:inline'}>{t('chat.tasks.button')}</span>
      </button>
    )
  }

  const panelHeader = (withCollapse: boolean) => (
    <header className="flex min-h-12 shrink-0 items-center gap-2 border-b border-border bg-surface px-3 py-2 text-fg">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-(--radius-control) border border-action/15 bg-action-soft">
        <RobotMascot className="h-full w-full rounded-none" label={assistantName} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="whitespace-nowrap text-sm font-bold leading-tight tracking-tight text-fg">{t('chat.panel.title')}</div>
        <div className="truncate text-meta leading-tight text-fg-muted" title={subtitle}>{subtitle}</div>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          onClick={handleDownload}
          disabled={loading || messages.length === 0}
          data-testid="chat-download"
          title={t('chat.panel.download')}
          className="inline-flex h-7 items-center gap-1 rounded-(--radius-control) border border-border bg-surface px-2 text-xs font-medium text-fg-secondary transition duration-(--motion-fast) hover:border-border-input hover:bg-surface-hover hover:text-fg disabled:opacity-40"
        >
          <Download className="h-3.5 w-3.5 shrink-0" aria-hidden />
          <span>{t('chat.panel.download')}</span>
        </button>
        <button
          type="button"
          onClick={reset}
          disabled={loading || messages.length === 0}
          aria-label={t('chat.reset')}
          data-testid="chat-new"
          title={t('chat.panel.newChat')}
          className="inline-flex h-7 items-center gap-1 rounded-(--radius-control) border border-border bg-surface px-2 text-xs font-medium text-fg-secondary transition duration-(--motion-fast) hover:border-border-input hover:bg-surface-hover hover:text-fg disabled:opacity-40"
        >
          <SquarePen className="h-3.5 w-3.5 shrink-0" aria-hidden />
          <span>{t('chat.panel.newChat')}</span>
        </button>
        <span className="mx-0.5 h-4 w-px bg-border" aria-hidden />
        {withCollapse && (
          <button
            type="button"
            onClick={() => setCollapsed(true)}
            aria-label={t('chat.collapse')}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-(--radius-control) text-fg-secondary transition duration-(--motion-fast) hover:bg-surface-hover hover:text-fg"
          >
            <ChevronDown className="h-4 w-4" />
          </button>
        )}
        <button
          type="button"
          onClick={close}
          aria-label={t('common.close')}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-(--radius-control) text-fg-secondary transition duration-(--motion-fast) hover:bg-surface-hover hover:text-fg"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </header>
  )

  const panelBody = (
    <div data-ai-panel className="relative flex min-h-0 flex-1 flex-col">
      {railActive && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={t('chat.panel.gripAria')}
          aria-valuemin={AI_RAIL_MIN}
          aria-valuemax={AI_RAIL_MAX}
          aria-valuenow={railWidth}
          tabIndex={0}
          data-dragging={dragging || undefined}
          onPointerDown={onGripDown}
          onPointerMove={onGripMove}
          onPointerUp={onGripUp}
          onPointerCancel={onGripUp}
          onDoubleClick={() => { setRailWidth(AI_RAIL_DEFAULT); writeStoredWidth(AI_RAIL_DEFAULT) }}
          onKeyDown={onGripKey}
          className={`absolute bottom-0 left-0 top-0 z-10 w-1.5 cursor-col-resize transition ${
            dragging ? 'bg-action/40' : 'hover:bg-action/20'
          }`}
        />
      )}
      {/* 대화 로그 */}
      <div ref={scrollRef} aria-live="polite" className="min-h-0 flex-1 space-y-3 overflow-y-auto bg-canvas px-3.5 py-3.5">
        {/* 빈 대화 안내(D-Flow 카드 + 현황 지표 + 프로액티브 인사이트 + 빠른 질문) */}
        {messages.length === 0 && (
          <div className="space-y-3">
            {mode === 'work' && ctx?.currentProject && (
              <div className="mt-3 rounded-(--radius-control) border border-border bg-canvas/80 p-2.5">
                <div className="flex items-center justify-between gap-2 text-meta">
                  <span className="truncate font-semibold text-fg">{ctx.currentProject.name}</span>
                  {ctx.totalProjects > 1 && (
                    <span className="shrink-0 rounded-md bg-surface px-1.5 py-0.5 text-meta font-medium text-fg-secondary">
                      {t('chat.panel.statProjects')} {ctx.totalProjects}
                    </span>
                  )}
                </div>
                <div className="mt-2 grid grid-cols-2 gap-2 tabular-nums">
                  <div className="rounded-(--radius-control) border border-border/80 bg-surface px-2.5 py-1.5">
                    <div className="text-meta text-fg-muted">{t('chat.panel.statTasks')}</div>
                    <div className="text-sm font-bold text-fg">
                      {ctx.currentProject.taskCount}{t('chat.welcome.tasksSuffix')}
                    </div>
                  </div>
                  <div className="rounded-(--radius-control) border border-border/80 bg-surface px-2.5 py-1.5">
                    <div className="text-meta text-fg-muted">{t('chat.panel.statProgress')}</div>
                    <div className="text-sm font-bold text-action">
                      {ctx.currentProject.donePct}{t('chat.welcome.progressSuffix')}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {mode === 'work' && ctx?.currentProject && (
              <div className="mt-3 border-t border-border/80 pt-3">
                <div className="flex items-center gap-1.5 text-meta font-semibold text-action">
                  <Sparkles className="h-3.5 w-3.5" aria-hidden />
                  <span>{t('chat.insight.title')}</span>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-fg-secondary">
                  {ctx.weekStartCount > 0
                    ? `${t('chat.insight.weekPrefix')}${ctx.weekStartCount}${t('chat.insight.weekSuffix')}`
                    : t('chat.insight.none')}
                </p>
              </div>
            )}

            <div className="space-y-2">
              <div className="px-0.5 text-meta font-semibold text-fg-muted">{t('chat.panel.quickTitle')}</div>
              <div className="grid grid-cols-1 gap-1.5">
                  <button
                    type="button"
                    onClick={() => void send(quickQuestion, { skipImages: true })}
                    disabled={loading}
                    className="group flex items-center justify-between gap-2 rounded-(--radius-control) border border-border bg-surface px-3 py-2 text-left text-xs font-medium text-fg-secondary shadow-(--shadow-card) transition duration-(--motion-fast) hover:border-action/40 hover:bg-action-soft/40 hover:text-action disabled:opacity-50"
                  >
                    <span className="min-w-0 truncate">{SUGGESTION_LABEL_KEY[quickQuestion] ? t(SUGGESTION_LABEL_KEY[quickQuestion]) : quickQuestion}</span>
                    <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-fg-muted transition group-hover:text-action" aria-hidden />
                  </button>
              </div>
            </div>

            {mode === 'work' && screenTasksButton(true)}
          </div>
        )}

        {/* 메시지 목록 */}
        {messages.map(m => {
          if (m.kind === 'code') {
            return (
              <details key={m.id} className="rounded-(--radius-control) border border-border bg-surface px-3 py-2 text-xs text-fg-secondary shadow-(--shadow-card)">
                <summary className="flex cursor-pointer list-none items-center gap-1.5 font-medium text-fg-secondary transition hover:text-fg">
                  <Terminal className="h-3.5 w-3.5 shrink-0 text-fg-muted" aria-hidden />
                  <span>{t('chat.panel.codeSummary')}</span>
                </summary>
                <pre className="mt-2 overflow-x-auto whitespace-pre-wrap rounded-(--radius-control) border border-border/80 bg-canvas p-2.5 font-mono text-xs leading-5 text-fg">
                  {m.content}
                </pre>
              </details>
            )
          }
          if (m.kind === 'tasks' && m.tasks) {
            return (
              <ScreenTasksCard
                key={m.id}
                screenName={m.tasks.screenName}
                items={m.tasks.items}
                disabled={loading}
                stale={m.tasks.screenId !== screenTasks.screenId}
                onSend={text => void send(text, { skipImages: true })}
                onGuide={startTour}
              />
            )
          }
          if (m.kind === 'changes' && m.changes) {
            return (
              <ChangesCard
                key={m.id}
                changes={m.changes}
                undone={m.undone}
                note={m.changeNote}
                onUndo={() => void handleUndo(m.id)}
              />
            )
          }
          if (m.proposal) {
            const bulk = m.proposal.kind === 'bulk' ? m.proposal : null
            return (
              <div key={m.id} className="space-y-1.5">
                <Bubble role="assistant" content={m.content} />
                {bulk ? (
                  <BulkProposalCard
                    proposal={bulk}
                    state={m.proposalState ?? 'pending'}
                    result={m.bulkResult}
                    onApply={ids => void applyBulk(m.id, bulk, ids)}
                    onCancel={() => cancelProposal(m.id)}
                  />
                ) : (
                  <ProposalCard msg={m} onApply={applyProposal} onPick={pickCandidate} onCancel={cancelProposal} />
                )}
              </div>
            )
          }
          if (m.kind === 'error') {
            const canRetry = m.id === lastMsgId && !loading && lastQuestionRef.current != null
            return (
              <div key={m.id} className="space-y-1.5">
                <div data-chat-role="assistant" role="alert" className="rounded-(--radius-panel) border border-danger/35 bg-danger-weak px-3.5 py-2.5 text-[13px] text-danger">
                  {m.content}
                </div>
                {canRetry && (
                  <button
                    type="button"
                    data-testid="chat-retry"
                    onClick={() => {
                      const prev = lastQuestionRef.current
                      if (prev) void send(prev.text, { reuseImages: prev.images })
                    }}
                    className="rounded-(--radius-control) border border-danger/40 bg-surface px-2.5 py-1 text-xs font-medium text-danger transition hover:bg-danger-weak"
                  >
                    {t('chat.panel.retryLabel')}
                  </button>
                )}
              </div>
            )
          }
          return (
            <Bubble
              key={m.id}
              msgId={m.id}
              role={m.role}
              content={m.content}
              images={m.images}
              links={m.links}
              linkMinutes
              sources={m.sources}
              asOf={m.asOf}
              asOfTimezone={m.asOfTimezone}
              truncated={m.truncated}
              suggestions={m.id === suggestMsgId ? m.suggestions : undefined}
              onSuggest={s => void send(s, { skipImages: true })}
              ui={m.ui}
              uiLocked={m.uiLocked}
              uiNote={m.uiNote}
              onUiSubmit={m.ui && !m.uiLocked ? (summary) => {
                lockUiCard(m.id, `${t('chat.panel.a2ui.sentPrefix')}${summary}`)
                void send(summary, { skipImages: true })
              } : undefined}
              onUiCancel={m.ui && m.id === liveUiId ? () => lockUiCard(m.id, t('chat.panel.a2ui.cancelled')) : undefined}
              feedback={m.feedback}
              onFeedback={m.feedback ? handleFeedback : undefined}
            />
          )
        })}

        {/* 진행 중 말풍선 */}
        {loading && !confirm && messages[messages.length - 1]?.role !== 'assistant' && (
          <TypingBubble message={streamStatus} elapsed={elapsedLabel} />
        )}

        {/* 확인 카드 */}
        {confirm && (
          <div
            role="alertdialog"
            aria-label={t('chat.panel.confirmAria')}
            data-testid="chat-confirm"
            className="rounded-(--radius-panel) border border-warning/40 border-l-[3px] border-l-warning bg-surface p-3.5 text-[13px] text-fg shadow-(--shadow-card)"
          >
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
              <div className="min-w-0 flex-1">
                <div className="whitespace-pre-wrap leading-relaxed">{confirm.text}</div>
                {confirm.note && <p className="mt-1.5 text-xs text-fg-secondary">{confirm.note}</p>}
              </div>
            </div>
            <div className="mt-3 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={confirm.onNo}
                className="h-8 rounded-(--radius-control) border border-border bg-surface px-3 text-xs font-medium text-fg-secondary transition hover:border-border-input hover:bg-surface-hover hover:text-fg"
              >
                {t('chat.panel.confirmNo')}
              </button>
              <button
                type="button"
                onClick={confirm.onYes}
                className="h-8 rounded-(--radius-control) bg-action px-3 text-xs font-semibold text-action-fg transition hover:bg-action-hover active:bg-action-pressed"
              >
                {t('chat.panel.confirmYes')}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 진행 상태 줄 + 멈춤 단추 */}
      {loading && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border bg-surface-subtle/80 px-3.5 py-2 text-xs text-fg-secondary">
          <span className="flex min-w-0 items-center gap-2">
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-action" aria-hidden />
            <span role="status" className="truncate font-medium">{streamStatus ?? t('chat.panel.phase.ai')}</span>
            {elapsedLabel && <span className="shrink-0 tabular-nums text-fg-muted">{elapsedLabel}</span>}
          </span>
          <button
            type="button"
            onClick={stop}
            aria-label={t('chat.stop')}
            data-testid="chat-stop"
            className="shrink-0 rounded-(--radius-control) border border-border bg-surface px-2.5 py-1 text-xs font-medium text-fg transition hover:border-border-input hover:bg-surface-hover"
          >
            {t('chat.panel.stopLabel')}
          </button>
        </div>
      )}

      {/* 입력 영역 — D-Flow 통합 컴포저 */}
      <footer
        onDragOver={onDragOver}
        onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false) }}
        onDrop={onDrop}
        data-dropping={dropping || undefined}
        className="shrink-0 border-t border-border bg-surface px-3 py-2.5"
      >
        {draftImages.length > 0 && (
          <ul aria-label={t('chat.panel.thumbsAria')} data-testid="chat-images" className="mb-2 flex flex-wrap gap-2">
            {draftImages.map(img => (
              <li key={img.id} className="relative h-14 w-14 overflow-hidden rounded-(--radius-control) border border-border bg-canvas">
                {/* eslint-disable-next-line @next/next/no-img-element -- 로컬 data URL 미리보기 */}
                <img src={img.dataUrl} alt={img.name} title={img.name} draggable={false} className="h-full w-full object-cover" />
                <button
                  type="button"
                  disabled={loading}
                  aria-label={t('chat.panel.removeImage').replace('{name}', () => img.name)}
                  onClick={() => removeImage(img.id)}
                  className="absolute right-0.5 top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-surface/90 text-fg shadow-(--shadow-card) transition hover:bg-danger hover:text-danger-fg"
                >
                  <X className="h-3 w-3" />
                </button>
              </li>
            ))}
          </ul>
        )}

        {imageError && <div role="alert" data-testid="chat-image-error" className="mb-1.5 text-meta text-danger">{imageError}</div>}
        {voiceError && <div role="alert" data-testid="chat-voice-error" className="mb-1.5 text-meta text-danger">{voiceError}</div>}
        {confirm && confirmHint && (
          <div role="alert" data-testid="chat-confirm-hint" className="mb-1.5 text-meta text-danger">
            {t('chat.panel.confirmHint')}
          </div>
        )}

        <div
          className={`overflow-hidden rounded-(--radius-panel) border bg-surface shadow-(--shadow-card) transition duration-(--motion-fast) focus-within:border-border-focus focus-within:ring-2 focus-within:ring-border-focus/20 ${
            dropping ? 'border-action bg-action-soft/30 ring-2 ring-action/20' : 'border-border-input'
          }`}
        >
          <textarea
            ref={inputRef}
            data-autofocus
            data-testid="chat-input"
            value={input}
            onChange={onInputChange}
            onKeyDown={onInputKey}
            onCompositionStart={cutVoice}
            onPaste={onPaste}
            rows={2}
            maxLength={MAX_INPUT_LENGTH}
            placeholder={t('chat.inputPlaceholder')}
            aria-label={t('chat.inputAria')}
            className="block max-h-36 min-h-[58px] w-full resize-none bg-transparent px-3 pb-1.5 pt-2.5 text-sm leading-relaxed text-fg outline-none placeholder:text-fg-muted"
          />

          {/* 하단 도구 줄: [생각] [자동] [이 화면 할 일] ... [마이크] [보내기] — 단추 글자는 줄바꿈하지 않는다(좁으면 「이 화면 할 일」이 아이콘만).
              @container — 「이 화면 할 일」 글자가 이 줄의 폭을 보고 접힌다(떠 있는 패널·레일 폭이 화면 폭과 다르다) */}
          <div className="@container flex items-center gap-1.5 border-t border-border/60 bg-surface-subtle/40 px-2 py-1.5">
            <button
              type="button"
              aria-pressed={thinking}
              title={t('chat.panel.thinkingTip')}
              disabled={loading}
              onClick={toggleThinking}
              data-testid="chat-thinking"
              className={`inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-(--radius-control) border px-2 text-xs font-medium transition duration-(--motion-fast) disabled:opacity-50 ${
                thinking
                  ? 'border-action/40 bg-action-soft text-action'
                  : 'border-border bg-surface text-fg-secondary hover:border-border-input hover:bg-surface-hover hover:text-fg'
              }`}
            >
              <Sparkles className="h-3 w-3 shrink-0" aria-hidden />
              <span>{t('chat.panel.thinking')}</span>
            </button>
            <button
              type="button"
              aria-pressed={autoRun}
              title={t('chat.panel.autoRunTip')}
              onClick={toggleAutoRun}
              data-testid="chat-auto-run"
              className={`inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-(--radius-control) border px-2 text-xs font-medium transition duration-(--motion-fast) ${
                autoRun
                  ? 'border-warning/40 bg-warning-weak text-warning'
                  : 'border-border bg-surface text-fg-secondary hover:border-border-input hover:bg-surface-hover hover:text-fg'
              }`}
            >
              <Zap className="h-3 w-3 shrink-0" aria-hidden />
              <span>{t('chat.panel.autoRun')}</span>
            </button>
            {mode === 'work' && screenTasksButton(false)}

            <span className="min-w-0 flex-1 truncate text-right text-meta text-fg-muted" data-testid="chat-composer-note">
              {input.length > MAX_INPUT_LENGTH * 0.9
                ? t('chat.panel.remainingChars').replace('{n}', String(MAX_INPUT_LENGTH - input.length))
                : listening
                  ? t('chat.panel.voiceListeningNote').replace('{sec}', String(Math.round(VOICE_AUTO_SEND_MS / 1000)))
                  : ''}
            </span>

            <VoiceInputButton
              ref={voiceRef}
              silenceMs={VOICE_AUTO_SEND_MS}
              shortcutLabel={VOICE_SHORTCUT_LABEL}
              disabled={loading && !confirm}
              onSilence={() => { silenceRef.current = true }}
              onStart={() => {
                voiceBaseRef.current = input
                spokenRef.current = null
                silenceRef.current = false
                setListening(true)
                setVoiceError(null)
              }}
              onInterim={spoken => {
                const base = voiceBaseRef.current
                if (base == null) return
                const next = appendSpokenText(base, spoken, MAX_INPUT_LENGTH)
                spokenRef.current = next
                setInput(next)
              }}
              onFinal={spoken => {
                const base = voiceBaseRef.current
                if (base != null) {
                  const next = appendSpokenText(base, spoken, MAX_INPUT_LENGTH)
                  spokenRef.current = next
                  setInput(next)
                }
                voiceBaseRef.current = null
              }}
              onEnd={() => {
                voiceBaseRef.current = null
                setListening(false)
                const spokenToSend = silenceRef.current ? spokenRef.current : null
                silenceRef.current = false
                spokenRef.current = null
                if (spokenToSend) void send(spokenToSend)
              }}
              onError={setVoiceError}
            />

            <button
              type="button"
              onClick={() => void send(input)}
              disabled={(loading && !confirm) || !input.trim()}
              aria-label={t('chat.send')}
              data-testid="chat-send"
              className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-(--radius-control) bg-action px-2.5 text-xs font-semibold text-action-fg transition duration-(--motion-fast) hover:bg-action-hover active:bg-action-pressed disabled:opacity-40"
            >
              <span>{t('chat.panel.sendLabel')}</span>
              <ArrowUp className="h-3.5 w-3.5" aria-hidden />
            </button>
          </div>
        </div>
      </footer>
    </div>
  )

  if (railActive) {
    return (
      <>
        {tourEl}
        {open && (
          <RightRail occupant="ai" title={t('chat.dialog')} width={railWidth} onClose={close} header={panelHeader(false)}>
            {panelBody}
          </RightRail>
        )}
      </>
    )
  }

  const floating = (
    <>
      {/* ── FAB ── 층은 레일(--z-rail): 오버레이·전체 화면·모달 아래(z 대응표 §1). */}
      {!open && !fabHidden && !fsHost && (
        <button
          ref={fabRef}
          onClick={() => setOpen(true)}
          aria-label={t('chat.open')}
          aria-haspopup="dialog"
          className="fixed bottom-16 right-5 z-(--z-rail) flex h-[52px] w-[52px] items-center justify-center rounded-full border border-border bg-surface-raised text-fg transition hover:scale-105 active:scale-95"
          style={{ boxShadow: 'var(--shadow-popover)' }}
        >
          <RobotMascot className="h-11 w-11" label={assistantName} />
          {ctx && ctx.weekStartCount > 0 && (
            <span className="absolute right-1 top-1 h-3 w-3 rounded-full border-2 border-surface-raised bg-action" />
          )}
        </button>
      )}

      {/* ── 접힌 바 ── */}
      {open && collapsed && (
        <button
          onClick={() => setCollapsed(false)}
          aria-label={t('chat.expand')}
          className="fixed bottom-16 right-5 z-(--z-rail) flex items-center gap-2 rounded-full py-1.5 pl-1.5 pr-3 border border-border bg-surface-raised text-fg transition hover:bg-surface-hover active:scale-95"
          style={{ boxShadow: 'var(--shadow-popover)' }}
        >
          <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-surface-subtle ring-1 ring-border">
            <RobotMascot className="h-full w-full" label={assistantName} />
          </span>
          <span className="text-sm font-bold">{assistantName}</span>
          {loading && <span className="h-2 w-2 animate-pulse rounded-full bg-action" />}
          <ChevronUp className="h-4 w-4 text-fg-secondary" />
        </button>
      )}

      {/* ── 패널 ── */}
      {open && !collapsed && (
        <div
          role="dialog"
          aria-label={t('chat.dialog')}
          className="fixed bottom-16 right-5 z-(--z-rail) flex h-[min(720px,calc(100dvh-5.25rem))] w-[min(420px,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-border bg-surface"
          style={{ boxShadow: 'var(--shadow-modal)' }}
        >
          {panelHeader(true)}
          {panelBody}
        </div>
      )}
    </>
  )
  // 따라하기는 document.body 로 그린다 — 패널을 접거나 닫아도 이어진다
  return (
    <>
      {tourEl}
      {fsHost ? createPortal(floating, fsHost) : floating}
    </>
  )
}

function Bubble({
  msgId, role, content, images, sources, asOf, asOfTimezone, truncated, linkMinutes, links,
  suggestions, onSuggest, ui, uiLocked, uiNote, onUiSubmit, onUiCancel, feedback, onFeedback,
}: {
  msgId?: number
  role: Role
  content: string
  images?: readonly { id: string; name: string; url: string }[]
  links?: AssistantLink[]
  linkMinutes?: boolean
  sources?: BotSource[]
  asOf?: string
  asOfTimezone?: string
  truncated?: boolean
  suggestions?: readonly string[]
  onSuggest?: (text: string) => void
  ui?: A2uiSpec
  uiLocked?: boolean
  uiNote?: string
  onUiSubmit?: (summary: string, payload: Record<string, unknown>) => void
  onUiCancel?: () => void
  feedback?: FeedbackState
  onFeedback?: (id: number, rating: FeedbackRating | null) => void
}) {
  const { t } = useLocale()
  const isUser = role === 'user'
  const safeSources = isUser ? [] : (sources ?? []).filter(source => isSafeInternalBotHref(source.href))
  const citedIds = [...content.matchAll(/\[(S\d+)]/g)].map(match => match[1])
  const sourceById = new Map(safeSources.map(source => [source.id, source]))
  const visibleSources = [
    ...citedIds.flatMap(id => (sourceById.get(id) ? [sourceById.get(id)!] : [])),
    ...safeSources,
  ].filter((source, index, all) => all.findIndex(item => item.id === source.id) === index).slice(0, 12)
  const hiddenSourceCount = safeSources.length - visibleSources.length
  const localImages = (images ?? []).filter(i => isLocalImage(i.url))

  return (
    <div data-chat-role={role} className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}>
      <div
        className={`max-w-[94%] rounded-(--radius-panel) px-3.5 py-2.5 text-[13px] leading-relaxed shadow-(--shadow-card) ${
          isUser
            ? 'rounded-br-sm bg-action text-action-fg whitespace-pre-wrap [overflow-wrap:anywhere]'
            : 'rounded-bl-sm border border-border bg-surface text-fg'
        }`}
      >
        {localImages.length > 0 && (
          <ul className="mb-2 flex flex-wrap gap-1.5">
            {localImages.map(img => (
              <li key={img.id} className="h-16 w-16 overflow-hidden rounded-lg border border-border">
                {/* eslint-disable-next-line @next/next/no-img-element -- 로컬 data URL 썸네일 */}
                <img src={img.url} alt={img.name} title={img.name} className="h-full w-full object-cover" />
              </li>
            ))}
          </ul>
        )}
        {isUser ? content : <ChatText text={content} linkMinutes={linkMinutes} />}
        {!isUser && ui && (
          <A2uiCard spec={ui} locked={uiLocked} lockedNote={uiNote} onSubmit={onUiSubmit} onCancel={onUiCancel} />
        )}
        {!isUser && links?.filter(link => isSafeInternalBotHref(link.href)).map(link => (
          <a key={link.href} href={link.href} className="mt-2 flex items-center justify-between gap-2 rounded-(--radius-control) border border-border bg-canvas px-3 py-2 text-xs font-medium text-action transition hover:border-action/40 hover:bg-action-soft/40">
            <span className="truncate">{link.title}</span>
            <ArrowUpRight className="h-3.5 w-3.5 shrink-0" aria-hidden />
          </a>
        ))}
        {!isUser && (safeSources.length > 0 || (asOf && asOfTimezone) || truncated) && (
          <div className="mt-2.5 border-t border-border/70 pt-2 text-meta text-fg-muted">
            {visibleSources.length > 0 && (
              <div className="flex flex-wrap gap-1.5" aria-label={t('chat.sources.aria')}>
                {visibleSources.map(source => (
                  <a
                    key={source.id}
                    href={source.href}
                    className="max-w-full truncate rounded-(--radius-control) border border-action/25 bg-action-soft/40 px-2 py-0.5 font-medium text-action transition hover:border-action hover:bg-action-soft"
                    title={source.excerpt ?? source.title}
                  >
                    {source.id} · {source.title}
                  </a>
                ))}
                {hiddenSourceCount > 0 && (
                  <span className="rounded-(--radius-control) border border-border bg-surface-subtle px-2 py-0.5">
                    {t('chat.sources.more').replace('{n}', String(hiddenSourceCount))}
                  </span>
                )}
              </div>
            )}
            <div className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5">
              {asOf && asOfTimezone && (
                <span>{t('chat.asOf').replace('{time}', formatAsOf(asOf, asOfTimezone)).replace('{tz}', () => asOfTimezone)}</span>
              )}
              {truncated && <span>{t('chat.truncated')}</span>}
            </div>
          </div>
        )}
        {!isUser && suggestions && suggestions.length > 0 && onSuggest && (
          <div role="group" aria-label={t('chat.panel.suggestionsAria')} data-testid="chat-suggestions" className="mt-2.5 flex flex-wrap gap-1.5">
            {suggestions.slice(0, 3).map((s, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => onSuggest(s)}
                className="inline-flex items-center gap-1 rounded-(--radius-control) border border-border bg-surface-subtle/60 px-2.5 py-1 text-xs font-medium text-fg-secondary transition duration-(--motion-fast) hover:border-action/40 hover:bg-action-soft/60 hover:text-action"
              >
                <span>{s}</span>
                <ArrowUpRight className="h-3 w-3 shrink-0 opacity-60" aria-hidden />
              </button>
            ))}
          </div>
        )}
        {!isUser && msgId !== undefined && feedback && onFeedback && (
          <FeedbackRow itemId={msgId} feedback={feedback} onFeedback={onFeedback} />
        )}
      </div>
    </div>
  )
}

function formatAsOf(value: string, timeZone: string): string {
  return formatStampIn(value, timeZone, value)
}

/** 예/아니요 제안 카드·되묻기 단추 — 내보내는 것은 시험이 단독으로 그리기 위해서다 */
export function ProposalCard({
  msg, onApply, onPick, onCancel,
}: {
  msg: Msg
  onApply: (msgId: number, p: Extract<CommandProposal, { kind: 'proposal' }>) => void
  onPick: (msg: Msg, c: CommandCandidate) => void
  onCancel: (msgId: number) => void
}) {
  const { t } = useLocale()
  const p = msg.proposal
  if (!p || (p.kind !== 'proposal' && p.kind !== 'disambiguate' && p.kind !== 'pick_leaf')) return null
  const disabled = msg.proposalState !== 'pending'
  // 되묻기 단추 — 상위 후보는 "(하위 N개)", 최하위 고르기(pick_leaf)는 실은 것보다 많으면 "외 N개"
  const chips = p.kind === 'disambiguate' ? p.candidates : p.kind === 'pick_leaf' ? p.leaves : []
  const more = p.kind === 'pick_leaf' ? p.parent.leafCount - p.leaves.length : 0
  const expired = msg.proposalState === 'expired'
    ? <div className="mt-1.5 text-meta text-fg-muted">{t('chat.proposal.expired')}</div> : null
  return (
    <div className="flex justify-start">
      <div className="max-w-[94%] rounded-(--radius-panel) rounded-bl-sm border border-action/25 bg-surface px-3.5 py-2.5 text-[13px] leading-relaxed text-fg shadow-(--shadow-card)">
        {p.kind === 'proposal' ? (
          <>
            <div className="font-semibold text-fg">{p.target.name}</div>
            <div className="mt-0.5 text-meta text-fg-secondary">
              {t('chat.proposal.target').replace('{group}', () => p.target.phaseName).replace('{owners}', () => p.target.ownersText)}
            </div>
            <ul className="mt-2 space-y-1">
              {p.changes.map(c => (
                <li key={c.field} className="text-xs">
                  {c.label}: <span className="line-through opacity-60">{c.before}</span>
                  {' → '}<span className="font-semibold text-action">{c.after}</span>
                </li>
              ))}
            </ul>
            <div className="mt-2.5 flex gap-1.5">
              <button
                type="button"
                onClick={() => onApply(msg.id, p)}
                disabled={disabled}
                className="inline-flex h-7 items-center gap-1 rounded-(--radius-control) bg-action px-3 text-xs font-semibold text-action-fg transition hover:bg-action-hover disabled:opacity-50"
              >
                {t('chat.proposal.apply')}
              </button>
              <button
                type="button"
                onClick={() => onCancel(msg.id)}
                disabled={disabled}
                className="inline-flex h-7 items-center rounded-(--radius-control) border border-border bg-surface px-3 text-xs font-medium text-fg-secondary transition hover:border-border-input hover:bg-surface-hover disabled:opacity-50"
              >
                {t('common.cancel')}
              </button>
            </div>
            {msg.proposalState === 'applied' && <div className="mt-1.5 text-meta text-fg-muted">{t('chat.proposal.applied')}</div>}
            {msg.proposalState === 'cancelled' && <div className="mt-1.5 text-meta text-fg-muted">{t('chat.proposal.cancelled')}</div>}
            {expired}
          </>
        ) : (
          <>
            <div className="flex flex-wrap gap-1.5">
              {chips.map(c => (
                <button
                  type="button"
                  key={c.id}
                  onClick={() => onPick(msg, c)}
                  disabled={disabled}
                  className="rounded-(--radius-control) border border-border bg-canvas px-2.5 py-1.5 text-xs font-medium text-fg-secondary transition hover:border-action/40 hover:bg-action-soft/40 hover:text-action disabled:opacity-50"
                >
                  {c.name} <span className="opacity-60">({c.phaseName})</span>
                  {/* 날짜 명령의 최하위 고르기 — 어느 작업의 날짜인지 보고 고르게 계획 기간을 붙인다(§6.1) */}
                  {p.kind === 'pick_leaf' && <span className="opacity-60 tabular-nums"> · {leafDatesText(c, t)}</span>}
                  {c.leafCount !== undefined && (
                    <span className="opacity-60"> ({t('chat.bulk.childCount').replace('{n}', String(c.leafCount))})</span>
                  )}
                </button>
              ))}
              {more > 0 && <span className="self-center text-meta text-fg-muted">{t('chat.bulk.more').replace('{n}', String(more))}</span>}
            </div>
            {expired}
          </>
        )}
      </div>
    </div>
  )
}

function TypingBubble({ message, elapsed }: { message?: string | null; elapsed?: string }) {
  return (
    <div className="flex justify-start">
      <div className="rounded-(--radius-panel) rounded-bl-sm border border-border bg-surface px-3.5 py-2.5 shadow-(--shadow-card)">
        <div className="flex items-center gap-1">
          {[0, 1, 2].map(i => (
            <span
              key={i}
              className="h-1.5 w-1.5 animate-bounce rounded-full bg-action/70"
              style={{ animationDelay: `${i * 0.15}s` }}
            />
          ))}
        </div>
        {(message || elapsed) && (
          <div className="mt-1.5 max-w-64 text-meta tabular-nums text-fg-muted">
            {message}{elapsed ? ` · ${elapsed}` : ''}
          </div>
        )}
      </div>
    </div>
  )
}
