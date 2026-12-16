'use client'
// 전체 스튜디오(/agents)의 헤더 내비게이션 — 프로젝트 화면의 위임·승인|에이전트 스튜디오 탭 자리에 얹는다(2026-09-18).
// 이 화면은 사이드바 항목도 프로젝트 탭도 없어서, 여기가 유일한 돌아갈 길이다. 층 = 지금 좌석이 있는 프로젝트,
// 층이 없을 때를 위해 프로젝트 목록 링크를 늘 둔다.
import Link from 'next/link'
import { TAB_TONE, type TabTone } from '@/components/agent-hub/AgentTabs'
import { useScope } from '@/components/app/ScopeContext'
import { wsHref } from '@/lib/workspace/paths'
import { useLocale } from '@/components/providers/LocaleProvider'
import { fill } from './labelKeys'

/** 터치 기기의 칩 높이·여백 — 보이는 모양은 마우스 기기에서 종전 그대로다 */
const TOUCH_CHIP = 'pointer-coarse:min-h-7 pointer-coarse:px-2.5'

export function OfficeNav({ floors, tone }: { floors: ReadonlyArray<{ id: string; name: string }>; tone: TabTone }) {
  const { t } = useLocale()
  const look = TAB_TONE[tone]
  const scope = useScope()   // 범위가 없으면(셸 밖) 옛 형식 — 스텁이 해석한다(D5)
  // 터치 기기에서는 칩을 28px 높이로(TOUCH_CHIP) — 16px 칩이 6px 간격으로 붙어 있었다. 이 화면을 벗어나는 유일한 길이다(2026-12-17 반응형 점검)
  return (
    <nav aria-label={t('agents.nav.aria')} className="flex max-w-full items-center gap-1.5 overflow-x-auto whitespace-nowrap py-1 [&_.chip]:shrink-0">
      <span data-office-nav="all" aria-current="page" className={`chip ${TOUCH_CHIP} ${look.on}`}>{t('agents.nav.all')}</span>
      {floors.map(f => (
        <Link key={f.id} href={`/p/${f.id}/agents/office`} data-office-nav={f.id}
          title={fill(t('agents.nav.floorTitle'), { name: f.name })}
          className={`chip ${TOUCH_CHIP} ${look.off}`}>{f.name}</Link>
      ))}
      <Link href={scope?.workspace ? wsHref(scope.workspace.slug, 'projects') : '/projects'} data-office-nav="projects" className={`chip ${TOUCH_CHIP} ${look.off}`}>{t('agents.nav.projects')}</Link>
    </nav>
  )
}
