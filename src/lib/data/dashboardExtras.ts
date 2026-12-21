import 'server-only'
import { cache } from 'react'
import { createServerClient } from '@/lib/supabase/server'
import { fetchAllByKeyset } from '@/lib/data/paging'
import { getWeeklySheet } from '@/lib/data/weeklySheet'
import type { WeeklySheetRow } from '@/lib/domain/weeklySheet'

/**
 * 프로젝트 내 산출물 첨부가 1건 이상 존재하는 WBS 항목 id 목록.
 * RLS 세션 클라이언트로 읽으며, 조회 실패 시 대시보드 전체를 깨지 않고 ok: false 로 돌려준다.
 */
export const getProjectDeliverableItemIds = cache(async (
  projectId: string,
): Promise<{ ok: true; itemIds: string[] } | { ok: false; error: string }> => {
  try {
    const sb = await createServerClient()
    const rows = await fetchAllByKeyset<Record<string, unknown>>(
      '[dashboardExtras] deliverable_attachments',
      (r) => String(r.id),
      (after, limit) => {
        const q = sb
          .from('deliverable_attachments')
          .select('id, wbs_item_id, wbs_items!inner(project_id)', { count: 'exact' })
          .eq('wbs_items.project_id', projectId)
        return (after ? q.gt('id', String(after.id)) : q).order('id').limit(limit)
      },
    )
    const ids = [...new Set(rows.map(r => String(r.wbs_item_id)).filter(Boolean))]
    return { ok: true, itemIds: ids }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    console.error('[dashboardExtras] 산출물 첨부 현황 조회 실패:', msg)
    return { ok: false, error: msg }
  }
})

/**
 * 대시보드 주간업무 현황 위젯용 금주 시트 조회 — 기존 getWeeklySheet(WEEKLY_ROW_FILES) 재사용.
 * 조회 실패는 ok: false 로 돌려주어 '아직 작성 전'과 구분한다.
 */
export const getDashboardWeeklyRows = cache(async (
  projectId: string,
  weekStartIso: string,
): Promise<{ ok: true; rows: WeeklySheetRow[] | null } | { ok: false; error: string }> => {
  try {
    const sheet = await getWeeklySheet(projectId, weekStartIso)
    return { ok: true, rows: sheet ? sheet.rows : null }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    console.error('[dashboardExtras] 주간업무 현황 조회 실패:', msg)
    return { ok: false, error: msg }
  }
})
