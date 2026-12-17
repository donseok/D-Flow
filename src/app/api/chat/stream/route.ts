import { withChatModel } from '@/lib/ai/chat-model'
import { ChatImageValidationError, parseDataUrlImages, type ChatImage } from '@/lib/ai/chat/images'
import { NextRequest, NextResponse } from 'next/server'
import { getSession } from '@/lib/auth'
import { legacyChatProjectGate } from '@/lib/ai/legacyChatGate'
import { requireScopedSessionModule } from '@/lib/modules/scopedSession'
import { streamAnswer, sanitizeHistory } from '@/lib/ai/answer'
import { serverTranslator } from '@/lib/i18n/server'

export const dynamic = 'force-dynamic'

/** 답변 토큰 스트리밍(text/plain). 본문은 /api/chat 과 동일 스키마. */
export async function POST(req: NextRequest) {
  const t = await serverTranslator()
  if (!(await getSession())) return NextResponse.json({ error: t('err.authenticationRequired') }, { status: 401 })

  let body: { projectId?: unknown; workspaceId?: unknown; message?: unknown; history?: unknown; images?: unknown }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: t('err.invalidRequest') }, { status: 400 })
  }

  const message = typeof body.message === 'string' ? body.message.trim() : ''
  if (!message) return NextResponse.json({ error: t('err.enterQuestion') }, { status: 400 })
  if (message.length > 2000) return NextResponse.json({ error: t('err.questionTooLong') }, { status: 400 })

  const projectId = typeof body.projectId === 'string' && body.projectId ? body.projectId : null
  const history = sanitizeHistory(body.history)
  // 볼 수 없는 프로젝트면 파이프라인(service_role 팀 캐시·자가 치유 색인)에 들이지 않는다.
  const gate = await legacyChatProjectGate(projectId)
  if (gate) return gate
  // 옛 챗도 chatbot 관문(스펙 §4.2 챗 위젯 행) — 프로젝트 없는 전체 질문은 요청의 워크스페이스(셸 범위, 소속 확인 — D26). 둘 다 없으면 400
  const mod = await requireScopedSessionModule({ projectId, workspaceId: body.workspaceId }, 'chatbot')
  if (!mod.ok) return NextResponse.json({ error: mod.error }, { status: mod.status })

  let images: ChatImage[] = []
  try {
    images = parseDataUrlImages(body.images)
  } catch (e) {
    if (e instanceof ChatImageValidationError) {
      const key = e.code === 'too_many' ? 'srv.api.chatImage.tooMany' : e.code === 'too_large' ? 'srv.api.chatImage.tooLarge' : 'srv.api.chatImage.invalid'
      return NextResponse.json({ error: t(key) }, { status: 400 })
    }
    return NextResponse.json({ error: t('srv.api.chatImage.invalid') }, { status: 400 })
  }

  return withChatModel(req, t, async () => {
    try {
      const stream = await streamAnswer({ projectId, workspaceId: mod.workspaceId, message, history, ...(images.length ? { images } : {}) })   // 답의 원천·AI 판정도 그 범위(CC2·CC3)
      return new Response(stream, {
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store, no-transform',
          'X-Accel-Buffering': 'no',
        },
      })
    } catch (e) {
      console.error('[assistant] /api/chat/stream 오류:', e)
      return NextResponse.json({ error: t('err.errorOccurredWhileGeneratingAnswer') }, { status: 500 })
    }
  })
}
