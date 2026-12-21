import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import {
  apiBadRequest, apiFail, apiInternalError, apiNotFound, isAgentProjectMember, patProjectAllowed,
  requireAgentProject, requireScope, resolveAgentPrincipal,
} from '@/lib/agent/externalApi'
import { isPcReport } from '@/lib/domain/agentPc'

export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  try {
    const admin = createAdminClient()
    const principal = await resolveAgentPrincipal(req, admin)
    if (principal instanceof NextResponse) return principal
    const denied = requireScope(principal, 'work:read')
    if (denied) return denied
    const body: unknown = await req.json().catch(() => null)
    if (!isPcReport(body)) return apiBadRequest('PC 점검 형식을 확인하세요.')
    const projectId = body.project_id
    if (!patProjectAllowed(principal, projectId)) return apiNotFound()
    if (!await isAgentProjectMember(admin, principal.userId, projectId, principal)) return apiNotFound()
    if (!await requireAgentProject(admin, projectId)) return apiNotFound()
    const { error } = await admin.from('agent_pc_checks').upsert(
      { ...body, credential_id: principal.runnerId }, { onConflict: 'project_id,credential_id' },
    )
    if (error?.code === '23505') return apiFail(409, 'pc_key_in_use', '이 PC 전용 키로 다시 연결하세요.')
    if (error) {
      console.error('[agent-api] PC 점검 저장 실패:', error.message)
      return apiInternalError()
    }
    return NextResponse.json({ ok: true, can_claim: !requireScope(principal, 'work:claim') })
  } catch (e) {
    console.error('[agent-api] PC 점검 처리 실패:', e instanceof Error ? e.message : e)
    return apiInternalError()
  }
}

export const GET = apiNotFound
export const PUT = apiNotFound
export const DELETE = apiNotFound
export const PATCH = apiNotFound
export const OPTIONS = apiNotFound
