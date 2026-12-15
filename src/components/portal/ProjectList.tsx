'use client'
import { useProjectsView } from './useProjectsView'
import type { ProjectRow } from '@/lib/data/portal'
import type { ProjectsView } from '@/lib/portal/prefs'
import { ProjectCards } from './ProjectCards'
import { ProjectRowsTable } from './ProjectRowsTable'

export function ProjectList({ rows, view }: { rows: ProjectRow[]; view?: ProjectsView }) {
  return useProjectsView(view) === 'cards' ? <ProjectCards rows={rows} /> : <ProjectRowsTable rows={rows} />
}
