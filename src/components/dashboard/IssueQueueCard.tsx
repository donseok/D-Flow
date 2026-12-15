import Link from 'next/link'
import { AlertTriangle, CalendarClock } from 'lucide-react'
import { vocabView, type SeverityDef } from '@/lib/settings/vocab'
import { DUE_SOON_DAYS, issueQueue, type DashboardIssue, type IssueQueueKind } from '@/lib/domain/issueDashboard'
import { SectionCard } from '@/components/ui/SectionCard'
import { fmtDate } from '@/components/wbs/shared'
import { t} from '@/lib/i18n/dict'

// 행 스타일 — 지연=빨강·임박=주황 아이콘(RiskWorklist ROW_META 미러). 행마다 테두리 상자를 두르지 않는다.
const ROW_META: Record<IssueQueueKind, { icon: string }> = {
  overdue: { icon: 'text-danger' },
  dueSoon: { icon: 'text-warning' },
}

/**
 * 지연·임박 이슈 — 실행 큐(RiskWorklist)의 이슈판. 기한 경과(경과 많은 순) → 임박 창 안의 마감(가까운 순 — 설정 dashboard.due_soon_days, 기본 7일),
 * 행은 이슈관리 ?focus= 딥링크. 상한(QUEUE_LIMIT)을 넘는 건수는 +N 으로 알린다(조용한 절단 금지).
 */
export function IssueQueueCard({ issues, projectId, today, severities, dueSoonDays = DUE_SOON_DAYS }: {
  /** '임박' 창(설정 dashboard.due_soon_days) — 없으면 제품 기본 7일 */
  dueSoonDays?: number
  issues: DashboardIssue[]
  projectId: string
  /** 실제 오늘(그 프로젝트 tz 의 todayIn). */
  today: string
  /** 이 프로젝트의 이슈 심각도(설정 issues.severities) */
  severities: readonly SeverityDef[]
}) {
  const tr = t
  const q = issueQueue(issues, today, undefined, severities, dueSoonDays)
  const issuesHref = `/p/${projectId}/issues`
  const ddayText = (n: number) => (n <= 0 ? tr('dash.issues.dueToday') : `D-${n}${tr('dash.issues.ddaySuffix')}`)

  return (
    <SectionCard title={tr('dash.issues.queueTitle')} icon={AlertTriangle}
      actions={<span className={`chip ${q.overdueCount ? 'bg-danger-weak text-danger' : q.dueSoonCount ? 'bg-warning-weak text-warning' : 'bg-surface-subtle text-fg-secondary'}`}>{tr('dash.exec.delayed')} {q.overdueCount} · {tr('dash.exec.dueSoon')} {q.dueSoonCount}</span>}>
      {q.rows.length === 0 ? <p className="text-sm text-fg-secondary">{tr('dash.issues.queueEmpty').replace('{n}', String(dueSoonDays))}</p> : (
        <div className="-my-1 divide-y divide-border">
          {q.rows.map(({ issue, kind, days }) => {
            const meta = ROW_META[kind]
            const sev = vocabView('issues.severities', severities, issue.severity, tr)
            const code = issue.code
            const detail = kind === 'overdue' ? `${days}${tr('dash.overdueSuffix')}` : ddayText(days)
            const sevLabel = sev.label
            const due = issue.dueDate ? fmtDate(issue.dueDate) : null
            // 코드·마감일은 sm 미만에서 숨긴다 — 360px 에서 고정폭 요소들이 제목을 0 으로 밀어낸다.
            // aria-label 이 둘을 그대로 담아 스크린리더·모바일 모두 정보 손실이 없다.
            // (hidden sm:inline 은 반응형 display 유틸 — 안전망이 보호하는 종류. 상태 변형이 아니다.)
            return (
              <Link key={issue.id} href={`${issuesHref}?focus=${issue.id}`}
                aria-label={`${code} ${issue.title}, ${sevLabel}, ${detail}${due ? `, ${due}` : ''}`}
                className={`flex items-center gap-2.5 rounded-lg px-1 py-2.5 hover:bg-surface-subtle`}>
                <CalendarClock className={`h-4 w-4 shrink-0 ${meta.icon}`} />
                <span className="hidden shrink-0 text-meta font-semibold tabular-nums text-fg-muted sm:inline">{code}</span>
                <span className="min-w-0 flex-1 truncate text-sm font-medium text-fg">{issue.title}</span>
                <span className={`chip shrink-0 ${sev.chip}`}>{sevLabel}</span>
                {kind === 'dueSoon'
                  ? <span className="chip shrink-0 bg-warning/10 font-semibold text-warning">{detail}</span>
                  : <span className="shrink-0 text-xs text-fg-secondary">{detail}</span>}
                {due && <span className="hidden shrink-0 text-xs tabular-nums text-fg-muted sm:inline">{due}</span>}
              </Link>
            )
          })}
          {q.hiddenCount > 0 && (
            <div className="flex items-center justify-between px-1 pt-2.5 text-xs text-fg-muted">
              <span className="chip bg-surface-subtle text-fg-muted">+{q.hiddenCount}</span>
              <Link href={issuesHref} className="font-semibold text-action hover:underline">{tr('dash.issues.moreInList')} →</Link>
            </div>
          )}
        </div>
      )}
    </SectionCard>
  )
}
