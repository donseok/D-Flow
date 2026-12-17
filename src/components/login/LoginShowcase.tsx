'use client'

import { useRef, useState } from 'react'
import { CalendarRange, ChevronDown, FolderKanban, GanttChart, ListTree, MessagesSquare, Sparkles } from 'lucide-react'
import { useLocale } from '@/components/providers/LocaleProvider'
import type { DictKey } from '@/lib/i18n/dict'

type PillarId = 'wbs' | 'gantt' | 'team'

const PILLARS: readonly {
  id: PillarId
  title: DictKey
  sub: DictKey
  icon: typeof ListTree
}[] = [
  { id: 'wbs', title: 'login.feature.wbs', sub: 'login.feature.wbsSub', icon: ListTree },
  { id: 'gantt', title: 'login.feature.gantt', sub: 'login.feature.ganttSub', icon: GanttChart },
  { id: 'team', title: 'login.feature.team', sub: 'login.feature.teamSub', icon: MessagesSquare },
]

/**
 * 데스크톱 로그인 왼쪽 쇼케이스 — D-Flow 의 WBS·간트·협업(회의록·이슈·AI) 흐름을
 * 의미 토큰만으로 그려 내는 인터랙티브 제품 미리보기. h1 을 두지 않는다.
 */
export function LoginShowcase() {
  const { t } = useLocale()
  const [active, setActive] = useState<PillarId>('gantt')
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([])

  function onTabKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, index: number) {
    let next: number | null = null
    if (event.key === 'ArrowRight') next = (index + 1) % PILLARS.length
    else if (event.key === 'ArrowLeft') next = (index - 1 + PILLARS.length) % PILLARS.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = PILLARS.length - 1
    if (next === null) return
    event.preventDefault()
    setActive(PILLARS[next].id)
    tabRefs.current[next]?.focus()
  }

  return (
    <section aria-label={t('login.preview.ariaLabel')}>
      {/* 이중 베젤 스튜디오 프레임 */}
      <div
        id={`login-showcase-panel-${active}`}
        role="tabpanel"
        aria-labelledby={`login-showcase-tab-${active}`}
        className="rounded-2xl border border-border bg-surface/55 p-2"
      >
        <div className="overflow-hidden rounded-(--radius-panel) border border-border bg-surface shadow-(--shadow-popover)">
          {/* 1. 프로젝트 창 상단 바 */}
          <div className="flex items-center justify-between gap-3 border-b border-border bg-surface px-4 py-2.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-action-soft text-action">
                <FolderKanban className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
              <span className="truncate text-body font-semibold tracking-tight text-fg">
                {t('login.preview.project')}
              </span>
              <span className="shrink-0 rounded-full bg-success-weak px-2 py-0.5 text-meta font-semibold text-success">
                {t('login.preview.onTrack')}
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-2.5 tabular-nums">
              <div className="hidden items-center gap-2 xl:flex">
                <span className="text-meta font-semibold text-fg-secondary">68%</span>
                <span className="h-1.5 w-12 overflow-hidden rounded-full bg-plan-track">
                  <span className="block h-full w-[68%] rounded-full bg-action" />
                </span>
              </div>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-meta font-medium transition-colors duration-(--motion-fast) ${
                  active === 'team'
                    ? 'border-action/35 bg-action-soft text-action-hover'
                    : 'border-border bg-surface-subtle text-fg-secondary'
                }`}
              >
                <span className="flex -space-x-1" aria-hidden="true">
                  <span className="h-2.5 w-2.5 rounded-full bg-category-1 ring-2 ring-surface" />
                  <span className="h-2.5 w-2.5 rounded-full bg-category-2 ring-2 ring-surface" />
                  <span className="h-2.5 w-2.5 rounded-full bg-category-5 ring-2 ring-surface" />
                </span>
                <span>{t('login.preview.members')}</span>
              </span>
            </div>
          </div>

          {/* 2. WBS · 간트 열 머리 */}
          <div className="grid grid-cols-[minmax(0,1.08fr)_minmax(0,1fr)] border-b border-border bg-surface-subtle text-meta font-semibold text-fg-muted">
            <div
              className={`flex items-center justify-between border-r border-border px-3.5 py-2 transition-colors duration-(--motion-fast) ${
                active === 'wbs' ? 'bg-action-soft/70 text-action-hover' : ''
              }`}
            >
              <span>{t('login.preview.colTask')}</span>
              <span>{t('login.preview.colOwner')}</span>
            </div>
            <div
              className={`grid grid-cols-4 items-center px-1.5 py-1.5 text-center tabular-nums transition-colors duration-(--motion-fast) ${
                active === 'gantt' ? 'bg-action-soft/45' : ''
              }`}
            >
              <span>{t('login.preview.w1')}</span>
              <span>{t('login.preview.w2')}</span>
              <span className="mx-auto inline-flex items-center rounded-full bg-today px-2 py-0.5 text-meta font-semibold leading-none text-today-fg">
                {t('login.preview.today')}
              </span>
              <span>{t('login.preview.w4')}</span>
            </div>
          </div>

          {/* 3. WBS 계층 + 간트 타임라인 본문 */}
          <div className="relative divide-y divide-border/70">
            {/* 오른쪽 간트 열과 수학적으로 일치하는 주차 가이드·주말·오늘 기준선 */}
            <div
              className="pointer-events-none absolute inset-0 grid grid-cols-[minmax(0,1.08fr)_minmax(0,1fr)]"
              aria-hidden="true"
            >
              <div />
              <div className="relative h-full">
                <div className="grid h-full grid-cols-4">
                  <div className="flex justify-end border-r border-border/50">
                    <div className="h-full w-[22%] bg-weekend/75" />
                  </div>
                  <div className="flex justify-end border-r border-border/50">
                    <div className="h-full w-[22%] bg-weekend/75" />
                  </div>
                  <div className="flex justify-end border-r border-border/50">
                    <div className="h-full w-[22%] bg-weekend/75" />
                  </div>
                  <div className="flex justify-end">
                    <div className="h-full w-[22%] bg-weekend/75" />
                  </div>
                </div>
                <div
                  className={`absolute inset-y-0 left-[62.5%] w-4 -translate-x-1/2 bg-today/10 transition-opacity duration-(--motion-fast) ${
                    active === 'gantt' ? 'opacity-100' : 'opacity-0'
                  }`}
                />
                <div className="absolute inset-y-0 left-[62.5%] w-[1.5px] -translate-x-1/2 bg-today" />
                <div className="absolute left-[62.5%] top-0 h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-today" />
              </div>
            </div>

            {/* 단계 요약 행 1.0 */}
            <div className="relative grid h-9 grid-cols-[minmax(0,1.08fr)_minmax(0,1fr)] bg-canvas/70">
              <div className="flex min-w-0 items-center gap-1.5 border-r border-border px-3">
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-fg-muted" aria-hidden="true" />
                <span className="shrink-0 font-mono text-meta text-fg-muted tabular-nums">1.0</span>
                <span className="min-w-0 flex-1 truncate text-meta font-semibold text-fg">
                  {t('login.preview.phase1')}
                </span>
                <span className="shrink-0 text-meta font-semibold text-fg-secondary tabular-nums">68%</span>
              </div>
              <div className="relative flex items-center">
                <div className="absolute left-[6%] flex w-[86%] items-center">
                  <span className="h-3 w-[2px] shrink-0 bg-phasebar" />
                  <span className="relative h-2 flex-1 overflow-hidden rounded-full bg-phasebar-fill/40">
                    <span className="block h-full w-[68%] rounded-full bg-phasebar" />
                  </span>
                  <span className="h-3 w-[2px] shrink-0 bg-phasebar" />
                </div>
              </div>
            </div>

            {/* 작업 1.1 (완료) */}
            <div className="relative grid h-10 grid-cols-[minmax(0,1.08fr)_minmax(0,1fr)]">
              <div className="flex min-w-0 items-center gap-2 border-r border-border pl-6 pr-3">
                <span className="h-2 w-2 shrink-0 rounded-full bg-success" aria-hidden="true" />
                <span className="shrink-0 font-mono text-meta text-fg-muted tabular-nums">1.1</span>
                <span className="min-w-0 flex-1 truncate text-meta font-medium text-fg">
                  {t('login.preview.task1')}
                </span>
                <span className="shrink-0 rounded-md bg-category-1-weak px-1.5 py-0.5 text-meta font-semibold text-category-1">
                  {t('login.preview.owner1')}
                </span>
              </div>
              <div className="relative flex items-center">
                <span className="absolute left-[6%] h-2.5 w-[30%] rounded-md bg-plan-track" />
                <span className="absolute left-[6%] h-2.5 w-[28%] rounded-md bg-success" />
              </div>
            </div>

            {/* 작업 1.2 (주목 진행 중) */}
            <div
              className={`relative grid h-10 grid-cols-[minmax(0,1.08fr)_minmax(0,1fr)] transition-colors duration-(--motion-fast) ${
                active === 'wbs' || active === 'team' ? 'bg-action-soft/45' : ''
              }`}
            >
              <div className="flex min-w-0 items-center gap-2 border-r border-border pl-6 pr-3">
                <span className="h-2 w-2 shrink-0 rounded-full bg-action" aria-hidden="true" />
                <span className="shrink-0 font-mono text-meta text-fg-muted tabular-nums">1.2</span>
                <span className="min-w-0 flex-1 truncate text-meta font-semibold text-fg">
                  {t('login.preview.task2')}
                </span>
                {active === 'team' ? (
                  <span className="shrink-0 rounded-md bg-success-weak px-1.5 py-0.5 text-meta font-semibold text-success">
                    {t('login.preview.tagMinutes')}
                  </span>
                ) : (
                  <span className="shrink-0 rounded-md bg-category-2-weak px-1.5 py-0.5 text-meta font-semibold text-category-2">
                    {t('login.preview.owner2')}
                  </span>
                )}
              </div>
              <div className="relative flex items-center">
                <span className="absolute left-[26%] h-3 w-[44%] rounded-md bg-plan-track" />
                <span className="absolute left-[26%] h-3 w-[36.5%] rounded-md bg-action" />
              </div>
            </div>

            {/* 작업 1.3 (개발 진행 중) */}
            <div
              className={`relative grid h-10 grid-cols-[minmax(0,1.08fr)_minmax(0,1fr)] transition-colors duration-(--motion-fast) ${
                active === 'team' ? 'bg-action-soft/25' : ''
              }`}
            >
              <div className="flex min-w-0 items-center gap-2 border-r border-border pl-6 pr-3">
                <span className="h-2 w-2 shrink-0 rounded-full bg-progress" aria-hidden="true" />
                <span className="shrink-0 font-mono text-meta text-fg-muted tabular-nums">1.3</span>
                <span className="min-w-0 flex-1 truncate text-meta font-medium text-fg">
                  {t('login.preview.task3')}
                </span>
                {active === 'team' ? (
                  <span className="shrink-0 rounded-md bg-progress-weak px-1.5 py-0.5 text-meta font-semibold text-progress">
                    {t('login.preview.tagIssue')}
                  </span>
                ) : (
                  <span className="shrink-0 rounded-md bg-category-5-weak px-1.5 py-0.5 text-meta font-semibold text-category-5">
                    {t('login.preview.owner3')}
                  </span>
                )}
              </div>
              <div className="relative flex items-center">
                <span className="absolute left-[44%] h-3 w-[42%] rounded-md bg-plan-track" />
                <span className="absolute left-[44%] h-3 w-[24%] rounded-md bg-progress" />
              </div>
            </div>

            {/* 작업 1.4 (예정 · 마일스톤) */}
            <div className="relative grid h-10 grid-cols-[minmax(0,1.08fr)_minmax(0,1fr)]">
              <div className="flex min-w-0 items-center gap-2 border-r border-border pl-6 pr-3">
                <span className="h-2 w-2 shrink-0 rounded-full bg-warning" aria-hidden="true" />
                <span className="shrink-0 font-mono text-meta text-fg-muted tabular-nums">1.4</span>
                <span className="min-w-0 flex-1 truncate text-meta font-medium text-fg">
                  {t('login.preview.task4')}
                </span>
                <span className="shrink-0 rounded-md bg-category-3-weak px-1.5 py-0.5 text-meta font-semibold text-category-3">
                  {t('login.preview.owner4')}
                </span>
              </div>
              <div className="relative flex items-center">
                <span className="absolute left-[72%] h-2.5 w-[22%] rounded-md border border-critical/40 bg-critical-weak" />
                <span className="absolute left-[72%] h-2.5 w-2.5 -translate-x-1/2 rotate-45 rounded-[2px] bg-critical" />
              </div>
            </div>
          </div>

          {/* 4. 모드별 맥락 시그널 바 */}
          <div
            className={`flex h-10 items-center justify-between gap-3 border-t border-border px-3.5 text-meta transition-colors duration-(--motion-fast) ${
              active === 'team'
                ? 'border-l-[3px] border-l-action bg-action-soft/45'
                : active === 'wbs'
                  ? 'bg-action-soft/30'
                  : 'bg-surface-subtle/75'
            }`}
          >
            {active === 'wbs' && (
              <>
                <span className="flex min-w-0 items-center gap-2 text-fg-secondary">
                  <ListTree className="h-3.5 w-3.5 shrink-0 text-action" aria-hidden="true" />
                  <span className="truncate">{t('login.preview.signalWbs')}</span>
                </span>
                <span className="shrink-0 font-semibold text-action tabular-nums">4/4</span>
              </>
            )}
            {active === 'gantt' && (
              <>
                <span className="flex min-w-0 items-center gap-2 text-fg-secondary">
                  <CalendarRange className="h-3.5 w-3.5 shrink-0 text-today" aria-hidden="true" />
                  <span className="truncate">{t('login.preview.signalGantt')}</span>
                </span>
                <span className="shrink-0 rounded-full bg-today/12 px-2 py-0.5 font-semibold text-today tabular-nums">
                  D-8
                </span>
              </>
            )}
            {active === 'team' && (
              <>
                <span className="flex min-w-0 items-center gap-2 font-medium text-fg">
                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-action" aria-hidden="true" />
                  <span className="truncate">{t('login.preview.signalTeam')}</span>
                </span>
                <span className="shrink-0 rounded-full bg-action-soft px-2 py-0.5 font-semibold text-action-hover">
                  {t('login.preview.aiTag')}
                </span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* 인터랙티브 3대 기능 선택 바 (기존 정적 <dl> 대체) */}
      <div
        role="tablist"
        aria-label={t('login.preview.featureGroup')}
        className="mt-3.5 grid grid-cols-3 gap-2.5 [@media(min-height:50rem)]:mt-5"
      >
        {PILLARS.map((pillar, index) => {
          const isActive = active === pillar.id
          const Icon = pillar.icon
          return (
            <button
              key={pillar.id}
              ref={(el) => { tabRefs.current[index] = el }}
              id={`login-showcase-tab-${pillar.id}`}
              type="button"
              role="tab"
              aria-selected={isActive}
              aria-controls={`login-showcase-panel-${pillar.id}`}
              tabIndex={isActive ? 0 : -1}
              onClick={() => setActive(pillar.id)}
              onKeyDown={(event) => onTabKeyDown(event, index)}
              className={`flex cursor-pointer flex-col items-start gap-1 rounded-xl border px-3.5 py-2.5 text-left transition-[border-color,background-color,box-shadow] duration-(--motion-fast) ${
                isActive
                  ? 'border-action/40 bg-surface shadow-(--shadow-card) ring-2 ring-action/15'
                  : 'border-border bg-surface/75 hover:border-border-input hover:bg-surface'
              }`}
            >
              <span className="flex w-full items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-body font-semibold text-fg">
                  <Icon
                    className={`h-4 w-4 shrink-0 transition-colors duration-(--motion-fast) ${
                      isActive ? 'text-action' : 'text-fg-muted'
                    }`}
                    aria-hidden="true"
                  />
                  {t(pillar.title)}
                </span>
                <span
                  className={`h-1.5 w-1.5 shrink-0 rounded-full transition-colors duration-(--motion-fast) ${
                    isActive ? 'bg-action' : 'bg-border-input/50'
                  }`}
                  aria-hidden="true"
                />
              </span>
              <span className="text-meta text-fg-secondary break-keep">{t(pillar.sub)}</span>
            </button>
          )
        })}
      </div>
    </section>
  )
}
