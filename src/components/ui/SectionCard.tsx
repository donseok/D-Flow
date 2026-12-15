import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { HelpButton, HelpScope } from '@/components/settings/help/HelpTopic'
import helpStyles from '@/components/settings/help/help.module.css'
import { helpBodyId, type HelpTopicId } from '@/lib/settings/helpTopics'

/** 타이틀 헤더가 있는 카드 컨테이너. eyebrow 는 선택 — 없으면 제목이 아이콘 높이 가운데에 온다.
 *  help 는 카드 전체가 설정 도움말의 주제 하나일 때만 준다 — 이름 옆 물음표까지 그리고, 설명이 놓일 자리(HelpBox)는 본문이 정한다(그림이 편집기의 값을 쓴다). */
export function SectionCard({
  eyebrow, title, icon: Icon, actions, children, className = '', id, searchText, help,
}: {
  eyebrow?: string
  title: ReactNode
  icon?: LucideIcon
  actions?: ReactNode
  children: ReactNode
  className?: string
  id?: string
  searchText?: string
  help?: HelpTopicId
}) {
  const inner = (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 basis-48 items-center gap-3">
          {Icon && (
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-action/20 bg-action-soft text-action">
              <Icon className="h-4 w-4" />
            </span>
          )}
          <div className="min-w-0">
            {eyebrow && <div className="text-meta font-semibold text-fg-muted">{eyebrow}</div>}
            <h3 className={`${eyebrow ? 'mt-0.5 ' : ''}break-words text-section text-fg`} aria-describedby={help && helpBodyId(help)}>{title}</h3>
          </div>
          {help && <HelpButton />}
        </div>
        {actions && <div className="flex max-w-full flex-wrap items-center gap-2">{actions}</div>}
      </div>
      <div className="mt-5">{children}</div>
    </>
  )
  return (
    <section id={id} data-settings-search={searchText} data-help-topic={help} className={`card scroll-mt-24 p-5 sm:p-6 ${help ? `${helpStyles.cardTopic} ` : ''}${className}`}>
      {help ? <HelpScope topic={help}>{inner}</HelpScope> : inner}
    </section>
  )
}
