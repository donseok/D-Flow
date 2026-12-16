'use client'
import { createContext, useContext } from 'react'
import { useTeamLabel, useTeamSlot } from '@/components/app/TeamsProvider'
import { useLocale } from '@/components/providers/LocaleProvider'
import { NO_TEAM } from '@/lib/domain/minutes'

/** 회의록 화면이 아는 팀 이름(code → 라벨) — 프로젝트를 고른 회의록 화면의 담당 선택지는 그 프로젝트의 전용 팀이라 워크스페이스 범위
 *  공급자(공용 팀)에는 없다. 화면이 선택지로 이 값을 내려 주면 막대가 그 이름을 쓴다. 모르는 code 는 undefined(공급자·code 로 물러난다) */
const TeamBarLabels = createContext<((code: string) => string | undefined) | null>(null)
export const TeamBarLabelsProvider = TeamBarLabels.Provider

/**
 * 회의록 화면의 담당 팀 막대(SP5 B2 — D39 "팀 막대 패턴"). 목록·달력·탐색기·뷰어·공유 화면에 일곱 벌로 복제돼 있던 막대를 한 곳에 둔다.
 * 색은 그 범위의 팀 슬롯(category-N, 없으면 중립 — useTeamSlot), 글자는 채움 위 전경 토큰(text-category-fg). 라벨은 팀 이름이다
 * (useTeamLabel — 그 범위에 없는 팀·공급자가 없는 공유 화면은 code 그대로). 회의록 화면은 담당 선택지의 이름을
 * TeamBarLabelsProvider 로 내려 준다(고른 프로젝트의 전용 팀까지 안다). code 는 data-team-bar(선택자·색)로만 남는다.
 * 이름은 길 수 있다(40자) — 모양마다 상한 폭을 두고 줄이며 title 로 전부 보인다(호출부 title 이 있으면 그쪽이 이긴다).
 * 모양 셋: cell(목록·탐색기 줄 — 폭 상한), tag(달력 칸 — 작게), pill(뷰어 머리 — 둥글게). 공유 화면처럼 공급자가 없으면 중립 색이다.
 * 팀 없는 회의록(code 빈 값 — 0052)은 같은 자리에 중립 색 "팀 없음"으로 그린다(막대를 빼면 줄마다 제목 시작 위치가 흔들리고 달력 칸에서는
 * 그 회의록이 사라진다). 팀 행이 지워진 옛 회의록은 빈 값이 아니라 옛 code 가 온다 — 그쪽은 지금처럼 code 글자다.
 */
// 좁은 화면의 상한(2026-12-17 반응형 점검) — 고정 상한이 담긴 칸보다 커서 글자가 말줄임 없이 잘리거나 칩 밖으로 나갔다.
// tag: 달력 칸 폭(320px 폰에서 28px)을 넘지 않는다(100% = 칸 안의 줄). pill: 뷰어 경로 칩 안에서 폴더 경로 자리를 남기도록 폰에서는 화면의 45%까지
// (칩 폭의 %로 두면 내용으로 정해지는 칩 폭과 서로 물려 넓은 화면에서도 괜히 줄었다). 안쪽 truncate 가 말줄임한다
const SHAPE = {
  cell: 'min-w-12 max-w-[7rem] justify-center rounded-md px-1.5 py-0.5 text-meta',
  tag: 'max-w-[min(5rem,100%)] items-center rounded px-1 py-px text-meta',
  pill: 'max-w-[min(14rem,45vw)] rounded-full px-2 py-0.5 text-meta',
  chip: 'max-w-[7rem] justify-center rounded-md px-1.5 py-0.5 text-meta',
  label: 'max-w-[14rem] rounded-md px-1.5 py-0.5 text-meta',
} as const

export function TeamBar({ code, shape = 'cell', title }: { code: string; shape?: keyof typeof SHAPE; title?: string }) {
  const slotOf = useTeamSlot()
  const labelOf = useTeamLabel()
  const scoped = useContext(TeamBarLabels)
  const { t } = useLocale()
  const text = code === NO_TEAM ? t('min.team.none') : scoped?.(code) ?? labelOf(code)
  return (
    <span data-team-bar={code} title={title ?? text}
      className={`inline-flex shrink-0 font-bold text-category-fg ${SHAPE[shape]} ${slotOf(code).bar}`}>
      <span className="truncate">{text}</span>
    </span>
  )
}
