'use client'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  ChevronDown, ChevronUp, CircleAlert, ExternalLink, FileText, LayoutTemplate, ListChecks, ListPlus, LoaderCircle, Sparkles,
} from 'lucide-react'
import type { InsightKind, MinuteHighlight, MinuteInsight } from '@/lib/domain/types'
import type { MinuteBlock } from '@/lib/minutes/blocks'
import type { MinuteLinkedIssue } from '@/lib/domain/issueMinuteSource'
import { displayWbsCode, type MinuteLinkedWbsItem } from '@/lib/domain/minuteWbs'
import { IssueStatusPill } from '@/components/ui/StatusPill'
import {
  INS_PRIORITY, insightCardState, topHighlightedBlocks, visibleInsights,
} from '@/lib/minutes/annotations'
import { ensureMinuteInsightsAction } from '@/app/actions/minutes'
import { useLocale } from '@/components/providers/LocaleProvider'
import { fill } from '@/lib/i18n/translate'

/** kind 칩 색 — 결정=done/액션=progress/기한=accent-warning/리스크=delayed (스펙 §6.2, StatusPill 패턴). */
const KIND_CHIP: Record<InsightKind, { chip: string; dot: string }> = {
  decision: { chip: 'bg-success-weak text-success', dot: 'bg-success' },
  action: { chip: 'bg-progress-weak text-progress', dot: 'bg-progress' },
  deadline: { chip: 'bg-warning/15 text-warning', dot: 'bg-warning' },
  risk: { chip: 'bg-danger-weak text-danger', dot: 'bg-danger' },
}

export function MinuteInsightCard({
  minuteId, insights, highlights, blocks, bodyHash, onJump, linkedIssues = [], details,
  linkedWbsItems = [], canBulkWbs = false, wbsBusy = false, bulkDisabled = false, onBulkWbs,
  specBusy = false, mockupBusy = false, onExtractSpec, onCreateMockup,
}: {
  minuteId: string
  insights: MinuteInsight[]
  highlights: MinuteHighlight[]
  blocks: MinuteBlock[]
  bodyHash: string
  onJump: (blockIndex: number) => void
  linkedIssues?: MinuteLinkedIssue[]
  details?: ReactNode
  /** 이 회의록 문단에 연결된 WBS 작업 — 지금 문단 위치로 옮긴 것(뷰어의 activeLinkedWbs). 볼 수 있는 연결만 온다(RLS) */
  linkedWbsItems?: MinuteLinkedWbsItem[]
  /** 「WBS로 한꺼번에 등록」을 보이는가 — 뷰어가 판정한다(등록할 수 있는 사람·현재 버전·액션 문단 하나 이상). 카드는 다시 거르지 않는다 */
  canBulkWbs?: boolean
  /** 한꺼번에 초안을 준비하는 중 — 단추가 「작업 초안 준비 중…」으로 막힌다 */
  wbsBusy?: boolean
  /** 다른 등록(이슈 초안·문단 한 건)을 준비하는 중 — 단추를 막기만 한다(문구는 그대로) */
  bulkDisabled?: boolean
  onBulkWbs?: () => void
  specBusy?: boolean
  mockupBusy?: boolean
  onExtractSpec?: () => void
  onCreateMockup?: () => void
}) {
  const { t } = useLocale()
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [healState, setHealState] = useState<'idle' | 'running' | 'failed'>('idle')
  // 서버가 조회 실패 사유를 실어 보내면 일반 문구 대신 그것을 보인다(권한 없음·생성 실패와 구별).
  const [healError, setHealError] = useState<string | null>(null)
  const cardState = insightCardState(insights, bodyHash)
  const items = visibleInsights(insights, blocks, bodyHash)
  const attention = topHighlightedBlocks(highlights, blocks)
  const healRan = useRef(false)

  const runHeal = useCallback(() => {
    setHealState('running'); setHealError(null)
    ensureMinuteInsightsAction(minuteId).then(({ status, error }) => {
      // 'ready'도 refresh — runHeal은 pending(props가 낡음)에서만 불리므로 DB가 신선하면 재수화 필요(경합 고착 방지)
      if (status === 'generated' || status === 'ready') { setHealState('idle'); router.refresh() }
      else { setHealError(error ?? null); setHealState('failed') }
    }).catch(() => setHealState('failed'))
  }, [minuteId, router])

  // self-heal: stale/행0(pending)일 때만 마운트 후 1회 — fresh 면 즉시 렌더(플리커 없음, 스펙 §3.3-1)
  useEffect(() => {
    if (cardState !== 'pending' || healRan.current) return
    healRan.current = true
    runHeal()
  }, [cardState, runHeal])

  // 빈 본문이어도 함께 묶인 버전/Wiki 정보가 있으면 요약 진입점은 유지한다.
  if (blocks.length === 0 && !details) return null

  const counts = INS_PRIORITY.map(k => [k, items.filter(i => i.kind === k).length] as const)
    .filter(([, n]) => n > 0)

  return (
    <div className="card shrink-0 px-4 py-2">
      {/* 좁은 폭에서는 줄을 넘긴다 — 한꺼번에 등록 단추가 붙으면 한 줄에 다 들어가지 않는다 */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        <Sparkles className="h-4 w-4 text-action" />
        <span className="text-sm font-bold text-fg">{t('min.insight.title')}</span>
        <span className="flex flex-wrap items-center gap-1.5">
          {counts.map(([k, n]) => (
            <span key={k} className={`chip ${KIND_CHIP[k].chip}`}>
              <span className={`h-1.5 w-1.5 rounded-full ${KIND_CHIP[k].dot}`} />
              {t(`min.insight.kind.${k}`)} {n}
            </span>
          ))}
          {linkedIssues.length > 0 && (
            <button onClick={() => setOpen(true)} className="chip bg-progress-weak text-progress">
              <CircleAlert className="h-3 w-3" aria-hidden />
              {t('min.issue.count').replace('{n}', String(linkedIssues.length))}
            </button>
          )}
          {/* 연결된 WBS 작업 수(설계 2026-10-21-minutes-to-wbs §3.3) — 누르면 펼쳐 「연결된 작업」 목록을 보인다. 색은 본문 배지와 같은 성공(초록) —
              파란 「액션 N」 옆에서 둘째 액션 수로 읽히지 않게 */}
          {linkedWbsItems.length > 0 && (
            <button onClick={() => setOpen(true)} className="chip bg-success-weak text-success">
              <ListChecks className="h-3 w-3" aria-hidden />
              {fill(t('min.wbs.count'), { n: linkedWbsItems.length })}
            </button>
          )}
        </span>
        <span className="ml-auto flex flex-wrap items-center gap-2">
          {onExtractSpec && (
            <button
              type="button"
              onClick={onExtractSpec}
              disabled={wbsBusy || bulkDisabled || specBusy || mockupBusy}
              className="btn btn-ghost h-8 px-2.5 text-xs"
            >
              {specBusy
                ? <LoaderCircle aria-hidden className="h-3.5 w-3.5 animate-spin" />
                : <FileText aria-hidden className="h-3.5 w-3.5" />}
              {specBusy ? t('min.spec.preparing') : t('min.spec.create')}
            </button>
          )}
          {onCreateMockup && (
            <button
              type="button"
              onClick={onCreateMockup}
              disabled={wbsBusy || bulkDisabled || specBusy || mockupBusy}
              className="btn btn-ghost h-8 px-2.5 text-xs"
            >
              {mockupBusy
                ? <LoaderCircle aria-hidden className="h-3.5 w-3.5 animate-spin" />
                : <LayoutTemplate aria-hidden className="h-3.5 w-3.5" />}
              {mockupBusy ? t('min.mockup.preparing') : t('min.mockup.create')}
            </button>
          )}
          {/* 「액션」 문단 전부를 WBS 작업으로(§3.2) — 보일지는 뷰어가 정한다(canBulkWbs) */}
          {canBulkWbs && onBulkWbs && (
            <button type="button" onClick={onBulkWbs} disabled={wbsBusy || bulkDisabled || specBusy || mockupBusy} className="btn btn-ghost h-8 px-2.5 text-xs">
              {wbsBusy
                ? <LoaderCircle aria-hidden className="h-3.5 w-3.5 animate-spin" />
                : <ListPlus aria-hidden className="h-3.5 w-3.5" />}
              {wbsBusy ? t('min.wbs.preparing') : t('min.wbs.bulkButton')}
            </button>
          )}
          {/* -my-1 py-1 — 누르는 자리 24px(16px 였다, 2026-12-17 반응형 점검), 머리 줄 높이는 그대로 */}
          <button onClick={() => setOpen(o => !o)}
            className="-my-1 inline-flex items-center gap-1 py-1 text-xs text-fg-secondary hover:text-fg">
            {open ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            {open ? t('min.insight.collapse') : t('min.insight.expand')}
          </button>
        </span>
      </div>

      {open && (
        <div className="mt-2 max-h-96 space-y-3 overflow-y-auto">
          <div className="space-y-2">
            {cardState === 'pending' && healState !== 'failed' && (
              <p className="text-sm text-fg-secondary">{t('min.insight.preparing')}</p>
            )}
            {cardState === 'pending' && healState === 'failed' && (
              <p className="text-sm text-fg-secondary">
                {healError ?? t('min.insight.unavailable')}
                {/* inline-block -my-0.5 py-0.5 — 누르는 자리 24px(20px 였다, 2026-12-17 반응형 점검), 줄 높이는 그대로 */}
                <button onClick={runHeal} className="-my-0.5 ml-2 inline-block py-0.5 text-action underline underline-offset-2">
                  {t('min.insight.retry')}
                </button>
              </p>
            )}
            {cardState === 'empty' && (
              <p className="text-sm text-fg-secondary">{t('min.insight.none')}</p>
            )}
            {cardState === 'ready' && (
              <ul className="space-y-1">
                {INS_PRIORITY.flatMap(k => items.filter(i => i.kind === k)).map(i => (
                  <li key={i.id}>
                    <button onClick={() => onJump(i.blockIndex)}
                      className="flex w-full items-start gap-2 rounded-lg px-1.5 py-1 text-left text-sm text-fg hover:bg-surface-subtle">
                      <span className={`chip mt-0.5 shrink-0 ${KIND_CHIP[i.kind as InsightKind].chip}`}>
                        {t(`min.insight.kind.${i.kind as InsightKind}`)}
                      </span>
                      {/* 순수 텍스트 렌더 — LLM 산출물 링크화 금지(프롬프트 인젝션 차단, 스펙 §6.2) */}
                      <span className="min-w-0 flex-1">{i.label}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {attention.length > 0 && (
              <div className="border-t border-border pt-2">
                <p className="eyebrow mb-1">{t('min.insight.attention')}</p>
                <ul className="space-y-1">
                  {attention.map(a => (
                    <li key={a.blockIndex}>
                      <button onClick={() => onJump(a.blockIndex)}
                        className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1 text-left text-sm text-fg-secondary hover:bg-surface-subtle">
                        <span className="min-w-0 flex-1 truncate">“{a.excerpt}”</span>
                        <span className="chip shrink-0 bg-warning/15 text-warning">👤 {a.count}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {linkedIssues.length > 0 && (
              <div className="border-t border-border pt-2">
                <p className="eyebrow mb-1.5">{t('min.issue.linked')}</p>
                <ul className="space-y-1.5">
                  {linkedIssues.map(issue => {
                    return (
                      <li key={issue.linkId} className="flex items-center gap-1.5">
                        {/* 폰(sm 미만)에서는 제목을 둘째 줄 전체 폭으로 — 코드·상태·「원문 위치」가 한 줄을 다 써서 제목이 0~60px 였다
                            (2026-12-17 반응형 점검). sm 이상은 전처럼 한 줄 */}
                        <button
                          onClick={() => onJump(issue.blockIndex)}
                          className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5 rounded-lg px-1.5 py-1.5 text-left text-xs text-fg hover:bg-surface-subtle"
                        >
                          <CircleAlert className="h-3.5 w-3.5 shrink-0 text-progress" aria-hidden />
                          <span className="shrink-0 font-semibold text-progress">
                            {issue.code}
                          </span>
                          <span className="order-last min-w-0 basis-full truncate sm:order-none sm:flex-1 sm:basis-0">{issue.title}</span>
                          <span className="shrink-0"><IssueStatusPill category={issue.status} /></span>
                          <span className="shrink-0 text-meta text-action">{t('min.issue.jump')}</span>
                        </button>
                        <Link
                          href={`/p/${issue.projectId}/issues?focus=${encodeURIComponent(issue.issueId)}`}
                          title={t('min.issue.openManagement')}
                          aria-label={t('min.issue.openManagement')}
                          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-fg-muted hover:bg-surface-subtle hover:text-action"
                        >
                          <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                        </Link>
                      </li>
                    )
                  })}
                </ul>
              </div>
            )}
            {/* 연결된 WBS 작업 — 연결된 이슈와 같은 꼴: 줄을 누르면 원문 위치로, 오른쪽 링크는 작업 계획의 그 작업(focus) */}
            {linkedWbsItems.length > 0 && (
              <div className="border-t border-border pt-2">
                <p className="eyebrow mb-1.5">{t('min.wbs.linked')}</p>
                <ul className="space-y-1.5">
                  {linkedWbsItems.map(item => {
                    // 코드가 이름의 첫 낱말·화자 이름표면 같은 글이 두 번 보이므로 적지 않는다
                    const code = displayWbsCode(item.code, item.name)
                    return (
                      <li key={item.linkId} className="flex items-center gap-1.5">
                        <button
                          onClick={() => onJump(item.blockIndex)}
                          className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5 rounded-lg px-1.5 py-1.5 text-left text-xs text-fg hover:bg-surface-subtle"
                        >
                          <ListChecks className="h-3.5 w-3.5 shrink-0 text-success" aria-hidden />
                          {code && <span className="shrink-0 font-semibold text-success">{code}</span>}
                          {/* 연결된 이슈 줄과 같다 — 폰에서는 이름이 둘째 줄 전체 폭 */}
                          <span className="order-last min-w-0 basis-full truncate sm:order-none sm:flex-1 sm:basis-0">{item.name}</span>
                          <span className="shrink-0 text-meta text-action">{t('min.issue.jump')}</span>
                        </button>
                        <Link
                          href={`/p/${item.projectId}/wbs?focus=${encodeURIComponent(item.itemId)}`}
                          title={t('min.wbs.viewInPlan')}
                          aria-label={t('min.wbs.viewInPlan')}
                          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-fg-muted hover:bg-surface-subtle hover:text-action"
                        >
                          <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                        </Link>
                      </li>
                    )
                  })}
                </ul>
              </div>
            )}
          </div>
          {/* 버전·위키 두 덩이 — 카드 자신의 폭으로 나란히(한 덩이 24rem 이상일 때). 뷰포트 xl 로 고르면 오른쪽 레일을 붙여 좁아진
              뷰어에서도 반쪽씩 눌렸다(2026-12-17 반응형 점검). 하나뿐이면 전체 폭 */}
          {details && (
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,24rem),1fr))] gap-4 border-t border-border pt-3">
              {details}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
