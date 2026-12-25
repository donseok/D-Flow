import { isWorkspaceAdmin, type Actor } from '@/lib/domain/authz'

/**
 * 워크스페이스 포트폴리오(아침 현황판) 열람 권한 — 판정을 여기 한 곳에만 둔다(canViewUsage 관례).
 *
 * 그 워크스페이스의 관리자(플랫폼 관리자 포함). 총괄 PM·PMO 가 매일 아침 보는 화면인데 그 자리는 대개 워크스페이스 관리자다.
 * 2026-08-18 에는 플랫폼 관리자 전용이었다 — 그때는 워크스페이스 관리자가 비공개 프로젝트를 읽지 못했다. 2026-12-23(0071)부터 워크스페이스
 * 관리자는 그 워크스페이스의 모든 프로젝트를 읽으므로 이 화면이 더 보여 주는 것은 없다(설계 2026-12-25 §7).
 * 프로젝트 관리자에게는 열지 않는다 — 다른 프로젝트까지 한 화면에 모은다.
 */
export function canViewPortfolio(actor: Actor | null, workspaceId: string | null): boolean {
  return isWorkspaceAdmin(actor, workspaceId)
}
