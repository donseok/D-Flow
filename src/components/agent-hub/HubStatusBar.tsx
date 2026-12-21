'use client'
// 허브 조작 줄 — 켜짐/중지(관리자 토글), 감시 중 에이전트, 내 PC 연결·내 토큰 링크. 공통 헤더(AgentFrame) 아래 고정 줄에 얹는다.
// 카운터는 헤더 타일로 올라갔다(2026-09-18). 전체 스튜디오 링크는 스튜디오 탭에 있다(2026-09-14).
import Link from 'next/link'
import { Bot, PauseCircle } from 'lucide-react'
import type { Watcher } from '@/lib/domain/seatmap'
import { useLocale } from '@/components/providers/LocaleProvider'
import { fill, type Translate } from '@/components/agents/labelKeys'
import type { ProjectMember } from '@/lib/domain/types'
import { AgentTestCenter } from './AgentTestCenter'
import { ConnectPcPanel } from './ConnectPcPanel'

type Props = {
  projectId: string
  /** 연결 키를 만들 워크스페이스 — 모르면 null(서버가 소속에서 하나로 정한다) */
  workspaceId: string | null
  /** 연결 확인의 접속 시각을 그리는 시간대 */
  timeZone: string
  registered: boolean
  enabled: boolean
  watchers: Watcher[]
  members?: ProjectMember[]
  isAdmin: boolean
}

/** FloorCard 의 감시자 표기와 같은 조합 — `agent busy/slots ~until`. */
export function watchLabel(w: Watcher[], t: Translate): string {
  if (w.length === 0) return t('agents.watch.none')
  return w.map(x => `${x.agent}${x.slots != null ? ` ${x.busy ?? 0}/${x.slots}` : ''}${x.untilLabel ? ` ~${x.untilLabel}` : ''}`).join(' · ')
}

export function HubStatusBar({ projectId, workspaceId, timeZone, registered, enabled, watchers, isAdmin, members = [] }: Props) {
  const { t } = useLocale()
  const badge = !registered
    ? { cls: 'bg-surface-subtle text-fg-muted', label: t('agentHub.status.unregistered'), icon: PauseCircle }
    : enabled
      ? { cls: 'bg-action-soft text-action', label: t('agentHub.status.on'), icon: Bot }
      : { cls: 'bg-pending-weak text-warning', label: t('agentHub.status.off'), icon: PauseCircle }
  const Icon = badge.icon
  return (
    // 두 묶음 모두 줄을 바꾼다 — 감시 중 문구(에이전트 id 가 이어 붙는다)가 길면 「내 PC 연결」 단추·「내 토큰」 링크가 눌려 두세 줄로
    // 접혔다(2026-12-17 반응형 점검). 문구가 줄을 바꾸고 단추·링크는 제 폭을 지킨다. 두 링크는 터치 기기에서 누르는 높이를 24px 로(pointer-coarse:py-1)
    <section aria-label={t('agentHub.status.aria')} className="flex min-w-0 max-w-full flex-wrap items-center gap-3">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className={`chip shrink-0 ${badge.cls}`}><Icon className="mr-1 h-3.5 w-3.5" aria-hidden />{badge.label}</span>
        {isAdmin && !registered && <span className="min-w-0 text-meta text-fg-muted">{t('agentHub.status.firstDelegation')}</span>}
        {isAdmin && <Link href={`/p/${projectId}/settings#project-modules`} className="text-xs font-medium text-action underline-offset-2 hover:underline pointer-coarse:py-1">{t('agentHub.status.settingsLink')}</Link>}
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-meta text-fg-secondary">
        <span className="min-w-0 [overflow-wrap:anywhere]" title={watchLabel(watchers, t)}>{watchers.length ? fill(t('agents.watch.on'), { list: watchLabel(watchers, t) }) : t('agents.watch.none')}</span>
        {isAdmin && <AgentTestCenter projectId={projectId} members={members} timeZone={timeZone} />}
        <ConnectPcPanel projectId={projectId} workspaceId={workspaceId} timeZone={timeZone} />
        <Link href="/account" className="shrink-0 whitespace-nowrap text-action underline-offset-2 hover:underline pointer-coarse:py-1">{t('agentHub.status.myToken')}</Link>
      </div>
    </section>
  )
}
