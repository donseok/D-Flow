import { NavigationLink as Link } from '@/components/app/NavigationLink'
import type { ProjectRow } from '@/lib/data/portal'
import { FavoriteToggle } from './FavoriteToggle'
import { ProjectStatusChip } from './ProjectStatusChip'
import { projectPeriod, ProjectProgress } from './ProjectRowsTable'
/** 열 수(1·2·3)는 목록 자신의 폭(portal 컨테이너)이 정한다 — portal.css `.project-cards`. 뷰포트 sm:·xl: 은 오른쪽 레일이 붙어 목록이 720px 일 때도
 *  세 열을 켜 카드가 229px 로 눌렸다. 긴 이름은 띄어쓰기에서 꺾는다(break-keep — '고도화 프로/젝트'처럼 낱말 가운데서 꺾였다)(2026-12-17 반응형 점검) */
export function ProjectCards({ rows }: { rows: ProjectRow[] }) {
  return <div className="project-cards grid min-w-0 grid-cols-1 gap-4">{rows.map(p => <article key={p.id} data-project-card className="relative min-w-0 rounded-(--radius-panel) border border-border bg-surface p-4 transition-colors duration-(--motion-fast) hover:border-border-input hover:bg-surface-hover">
    {/* 이름 링크의 ::after 가 카드 전체를 덮어 카드 어디를 눌러도 열린다 — 즐겨찾기 별은 그 위(z-10)에 둬서 따로 눌린다 */}
    <div className="flex items-start justify-between gap-3"><ProjectStatusChip status={p.status} /><div className="relative z-10"><FavoriteToggle projectId={p.id} projectName={p.name} /></div></div>
    <h2 className="mt-2 break-words break-keep text-base font-semibold"><Link href={`/p/${p.id}/dashboard`} className="text-fg after:absolute after:inset-0 after:rounded-(--radius-panel) hover:underline">{p.name}</Link></h2>
    <p className="mt-1 text-meta text-fg-secondary">{p.statusReason}</p>
    {p.description?.trim() && <p className="mt-2 line-clamp-2 text-sm text-fg-secondary">{p.description}</p>}
    <p className="my-3 text-meta tabular-nums text-fg-secondary">{projectPeriod(p)}</p><ProjectProgress row={p} />
  </article>)}</div>
}
