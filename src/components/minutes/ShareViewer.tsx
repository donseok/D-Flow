'use client'
import { useMemo, useRef } from 'react'
import { splitMinuteBlocks } from '@/lib/minutes/blocks'
import type { TeamCode } from '@/lib/domain/types'
import { useLocale } from '@/components/providers/LocaleProvider'
import { StickyPageHead } from '@/components/app/PageFrame'
import { BrandGlyph } from '@/components/ui/BrandMark'
import { TeamBar } from '@/components/minutes/TeamBar'
import { MarkdownView } from './MarkdownView'
import { MinuteToc } from './MinuteToc'
import { useMinuteTocSpy } from './useMinuteTocSpy'
import { MinuteFontSizeControl } from './MinuteFontSizeControl'
import { useMinuteFontSize } from './useMinuteFontSize'
import layout from './minuteViewer.module.css'

/** 비로그인 외부 열람 전용 미니멀 뷰어 — 본문+목차만(스펙 §3.3). 채팅·하이라이트·인사이트·첨부 없음. */
export function ShareViewer({ minuteDate, teamCode, title, bodyMd }: {
  minuteDate: string
  teamCode: TeamCode
  title: string
  bodyMd: string
}) {
  const { t } = useLocale()
  // 공유 열람은 (app) 밖이라 팀 공급자가 없다 — 팀 칩은 늘 중립(SP4 P2, 공개 경로의 조회를 늘리지 않는다)
  const bodyRef = useRef<HTMLDivElement>(null)
  const blocks = useMemo(() => splitMinuteBlocks(bodyMd), [bodyMd])
  const { activeToc, jumpTo } = useMinuteTocSpy(blocks, bodyRef)
  // 비로그인 열람 — 서버 저장 없이 localStorage 에만 유지(스펙 §4.2)
  const fs = useMinuteFontSize({ persist: false })

  return (
    <main className="app-main h-dvh bg-canvas">
      {/* 목차 칸을 붙일지는 이 틀의 폭으로 고른다(minuteViewer.module.css — 뷰어와 같은 60rem 기준, 2026-12-17 반응형 점검) */}
      <div className={`flex w-full flex-col gap-4 px-4 pb-6 sm:px-5 lg:px-7 ${layout.shareFrame}`}>
        {/* 회의록 보기와 같이 높이 600 미만에서는 머리를 붙이지 않는다(2026-12-17 사용자 결정) */}
        <StickyPageHead unpinBelow={600}>
          <div className="card flex flex-wrap items-center gap-3 p-4">
            <BrandGlyph size={28} />
            <span className="text-sm tabular-nums text-fg-secondary">{minuteDate}</span>
            <TeamBar code={teamCode} shape="label" />
            {/* 폰(sm 미만)에서는 제목이 한 줄을 다 쓰고 줄바꿈한다 — 같은 줄에 로고·날짜·팀·안내·글자크기를 두면 제목 자리가 한두 글자
                (360px 에서 약 8px)뿐이었다. sm 이상은 전처럼 남은 자리에서 한 줄 말줄임(공유 화면은 사이드바가 없어 뷰포트 폭이 곧 틀 폭) */}
            <h1 className="min-w-0 flex-1 basis-full break-words text-lg font-bold text-fg sm:basis-64 sm:truncate">{title}</h1>
            <span className="text-xs text-fg-muted">{t('min.share.readonly')}</span>
            <MinuteFontSizeControl
              size={fs.size} onDec={fs.dec} onInc={fs.inc} onReset={fs.reset}
              canDec={fs.canDec} canInc={fs.canInc}
            />
          </div>
        </StickyPageHead>
        <div className={`flex flex-col gap-4 ${layout.shareRow}`}>
          <MinuteToc blocks={blocks} insights={[]} highlights={[]} onJump={jumpTo} activeIndex={activeToc} />
          <div ref={bodyRef} className="card min-w-0 flex-1 p-5"
            style={{ '--minutes-fs': `${fs.size}px` } as React.CSSProperties}>
            <MarkdownView content={bodyMd} demoteHeadings />
          </div>
        </div>
      </div>
    </main>
  )
}
