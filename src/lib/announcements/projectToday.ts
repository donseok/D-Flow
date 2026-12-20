// 공지의 '오늘' = 그 프로젝트 시간대의 오늘(SP5 계획 D-22d) — 공지 액션(회의 → 공지)과 셸 공지 요약이 같이 쓴다.
import 'server-only'
import { todayIn } from '@/lib/domain/calendar'
import { projectTimezone } from '@/lib/calendar/load'
import { getProjectConfig } from '@/lib/settings/projectConfig'
import { configText, CONFIG_MESSAGES, ConfigKeyError, ConfigUnavailableError } from '@/lib/settings/errors'
import { serverTranslator } from '@/lib/i18n/server'

/** 그 프로젝트 tz 의 오늘(SP5 계획 D-22d) — 설정 조회 실패·달력 손상은 고정 문구 + 로그(원문은 응답에 싣지 않는다) */
export async function projectToday(projectId: string): Promise<{ ok: true; today: string } | { ok: false; error: string }> {
  const t = await serverTranslator()
  try {
    return { ok: true, today: todayIn(projectTimezone(await getProjectConfig(projectId)), new Date()) }
  } catch (e) {
    if (e instanceof ConfigUnavailableError) {
      console.error('[announcements] 프로젝트 설정 조회 실패:', { projectId, cause: e.message })
      return { ok: false, error: configText(t, CONFIG_MESSAGES.CONFIG_UNAVAILABLE) }
    }
    if (e instanceof ConfigKeyError) {
      console.error('[announcements] 프로젝트 달력 손상:', { projectId, key: e.key })
      return { ok: false, error: `${configText(t, CONFIG_MESSAGES[e.code])} (${e.key})` }
    }
    throw e
  }
}
