'use client'

import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { useLocale } from '@/components/providers/LocaleProvider'
import { HelpPanelContext } from './help/HelpTopic'
import { useActiveHelpTopic } from './help/useActiveHelpTopic'
import helpStyles from './help/help.module.css'
import shellStyles from './SettingsShell.module.css'

export interface SettingsNavItem { id: string; label: string }

/**
 * 설정 화면 껍데기(개정 §5.9.3, SP3b 스펙 §6.4) — 왼쪽 범주 목차(현재 범주 aria-current)·필드 검색, 본문 최대 폭 800,
 * 저장 바 높이만큼 본문 아래 여백과 입력의 스크롤 여백을 예약한다(마지막 입력·오류가 바에 가리지 않게 — W19).
 * 초점 스크롤은 크로미움이 요소의 scroll-margin 을 따르지 않아(UI-2b BB4 실측) 감싼 main 의 scroll-padding-bottom 도 같은 값으로 맞춘다.
 * 도움말 칸은 본문 800 을 지키고도 자리가 남을 때만 셋째 열로 보인다(help/help.module.css — 폭은 바깥 컨테이너가 잰다).
 * 목차 | 본문 두 칸과 목차 붙이기는 화면 폭(lg)이 아니라 껍데기 폭(54rem)으로 정한다 — 사이드바를 편 1024·AI 레일이 붙은 1440 에서
 * 본문이 500px 안팎으로 줄어 편집기의 넓은 배치가 눌렸다(2026-12-17 반응형 점검, help/help.module.css·SettingsShell.module.css).
 * 붙은 목차는 전역 바에 맞닿지 않게 1rem 띄우고(UI-2b 이월) 창보다 길면 그 안에서 스크롤한다. 한 칸 배치의 목차는 본문과 같은 최대 폭 800.
 * 범주·섹션 저장·검증은 각 편집기(C)의 것이고 여기서 바꾸지 않는다.
 */
export function SettingsShell({ items, children }: { items: SettingsNavItem[]; children: ReactNode }) {
  const { t } = useLocale()
  const [query, setQuery] = useState('')
  const [active, setActive] = useState<string | null>(items[0]?.id ?? null)
  const root = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLElement>(null)
  const [panel, setPanel] = useState<HTMLElement | null>(null)
  const { active: helpTopic, showFirstIn, refresh: refreshHelp } = useActiveHelpTopic(content, panelRef)
  const help = useMemo(() => ({ active: helpTopic, panel }), [helpTopic, panel])
  useEffect(() => { setPanel(panelRef.current) }, [])
  useEffect(() => {
    const needle = query.trim().toLocaleLowerCase()
    for (const section of content.current?.querySelectorAll<HTMLElement>('section[data-settings-search]') ?? []) {
      const haystack = `${section.dataset.settingsSearch ?? ''} ${section.textContent ?? ''}`.toLocaleLowerCase()
      section.hidden = !!needle && !haystack.includes(needle)
    }
    // 접힌 메뉴 편집기도 검색 결과에 맞는 항목을 바로 보여 준다.
    if (needle) {
      for (const group of content.current?.querySelectorAll<HTMLDetailsElement>('details[data-menu-group]') ?? []) {
        if (group.textContent?.toLocaleLowerCase().includes(needle)) group.open = true
      }
    }
    refreshHelp()                                              // 가리키던 설정이 숨었으면 보이는 첫 설정으로
  }, [query, children, refreshHelp])
  useEffect(() => {                                            // 현재 범주 — 화면 위쪽 30% 띠에 걸친 범주 가운데 목차 순서로 마지막(막 들어온 범주)
    if (typeof IntersectionObserver === 'undefined') return
    const inBand = new Set<string>()
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) { const id = (e.target as HTMLElement).id; if (e.isIntersecting) inBand.add(id); else inBand.delete(id) }
      const last = [...items].reverse().find((it) => inBand.has(it.id))   // 끝까지 내리면 짧은 마지막 범주도 현재가 된다
      if (last) setActive(last.id)
    }, { rootMargin: '0px 0px -70% 0px' })
    for (const it of items) { const el = document.getElementById(it.id); if (el) io.observe(el) }
    return () => io.disconnect()
  }, [items])
  // 주소의 #구획 으로 들어오거나 해시가 바뀌면 그 구획을 보인다(BUG-29). 브라우저의 기본 해시 스크롤은 문서를 처음 받을 때 한 번뿐인데,
  // 설정 본문은 로딩 폴백(loading.tsx) 뒤에 스트리밍으로 붙는다 — 그 시점에는 대상 요소가 아직 없어 맨 위에 머물렀다.
  // 이 껍데기는 본문과 함께 붙으므로 마운트 때 한 번 더 찾는다. 다시 그리기(저장 뒤 refresh)마다 되돌아가지 않게 마운트·hashchange 에만 반응한다.
  const itemsRef = useRef(items)
  useEffect(() => { itemsRef.current = items }, [items])
  useEffect(() => {
    const go = () => {
      let id = ''
      try { id = decodeURIComponent(window.location.hash.slice(1)) } catch { return }   // 깨진 % 인코딩 — 무시
      const el = id ? document.getElementById(id) : null
      if (!el || !root.current?.contains(el)) return
      el.scrollIntoView({ block: 'start' })                    // 구획의 scroll-mt·main 의 scroll-padding 이 고정 줄 밑으로 맞춘다
      // 구획 안쪽 제목(#workspace-portal-widgets 등)이면 그 구획이 현재다
      const owner = itemsRef.current.find((it) => it.id === id || document.getElementById(it.id)?.contains(el))
      if (owner) setActive(owner.id)
      showFirstIn(el)
    }
    const frame = requestAnimationFrame(go)                    // 첫 배치가 끝난 뒤(고정 줄 높이가 잡힌 뒤)
    window.addEventListener('hashchange', go)
    return () => { cancelAnimationFrame(frame); window.removeEventListener('hashchange', go) }
  }, [showFirstIn])
  useEffect(() => {                                            // 저장 바 높이 → --settings-save-bar-h(+ main 의 초점 스크롤 여백)
    const box = content.current
    if (!box || typeof ResizeObserver === 'undefined') return
    const main = root.current?.closest('main') ?? null
    const previousPadding = main?.style.scrollPaddingBottom ?? ''
    const bars = new Set<Element>()
    const heights = new Map<Element, number>()
    // 낮은 창(높이 30rem 이하)에서는 저장 바가 붙지 않는다(SettingsSaveBar) — 예약하면 본문 끝에 빈자리만 남는다. 창 높이가 경계를 넘으면 다시 계산한다
    const lowQuery = typeof window.matchMedia === 'function' ? window.matchMedia('(max-height: 30rem)') : null
    const reserve = () => {
      const h = lowQuery?.matches ? 0 : Math.ceil(Math.max(0, ...heights.values()))
      root.current?.style.setProperty('--settings-save-bar-h', `${h}px`)
      if (main) main.style.scrollPaddingBottom = bars.size && h ? `${h + 8}px` : previousPadding
    }
    const ro = new ResizeObserver((entries) => {
      for (const e of entries) {
        if (bars.has(e.target)) heights.set(e.target, e.borderBoxSize?.[0]?.blockSize ?? e.contentRect.height)
      }
      reserve()
    })
    // 영역 편집 폼처럼 서버 children 변경 없이 뒤늦게 생기는 저장 바도 관찰한다(U3-3 P2-1).
    const sync = () => {
      const next = new Set(box.querySelectorAll<HTMLElement>('[data-save-bar]'))
      for (const b of bars) if (!next.has(b as HTMLElement)) { ro.unobserve(b); bars.delete(b); heights.delete(b) }
      for (const b of next) if (!bars.has(b)) {
        bars.add(b); heights.set(b, b.getBoundingClientRect().height); ro.observe(b, { box: 'border-box' })
      }
      reserve()
    }
    sync()
    const mo = new MutationObserver(sync)
    mo.observe(box, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-save-bar'] })
    lowQuery?.addEventListener?.('change', reserve)
    return () => {
      mo.disconnect(); ro.disconnect(); lowQuery?.removeEventListener?.('change', reserve)
      if (main) main.style.scrollPaddingBottom = previousPadding
    }
  }, [children])

  return <HelpPanelContext.Provider value={help}><div ref={root} style={{ '--settings-save-bar-h': '0px' } as CSSProperties} className={helpStyles.shell}><div className={`${helpStyles.grid} grid items-start gap-6`}>
    <aside className={`${shellStyles.toc} max-w-[800px] space-y-3 rounded-(--radius-panel) border border-border bg-surface shadow-(--shadow-card) p-4`} aria-label={t('settings.shell.toc')}>
      <label htmlFor="settings-search" className="block text-meta font-semibold text-fg">{t('settings.shell.search')}</label>
      <input id="settings-search" type="search" className="app-input w-full text-sm" value={query}
        onChange={event => setQuery(event.target.value)} placeholder={t('settings.shell.searchPh')} />
      <nav aria-label={t('settings.shell.categories')} className={`${shellStyles.tocNav} flex flex-wrap gap-1`}>
        {items.map(item => <a key={item.id} href={`#${item.id}`} aria-current={active === item.id ? 'location' : undefined}
          onClick={() => { setActive(item.id); const el = document.getElementById(item.id); if (el) showFirstIn(el) }}
          className={`rounded-(--radius-control) px-3 py-2 text-sm ${active === item.id ? 'bg-action-soft font-semibold text-action-hover' : 'text-fg-secondary hover:bg-surface-hover hover:text-fg'}`}>
          {item.label}
        </a>)}
      </nav>
    </aside>
    <div ref={content} className="min-w-0 max-w-[800px] space-y-5 pb-(--settings-save-bar-h) [&_input]:scroll-mb-(--settings-save-bar-h) [&_textarea]:scroll-mb-(--settings-save-bar-h) [&_select]:scroll-mb-(--settings-save-bar-h)">{children}</div>
    <aside ref={panelRef} data-help-panel aria-label={t('settings.help.ui.panel')} className={helpStyles.panel} />
  </div></div></HelpPanelContext.Provider>
}
