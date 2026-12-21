import { t } from '@/lib/i18n/dict'
import { nameBeforeWorkspaceWord } from '@/lib/workspace/constants'

/** 사용 현황의 범위 표시(D21, SP8) — 워크스페이스 스코프 */
export function UsageScopeChip({ workspaceName }: { workspaceName?: string } = {}) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-2.5 py-0.5 text-meta font-semibold text-fg-secondary shadow-(--shadow-card)">
      <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-action" />
      {workspaceName ? t('usage.scope.named').replace('{name}', () => nameBeforeWorkspaceWord(workspaceName)) : t('usage.scope.this')}
    </span>
  )
}
