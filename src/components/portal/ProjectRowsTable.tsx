import { NavigationLink as Link } from '@/components/app/NavigationLink'
import { t } from '@/lib/i18n/dict'
import type { ProjectRow } from '@/lib/data/portal'
import { FavoriteToggle } from './FavoriteToggle'
import { ProjectStatusChip } from './ProjectStatusChip'
export const projectPeriod = (p: ProjectRow) => p.startDate || p.endDate ? `${p.startDate ?? t('portalUi.projects.dateUnset')} – ${p.endDate ?? t('portalUi.projects.dateUnset')}` : t('portalUi.projects.periodUnset')
export function ProjectProgress({ row: p }: { row: ProjectRow }) {
  return p.progress ? <span className="inline-flex items-center gap-2">
    <span className="h-1.5 w-20 overflow-hidden rounded-full bg-surface-subtle" aria-hidden><span className="block h-full bg-action" style={{ width: `${p.progress.total ? Math.round(p.progress.done / p.progress.total * 100) : 0}%` }} /></span>
    <span className="whitespace-nowrap text-meta tabular-nums text-fg-secondary">{t('portalUi.projects.doneCount').replace('{done}', String(p.progress.done)).replace('{total}', String(p.progress.total))}</span>
  </span> : <span className="text-meta text-fg-secondary">{t('portalUi.projects.progressUnknown')}</span>
}
export function ProjectRowsTable({ rows }: { rows: ProjectRow[] }) {
  return <div className="max-w-full overflow-x-auto border-y border-border bg-surface">
    <table className="data-table w-full min-w-[720px] text-sm"><thead><tr>
      <th scope="col" className="w-12 px-3 py-2"><span className="sr-only">{t('portalUi.projects.colFavorite')}</span><span aria-hidden>☆</span></th>
      <th scope="col" className="px-3 py-2">{t('portalUi.projects.colName')}</th><th scope="col" className="px-3 py-2">{t('portalUi.projects.colStatus')}</th><th scope="col" className="px-3 py-2">{t('portalUi.projects.colPeriod')}</th><th scope="col" className="px-3 py-2">{t('portalUi.projects.colProgress')}</th>
    </tr></thead><tbody className="divide-y divide-border">{rows.map(p => <tr key={p.id} className="hover:bg-surface-hover">
      <td className="px-3 py-2"><FavoriteToggle projectId={p.id} projectName={p.name} /></td>
      {/* 이름 링크의 세로 여백(py-1.5)은 줄 높이를 바꾸지 않고(인라인) 누르는 자리만 32px 로 넓힌다 — 글자 줄(20px)만 눌렸다.
          긴 이름은 띄어쓰기에서 꺾는다(break-keep — '생산관리시스/템'처럼 낱말 가운데서 꺾였다. 칸보다 긴 낱말은 break-words 가 꺾는다)(2026-12-17 반응형 점검) */}
      <th scope="row" className="max-w-xs px-3 py-2 text-left font-normal"><Link href={`/p/${p.id}/dashboard`} className="break-words break-keep py-1.5 font-semibold text-fg hover:underline">{p.name}</Link><span className="block text-meta text-fg-secondary">{p.statusReason}</span></th>
      <td className="px-3 py-2"><ProjectStatusChip status={p.status} /></td>
      <td className="whitespace-nowrap px-3 py-2 tabular-nums text-fg-secondary">{projectPeriod(p)}{p.nextDue && <span className="block text-meta">{t('portalUi.projects.nextDuePrefix')}{p.nextDue}</span>}</td>
      <td className="px-3 py-2"><ProjectProgress row={p} /></td>
    </tr>)}</tbody></table>
  </div>
}
