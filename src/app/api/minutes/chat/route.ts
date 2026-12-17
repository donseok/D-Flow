import { withChatModel } from '@/lib/ai/chat-model'
import { ChatImageValidationError, parseDataUrlImages, type ChatImage } from '@/lib/ai/chat/images'
import { listChatModels } from '@/lib/ai/llm-override'
import { getWorkspaceConfig } from '@/lib/settings/workspaceConfig'
import { valueOf } from '@/lib/settings/registry'
import { NextRequest, NextResponse } from 'next/server'
import { getSession } from '@/lib/auth'
import { getActor, resolveScope } from '@/lib/authz'
import { denyStatus, guardCodeOf } from '@/lib/authz/errors'
import { requireModule } from '@/lib/modules/gate'
import { requireScopedSessionModule } from '@/lib/modules/scopedSession'
import { getHiddenProjectIds } from '@/lib/authz/visibility'
import { sanitizeHistory } from '@/lib/ai/answer'
import { streamDocAnswer, streamArchiveAnswer } from '@/lib/ai/minutes-answer'
import { teamViewOf } from '@/lib/domain/authz'
import { folderSubtreeIds } from '@/lib/domain/minutes'
import type { TeamCode } from '@/lib/domain/types'
import { ancestorIdsOf, loadFolderSnapshot, seedRootIdOf } from '@/lib/minutes/folders'
import { createServerClient } from '@/lib/supabase/server'
import { teamCodesVisibleTo } from '@/lib/teams/source'
import { serverTranslator } from '@/lib/i18n/server'

export const dynamic = 'force-dynamic'

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/** 회의록 Q&A 스트리밍(text/plain). mode=doc(문서 전문) | archive(RAG+키워드). */
export async function POST(req: NextRequest) {
  const t = await serverTranslator()
  if (!(await getSession())) return NextResponse.json({ error: t('err.authenticationRequired') }, { status: 401 })

  let body: {
    mode?: unknown; minuteId?: unknown; message?: unknown; history?: unknown; workspaceId?: unknown; images?: unknown
    filters?: { team?: unknown; from?: unknown; to?: unknown; folderId?: unknown }
  }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: t('err.invalidRequest') }, { status: 400 })
  }

  if (body.mode === 'models') {
    const gate = await requireScopedSessionModule({ projectId: null, workspaceId: body.workspaceId }, 'minutes')
    if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status })
    if (!gate.workspaceId) return NextResponse.json({ error: t('err.couldNotVerifyWorkspace') }, { status: 400 })
    const ws = await getWorkspaceConfig(gate.workspaceId)
    return NextResponse.json({ models: valueOf(ws, 'ai.enabled') === false ? [] : await listChatModels() })
  }

  const message = typeof body.message === 'string' ? body.message.trim() : ''
  if (!message) return NextResponse.json({ error: t('err.enterQuestion') }, { status: 400 })
  if (message.length > 2000) return NextResponse.json({ error: t('err.questionTooLong') }, { status: 400 })
  const history = sanitizeHistory(body.history)
  const headers = {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store, no-transform',
    'X-Accel-Buffering': 'no',
  }

  try {
    if (body.mode === 'doc') {
      const minuteId = typeof body.minuteId === 'string' ? body.minuteId : ''
      if (!minuteId) return NextResponse.json({ error: t('srv.api.minutesChat.minuteidRequired') }, { status: 400 })
      // 회의록 행의 워크스페이스로 minutes 관문(스펙 §4.2) — 볼 수 없는 행은 404, 조회 실패는 500(없는 회의록으로 위장하지 않는다)
      const s = await resolveScope('minutes', minuteId)
      if (!s.ok) return NextResponse.json({ error: guardCodeOf(s) === 'missing' ? t('err.minutesNotFound') : s.error }, { status: denyStatus(s) })
      // 명단 밖 비공개 프로젝트의 회의록은 없는 회의록과 같은 404 — 본문을 답의 근거로 내보내지 않는다(FA1, 보관함 Q&A 와 같은 숨김).
      // 모듈 판정 전에 본다(꺼짐 404 와 구별되지 않게). 판정 실패는 던져 아래 catch 의 500(fail-closed)
      if (s.projectId && (await getHiddenProjectIds()).has(s.projectId)) {
        return NextResponse.json({ error: t('err.minutesNotFound') }, { status: 404 })
      }
      const mod = await requireModule({ workspaceId: s.workspaceId }, 'minutes')
      if (!mod.ok) return NextResponse.json({ error: mod.error }, { status: denyStatus(mod) })
      let images: ChatImage[] = []
      try {
        images = parseDataUrlImages(body.images)
      } catch (e) {
        const key = e instanceof ChatImageValidationError && e.code === 'too_many'
          ? 'srv.api.chatImage.tooMany'
          : e instanceof ChatImageValidationError && e.code === 'too_large'
            ? 'srv.api.chatImage.tooLarge'
            : 'srv.api.chatImage.invalid'
        return NextResponse.json({ error: t(key) }, { status: 400 })
      }
      return await withChatModel(req, t, async () => {
        const stream = await streamDocAnswer({ minuteId, message, history, workspaceId: s.workspaceId, ...(images.length ? { images } : {}) })
        if (!stream) return NextResponse.json({ error: t('err.minutesNotFound') }, { status: 404 })
        return new Response(stream, { headers })
      })
    }
    if (body.mode === 'archive') {
      // 보관함 전체 Q&A — 대상 행이 없어 요청의 워크스페이스(회의록 화면 범위, 소속 확인 — D26)로 minutes 관문. 없으면 400(추측하지 않는다).
      // 검색·AI 판정도 그 워크스페이스로 — 두 워크스페이스 소속자의 답에 다른 워크스페이스 회의록이 섞이지 않는다
      const g = await requireScopedSessionModule({ projectId: null, workspaceId: body.workspaceId }, 'minutes')
      if (!g.ok) return NextResponse.json({ error: g.error }, { status: g.status })
      const workspaceId = g.workspaceId
      if (!workspaceId) return NextResponse.json({ error: t('err.couldNotVerifyWorkspace') }, { status: 400 })
      const f = body.filters ?? {}
      // 담당 필터는 호출자가 볼 수 있는 활성 팀으로 본다 — 소속 워크스페이스들의 공용 팀 + 볼 수 있는 프로젝트의 전용 팀,
      // 플랫폼 관리자는 전부(teamViewOf). 전 워크스페이스 목록이면 다른 워크스페이스의 팀 코드가 통과한다.
      // 권한 조회·팀 원천 실패는 throw → 아래 catch 의 500(필터를 버리지 않는다).
      const actor = await getActor()
      if (!actor) return NextResponse.json({ error: t('err.authenticationRequired') }, { status: 401 })
      const team = typeof f.team === 'string'
        && (await teamCodesVisibleTo(teamViewOf(actor, await getHiddenProjectIds()))).includes(f.team)
        ? (f.team as TeamCode) : null
      const from = typeof f.from === 'string' && DATE_RE.test(f.from) ? f.from : null
      const to = typeof f.to === 'string' && DATE_RE.test(f.to) ? f.to : null

      // 폴더 필터 — 선택 폴더의 하위 트리 전체로 확장해 전달한다(설계 2026-08-04).
      // 검증 실패를 조용히 무시하면 필터가 소리 없이 팀 전체로 넓어지므로 fail-closed(400/500).
      const folderIdRaw = typeof f.folderId === 'string' && f.folderId.trim() ? f.folderId : null
      let folderIds: string[] | null = null
      if (folderIdRaw) {
        if (!team) {
          return NextResponse.json({ error: t('srv.api.minutesChat.folderFilterMustSentTogether') }, { status: 400 })
        }
        const sb = await createServerClient()
        const snap = await loadFolderSnapshot(sb)
        if (!snap) {
          return NextResponse.json({ error: t('srv.api.minutesChat.couldNotVerifyFolder') }, { status: 500 })
        }
        // 담당 루트는 그 폴더 범위(프로젝트, 미지정이면 워크스페이스)의 팀 시드 루트다 — 시드 루트 키가 범위를 품으므로
        // 팀 코드만으로는 찾을 수 없다.
        // 그 워크스페이스의 폴더만 — 다른 워크스페이스 폴더는 담당 범위 밖과 같은 400(검색이 그 워크스페이스로 걸려 조용히 0건이 되지 않게)
        // 명단 밖 비공개 프로젝트의 폴더도 같은 400 — 폴더 id 를 알아도 그 폴더만 골라 묻지 못한다(FA1, CC1). 숨김 판정 실패는 던져 아래 500
        const folder = snap.byId.get(folderIdRaw)
        const hidden = await getHiddenProjectIds()
        const inScope = !!folder && folder.workspaceId === workspaceId && (folder.projectId === null || !hidden.has(folder.projectId))
        const rootId = folder && inScope ? seedRootIdOf(snap, folder, team) : null
        if (!folder || !rootId || !ancestorIdsOf(snap, folderIdRaw).has(rootId)) {
          return NextResponse.json({ error: t('srv.api.minutesChat.selectedFolderNotOwnerScope') }, { status: 400 })
        }
        folderIds = folderSubtreeIds([...snap.byId.values()], folderIdRaw)
      }
      let images: ChatImage[] = []
      try {
        images = parseDataUrlImages(body.images)
      } catch (e) {
        const key = e instanceof ChatImageValidationError && e.code === 'too_many'
          ? 'srv.api.chatImage.tooMany'
          : e instanceof ChatImageValidationError && e.code === 'too_large'
            ? 'srv.api.chatImage.tooLarge'
            : 'srv.api.chatImage.invalid'
        return NextResponse.json({ error: t(key) }, { status: 400 })
      }
      return await withChatModel(req, t, async () => {
        const stream = await streamArchiveAnswer({ workspaceId, message, history, filters: { team, from, to, folderIds }, ...(images.length ? { images } : {}) })
        return new Response(stream, { headers })
      })
    }
    return NextResponse.json({ error: t('srv.api.minutesChat.modeMustDocArchive') }, { status: 400 })
  } catch (e) {
    console.error('[minutes] /api/minutes/chat 오류:', e)
    return NextResponse.json({ error: t('err.errorOccurredWhileGeneratingAnswer') }, { status: 500 })
  }
}
