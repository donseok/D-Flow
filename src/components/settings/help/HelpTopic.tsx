'use client'

import { createContext, useContext, useState, type ComponentPropsWithoutRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { CircleHelp, ExternalLink } from 'lucide-react'
import { useLocale } from '@/components/providers/LocaleProvider'
import { TOUCH_TARGET } from '@/components/ui/touchTarget'
import { fill } from '@/lib/i18n/translate'
import { HELP_TOPICS, helpBodyId, helpHref, type HelpTopicId } from '@/lib/settings/helpTopics'
import styles from './help.module.css'

/** 껍데기 → 설정: 지금 가리키는 주제와 그 내용을 비출 칸. 껍데기 밖(편집기 단독 렌더)에서는 비어 있다 */
export const HelpPanelContext = createContext<{ active: string | null; panel: HTMLElement | null }>({ active: null, panel: null })
const ScopeContext = createContext<{ topic: HelpTopicId; open: boolean; toggle: () => void } | null>(null)

/** 주제의 범위 — DOM 을 만들지 않는다. 감싼 요소가 data-help-topic 과 styles.topic 을 갖는다(SectionCard) */
export function HelpScope({ topic, children }: { topic: HelpTopicId; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return <ScopeContext.Provider value={{ topic, open, toggle: () => setOpen((v) => !v) }}><HelpMarker />{children}</ScopeContext.Provider>
}

/** 카드 안의 설정 하나가 주제일 때 그 설정의 묶음 — 이미 있는 묶음 요소를 대신한다(as) */
export function HelpField({ topic, as: Tag = 'div', className = '', children, ...rest }: { topic: HelpTopicId; as?: 'div' | 'section' | 'fieldset' } & ComponentPropsWithoutRef<'div'>) {
  return <Tag {...rest as object} data-help-topic={topic} className={`${styles.topic} ${className}`}><HelpScope topic={topic}>{children}</HelpScope></Tag>
}

/** 이 설정의 설명을 가리키는 id — 입력이나 묶음의 aria-describedby 에 넣는다. 주제 밖(단독 렌더)이면 없다 */
export function useHelpDescription(): string | undefined {
  const scope = useContext(ScopeContext)
  return scope ? helpBodyId(scope.topic) : undefined
}

function HelpMarker() {
  const scope = useContext(ScopeContext)
  const { active } = useContext(HelpPanelContext)
  return scope && active === scope.topic ? <span aria-hidden data-help-marker className={styles.marker} /> : null
}

/** 설정 이름 옆의 물음표 — 칸이 보이는 폭에서는 CSS 가 숨긴다 */
export function HelpButton() {
  const { t } = useLocale()
  const scope = useContext(ScopeContext)
  if (!scope) return null
  return (
    <button type="button" data-help-button aria-expanded={scope.open} onClick={scope.toggle}
      aria-label={fill(t('settings.help.ui.button'), { name: t(HELP_TOPICS[scope.topic].titleKey) })}
      className={`${styles.button} inline-flex size-6 shrink-0 items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus ${scope.open ? 'text-action' : 'text-fg-muted hover:text-action'} ${TOUCH_TARGET}`}>
      <CircleHelp aria-hidden className="size-4" />
    </button>
  )
}

/**
 * 설명이 놓이는 자리 — 설명 글은 접혀 있어도 DOM 에 둔다(설정 검색이 구획의 글자를 찾고, 입력이 aria-describedby 로 가리킨다).
 * children 은 그림이다. 칸과 펼침 상자에 같이 그려질 수 있으므로 그림 안에 id 를 두지 않는다.
 */
export function HelpBox({ children }: { children?: ReactNode }) {
  const { t } = useLocale()
  const scope = useContext(ScopeContext)
  const { active, panel } = useContext(HelpPanelContext)
  if (!scope) return null
  return <>
    <p id={helpBodyId(scope.topic)} data-help-box hidden>{t(HELP_TOPICS[scope.topic].bodyKey)}</p>
    {scope.open && <div data-help-inline className={`${styles.inline} my-3 rounded-(--radius-control) border border-border bg-surface-subtle p-4`}>
      <HelpContent topic={scope.topic}>{children}</HelpContent>
    </div>}
    {panel && active === scope.topic && createPortal(<HelpContent topic={scope.topic} titled>{children}</HelpContent>, panel)}
  </>
}

function HelpContent({ topic, titled = false, children }: { topic: HelpTopicId; titled?: boolean; children?: ReactNode }) {
  const { t } = useLocale()
  const { titleKey, bodyKey } = HELP_TOPICS[topic]
  return (
    <div className={`${styles.content} ${titled ? 'rounded-(--radius-panel) border border-border bg-surface p-4 shadow-(--shadow-card)' : ''}`}>
      <div className="min-w-0">
        {titled && <><p className="text-meta font-semibold text-fg-muted">{t('settings.help.ui.panel')}</p><p className="mb-1.5 mt-0.5 text-sm font-semibold text-fg">{t(titleKey)}</p></>}
        <p className="text-sm leading-relaxed text-fg-secondary">{t(bodyKey)}</p>
      </div>
      {children}
      {/* min-h-6 — 펼침 상자의 매뉴얼 고리는 폰에서 누르는 자리다(글자 한 줄 18px 이면 손가락에 작다, 2026-12-17 반응형 점검) */}
      <a href={helpHref(topic)} target="_blank" rel="noopener" className="inline-flex min-h-6 items-center gap-1 justify-self-start text-meta font-semibold text-action hover:underline">
        {t('settings.help.ui.manual')}<ExternalLink aria-hidden className="size-3.5" /><span className="sr-only">{t('settings.help.ui.newTab')}</span>
      </a>
    </div>
  )
}
