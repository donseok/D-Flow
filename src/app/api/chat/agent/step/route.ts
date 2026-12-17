import { NextRequest, NextResponse } from 'next/server'
import { getSession } from '@/lib/auth'
import { requireScopedSessionModule } from '@/lib/modules/scopedSession'
import { aiAvailable } from '@/lib/modules/aiAvailable'
import { withChatModel } from '@/lib/ai/chat-model'
import { AgentStepError, executeAgentStep, type AgentErrorCode } from '@/lib/ai/agent/llm-step'
import { BODY_WITH_IMAGES_MAX_BYTES } from '@/lib/ai/agent/types'
import { serverTranslator } from '@/lib/i18n/server'
import type { ServerDictKey } from '@/lib/i18n/serverDict'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const ERROR_KEYS: Readonly<Record<AgentErrorCode, ServerDictKey>> = {
  no_llm: 'srv.api.chatAgent.noLlm',
  invalid_request: 'srv.api.chatAgent.invalidRequest',
  body_too_large: 'srv.api.chatAgent.bodyTooLarge',
  empty_messages: 'srv.api.chatAgent.emptyMessages',
  step_limit: 'srv.api.chatAgent.stepLimit',
  daily_limit: 'srv.api.chatAgent.dailyLimit',
  tool_result_too_long: 'srv.api.chatAgent.toolResultTooLong',
  image_too_many: 'srv.api.chatImage.tooMany',
  image_too_large: 'srv.api.chatImage.tooLarge',
  image_invalid: 'srv.api.chatImage.invalid',
  unreachable: 'srv.api.chatAgent.unreachable',
  timeout: 'srv.api.chatAgent.timeout',
  empty_reply: 'srv.api.chatAgent.emptyReply',
}

/** AI 도우미 에이전트 단일 스텝 호출(상태 비저장). 도구 실행과 반복은 브라우저가 수행한다. */
export async function POST(req: NextRequest) {
  const t = await serverTranslator()
  const user = await getSession()
  if (!user) return NextResponse.json({ error: t('err.authenticationRequired') }, { status: 401 })

  const contentLength = Number(req.headers.get('content-length') ?? 0)
  if (contentLength > BODY_WITH_IMAGES_MAX_BYTES + 65_536) {
    return NextResponse.json({ error: t('srv.api.chatAgent.bodyTooLarge') }, { status: 413 })
  }

  let body: Record<string, unknown>
  try {
    const parsed = await req.json() as unknown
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

  return withChatModel(req, t, async () => {
    const aiScope = projectId
      ? (mod.workspaceId ? { workspaceId: mod.workspaceId, projectId } : { projectId })
      : (mod.workspaceId ? { workspaceId: mod.workspaceId } : null)
    if (!aiScope || !(await aiAvailable(aiScope, { module: 'chatbot' }))) {
      return NextResponse.json({ error: t('srv.api.chatAgent.noLlm'), code: 'no_llm' }, { status: 503 })
    }
    try {
      const reply = await executeAgentStep(user.id, body)
      return NextResponse.json(reply, { headers: { 'Cache-Control': 'no-store' } })
    } catch (e) {
      if (e instanceof AgentStepError) {
        if (e.status >= 500) {
          console.error('[assistant] /api/chat/agent/step 실패:', e.code, e.status, e.message)
        }
        const msg = e.code === 'daily_limit'
          ? t('srv.api.chatAgent.dailyLimit').replace('{limit}', '500')
          : t(ERROR_KEYS[e.code])
        return NextResponse.json({ error: msg, code: e.code }, { status: e.status })
      }
      console.error('[assistant] /api/chat/agent/step 오류:', e instanceof Error ? e.message : e)
      return NextResponse.json({ error: t('err.errorOccurredWhileGeneratingAnswer') }, { status: 500 })
    }
  })
}
