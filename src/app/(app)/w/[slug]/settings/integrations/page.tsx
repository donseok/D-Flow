import { redirect } from 'next/navigation'
import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'
import { workspacePageAccess } from '@/lib/settings/workspacePageAccess'
import { wsHref } from '@/lib/workspace/paths'
import { createAdminClient } from '@/lib/supabase/admin'
import { PageFrame } from '@/components/app/PageFrame'
import { PageHeader } from '@/components/app/PageHeader'
import { IntegrationCredentialsManager } from '@/components/settings/IntegrationCredentialsManager'
import { t } from '@/lib/i18n/dict'

export const dynamic = 'force-dynamic'
/** 탭 제목 — 사전에서 꺼낸다('연동 자격증명') */
export async function generateMetadata() { return { title: t('pages.integrations.title') } }

export default async function WorkspaceIntegrationsPage({
  params,
}: {
  params: Promise<{ slug: string }>
}) {
  const { slug } = await params
  const access = await workspacePageAccess(slug)
  if (!access.isAdmin) redirect(wsHref(access.slug))

  const admin = createAdminClient()
  const [{ data: projectsData }, { data: teamsData }] = await Promise.all([
    admin.from('projects').select('id, name').eq('workspace_id', access.id).order('name'),
    admin.from('teams').select('id, code, name').eq('workspace_id', access.id).order('name'),
  ])

  const projects = (projectsData ?? []).map((p: { id: string; name: string }) => ({
    id: p.id,
    name: p.name,
  }))
  const teams = (teamsData ?? []).map((t: { id: string; code: string; name: string }) => ({
    id: t.id,
    code: t.code,
    name: t.name,
  }))

  return (
    <PageFrame
      header={
        <PageHeader
          title={t('pages.integrations.title')}
          meta={
            <span className="inline-flex flex-wrap items-center gap-2">
              {/* min-h-6 — 설정으로 돌아가는 유일한 길이라 손가락에 맞는 높이(24px)를 준다(2026-12-17 반응형 점검) */}
              <Link
                href={wsHref(access.slug, 'settings')}
                className="inline-flex min-h-6 items-center gap-1 hover:text-fg transition-colors"
              >
                <ChevronLeft className="size-3.5" />
                {t('pages.integrations.back')}
              </Link>
              <span aria-hidden>·</span>
              <span>{access.name}</span>
            </span>
          }
        />
      }
    >
      <div className="pb-6">
        <IntegrationCredentialsManager
          workspaceId={access.id}
          projects={projects}
          teams={teams}
        />
      </div>
    </PageFrame>
  )
}
