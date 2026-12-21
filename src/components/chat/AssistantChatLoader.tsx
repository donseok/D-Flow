'use client'

import dynamic from 'next/dynamic'
import { useEffect, useState } from 'react'
import { useRailHost, useRightRailOptional } from '@/components/app/RightRail'
import { useLocale } from '@/components/providers/LocaleProvider'
import { parseScopePath } from '@/lib/nav/active'
import { ASSISTANT_NAME } from '@/lib/branding'
import { useCurrentBotPageContext } from './BotPageContextProvider'
import { useMeetingAssistant } from './MeetingAssistant'
import { RobotMascot } from './RobotMascot'
import { preloadAssistantChat } from './AiRailButton'

const LazyAssistantChat = dynamic(
  () => import('./AssistantChat').then((m) => m.AssistantChat),
  { ssr: false },
)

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

/**
 * (app) 공통 레이아웃용 경량 AI 도우미 로더.
 * 닫혀 있는 기본 상태에서는 2,400줄+ AssistantChat 본체 청크를 내려받지 않고,
 * 탐침·레일 가용 표시·모바일 FAB 만 유지하다가 사용자가 실제로 열 때 지연 로드한다.
 */
export function AssistantChatLoader({ model = '' }: { model?: string }) {
  const [activated, setActivated] = useState(false)
  const [openOnMount, setOpenOnMount] = useState(false)

  const { t } = useLocale()
  const pageContext = useCurrentBotPageContext()
  const currentProjectId = pageContext.projectId
  const currentWorkspaceId = pageContext.workspaceId ?? null
  const scopeQuery = `projectId=${currentProjectId ?? ''}${currentWorkspaceId ? `&workspaceId=${encodeURIComponent(currentWorkspaceId)}` : ''}`
  const noScope = !currentProjectId && !currentWorkspaceId && parseScopePath(pageContext.pathname) === null
  const { data: pageMeeting, launch: meetingLaunch } = useMeetingAssistant()
  const meetingWorkspace = pageMeeting?.workspaceId

  const rail = useRightRailOptional()
  const railHost = useRailHost()
  const wide = useMinWidth(64)
  const railActive = !!rail && !!railHost && wide
  const fsHost = !railActive && railHost?.getAttribute('data-rail-host') === 'fullscreen' ? railHost : null
  const fabHidden = useFabSuppressed(!activated && !railActive && !fsHost)

  const [available, setAvailable] = useState<boolean | null>(null)
  const enabled = available === true || Boolean(meetingWorkspace)

  // 닫혀 있는 동안에만 경량 탐침 수행 — 본체가 마운트되면 본체가 제어한다.
  useEffect(() => {
    if (activated) return
    if (noScope) { setAvailable(false); return }
    if (!currentProjectId && !currentWorkspaceId) return
    let alive = true
    fetch(`/api/chat/context?${scopeQuery}&probe=1`, { cache: 'no-store' })
      .then((response) => {
        if (!alive) return
        setAvailable(response.status !== 404)
      })
      .catch(() => { if (alive) setAvailable(true) })
    return () => { alive = false }
  }, [activated, currentProjectId, currentWorkspaceId, noScope, scopeQuery])

  const setAiAvailable = rail?.setAiAvailable
  const viaRailApi = railActive || !!fsHost
  useEffect(() => {
    if (activated) return
    setAiAvailable?.(enabled && viaRailApi)
  }, [activated, setAiAvailable, enabled, viaRailApi])

  const fabSpot = !activated && enabled && !railActive && !fsHost && !fabHidden
  useEffect(() => {
    if (!fabSpot) return
    document.documentElement.setAttribute('data-ai-fab', '')
    return () => document.documentElement.removeAttribute('data-ai-fab')
  }, [fabSpot])

  // 데스크톱 레일 버튼 클릭·회의 도우미 열기 호출 시 본체 청크를 즉시 활성화한다.
  const railOpen = rail?.occupant === 'ai'
  useEffect(() => {
    if (activated) return
    if (railOpen || meetingLaunch > 0) {
      setOpenOnMount(true)
      setActivated(true)
    }
  }, [activated, railOpen, meetingLaunch])

  if (activated) {
    return <LazyAssistantChat model={model} defaultOpen={openOnMount} />
  }

  if (!fabSpot) return null

  return (
    <button
      type="button"
      onMouseEnter={preloadAssistantChat}
      onFocus={preloadAssistantChat}
      onClick={() => { setOpenOnMount(true); setActivated(true) }}
      aria-label={t('chat.open')}
      aria-haspopup="dialog"
      className="fixed bottom-16 right-5 z-(--z-rail) flex h-[52px] w-[52px] items-center justify-center rounded-full border border-border bg-surface-raised text-fg transition hover:scale-105 active:scale-95"
      style={{ boxShadow: 'var(--shadow-popover)' }}
    >
      <RobotMascot className="h-11 w-11" label={ASSISTANT_NAME.ko} />
    </button>
  )
}
