import { AlertTriangle, CheckCircle2, Circle, CircleDot, CircleHelp, type LucideIcon } from 'lucide-react'
import type { ProjectLifecycleStatus } from '@/lib/domain/project-status'
import { t, type DictKey } from '@/lib/i18n/dict'

/** 프로젝트 생애 상태 칩(스펙 §6.1·§6.2) — 상태 글 + 아이콘(색만으로 뜻을 전하지 않는다 — 글을 늘 함께). 새 토큰 이름만 */
const TONE: Record<ProjectLifecycleStatus, { labelKey: DictKey; cls: string; Icon: LucideIcon }> = {
  ready: { labelKey: 'home.status_ready', cls: 'text-pending', Icon: Circle },
  active: { labelKey: 'home.status_active', cls: 'text-progress', Icon: CircleDot },
  overdue: { labelKey: 'home.status_overdue', cls: 'text-danger', Icon: AlertTriangle },
  done: { labelKey: 'home.status_done', cls: 'text-success', Icon: CheckCircle2 },
  unknown: { labelKey: 'home.status_unknown', cls: 'text-fg-secondary', Icon: CircleHelp },
}

export function ProjectStatusChip({ status }: { status: ProjectLifecycleStatus }) {
  const { labelKey, cls, Icon } = TONE[status]
  return (
    <span data-project-status={status} className={`inline-flex shrink-0 items-center gap-1 text-meta font-medium ${cls}`}>
      <Icon className="h-3 w-3 shrink-0" aria-hidden />
      {t(labelKey)}
    </span>
  )
}
