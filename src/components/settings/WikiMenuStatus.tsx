import { t } from '@/lib/i18n/dict'
import { wikiServiceEnabled } from '@/lib/modules/flags'
import type { WorkspaceConfig } from '@/lib/settings/workspaceConfig'
import type { ProjectConfig } from '@/lib/settings/projectConfig'

// 서버에서 저장된 설정만 판독한다. 편집 중인 체크박스와 실제 메뉴 상태를 구분한다.
export function WikiMenuStatus({ workspace, project }: { workspace: WorkspaceConfig; project?: ProjectConfig }) {
  const allowed = workspace.keys['modules.allowed']
  const enabled = project?.keys['modules.enabled']
  const ai = workspace.keys['ai.enabled']
  if (!allowed || !('value' in allowed) || (enabled && !('value' in enabled))) return null
  if (!allowed.value.includes('wiki') || (enabled && !enabled.value.includes('wiki'))) return null

  const reason = !wikiServiceEnabled() ? 'settings.wikiMenu.server'
    : !allowed.value.includes('minutes') ? 'settings.wikiMenu.minutes'
    : !ai || !('value' in ai) ? 'settings.wikiMenu.unknown'
    : !ai.value ? 'settings.wikiMenu.ai' : null
  return <p className={reason ? 'text-xs leading-5 text-pending' : 'text-xs leading-5 text-fg-secondary'}>
    {t(reason ?? (project ? 'settings.wikiMenu.project' : 'settings.wikiMenu.workspace'))}
  </p>
}
