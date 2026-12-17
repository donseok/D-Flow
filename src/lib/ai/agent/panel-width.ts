import { RAIL_MIN_MAIN, RAIL_WIDTH } from '@/components/app/RightRail'

export const AI_RAIL_MIN = 320
export const AI_RAIL_MAX = 640
export const AI_RAIL_DEFAULT = RAIL_WIDTH
export const AI_RAIL_STORAGE_KEY = 'dflow.aiRailWidth'
export const AI_THINKING_STORAGE_KEY = 'dflow.aiThinking'
export const AI_AUTORUN_STORAGE_KEY = 'dflow.aiAutoRun'

export function clampAiRailWidth(width: unknown, viewport?: number, sidebarWidth = 0): number {
  const raw = typeof width === 'number' && Number.isFinite(width) ? width : AI_RAIL_DEFAULT
  let max = AI_RAIL_MAX
  if (typeof viewport === 'number' && viewport > 1280) {
    const allowed = viewport - sidebarWidth - 48 - RAIL_MIN_MAIN
    if (allowed >= AI_RAIL_MIN) max = Math.min(AI_RAIL_MAX, allowed)
  }
  return Math.round(Math.min(max, Math.max(AI_RAIL_MIN, raw)))
}

export function readStoredBool(key: string): boolean {
  try { return localStorage.getItem(key) === '1' } catch { return false }
}

export function writeStoredBool(key: string, value: boolean): void {
  try { localStorage.setItem(key, value ? '1' : '0') } catch { /* 저장소 미지원 */ }
}

export function readStoredWidth(): number {
  try {
    const raw = Number(localStorage.getItem(AI_RAIL_STORAGE_KEY))
    return Number.isFinite(raw) && raw > 0 ? clampAiRailWidth(raw) : AI_RAIL_DEFAULT
  } catch {
    return AI_RAIL_DEFAULT
  }
}

export function writeStoredWidth(width: number): void {
  try { localStorage.setItem(AI_RAIL_STORAGE_KEY, String(Math.round(width))) } catch { /* 저장소 미지원 */ }
}
