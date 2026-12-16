'use client'
import { useMemo, useState } from 'react'
import { ChevronDown, ChevronRight, CircleAlert, List, PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import type { InsightKind, MinuteHighlight, MinuteInsight } from '@/lib/domain/types'
import type { MinuteBlock } from '@/lib/minutes/blocks'
import type { MinuteLinkedIssue } from '@/lib/domain/issueMinuteSource'
import { visibleHighlights } from '@/lib/minutes/annotations'
import { useLocale } from '@/components/providers/LocaleProvider'
import layout from './minuteViewer.module.css'

const KIND_DOT: Record<InsightKind, string> = {
  decision: 'bg-success', action: 'bg-progress', deadline: 'bg-warning', risk: 'bg-danger',
}

interface TocEntry {
  blockIndex: number
  depth: number
  text: string
  kinds: InsightKind[]   // 담당 구간에 존재하는 kind (중복 제거)
  hlCount: number        // 담당 구간 하이라이트 블록 수
  issueCount: number
  firstIssueBlock: number | null
}

/** 담당 구간 = 이 헤딩 ~ 다음 depth≤3 헤딩 직전 (h4+ 하위 구간은 상위 항목 귀속 — 스펙 §6.6). */
export function buildMinuteTocEntries(
  blocks: MinuteBlock[], insights: MinuteInsight[], highlights: MinuteHighlight[], linkedIssues: MinuteLinkedIssue[],
): TocEntry[] {
  const heads = blocks.filter(b => b.headingDepth !== undefined && b.headingDepth <= 3)
  if (heads.length === 0) return []
  const vis = visibleHighlights(highlights, blocks)
  return heads.map((h, i) => {
    const end = i + 1 < heads.length ? heads[i + 1].index : blocks.length
    const inRange = (idx: number) => idx >= h.index && idx < end
    const kinds = [...new Set(
      insights.filter(x => x.kind !== 'none' && inRange(x.blockIndex)).map(x => x.kind as InsightKind),
    )]
    const hlCount = new Set(vis.filter(x => inRange(x.blockIndex)).map(x => x.blockIndex)).size
    const sectionIssues = linkedIssues.filter(issue => inRange(issue.blockIndex))
    return {
      blockIndex: h.index, depth: h.headingDepth!, text: h.text, kinds, hlCount,
      issueCount: sectionIssues.length,
      firstIssueBlock: sectionIssues[0]?.blockIndex ?? null,
    }
  })
}

export function MinuteToc({
  blocks, insights, highlights, linkedIssues = [], onJump, activeIndex,
}: {
  blocks: MinuteBlock[]
  insights: MinuteInsight[]
  highlights: MinuteHighlight[]
  linkedIssues?: MinuteLinkedIssue[]
  onJump: (blockIndex: number) => void
  activeIndex: number | null
}) {
  const { t } = useLocale()
  const [mobileOpen, setMobileOpen] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const entries = useMemo(
    () => buildMinuteTocEntries(blocks, insights, highlights, linkedIssues),
    [blocks, highlights, insights, linkedIssues],
  )
  if (entries.length === 0) return null

  const list = (onItem?: () => void) => (
    <ul className="space-y-0.5">
      {entries.map(e => (
        <li key={e.blockIndex} className="flex items-center gap-0.5">
          <button onClick={() => { onJump(e.blockIndex); onItem?.() }}
            className={`flex min-w-0 flex-1 items-center gap-1.5 rounded-lg px-2 py-1 text-left text-[13px] transition
              ${activeIndex === e.blockIndex ? 'bg-action-soft font-semibold text-action' : 'text-fg-secondary hover:bg-surface-subtle hover:text-fg'}`}
            style={{ paddingLeft: `${8 + (e.depth - 1) * 12}px` }}>
            <span className="min-w-0 flex-1 truncate">{e.text}</span>
            <span className="flex shrink-0 items-center gap-0.5">
              {e.kinds.map(k => <span key={k} className={`h-1.5 w-1.5 rounded-full ${KIND_DOT[k]}`} />)}
              {e.hlCount > 0 && <span className="h-1.5 w-1.5 rounded-full bg-warning" />}
            </span>
          </button>
          {e.firstIssueBlock !== null && (
            <button
              onClick={() => { onJump(e.firstIssueBlock!); onItem?.() }}
              title={t('min.issue.tocJump').replace('{n}', String(e.issueCount))}
              aria-label={t('min.issue.tocJump').replace('{n}', String(e.issueCount))}
              className="inline-flex h-6 shrink-0 items-center gap-0.5 rounded-md bg-progress-weak px-1.5 text-meta font-semibold text-progress hover:ring-1 hover:ring-progress/30"
            >
              <CircleAlert className="h-3 w-3" aria-hidden />{e.issueCount}
            </button>
          )}
        </li>
      ))}
    </ul>
  )

  // 칸·접이식 중 무엇을 보일지는 뷰어(공유 화면 포함)의 폭으로 고른다 — minuteViewer.module.css 의 컨테이너 규칙.
  // 뷰포트 xl 로 고르면 사이드바·오른쪽 레일 때문에 좁아진 뷰어에서도 220px 칸이 붙어 본문이 눌렸다(2026-12-17 반응형 점검).
  // display 는 그 파일만 바꾼다 — 여기에 hidden·xl:block 같은 표시 유틸을 다시 달지 않는다(안전망과 섞이면 컨테이너 규칙이 진다)
  return (
    <>
      {/* 넓은 뷰어: 좌측 상주 칸(자체 스크롤) — 접으면 아이콘 버튼만 남겨 본문에 폭을 양보 */}
      {collapsed ? (
        <button onClick={() => setCollapsed(false)} title={t('min.toc.title')} aria-label={t('min.toc.title')}
          className={`btn shrink-0 self-start ${layout.tocReopen}`}>
          <PanelLeftOpen className="h-4 w-4" />
        </button>
      ) : (
        <nav className={`card w-[220px] shrink-0 self-start p-3 ${layout.tocColumn}`}>
          <div className="mb-2 flex items-center justify-between">
            <p className="eyebrow">{t('min.toc.title')}</p>
            {/* p-1 -m-1 — 누르는 자리 24px, 머리 줄 높이는 그대로 */}
            <button onClick={() => setCollapsed(true)} title={t('min.insight.collapse')} aria-label={t('min.insight.collapse')}
              className="-m-1 rounded-md p-1 text-fg-muted hover:text-fg">
              <PanelLeftClose className="h-4 w-4" />
            </button>
          </div>
          {list()}
        </nav>
      )}
      {/* 좁은 뷰어: 접이식 바 — 점프 후 자동 접힘, 접힘 중 스파이 비활성(activeIndex 미표시 무해).
          -my-1 py-1 — 카드 높이는 그대로 두고 누르는 자리만 28px 로 */}
      <div className={`card shrink-0 p-3 ${layout.tocAccordion}`}>
        <button onClick={() => setMobileOpen(o => !o)}
          className="-my-1 flex w-full items-center gap-2 py-1 text-sm font-semibold text-fg">
          <List className="h-4 w-4 text-action" />{t('min.toc.title')}
          {mobileOpen ? <ChevronDown className="ml-auto h-4 w-4" /> : <ChevronRight className="ml-auto h-4 w-4" />}
        </button>
        {mobileOpen && <div className="mt-2">{list(() => setMobileOpen(false))}</div>}
      </div>
    </>
  )
}
