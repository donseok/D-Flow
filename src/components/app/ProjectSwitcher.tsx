'use client'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { ChevronsUpDown } from 'lucide-react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useToast } from '@/components/ui/Toast'
import { useLocale } from '@/components/providers/LocaleProvider'
import { MODULE_LABEL_KEY } from '@/lib/modules/labels'
import { withObjectParticle } from '@/lib/i18n/particle'
import type { ModuleId } from '@/lib/modules/defaults'
import type { ShellProject } from '@/lib/data/portal'
import { usePopover } from './usePopover'

/**
 * 프로젝트 전환기(★6, D41) — 셸이 가진 그 워크스페이스 목록을 클라이언트에서 거른다(⌘K 와 다르다). 고르면 서버가 같은 모듈 유지를 판정한다.
 * 즐겨찾기 id 는 목록(현재 워크스페이스의 가시 프로젝트)에 있는 것만 그린다 — 다른 워크스페이스·숨김 프로젝트 id 는 조용히 빠진다(W14).
 * 최근 방문 묶음은 두지 않는다(2026-10-23 결정 — 즐겨찾기와 전체면 충분하다). 방문 기록은 서버가 계속 남긴다(queueProjectVisit).
 */
export interface ProjectSwitcherProps {
  currentProjectId: string | null; projects: ShellProject[]; favoriteIds: string[]
  /** 셸 목록 조회 실패 — '일치하는 프로젝트가 없습니다' 대신 실패 문구(3원칙 ①) */
  projectsFailed?: boolean
}

export function ProjectSwitcher({ currentProjectId, projects, favoriteIds, projectsFailed = false, inPopover = false, dropUp = false, onChosen }: ProjectSwitcherProps & {
  /** 브레드크럼 대화상자 안(AA1) — 열자마자 입력에 초점, 목록은 떠 있지 않고 입력 아래에 이어 그린다 */
  inPopover?: boolean
  /** 목록을 입력칸 위로 연다 — 사이드바 맨 아래(워크스페이스 범위의 프로젝트 콤보)처럼 아래에 자리가 없는 곳. 목록이 스크롤 상자 밖으로 잘리지 않는다 */
  dropUp?: boolean
  /** 하나를 골라 이동을 시작했을 때(대화상자를 닫는다) */
  onChosen?: () => void
}) {
  const router = useRouter(); const pathname = usePathname(); const sp = useSearchParams(); const { toast } = useToast()
  const { t } = useLocale()
  const listId = useId(); const [q, setQ] = useState(''); const [open, setOpen] = useState(false); const [active, setActive] = useState(0)
  const byId = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects])
  const sections = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const match = (p: ShellProject) => p.name.toLowerCase().includes(needle)
    const pick = (ids: string[]) => ids.map((id) => byId.get(id)).filter((p): p is ShellProject => !!p && match(p))
    return [
      { label: t('shell.switcher.favorites'), items: pick(favoriteIds) },
      { label: t('shell.switcher.all'), items: projects.filter(match) },
    ].filter((s) => s.items.length > 0)
  }, [q, projects, favoriteIds, byId, t])
  const flat = sections.flatMap((s) => s.items.map((p) => ({ section: s.label, p })))
  const optId = (i: number) => `${listId}-o${i}`

  function targetUrl(p: ShellProject) {
    const query = sp.toString() ? `?${sp.toString()}` : ''
    return `/api/nav/switch-target?project=${encodeURIComponent(p.id)}&path=${encodeURIComponent(pathname)}&query=${encodeURIComponent(query)}`
  }

  // 목록을 훑을 때는 요청하지 않는다. 같은 경로·쿼리의 선택 한 번만 진행 중인 조회를 이어받는다.
  const [hover, setHover] = useState<string | null>(null)
  const pending = useRef<{ url: string; started: number; response: Promise<Response> } | null>(null)
  useEffect(() => {
    if (!open || !hover) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      const response = fetch(hover, { cache: 'no-store', signal: controller.signal })
      pending.current = { url: hover, started: Date.now(), response }
      void response.then(res => {
        if (!res.ok && pending.current?.response === response) pending.current = null
      }, () => {
        if (pending.current?.response === response) pending.current = null
      })
    }, 150)
    return () => {
      clearTimeout(timer)
      if (pending.current?.url === hover) {
        pending.current = null
        controller.abort()
      }
    }
  }, [open, hover])

  async function choose(p: ShellProject) {
    const url = targetUrl(p)
    const ready = pending.current
    const reuse = ready?.url === url && Date.now() - ready.started < 3000
    if (reuse) pending.current = null
    setHover(null)
    setOpen(false)
    onChosen?.()
    try {
      const res = await (reuse ? ready.response : fetch(url, { cache: 'no-store' }))
      // 404 = 숨김·워크스페이스 밖(존재 은닉) — 설정 판독 실패로 알리지 않고 이동하지 않는다. 401 = 세션 만료 → 로그인(Z8)
      if (res.status === 404) { toast({ title: t('shell.switcher.cannotOpen'), variant: 'info' }); return }
      if (res.status === 401) { router.push('/login'); return }
      if (!res.ok) throw new Error(`switch-target ${res.status}`)
      const body = (await res.json()) as { href: string; fallbackModule: ModuleId | null; degraded?: true }
      router.push(body.href)
      if (body.degraded) toast({ title: t('shell.switcher.degraded'), variant: 'info' })
      else if (body.fallbackModule) {
        const key = MODULE_LABEL_KEY[body.fallbackModule]
        const name = key ? t(key) : body.fallbackModule
        toast({ title: t('shell.switcher.fallback').replace('{module}', () => withObjectParticle(name)), variant: 'info' })
      }
    } catch (e) {
      console.error('[ProjectSwitcher] 전환 대상 판정 실패 — 개요로:', e instanceof Error ? e.message : e)
      router.push(`/p/${encodeURIComponent(p.id)}/dashboard`)
      toast({ title: t('shell.switcher.degraded'), variant: 'info' })
    }
  }

  const last = Math.max(flat.length - 1, 0)
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.min(i + (open ? 1 : 0), last)); setOpen(true) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)) }
    else if (e.key === 'Home') { e.preventDefault(); setOpen(true); setActive(0) }
    else if (e.key === 'End') { e.preventDefault(); setOpen(true); setActive(last) }
    else if (e.key === 'Enter') { e.preventDefault(); if (!open) { setOpen(true); return } const hit = flat[active]; if (hit) void choose(hit.p) }
    else if (e.key === 'Escape') { if (open) e.stopPropagation(); setHover(null); setOpen(false) }
  }
  let n = -1
  return (
    <div className={inPopover ? 'relative' : 'relative mb-2 px-1'}>
      <input role="combobox" aria-expanded={open} aria-controls={listId} aria-autocomplete="list"
        aria-activedescendant={open && flat.length ? optId(Math.min(active, last)) : undefined} aria-label={t('shell.switcher.label')}
        value={q} placeholder={currentProjectId ? byId.get(currentProjectId)?.name ?? t('nav.project') : t('nav.project')}
        onFocus={() => setOpen(true)} onBlur={() => { setOpen(false); setHover(null) }} onChange={(e) => { setHover(null); setQ(e.target.value); setOpen(true); setActive(0) }} onKeyDown={onKey}
        autoFocus={inPopover}
        className="h-9 w-full rounded-(--radius-control) border border-border-input bg-surface px-3 text-control" />
      {open && (
        <div id={listId} role="listbox" aria-label={t('nav.project')} className={inPopover
          ? 'mt-1 max-h-80 overflow-y-auto p-1'
          : `absolute left-1 right-1 ${dropUp ? 'bottom-full mb-1 max-h-56' : 'top-full mt-1 max-h-80'} z-(--z-popover) overflow-y-auto rounded-(--radius-panel) border border-border bg-surface-raised p-1 shadow-(--shadow-popover)`}>
          {projectsFailed
            ? <div data-projects-failed className="px-2 py-1.5 text-meta text-danger">{t('pages.accounts.projectsFailed')}</div>
            : sections.length === 0 && <div className="px-2 py-1.5 text-meta text-fg-secondary">{t('shell.switcher.noMatch')}</div>}
          {sections.map((s) => (
            <div key={s.label} role="group" aria-label={s.label}>
              <div aria-hidden className="px-2 pb-0.5 pt-2 text-meta font-semibold text-fg-secondary">{s.label}</div>
              {s.items.map((p) => { n += 1; const i = n; return (
                <div key={`${s.label}-${p.id}`} id={optId(i)} role="option"
                  onMouseEnter={() => setHover(targetUrl(p))} onMouseLeave={() => setHover(null)}
                  aria-selected={i === active} onMouseDown={(e) => { e.preventDefault(); void choose(p) }}
                  className={`flex cursor-pointer items-center rounded-(--radius-control) px-2 py-1.5 text-control ${i === active ? 'bg-surface-selected' : ''}`}>
                  {/* 상태는 보이지 않는다 — 셸 목록은 진척을 읽지 않는 가벼운 조회라 날짜만으로 낸 상태가 프로젝트 목록·홈(WBS 진척 먼저)과 어긋났다(BUG-35 의 남은 불일치).
                      전환기는 이름으로 고르는 자리다. 상태는 프로젝트 목록에서 본다 */}
                  <span className="truncate">{p.name}</span>
                </div>) })}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/**
 * 브레드크럼의 프로젝트 칸 전환기(AA1) — 워크스페이스 전환기와 같은 꼴(이름 + ⇅, 누르면 대화상자). 사이드바가 64px 레일인 1024~1279·명시 접힘에서도
 * 프로젝트를 바꿀 수 있게 768 이상 전역 바에 늘 있다. 대화상자 안은 같은 콤보박스(같은 모듈 유지 판정 — D41)다. Esc·바깥 클릭은 닫고 트리거로 초점.
 */
export function ProjectCrumbSwitcher({ currentName, ...props }: ProjectSwitcherProps & { currentName: string }) {
  const { open, setOpen, triggerRef, panelRef } = usePopover()
  const { t } = useLocale()
  return (
    <div className="relative flex min-w-0">
      <button ref={triggerRef} type="button" data-project-switcher="crumb" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}
        className="flex min-w-0 items-center gap-1.5 rounded-(--radius-control) px-2 py-1 hover:bg-surface-hover">
        <span className="truncate text-control font-semibold text-fg">{currentName}</span>
        <ChevronsUpDown size={14} aria-hidden className="shrink-0 text-fg-secondary" />
      </button>
      {open && (
        <div ref={panelRef} role="dialog" aria-label={t('shell.switcher.label')}
          className="absolute left-0 top-full z-(--z-popover) mt-1 w-72 rounded-(--radius-panel) border border-border bg-surface-raised p-2 shadow-(--shadow-popover)">
          <ProjectSwitcher {...props} inPopover onChosen={() => setOpen(false)} />
        </div>
      )}
    </div>
  )
}
