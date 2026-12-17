import { NextRequest, NextResponse } from 'next/server'
import { getSession } from '@/lib/auth'
import { requireScopedSessionModule } from '@/lib/modules/scopedSession'
import { createServerClient } from '@/lib/supabase/server'
import { serverTranslator } from '@/lib/i18n/server'
import { QUESTION_MAX } from '@/lib/ai/agent/types'

export const dynamic = 'force-dynamic'

const TURN_ID_RE = /^[A-Za-z0-9_-]{1,64}$/
const PAGE_PATH_RE = /^\/[^\s\u0000-\u001F]{0,200}$/
const SOURCES = new Set(['ASKED', 'USER'])
const MODES = new Set(['work', 'doc', 'archive'])
const COMMENT_MAX = 500
const CONV_MAX = 1024 * 1024
const KEEP_CONV_MAX_SCORE = 3

/** AI 도우미 답변 만족도 저장(본인 행 RLS). 1~3 점일 때만 코멘트·대화 전체를 함께 저장한다. */
export async function POST(req: NextRequest) {
  const t = await serverTranslator()
  const user = await getSession()
  if (!user) return NextResponse.json({ error: t('err.authenticationRequired') }, { status: 401 })

  let body: Record<string, unknown>
  try {
    const parsed = await req.json() as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return NextResponse.json({ error: t('err.invalidRequest') }, { status: 400 })
    }
    body = parsed as Record<string, unknown>
  } catch {
    return NextResponse.json({ error: t('err.invalidRequest') }, { status: 400 })
  }

  const projectId = typeof body.projectId === 'string' && body.projectId ? body.projectId : null
  const mod = await requireScopedSessionModule({ projectId, workspaceId: body.workspaceId }, 'chatbot')
  if (!mod.ok) return NextResponse.json({ error: mod.error }, { status: mod.status })

  const turnId = typeof body.turnId === 'string' ? body.turnId : ''
  if (!TURN_ID_RE.test(turnId)) {
    return NextResponse.json({ error: t('srv.api.chatFeedback.invalidTurnId') }, { status: 400 })
  }
  const score = typeof body.score === 'number' && Number.isInteger(body.score) ? body.score : null
  if (score === null || score < 1 || score > 5) {
    return NextResponse.json({ error: t('srv.api.chatFeedback.invalidScore') }, { status: 400 })
  }
  const source = typeof body.source === 'string' ? body.source : ''
  if (!SOURCES.has(source)) {
    return NextResponse.json({ error: t('srv.api.chatFeedback.invalidSource') }, { status: 400 })
  }
  const mode = typeof body.mode === 'string' && MODES.has(body.mode) ? body.mode : 'work'
  const pagePath = typeof body.pagePath === 'string' && PAGE_PATH_RE.test(body.pagePath) ? body.pagePath : null
  const modelLabel = typeof body.modelLabel === 'string' ? body.modelLabel.trim().slice(0, 120) || null : null
  const question = typeof body.question === 'string' ? body.question.trim().slice(0, QUESTION_MAX) || null : null

  const keep = score <= KEEP_CONV_MAX_SCORE
  let commentTxt: string | null = null
  let convJson: Record<string, unknown> | null = null

  if (keep) {
    if (typeof body.commentTxt === 'string') {
      const trimmed = body.commentTxt.trim()
      if (trimmed.length > COMMENT_MAX) {
        return NextResponse.json({ error: t('srv.api.chatFeedback.commentTooLong') }, { status: 400 })
      }
      commentTxt = trimmed || null
    }
    if (typeof body.convJson === 'string' && body.convJson.trim()) {
      if (body.convJson.length > CONV_MAX) {
        return NextResponse.json({ error: t('srv.api.chatFeedback.convTooLarge') }, { status: 400 })
      }
      try {
        const parsedConv = JSON.parse(body.convJson) as unknown
        if (!parsedConv || typeof parsedConv !== 'object' || Array.isArray(parsedConv)) {
          return NextResponse.json({ error: t('err.invalidRequest') }, { status: 400 })
        }
        convJson = parsedConv as Record<string, unknown>
      } catch {
        return NextResponse.json({ error: t('err.invalidRequest') }, { status: 400 })
      }
    }
  }

  try {
    const sb = await createServerClient()
    const { error } = await sb.from('ai_chat_feedback').insert({
      user_id: user.id,
      workspace_id: mod.workspaceId,
      project_id: projectId,
      turn_id: turnId,
      score,
      source,
      mode,
      page_path: pagePath,
      model_label: modelLabel,
      question,
      comment_txt: commentTxt,
      conv_json: convJson,
    })
    if (error) {
      console.error('[assistant] /api/chat/feedback 저장 실패:', error.message)
      return NextResponse.json({ error: t('srv.api.chatFeedback.saveFailed') }, { status: 500 })
    }
    return NextResponse.json({ saved: true, conversationSaved: convJson !== null })
  } catch (e) {
    console.error('[assistant] /api/chat/feedback 오류:', e instanceof Error ? e.message : e)
    return NextResponse.json({ error: t('srv.api.chatFeedback.saveFailed') }, { status: 500 })
  }
}
