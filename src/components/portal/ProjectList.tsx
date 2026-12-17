'use client'
import { useMemo } from 'react'
import { useRouter } from 'next/navigation'
import { useProjectsView } from './useProjectsView'
import type { ProjectRow } from '@/lib/data/portal'
import type { ProjectsView } from '@/lib/portal/prefs'
import { ProjectCards } from './ProjectCards'
import { ProjectRowsTable } from './ProjectRowsTable'
import { projectsScreenAdapter, useScreenOps } from '@/lib/screen-ops'

export function ProjectList({ rows, view }: { rows: ProjectRow[]; view?: ProjectsView }) {
  const router = useRouter()
  const chosen = useProjectsView(view)
  const projectsAdapter = useMemo(
    () => projectsScreenAdapter({
      rows: rows.map(r => ({
        id: r.id,
        name: r.name,
        status: r.status,
        progressPct: r.progress && r.progress.total > 0 ? Math.round((r.progress.done / r.progress.total) * 100) : null,
        overdueOpen: r.overdueOpen ?? null,
        startDate: r.startDate,
        endDate: r.endDate,
        isFavorite: r.isFavorite,
      })),
      openProject: id => router.push(`/p/${id}/dashboard`),
    }),
    [rows, router],
  )
  useScreenOps(projectsAdapter)
  // 고른 보기가 없으면 둘 다 그리고 CSS 가 폭에 맞는 쪽만 보인다(768px 아래 카드, 위 행 — useProjectsView 의 경계와 같다).
  // 폭 판정(matchMedia)은 서버가 모르므로 휴대폰의 첫 화면이 720px 표였다가 하이드레이션 뒤 카드로 바뀌며 화면이 튀었다(2026-12-17 반응형 점검)
  if (!view) return <>
    <div className="md:hidden"><ProjectCards rows={rows} /></div>
    <div className="hidden md:block"><ProjectRowsTable rows={rows} /></div>
  </>
  return chosen === 'cards' ? <ProjectCards rows={rows} /> : <ProjectRowsTable rows={rows} />
}
