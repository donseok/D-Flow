import { getActorViewState } from '@/lib/authz'
import { manualViewer } from '@/lib/authz/manualAccess'
import { visibleChapters } from '@/lib/manual/chapters'
import { normalizeQuery, searchManual } from '@/lib/manual/search'
import { helpFindText, helpReadText, screenHintsFor } from '@/lib/manual/helpServer'
import { listChatModels } from '@/lib/ai/llm-override'
import { aiAvailable } from '@/lib/modules/aiAvailable'
import { moduleSetFor } from '@/lib/modules/gate'
import { NextRequest, NextResponse } from 'next/server'
import { getSession } from '@/lib/auth'
import { legacyChatProjectGate } from '@/lib/ai/legacyChatGate'
import { requireScopedSessionModule } from '@/lib/modules/scopedSession'
import { buildBotContext } from '@/lib/ai/knowledge'
import { serverTranslator } from '@/lib/i18n/server'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const t = await serverTranslator()
  if (!(await getSession())) return NextResponse.json({ error: t('err.authenticationRequired') }, { status: 401 })

  const raw = req.nextUrl.searchParams.get('projectId')
  const projectId = raw && raw !== 'null' && raw !== 'undefined' ? raw : null
  // 볼 수 없는 프로젝트면 컨텍스트(service_role 팀 캐시로 만든 분석)를 만들지 않는다.
  const gate = await legacyChatProjectGate(projectId)
  if (gate) return gate
  // 옛 챗도 chatbot 관문(스펙 §4.2 챗 위젯 행) — 프로젝트 없는 전체 질문은 ?workspaceId=(셸 범위, 소속 확인 — D26). 둘 다 없으면 400
  const mod = await requireScopedSessionModule({ projectId, workspaceId: req.nextUrl.searchParams.get('workspaceId') }, 'chatbot')
  if (!mod.ok) return NextResponse.json({ error: mod.error }, { status: mod.status })
  // 위젯 탐침(P12) — 관문만 지나고 문맥(service_role 분석)을 만들지 않는다
  if (req.nextUrl.searchParams.get('probe') === '1') return NextResponse.json({ ok: true })

  try {
    const help = req.nextUrl.searchParams.get('help')
    const helpKind = req.nextUrl.searchParams.get('helpKind')
    if (help !== null && helpKind !== null) {
      // AI 도우미 help find / help read(스펙 2026-12-18 §5.4) — 등급은 manualViewer 하나(열화면 멤버로 좁힌다)
      if (helpKind !== 'find' && helpKind !== 'read') return NextResponse.json({ error: t('err.invalidRequest') }, { status: 400 })
      const viewer = manualViewer(await getActorViewState())
      const text = helpKind === 'find' ? helpFindText(viewer.audience, help) : helpReadText(viewer.audience, help)
      return NextResponse.json({ text }, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (help !== null) {
      const viewer = manualViewer(await getActorViewState())
      const hits = searchManual(visibleChapters(viewer.audience), normalizeQuery(help), 3)
      return NextResponse.json({ hits }, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    const aiScope = projectId
      ? (mod.workspaceId ? { workspaceId: mod.workspaceId, projectId } : { projectId })
      : (mod.workspaceId ? { workspaceId: mod.workspaceId } : null)
    const [ctx, models, canUseAi, wsModules, viewState] = await Promise.all([
      buildBotContext(projectId, mod.workspaceId),
      listChatModels(),
      aiScope ? aiAvailable(aiScope, { module: 'chatbot' }) : Promise.resolve(false),
      // 못 읽으면 닫는다(회의록 꺼짐·비core 모듈 화면 힌트 없음) — 숨기지 않고 로그로 남긴다
      mod.workspaceId
        ? moduleSetFor({ workspaceId: mod.workspaceId }).catch((e) => {
          console.error('[assistant] /api/chat/context 워크스페이스 모듈 목록을 읽지 못해 core 모듈만으로 닫습니다:', e)
          return new Set<string>()
        })
        : Promise.resolve(new Set<string>()),
      getActorViewState(),
    ])
    // 화면 힌트(스펙 2026-12-18 §5.3) — 볼 수 있는 장의 화면만, 본문 없음. 프로젝트 밖이면 워크스페이스가 허용한 모듈의 p.* 만
    const hints = screenHintsFor(manualViewer(viewState).audience, { projectId, wsModules })
    return NextResponse.json({
      ...ctx,
      models,
      hints,
      minutesEnabled: wsModules.has('minutes'),
      // 대화 유지 열쇠의 사용자 id(스펙 2026-12-20 §7.1) — 못 읽으면 null 이고 브라우저는 저장·복원하지 않는다
      viewerId: viewState.actor?.userId ?? null,
      agent: {
        enabled: canUseAi,
        thinkingSelectable: true,
        imageInput: true,
        feedbackRate: 0.2,
      },
    })
  } catch (e) {
    console.error('[assistant] /api/chat/context 오류:', e)
    return NextResponse.json({ error: t('srv.api.chatContext.couldNotLoadContext') }, { status: 500 })
  }
}
