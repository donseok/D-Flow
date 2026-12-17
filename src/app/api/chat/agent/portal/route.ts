import { NextRequest, NextResponse } from 'next/server'
import { getSession } from '@/lib/auth'
import { requireScopedSessionModule } from '@/lib/modules/scopedSession'
import { executePortalQuery, PORTAL_ACTIONS, type PortalAction } from '@/lib/ai/agent/portal-query'
import { serverTranslator } from '@/lib/i18n/server'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const ACTION_SET: ReadonlySet<string> = new Set(PORTAL_ACTIONS)

/** AI 도우미 포털 전 도메인 읽기 전용 조회 API(세션 RLS + 도메인별 모듈 관문 적용). */
export async function POST(req: NextRequest) {
  const t = await serverTranslator()
  const user = await getSession()
  if (!user) return NextResponse.json({ error: t('err.authenticationRequired') }, { status: 401 })

  let body: Record<string, unknown>
  try {
    const parsed = (await req.json()) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return NextResponse.json({ error: t('srv.api.chatAgent.invalidRequest') }, { status: 400 })
    }
    body = parsed as Record<string, unknown>
  } catch {
    return NextResponse.json({ error: t('srv.api.chatAgent.invalidRequest') }, { status: 400 })
  }

  const projectId = typeof body.projectId === 'string' && body.projectId ? body.projectId : null
  const mod = await requireScopedSessionModule({ projectId, workspaceId: body.workspaceId }, 'chatbot')
  if (!mod.ok) return NextResponse.json({ error: mod.error }, { status: mod.status })

  const action = typeof body.action === 'string' ? body.action.trim() : ''
  if (!ACTION_SET.has(action)) {
    return NextResponse.json({ error: t('srv.api.chatAgent.portalUnknownAction') }, { status: 400 })
  }

  const rawParams = body.params
  const params = rawParams && typeof rawParams === 'object' && !Array.isArray(rawParams)
    ? (rawParams as Record<string, unknown>)
    : {}

  try {
    const result = await executePortalQuery({
      userId: user.id,
      workspaceId: mod.workspaceId,
      projectId,
      action: action as PortalAction,
      params,
    })
    return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    console.error('[assistant] /api/chat/agent/portal 오류:', action, e instanceof Error ? e.message : e)
    return NextResponse.json({ error: t('srv.api.chatAgent.portalQueryFailed') }, { status: 500 })
  }
}
