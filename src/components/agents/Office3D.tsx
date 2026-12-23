// src/components/agents/Office3D.tsx — 3D 보기(2026-12-23 사용자 요청): 에이전트 보기와 같은 자리들을 입체 사무실에 앉힌다.
// 장면(three.js)은 이 보기를 열 때만 내려받는다. 이름표·말풍선은 3D 위에 얹은 보통 글자라 또렷하고 키보드로도 고를 수 있다.
'use client'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Roster, RosterDesk, RosterHost } from '@/lib/domain/agentRoster'
import { fnv1a32 } from '@/lib/domain/seatState'
import { useLocale } from '@/components/providers/LocaleProvider'
import { liveMotion, liveName } from './LivePortrait'
import { fill, phaseLabel } from './labelKeys'
import { LIVE_PORTRAITS } from './portraitLive'
import { pickPortrait, portraitSrc } from './portraitPool'
import type { OfficeDesk3D, OfficeScene } from './office3dScene'
import { deskLine, deskLook, deskTitle, deskTone, topBubble } from './RosterBoard'
import { seatSpeech, useOfficeChatter } from './SeatSpeech'
import css from './office3d.module.css'

/** 한 화면에 앉히는 자리 수 — 넘으면 일하는 자리부터 앉히고 나머지는 수로 알린다. */
export const MAX_DESKS = 40
const RANK: Record<RosterDesk['kind'], number> = { member: 0, external: 0, lead: 1, resting: 2, empty: 3 }

export function officeDesks(roster: Roster): { shown: { desk: RosterDesk; host: RosterHost }[]; hidden: number } {
  const all = roster.hosts.flatMap(host => host.desks.map(desk => ({ desk, host })))
  if (all.length <= MAX_DESKS) return { shown: all, hidden: 0 }
  const keep = new Set([...all].sort((a, b) => RANK[a.desk.kind] - RANK[b.desk.kind]).slice(0, MAX_DESKS))
  return { shown: all.filter(x => keep.has(x)), hidden: all.length - MAX_DESKS }
}

/** 단계 배지까지 머리 위에 띄우면 뒷줄 얼굴을 가린다 — 말할 때만 띄우고, 단계는 책상 이름표에 적는다. */
function speaks(desk: RosterDesk, nowMs: number, chatter: boolean): boolean {
  return desk.kind === 'lead' || desk.kind === 'resting' || Boolean(desk.seat && seatSpeech(desk.seat, nowMs, chatter))
}

function toScene(desk: RosterDesk): OfficeDesk3D {
  const look = deskLook(desk)
  if (desk.kind === 'empty') return { key: desk.key, person: null, screen: 'off' }
  const seed = desk.raw ?? desk.key, name = liveName(portraitSrc(pickPortrait(look.character, seed), look.anim))
  return {
    key: desk.key,
    person: name ? { name, spec: LIVE_PORTRAITS[name], motion: liveMotion(look.anim, name), eyesClosed: look.anim === 'stale' && !name.endsWith('-stale'), phase: (fnv1a32(seed) % 6000) / 100 } : null,
    screen: look.anim === 'stale' ? 'off' : desk.kind === 'member' || desk.kind === 'external' ? 'work' : 'idle',
  }
}

export function Office3D({ roster, nowMs, timeZone, onSelect, onLeave }: {
  roster: Roster; nowMs: number; timeZone: string
  /** 주문이 있는 자리를 누르면 상세 카드를 연다 */
  onSelect: (orderId: string) => void
  /** 3D 를 못 쓰는 PC 에서 에이전트 보기로 간다 */
  onLeave: () => void
}) {
  const { t } = useLocale()
  const chatter = useOfficeChatter()
  const stage = useRef<HTMLDivElement>(null), tags = useRef(new Map<string, HTMLElement>()), scene = useRef<OfficeScene | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [near, setNear] = useState<string | null>(null)
  const { shown, hidden } = useMemo(() => officeDesks(roster), [roster])
  const desks = useMemo(() => shown.map(x => toScene(x.desk)), [shown])
  const go = (key: string) => {
    setNear(key); scene.current?.focus(key)
    const seat = shown.find(x => x.desk.key === key)?.desk.seat
    if (seat) onSelect(seat.orderId)
  }
  const pick = useRef(go)
  useEffect(() => { pick.current = go })
  const none = shown.length === 0

  useEffect(() => {
    const host = stage.current
    if (!host || none) return
    let gone = false, made: OfficeScene | null = null
    import('./office3dScene')
      .then(m => {
        if (gone) return
        made = scene.current = m.createOfficeScene({
          host, still: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false,
          onPick: key => pick.current(key),
          onLost: () => setState('failed'),
          onPlace: (places, spacing) => {
            host.dataset.dense = spacing < 150 ? '1' : '0'
            for (const [key, el] of tags.current) {
              const p = places.get(key)
              el.style.visibility = p ? 'visible' : 'hidden'
              if (!p) continue
              el.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px)`
              const say = el.firstElementChild as HTMLElement | null
              if (say) say.style.transform = `translate(${(p.headX - p.x).toFixed(1)}px, ${(p.headY - p.y).toFixed(1)}px) translate(-50%, -100%)`
            }
          },
        })
        setState('ready')
      })
      .catch(err => { console.warn('[agents] 3D 사무실을 열지 못했습니다', err); if (!gone) setState('failed') })
    return () => { gone = true; made?.dispose(); scene.current = null }
  }, [none])
  useEffect(() => { if (state === 'ready') scene.current?.setDesks(desks) }, [state, desks])

  if (none) return <p className={css.note}>{t('agents.roster.empty')}</p>
  if (state === 'failed') return <p className={css.note} data-office3d-failed>{t('agents.space.failed')} <button type="button" onClick={onLeave}>{t('agents.space.toAgent')}</button></p>
  return (
    <section data-office3d data-state={state} aria-label={t('agents.space.aria')} className={css.root}>
      <div ref={stage} className={css.stage}>
        {state === 'loading' && <p className={css.loading}>{t('agents.space.loading')}</p>}
        <ul className={css.tags} data-ready={state === 'ready' ? '1' : undefined}>
          {shown.map(({ desk, host }, i) => {
            const tone = deskTone(desk), title = deskTitle(desk, t), line = deskLine(desk, host, nowMs, false, timeZone, t)
            return (
              <li key={desk.key} style={{ zIndex: shown.length - i }} ref={el => { if (el) tags.current.set(desk.key, el); else tags.current.delete(desk.key) }}>
                <span className={css.bubble}>{desk.kind !== 'empty' && speaks(desk, nowMs, chatter) && topBubble(desk, host, nowMs, chatter, timeZone, t)}</span>
                <button type="button" data-office3d-desk={desk.slot} data-near={near === desk.key ? '1' : undefined} onClick={() => go(desk.key)} title={`${host.label} · ${line}`}>
                  <i style={{ background: tone.color }} /><b>{title}</b><span>{desk.seat?.state === 'ACTIVE' && desk.kind !== 'resting' ? phaseLabel(desk.seat.phase, t) : t(tone.label)}</span>
                </button>
              </li>
            )
          })}
        </ul>
        <div className={css.tools} role="group" aria-label={t('agents.space.tools')}>
          <button type="button" aria-label={t('agents.space.zoomIn')} title={t('agents.space.zoomIn')} onClick={() => scene.current?.zoom(0.75)}>＋</button>
          <button type="button" aria-label={t('agents.space.zoomOut')} title={t('agents.space.zoomOut')} onClick={() => scene.current?.zoom(1.33)}>－</button>
          <button type="button" data-home onClick={() => { setNear(null); scene.current?.focus(null) }}>{t('agents.space.home')}</button>
        </div>
      </div>
      <p className={css.help}>{t('agents.space.help')}{hidden > 0 && <> {fill(t('agents.space.hidden'), { n: hidden })}</>}</p>
    </section>
  )
}
