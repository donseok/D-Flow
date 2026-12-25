import { createAdminClient } from '@/lib/supabase/admin'
import { requireCalendar } from '@/lib/calendar/load'
import { fetchAllPages } from '@/lib/data/paging'
import { recordProgressSnapshot, type SnapshotOutcome } from '@/lib/data/snapshots'
import { isWorkingDay, todayIn } from '@/lib/domain/calendar'
import { authorizeJob } from '@/lib/jobs/auth'
import { getProjectConfig } from '@/lib/settings/projectConfig'
import { archivedWorkspaceIds } from '@/lib/workspace/archived'

/**
 * 잡 `progress-snapshots`(잡 레지스트리) — 근무일마다 프로젝트의 진척 기록(wbs_progress_snapshots)을 한 줄 남긴다. core 잡이다.
 * 왜: 기록은 누가 화면을 열거나 실적을 고친 날에만 남아, 조용한 날의 다음 아침에는 현황판의 "직전 근무일 이후" 진척 변화를 견줄 기준이 낡는다
 * (설계 2026-12-25 §4). 같은 날 이미 있는 기록은 같은 계산으로 덮어쓸 뿐이라 몇 번 돌아도 같다.
 * 그 프로젝트의 휴무일에는 남기지 않는다 — 평평한 주말 점이 "SPI 연속 하락" 신호를 끊는다. 응답은 수량뿐이다.
 */
export const dynamic = 'force-dynamic'
export const maxDuration = 300

const CHUNK = 5   // 전 프로젝트를 한꺼번에 읽으면 커넥션 풀이 마른다(포트폴리오 화면의 기록과 같은 크기)

export async function GET(req: Request): Promise<Response> {
  const denied = authorizeJob(req, 'progress-snapshots')
  if (denied) return denied

  const admin = createAdminClient()
  let ids: string[]
  try {
    const [archived, projects] = await Promise.all([
      archivedWorkspaceIds(admin),
      fetchAllPages<{ id: string; workspace_id: string }>('프로젝트', (from, to) =>
        admin.from('projects').select('id, workspace_id', { count: 'exact' }).order('id').range(from, to)),
    ])
    ids = projects.filter((p) => !archived.has(p.workspace_id)).map((p) => p.id)
  } catch (e) {
    console.error('[progress-snapshots] 대상 목록 조회 실패 — 이번 실행은 아무것도 남기지 않는다:', e instanceof Error ? e.message : e)
    return Response.json({ error: 'LIST_FAILED' }, { status: 500 })
  }

  const now = new Date()
  const one = async (id: string): Promise<SnapshotOutcome | 'dayoff'> => {
    try {
      const calendar = requireCalendar(await getProjectConfig(id, { client: admin }))
      if (!isWorkingDay(todayIn(calendar.timezone, now), calendar)) return 'dayoff'
      return await recordProgressSnapshot(id, admin as never, undefined, now)
    } catch (e) {
      console.error('[progress-snapshots] 프로젝트 기록 실패:', id, e instanceof Error ? e.message : e)
      return 'failed'
    }
  }
  const results: Awaited<ReturnType<typeof one>>[] = []
  for (let i = 0; i < ids.length; i += CHUNK) results.push(...await Promise.all(ids.slice(i, i + CHUNK).map(one)))
  const n = (...of: string[]) => results.filter((r) => of.includes(r)).length
  const counts = { projects: ids.length, recorded: n('saved'), skipped: n('empty', 'dayoff'), failed: n('failed') }
  if (counts.failed > 0) return Response.json({ error: 'RECORD_FAILED', ...counts }, { status: 500 })
  return Response.json({ ok: true, ...counts })
}
