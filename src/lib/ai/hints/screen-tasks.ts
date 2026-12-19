/* ── 「이 화면 할 일」 목록(순수, 브라우저) — 스펙 2026-12-20 §5. AI 를 부르지 않고 지금 화면 힌트의 tasks(해낼 수 있는 절차)로 만든다.
   각본(guides)의 task 가 제목과 같으면 [따라하기]를 붙인다. 힌트는 /api/chat/context 가 독자 등급으로 걸러 내려준 것이다. ── */
import type { ScreenGuide, ScreenHint } from '@/lib/manual/hints'
import type { NavItemId } from '@/lib/nav/ids'

export interface ScreenTaskItem {
  title: string
  /** `${slug}#${sectionId}` — 매뉴얼 절 */
  ref: string
  /** 따라하기 각본 — 힌트의 객체 그대로(따라하기가 참조로 단계를 본다). 없으면 [대신 해 줘]만 */
  guide: ScreenGuide | null
}

/** 지금 화면(screenId)의 할 일 — tasks 순서 그대로. 힌트가 없거나 projectOnly(아직 열 수 없는 화면)면 [] */
export function screenTasksFor(hints: readonly ScreenHint[], screenId: NavItemId | null): ScreenTaskItem[] {
  if (!screenId) return []
  const hint = hints.find((h) => h.id === screenId)
  if (!hint || hint.projectOnly) return []
  return hint.tasks.map((x) => ({
    title: x.title,
    ref: x.ref,
    guide: hint.guides.find((g) => g.task === x.title) ?? null,
  }))
}
