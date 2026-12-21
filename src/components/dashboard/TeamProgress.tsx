'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Layers, Users } from 'lucide-react'
import type { ComputedItem, Status } from '@/lib/domain/types'
import type { Team } from '@/lib/domain/teams'
import {
  DEFAULT_DUE_SOON_DAYS, phaseProgress, progressSignal, teamProgressDetails,
} from '@/lib/domain/dashboard'
import { formatPp1 } from '@/lib/domain/format'
import { collectLeaves } from '@/lib/domain/tree'
import { SectionCard } from '@/components/ui/SectionCard'
import { ProgressBar } from '@/components/ui/ProgressBar'
import { EmptyState } from '@/components/ui/EmptyState'
import { teamSlotFor } from '@/lib/domain/teamColor'
import { teamLabelLookup } from '@/lib/domain/teamLabel'
import { t } from '@/lib/i18n/dict'

type ProgressTab = 'team' | 'phase'

const PHASE_BAR_TONE: Record<Status, string> = {
  done: 'bg-success',
  delayed: 'bg-danger',
  in_progress: 'bg-action',
  not_started: 'bg-pending',
}

function varianceTone(variancePp: number): string {
  const sig = progressSignal(variancePp)
  if (sig === 'red') return 'text-danger'
  if (sig === 'amber') return 'text-warning'
  return 'text-success'
}

/**
 * 팀별 · 단계별 진척현황 — 기본은 팀별(주간 보고서 By owner 와 동일 축), 탭으로 1레벨 단계별 전환.
 * 각 행은 실적 막대 위에 계획 마커(세로선)·계획 대비 편차(±%p)·지연 건수를 함께 보여준다.
 */
export function TeamProgress({
  items,
  teams,
  teamSettingsHref = null,
  projectId,
  today,
  topLevelLabel = null,
  dueSoonDays = DEFAULT_DUE_SOON_DAYS,
}: {
  items: ComputedItem[]
  teams: readonly Team[]
  teamSettingsHref?: string | null
  projectId?: string
  today?: string
  topLevelLabel?: string | null
  dueSoonDays?: number
}) {
  const [tab, setTab] = useState<ProgressTab>('team')

  const shown = teams.filter(tm => tm.active && tm.progressVisible)
  const leaves = collectLeaves(items)
  const teamRows = teamProgressDetails(leaves, shown.map(tm => tm.code), today, dueSoonDays)
  const phaseRows = phaseProgress(items)
  const labelOf = teamLabelLookup(teams.filter(tm => tm.active))

  const hasPhases = phaseRows.length > 0
  const phaseTabLabel = topLevelLabel
    ? t('dash.teamProgress.tabPhase').replace('{label}', () => topLevelLabel)
    : t('dash.teamProgress.tabPhaseDefault')
  const cardTitle = tab === 'phase'
    ? (topLevelLabel
      ? t('dash.teamProgress.phaseTitle').replace('{label}', () => topLevelLabel)
      : t('dash.teamProgress.phaseTitleDefault'))
    : t('dash.teamProgress.title')

  const actions = hasPhases ? (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-meta text-fg-muted">{t('dash.teamProgress.legend')}</span>
      <div className="seg shrink-0" role="tablist" aria-label={cardTitle}>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'team'}
          onClick={() => setTab('team')}
          className={`seg-item cursor-pointer px-2.5 py-1 text-xs ${tab === 'team' ? 'seg-item-active' : ''}`}
        >
          {t('dash.teamProgress.tabTeam')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'phase'}
          onClick={() => setTab('phase')}
          className={`seg-item cursor-pointer px-2.5 py-1 text-xs ${tab === 'phase' ? 'seg-item-active' : ''}`}
        >
          {phaseTabLabel}
        </button>
      </div>
    </div>
  ) : undefined

  return (
    <SectionCard title={cardTitle} icon={tab === 'phase' ? Layers : Users} actions={actions}>
      {tab === 'team' ? (
        teamRows.length === 0 ? (
          <EmptyState
            icon={Users}
            title={t('dash.teamProgress.emptyTitle')}
            description={t('dash.teamProgress.emptyDesc')}
            action={teamSettingsHref ? <Link href={teamSettingsHref} className="btn btn-primary">{t('dash.teamProgress.emptyAction')}</Link> : undefined}
          />
        ) : (
          <div className="space-y-3.5">
            {teamRows.map(s => {
              const slot = teamSlotFor(s.team, teams)
              const teamName = labelOf(s.team)
              const pct = s.actualPct ?? 0
              const showPlanned = s.plannedPct != null && s.plannedPct > 0
              return (
                <div key={s.team} data-team-progress={s.team} className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                  <span className="flex min-w-0 shrink-0 grow basis-24 items-center gap-2 text-sm font-semibold text-fg sm:grow-0 sm:basis-36" title={teamName}>
                    <span className={`h-2 w-2 shrink-0 rounded-full ${slot.bar}`} />
                    <span className="truncate">{teamName}</span>
                  </span>
                  <div className="flex w-28 shrink-0 items-center gap-1.5">
                    <span className="text-xs tabular-nums text-fg-muted">
                      {t('dash.teamProgress.taskCount').replace('{n}', String(s.count))}
                    </span>
                    {s.delayedCount > 0 && (
                      <span className="badge bg-danger-weak text-danger tabular-nums">
                        {t('dash.teamProgress.delayedChip').replace('{n}', String(s.delayedCount))}
                      </span>
                    )}
                  </div>
                  <div className="flex min-w-0 flex-1 basis-44 items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <ProgressBar
                        value={pct}
                        planned={showPlanned ? s.plannedPct! : undefined}
                        tone={slot.bar}
                        label={t('dash.teamProgress.barLabel').replace('{pct}', String(pct)).replace('{team}', () => teamName)}
                      />
                    </div>
                    <div className="flex w-28 shrink-0 items-baseline justify-end gap-1.5 tabular-nums">
                      <span className="text-sm font-semibold text-fg">
                        {s.actualPct == null ? '-' : `${s.actualPct}%`}
                      </span>
                      {s.variancePp != null && (
                        <span className={`text-meta font-semibold ${varianceTone(s.variancePp)}`}>
                          {formatPp1(s.variancePp)}%p
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )
      ) : phaseRows.length === 0 ? (
        <p className="text-sm text-fg-secondary">{t('dash.teamProgress.phaseEmpty')}</p>
      ) : (
        <div className="space-y-3.5">
          {phaseRows.map(p => {
            const nameEl = projectId ? (
              <Link
                href={`/p/${projectId}/wbs?focus=${p.id}`}
                title={p.name}
                className="flex min-w-0 shrink-0 grow basis-32 items-center gap-2 text-sm font-semibold text-fg transition-colors hover:text-action sm:grow-0 sm:basis-44"
              >
                <span className={`h-2 w-2 shrink-0 rounded-full ${PHASE_BAR_TONE[p.status]}`} />
                <span className="truncate">{p.name}</span>
              </Link>
            ) : (
              <span title={p.name} className="flex min-w-0 shrink-0 grow basis-32 items-center gap-2 text-sm font-semibold text-fg sm:grow-0 sm:basis-44">
                <span className={`h-2 w-2 shrink-0 rounded-full ${PHASE_BAR_TONE[p.status]}`} />
                <span className="truncate">{p.name}</span>
              </span>
            )
            return (
              <div key={p.id} data-phase-progress={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                {nameEl}
                <div className="flex w-28 shrink-0 items-center gap-1.5">
                  <span className="text-xs tabular-nums text-fg-muted">
                    {t('dash.teamProgress.taskCount').replace('{n}', String(p.leafCount))}
                  </span>
                  {p.delayedCount > 0 && (
                    <span className="badge bg-danger-weak text-danger tabular-nums">
                      {t('dash.teamProgress.delayedChip').replace('{n}', String(p.delayedCount))}
                    </span>
                  )}
                </div>
                <div className="flex min-w-0 flex-1 basis-44 items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <ProgressBar
                      value={p.actualPct}
                      planned={p.plannedPct > 0 ? p.plannedPct : undefined}
                      tone={PHASE_BAR_TONE[p.status]}
                      label={t('dash.teamProgress.barLabel').replace('{pct}', String(p.actualPct)).replace('{team}', () => p.name)}
                    />
                  </div>
                  <div className="flex w-28 shrink-0 items-baseline justify-end gap-1.5 tabular-nums">
                    <span className="text-sm font-semibold text-fg">{p.actualPct}%</span>
                    {p.variancePp != null && (
                      <span className={`text-meta font-semibold ${varianceTone(p.variancePp)}`}>
                        {formatPp1(p.variancePp)}%p
                      </span>
                    )}
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </SectionCard>
  )
}
