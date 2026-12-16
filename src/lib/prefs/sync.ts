import type { UiPrefs } from '@/lib/domain/types'

/** 로컬 캐시 값(서버 UiPrefs 는 부분적일 수 있음). sidebarCollapsed 의 null 은 "고른 적 없음" — 화면 폭이 정한다(1024~1279 접힘·1280 이상 펼침) */
export type LocalPrefs = {
  sidebarCollapsed: boolean | null
}

const KEYS: (keyof LocalPrefs)[] = ['sidebarCollapsed']

/**
 * 서버 값과 로컬 현재값을 비교해 UI에 적용할 것(apply)과 서버에 백필할 것(backfill)을 계산한다.
 * - 서버에 값 없음 → 로컬값 백필(로컬도 고른 적이 없으면(null) 백필하지 않는다 — "폭이 정함"을 명시 펼침(false)으로 굳히면
 *   창을 1280 아래로 줄여도 사이드바가 접히지 않았다, 2026-12-17 반응형 점검)
 * - 서버에 값 있고 로컬과 다름 → UI에 적용(서버가 이긴다)
 * - 같음 → 둘 다 스킵
 */
export function computePrefsSync(
  server: UiPrefs,
  local: LocalPrefs,
): { apply: Partial<LocalPrefs>; backfill: Partial<UiPrefs> } {
  const apply: Partial<LocalPrefs> = {}
  const backfill: Partial<UiPrefs> = {}
  for (const k of KEYS) {
    const sv = server[k]
    if (sv === undefined || sv === null) {
      if (local[k] !== null) (backfill as Record<string, unknown>)[k] = local[k]
    } else if (sv !== local[k]) {
      ;(apply as Record<string, unknown>)[k] = sv
    }
  }
  return { apply, backfill }
}
