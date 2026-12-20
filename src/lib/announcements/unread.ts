// 셸 공지 안읽음 요약 — /api/shell 만 부른다(세션 액션이 아니다: 비공개 프로젝트 판정은 셸 라우트가 앞에서 한다).
// 모듈 관문(requireModule)과 세션 확인은 여기서도 다시 지난다.
import 'server-only'
import { createServerClient } from '@/lib/supabase/server'
import { getSession } from '@/lib/auth'
import { requireModule } from '@/lib/modules/gate'
import type { AnnouncementCategory } from '@/lib/domain/types'
import { projectToday } from './projectToday'

/** 셸이 싣는 가장 최근 안읽음 공지 — 목록 행에서 고른 칸만(프로젝트 화면 위 '새 공지' 알림 줄이 그린다) */
export interface UnreadAnnouncementNewest {
  /** 이 공지의 프로젝트 — 셸이 범위를 바꾸는 사이 남은 옛 값을 다른 프로젝트 줄로 그리지 않게 받는 쪽이 대조한다 */
  projectId: string
  id: string
  title: string
  category: AnnouncementCategory
  isPinned: boolean
  createdAt: string
  /** 게시 시작일('YYYY-MM-DD', 프로젝트 시간대의 날짜) — 옛 행은 null 일 수 있다 */
  publishFrom: string | null
}
export interface UnreadAnnouncementSummary { count: number; newest: UnreadAnnouncementNewest | null }

/**
 * 셸용 안읽음 공지 요약(/api/shell 전용 — 'use server' 파일 밖에 둬 직접 부를 수 없다. 셸이 범위·비공개(isHiddenProject) 판정을 먼저 한다 — 프로젝트 내비 '공지' 배지·벨·화면 위 알림 줄) — 워터마크 이후 생성된 "오늘 게시중" 공지의 수와 그중 최신 1건.
 * 한 쿼리(count exact + 최신순 1행)라 예전 수 조회와 왕복이 같다.
 * 조회·달력 실패는 null(모름 + 로그 — 0 으로 위장하지 않는다, 3원칙 ①, D34·A-4 리뷰 N9). 그 밖의 예외는 셸 라우트가 null 로 바꾼다.
 * 모듈 꺼짐·세션 없음은 오류가 아니라 빈 값(0건).
 * 게시기간 필터가 없으면 만료 공지가 영구 안읽음으로 남는다(일반 사용자는 만료 공지를
 * 목록에서 볼 수 없어 워터마크가 그것을 넘지 못함). 게시중 조건은 publish_from·publish_to 두 경계(옛 티커의 상위 공지 조회와 같았다).
 */
export async function getUnreadAnnouncementSummary(projectId: string): Promise<UnreadAnnouncementSummary | null> {
  const empty: UnreadAnnouncementSummary = { count: 0, newest: null }
  const user = await getSession()
  if (!user) return empty
  const mod = await requireModule({ projectId }, 'announcements')            // 셸 배지 — 꺼지면 빈 값(§4.2 셸 행)
  if (!mod.ok) return empty
  const r = await queryUnread(projectId, user.id)
  return r.ok ? { count: r.count, newest: r.newest } : null
}

type UnreadRow = { id: string; title: string; category: AnnouncementCategory; is_pinned: boolean; created_at: string; publish_from: string | null }

/**
 * 안읽음 공지 조회 — 워터마크 이후 생성된 "오늘 게시중" 공지의 수와 그중 최신 1건.
 * 실패(워터마크·달력·공지 조회)는 { ok:false } — 원인은 여기서 로그한다(표시 = 로깅). 관문은 호출자가 먼저 지난다.
 */
async function queryUnread(
  projectId: string,
  userId: string,
): Promise<{ ok: true; count: number; newest: UnreadAnnouncementNewest | null } | { ok: false }> {
  const sb = await createServerClient()
  const { data: seen, error: seenError } = await sb
    .from('announcement_seen')
    .select('last_seen_at')
    .eq('user_id', userId)
    .eq('project_id', projectId)
    .maybeSingle()
  // 실패는 모름(A-4 리뷰 N9): '읽지 않은 공지 0'으로 위장하지 않는다. 셸은 null 을 그대로 싣고(D34 — 받는 쪽이 '모름'으로 그린다,
  // 별도 실패 표지 없음 — A-5 리뷰 O5). 원인은 로그(표시 = 로깅)
  if (seenError) {
    console.error('[announcements] 셸 — 읽음 워터마크 조회 실패:', { projectId, cause: seenError.message })
    return { ok: false }
  }

  // '오늘' = 그 프로젝트 tz 의 오늘(SP5 계획 D-22d). 달력을 못 읽으면 모름(projectToday 가 원인을 로그로 남긴다)
  const pt = await projectToday(projectId)
  if (!pt.ok) return { ok: false }
  const today = pt.today
  // 게시중만: (from is null 또는 from<=today) AND (to is null 또는 to>=today).
  // .or() 는 서로 AND 결합 — 각 경계를 별도 .or() 로 건다.
  let query = sb
    .from('announcements')
    .select('id, title, category, is_pinned, created_at, publish_from', { count: 'exact' })
    .eq('project_id', projectId)
    .or(`publish_from.is.null,publish_from.lte.${today}`)
    .or(`publish_to.is.null,publish_to.gte.${today}`)
  if (seen?.last_seen_at) query = query.gt('created_at', seen.last_seen_at as string)
  const { data, count, error } = await query.order('created_at', { ascending: false }).limit(1)
  if (error) {
    console.error('[announcements] 셸 — 안읽음 조회 실패:', { projectId, cause: error.message })
    return { ok: false }
  }
  const row = ((data ?? []) as unknown as UnreadRow[])[0]
  return {
    ok: true,
    count: count ?? 0,
    newest: row
      ? { projectId, id: row.id, title: row.title, category: row.category, isPinned: row.is_pinned, createdAt: row.created_at, publishFrom: row.publish_from ?? null }
      : null,
  }
}
