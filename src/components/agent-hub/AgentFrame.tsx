'use client'
// 에이전트 두 화면(위임·승인 · 에이전트 스튜디오)의 공통 틀 — 머리(AgentHero)에 제목·한 문장 요약·상태 누적 막대·타일을 얹고,
// 탭과 화면마다 다른 조작부(tools)는 머리 아래 고정 도구 줄 한 곳에 둔다(2026-09-18 사용자 결정, D18 — 과제 32 에서 탭이 머리에서 내려왔다).
//
// 탭과 조작부는 화면의 유일한 조작 수단이라 늘 pinned(PageFrame 의 고정 도구 줄) 한 곳에 둔다 — 머리와 도구 줄에 탭이 두 번
// 나오지 않는다(D18 예외). 컴팩트에선 상태 카드(AgentHero) 대신 PageHeader 제목만 그린다 — 모든 뷰포트에 h1 하나(조건부 렌더).
// 분기는 useCompactViewport 로만 한다(반응형 display 유틸 금지 — globals.css 안전망). 첫 렌더는 데스크톱이라(D55) 컴팩트 기기의
// 첫 페인트에 AgentHero 가 잠깐 그려진다 — 스펙 D18 이 받아들인 예외다.
import type { ReactNode } from 'react'
import { ProjectPageShell } from '@/components/app/ProjectPageShell'
import { PageHeader } from '@/components/app/PageHeader'
import { useCompactViewport } from '@/lib/hooks/useCompactViewport'
import { useLocale } from '@/components/providers/LocaleProvider'
import { AgentTabs, type TabTone } from './AgentTabs'

/** 고정 도구 줄(늘 light 톤)에 얹는 내비게이션. 기본은 프로젝트의 위임·승인|에이전트 스튜디오 탭이다.
 *  톤은 'light' 하나다(TAB_TONE — dark 갈래는 SP3b UI-3 이 지웠다, BB4 이월). 인자는 OfficeNav 등 바깥 nav 가 같은 톤을 받게 남긴다 */
export type HeroNav = (tone: TabTone) => ReactNode

/** 헤더 타일 하나. bar=false 면 누적 막대에서 뺀다(합계가 다른 축의 숫자). */
export interface HeroTile { key: string; label: string; value: number; color: string; valueColor?: string; bar?: boolean }

export function AgentHero({ nav, projectName, title, lede, tiles, aside }: {
  nav: ReactNode; projectName: string; title: string; lede: ReactNode; tiles: HeroTile[]; aside?: ReactNode
}) {
  const { t } = useLocale()
  const barTiles = tiles.filter(x => x.bar !== false && x.value > 0)
  const total = barTiles.reduce((n, x) => n + x.value, 0)
  // 컴팩트 뷰포트는 하이드레이션 전 첫 그림(서버 HTML 은 데스크톱)에도 이 카드를 그리지 않는다 — 휴대폰 폭에서 타일 다섯이 28px 칸에 눌려
  // 숫자·이름이 넘친 채 비쳤다가 PageHeader 로 바뀌었다(2026-12-17 반응형 점검). PageHeader 의 컴팩트 숨김과 같은 임의 미디어 한 클래스다
  return (
    <header data-agent-hero className="hero-card grid items-center gap-4 px-4 py-3 [grid-template-columns:minmax(0,1fr)_min(53%,520px)] [@media(max-width:1279px),(max-height:799px)]:hidden">
      <div className="relative z-10 min-w-0">
        {nav}
        <div className="flex items-baseline gap-3">
          <h1 className="shrink-0 text-title-sm text-fg">{title}</h1>
          <p className="truncate text-meta font-semibold text-fg-secondary" title={projectName}>{projectName}</p>
        </div>
        <div data-agent-lede className="mt-0.5 text-body text-fg-secondary [&_b]:text-fg [&_em]:not-italic [&_em]:text-warning">{lede}</div>
      </div>
      <div className="relative z-10 flex min-w-0 flex-col gap-1.5">
        {aside}
        {/* 값이 하나도 없으면 막대를 그리지 않는다 — 빈 회색 줄만 떠 있었다 */}
        {total > 0 && <div className="flex h-1.5 overflow-hidden rounded-full bg-surface-subtle" aria-hidden>
          {barTiles.map(x => <i key={x.key} className="block h-full" style={{ width: `${(x.value / total) * 100}%`, background: x.color }} />)}
        </div>}
        <ul aria-label={t('agentHub.hero.tilesAria')} className="grid gap-2" style={{ gridTemplateColumns: `repeat(${tiles.length}, minmax(0, 1fr))` }}>
          {tiles.map(x => (
            <li key={x.key} className="rounded-(--radius-panel) bg-surface-subtle px-2.5 py-1.5">
              <b data-hero-tile={x.key} className="block text-xl font-bold leading-6 tabular-nums text-fg">{x.value}</b>
              <span className="flex items-center gap-1.5 text-meta text-fg-secondary">
                <span className="inline-block h-[7px] w-[7px] shrink-0 rounded-full" style={{ background: x.color }} />{x.label}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </header>
  )
}

export function AgentFrame({ projectId, nav, projectName, title, lede, tiles, tools, variant = 'document', flush = false, children }: {
  /** 프로젝트 화면이면 그 프로젝트의 탭을 단다. 전체 스튜디오처럼 프로젝트가 없는 화면은 nav 를 직접 준다. */
  projectId?: string; nav?: HeroNav
  /** 제목 옆 보조 정보 — 프로젝트 화면은 프로젝트명. */
  projectName: string; title: string; lede: ReactNode; tiles: HeroTile[]
  /** 이 화면에만 있는 조작부 — 헤더 아래 고정 줄. */
  tools?: ReactNode
  /** 채움형('fill')이면 WBS 처럼 본문 그리드만 스크롤하고 머리·도구 줄을 고정한다. */
  variant?: 'document' | 'fill'
  flush?: boolean
  children: ReactNode
}) {
  const compact = useCompactViewport()
  const navFor: HeroNav = nav ?? (tone => projectId === undefined ? null : <AgentTabs projectId={projectId} tone={tone} />)
  // 탭은 pinned 한 곳에만 — 컴팩트에서 AgentHero 대신 PageHeader 제목만(타일·막대는 조건부 렌더). 머리와 도구 줄에 탭이 두 번 나오지 않는다
  const tabs = navFor('light')
  const pinned = tabs || tools
    ? <div data-agent-tools className={`flex flex-wrap items-center gap-x-3 gap-y-2 ${variant === 'fill' ? 'py-2' : ''}`}>{tabs}{tools}</div>
    : undefined
  return (
    <ProjectPageShell variant={variant} flush={flush} hero={compact ? <PageHeader title={title} /> : <AgentHero nav={null} projectName={projectName} title={title} lede={lede} tiles={tiles} />} pinned={pinned}>
      {children}
    </ProjectPageShell>
  )
}
