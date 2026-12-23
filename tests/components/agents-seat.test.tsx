// tests/components/agents-seat.test.tsx
// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Sprite } from '@/components/agents/Sprite'
import { PORTRAIT_POOL, pickPortrait } from '@/components/agents/portraitPool'
import { liveMotion, liveName } from '@/components/agents/LivePortrait'
import { LIVE_PORTRAITS } from '@/components/agents/portraitLive'
import { SeatCard, seatMetaLine, STATE_LABEL } from '@/components/agents/Seat'
import { ZoneBlock } from '@/components/agents/ZoneBlock'
import { FloorCard } from '@/components/agents/FloorCard'
import type { Floor, Seat, Zone } from '@/lib/domain/seatmap'
import { makeSeat } from '../fixtures/seat'
import { t as translate, type DictKey } from '@/lib/i18n/dict'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
// 화면 문구는 진짜 ko 사전으로 읽는다 — 한국어 단언이 사전 이전 뒤에도 같은 글자를 본다
vi.mock('@/components/providers/LocaleProvider', async () => {
  const { t } = await import('@/lib/i18n/dict')
  const ko = (k: string) => t(k as Parameters<typeof t>[0])   // 렌더마다 같은 함수(effect 의존성 안정)
  return { useLocale: () => ({ t: ko }) }
})

const NOW = Date.parse('2026-09-14T09:00:00Z')
const seat = (over: Partial<Seat> = {}): Seat => makeSeat({
  orderId: '11111111-1111-4111-8111-111111111111', id8: '11111111', projectId: 'p1', itemId: 'i1',
  code: 'TSK-04-02', name: '주문 상세', state: 'ACTIVE', phase: 'build', anim: 'typing', character: 'cat',
  agent: 'hong/mbp/w1', progress: 60, lastSignalAt: new Date(NOW - 42_000).toISOString(),
  heartbeatAt: new Date(NOW - 42_000).toISOString(), heartbeatPhase: 'build', note: null, rejected: false, reviewNote: null, waitReason: null, canManage: true, assigneeMine: false,
  ...over,
})

let host: HTMLDivElement, root: Root
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host) })
afterEach(() => { act(() => root.unmount()); host.remove() })

describe('Sprite', () => {
  it('캐릭터·동작별 실사 포트레이트와 상태 VFX 오버레이를 그린다', () => {
    act(() => root.render(<Sprite character="cat" anim="idle_coffee" />))
    const el = host.querySelector('[data-sprite]') as HTMLElement
    const img = el.querySelector('img') as HTMLImageElement
    expect(el.dataset.character).toBe('cat')
    expect(el.dataset.anim).toBe('idle_coffee')
    expect(el.dataset.still).toBeUndefined()
    expect(img.getAttribute('src')).toBe('/agent-portraits/cat-relax.webp')
    expect(el.querySelector('svg')).not.toBeNull()
  })
  it('empty 는 공용 빈 스튜디오 책상 이미지를 그린다', () => {
    act(() => root.render(<Sprite character="cat" anim="empty" />))
    const el = host.querySelector('[data-sprite]') as HTMLElement
    const img = el.querySelector('img') as HTMLImageElement
    expect(el.dataset.character).toBe('empty')
    expect(el.dataset.anim).toBe('empty')
    expect(img.getAttribute('src')).toBe('/agent-portraits/empty.webp')
  })
  it('방향성 기호(? · Zzz · ✕ · ✓)가 든 동작만 오른쪽 줄 좌우 반전을 되돌린다', () => {
    for (const a of ['blocked', 'stale', 'rejected', 'done'] as const) {
      act(() => root.render(<Sprite character="cat" anim={a} />))
      expect((host.querySelector('[data-sprite]') as HTMLElement).dataset.glyph).toBe('1')
    }
    for (const a of ['typing', 'design', 'verify', 'refactor', 'idle_coffee', 'idle_stretch', 'idle_look', 'waiting', 'empty'] as const) {
      act(() => root.render(<Sprite character="cat" anim={a} />))
      expect((host.querySelector('[data-sprite]') as HTMLElement).dataset.glyph).toBeUndefined()
    }
  })
  it('done 은 정지 포즈(still)로, waiting 은 블루프린트 고스트(ghost)로 그린다', () => {
    act(() => root.render(<Sprite character="cat" anim="done" />))
    const d = host.querySelector('[data-sprite]') as HTMLElement
    expect(d.dataset.character).toBe('cat')
    expect(d.dataset.still).toBe('1')
    expect(d.dataset.anim).toBe('done')
    expect(d.querySelector('img')?.getAttribute('src')).toBe('/agent-portraits/cat-relax.webp')
    act(() => root.render(<Sprite character="dog" anim="waiting" />))
    const w = host.querySelector('[data-sprite]') as HTMLElement
    expect(w.dataset.character).toBe('dog')
    expect(w.dataset.ghost).toBe('1')
    expect(w.dataset.still).toBeUndefined()
    expect(w.querySelector('img')?.getAttribute('src')).toBe('/agent-portraits/p08-work.webp')
  })
  it('reduceMotion 이면 정지 표식', () => {
    act(() => root.render(<Sprite character="cat" anim="typing" reduceMotion />))
    expect((host.querySelector('[data-sprite]') as HTMLElement).dataset.still).toBe('1')
  })
  it('5종 캐릭터 × 13종 동작 조합이 모두 예외 없이 포트레이트와 오버레이를 그린다', () => {
    const chars = ['bot', 'cat', 'dog', 'human_m', 'human_f'] as const
    const anims = ['typing', 'design', 'verify', 'refactor', 'idle_coffee', 'idle_stretch', 'idle_look', 'blocked', 'stale', 'rejected', 'done', 'waiting', 'empty'] as const
    for (const c of chars) {
      for (const a of anims) {
        act(() => root.render(<Sprite character={c} anim={a} />))
        expect(host.querySelector('[data-sprite] img')?.getAttribute('src')).toMatch(/^\/agent-portraits\/.+\.webp$/)
        expect(host.querySelector('[data-sprite] svg')).not.toBeNull()
      }
    }
  })
  it('seed 가 주어지면 전체 PORTRAIT_POOL 에서 결정적으로 배정한다 — 같은 seed 는 늘 같은 인물, 풀 전체가 쓰인다', () => {
    const a = pickPortrait('cat', 'jerry/mbp/w1')
    const b = pickPortrait('dog', 'jerry/mbp/w1')
    expect(a.id).toBe(b.id)
    const seen = new Set<string>()
    const sampleCount = Math.max(40, PORTRAIT_POOL.length * 10)
    for (let i = 1; i <= sampleCount; i++) seen.add(pickPortrait('cat', `team/pc/w${i}`).id)
    expect(seen.size).toBe(PORTRAIT_POOL.length)
    act(() => root.render(<Sprite character="cat" anim="typing" seed="jerry/mbp/w1" />))
    expect((host.querySelector('[data-sprite]') as HTMLElement).dataset.portrait).toBe(a.id)
  })
  it('PORTRAIT_POOL 의 모든 인물 ID 는 유일하고 등록된 WebP 파일이 public/ 아래에 실제로 존재한다', () => {
    const ids = new Set(PORTRAIT_POOL.map(p => p.id))
    expect(ids.size).toBe(PORTRAIT_POOL.length)
    for (const p of PORTRAIT_POOL) {
      for (const rel of [p.work, p.relax, p.blocked, p.stale].filter((v): v is string => Boolean(v))) {
        expect(existsSync(join(process.cwd(), 'public', rel.replace(/^\/+/, '')))).toBe(true)
      }
    }
  })
})

describe('입체 인물', () => {
  const photos = PORTRAIT_POOL.flatMap(p => [p.work, p.relax, p.blocked, p.stale].filter((v): v is string => Boolean(v)))
  it('풀의 모든 사진에 좌표와 자료 파일 셋이 있고, 쓰지 않는 자료는 남아 있지 않다', () => {
    const names = photos.map(p => liveName(p))
    expect(names).not.toContain(null)
    expect(Object.keys(LIVE_PORTRAITS).sort()).toEqual([...new Set(names)].sort())
    for (const n of names) for (const f of ['', '-map', '-bg']) expect(existsSync(join(process.cwd(), 'public/agent-portraits/live', `${n}${f}.webp`))).toBe(true)
  })
  it('손을 흔드는 사진에는 손목과 거리값이 있다 — 없으면 화면 구석을 축으로 팔이 일그러진다', () => {
    for (const [n, s] of Object.entries(LIVE_PORTRAITS)) {
      expect(s.hands.length).toBeGreaterThan(0)
      if (n.endsWith('-blocked')) { expect(s.wrist).toBeDefined(); expect(s.handZ).toBeGreaterThan(0) }
    }
  })
  it('사진에 없는 동작은 시키지 않는다', () => {
    expect(liveMotion('blocked', 'cat-blocked')).toBe('wave')
    expect(liveMotion('blocked', 'p12-work')).toBe('calm')
    expect(liveMotion('idle_coffee', 'cat-relax')).toBe('sip')
    expect(liveMotion('idle_coffee', 'p12-work')).toBe('calm')
    expect(liveMotion('typing', 'p12-work')).toBe('type')
    expect(liveMotion('stale', 'p12-work')).toBe('sleep')
  })
  it('크기와 상관없이 캔버스를 겹치고, 멈춘 동작·빈자리·선행 대기에는 겹치지 않는다', () => {
    act(() => root.render(<Sprite fill character="cat" anim="typing" />))
    expect(host.querySelector('canvas')?.dataset.live).toBe('cat-work')
    act(() => root.render(<Sprite character="cat" anim="typing" />))
    expect(host.querySelector('canvas')?.dataset.live).toBe('cat-work')
    expect(host.querySelector('canvas')?.dataset.ready).toBeUndefined()
    expect(host.querySelector('img')).not.toBeNull()
    for (const a of ['done', 'empty', 'waiting'] as const) {
      act(() => root.render(<Sprite character="cat" anim={a} />))
      expect(host.querySelector('canvas')).toBeNull()
    }
    act(() => root.render(<Sprite character="cat" anim="typing" reduceMotion />))
    expect(host.querySelector('canvas')).toBeNull()
  })
})

describe('SeatCard', () => {
  it('책상 버튼에 코드·이름·메타·상태가 있고 클릭하면 orderId 로 선택된다', () => {
    let picked = ''
    act(() => root.render(<SeatCard seat={seat()} side="left" selected={false} nowMs={NOW} busy={false} onSelect={id => { picked = id }} onOp={() => {}} />))
    const btn = host.querySelector('button') as HTMLButtonElement
    expect(btn.getAttribute('aria-pressed')).toBe('false')
    expect(btn.textContent).toContain('TSK-04-02')
    expect(btn.textContent).toContain('주문 상세')
    expect(btn.textContent).toContain('hong/mbp/w1 · 42초 전')
    expect((host.querySelector('[data-state]') as HTMLElement).dataset.state).toBe('ACTIVE')
    act(() => btn.click())
    expect(picked).toBe('11111111-1111-4111-8111-111111111111')
  })
  it('상태 표지는 아이콘 하나로 갈렸다 — BLOCKED 는 질문도 같이 보인다', () => {
    act(() => root.render(<SeatCard seat={seat({ state: 'BLOCKED', note: '어느 DB?' })} side="right" selected nowMs={NOW} busy={false} onSelect={() => {}} onOp={() => {}} />))
    expect((host.querySelector('[data-mark]') as HTMLElement).dataset.mark).toBe('BLOCKED')
    expect(host.textContent).toContain('어느 DB?')
    act(() => root.render(<SeatCard seat={seat({ state: 'STALE' })} side="right" selected={false} nowMs={NOW} busy={false} onSelect={() => {}} onOp={() => {}} />))
    expect((host.querySelector('[data-mark]') as HTMLElement).dataset.mark).toBe('STALE')
    act(() => root.render(<SeatCard seat={seat({ state: 'OFFLINE' })} side="right" selected={false} nowMs={NOW} busy={false} onSelect={() => {}} onOp={() => {}} />))
    expect((host.querySelector('[data-mark]') as HTMLElement).dataset.mark).toBe('OFFLINE')
    // 빈자리에는 표지가 없다
    act(() => root.render(<SeatCard seat={seat({ state: 'READY' })} side="left" selected={false} nowMs={NOW} busy={false} onSelect={() => {}} onOp={() => {}} />))
    expect(host.querySelector('[data-mark]')).toBeNull()
  })

  it('상태에 맞는 결재 버튼이 좌석에 붙는다 — 승인 대기는 승인·반려, 업무 중은 중단, 빈자리는 없다', () => {
    const seen: string[] = []
    act(() => root.render(<SeatCard seat={seat({ state: 'WAIT' })} side="left" selected={false} nowMs={NOW} busy={false} onSelect={() => {}} onOp={(_s, k) => { seen.push(k) }} />))
    expect([...host.querySelectorAll('[data-seat-op]')].map(b => (b as HTMLElement).dataset.seatOp)).toEqual(['approve', 'reject'])
    act(() => (host.querySelector('[data-seat-op="approve"]') as HTMLButtonElement).click())
    expect(seen).toEqual(['approve'])
    act(() => root.render(<SeatCard seat={seat({ state: 'ACTIVE' })} side="left" selected={false} nowMs={NOW} busy={false} onSelect={() => {}} onOp={() => {}} />))
    expect([...host.querySelectorAll('[data-seat-op]')].map(b => (b as HTMLElement).dataset.seatOp)).toEqual(['stop'])
    act(() => root.render(<SeatCard seat={seat({ state: 'READY' })} side="left" selected={false} nowMs={NOW} busy={false} onSelect={() => {}} onOp={() => {}} />))
    expect(host.querySelectorAll('[data-seat-op]')).toHaveLength(0)
  })

  it('완료는 체크 표지, 선행 대기는 모래시계 표지 — 다른 사유의 READY 는 표지가 없다', () => {
    act(() => root.render(<SeatCard seat={seat({ state: 'DONE', anim: 'done' })} side="left" selected={false} nowMs={NOW} busy={false} onSelect={() => {}} onOp={() => {}} />))
    expect(host.querySelector('[data-mark="DONE"]')).not.toBeNull()
    act(() => root.render(<SeatCard seat={seat({ state: 'READY', anim: 'waiting', waitReason: { kind: 'dependency', label: '선행 대기', text: '' } })} side="left" selected={false} nowMs={NOW} busy={false} onSelect={() => {}} onOp={() => {}} />))
    expect(host.querySelector('[data-mark="waiting"]')?.getAttribute('title')).toBe('선행 대기')
    act(() => root.render(<SeatCard seat={seat({ state: 'READY', anim: 'empty', waitReason: { kind: 'pickup', label: '착수 대기', text: '' } })} side="left" selected={false} nowMs={NOW} busy={false} onSelect={() => {}} onOp={() => {}} />))
    expect(host.querySelector('[data-mark]')).toBeNull()
  })
  it('처리 중이면 결재 바가 잠긴다', () => {
    act(() => root.render(<SeatCard seat={seat({ state: 'WAIT' })} side="left" selected={false} nowMs={NOW} busy onSelect={() => {}} onOp={() => {}} />))
    for (const b of host.querySelectorAll('[data-seat-op]')) expect((b as HTMLButtonElement).disabled).toBe(true)
  })

  it('자격이 없으면 결재 버튼이 비활성이고 이유가 붙는다 — 반려는 담당자 본인도 할 수 있다', () => {
    act(() => root.render(<SeatCard seat={seat({ state: 'WAIT', canManage: false, assigneeMine: false })} side="left" selected={false} nowMs={NOW} busy={false} onSelect={() => {}} onOp={() => {}} />))
    expect((host.querySelector('[data-seat-op="approve"]') as HTMLButtonElement).disabled).toBe(true)
    expect((host.querySelector('[data-seat-op="approve"]') as HTMLButtonElement).title).toContain('권한이 없습니다')
    act(() => root.render(<SeatCard seat={seat({ state: 'WAIT', canManage: false, assigneeMine: true })} side="left" selected={false} nowMs={NOW} busy={false} onSelect={() => {}} onOp={() => {}} />))
    expect((host.querySelector('[data-seat-op="approve"]') as HTMLButtonElement).disabled).toBe(true)
    expect((host.querySelector('[data-seat-op="reject"]') as HTMLButtonElement).disabled).toBe(false)
  })
})

describe('seatMetaLine · STATE_LABEL', () => {
  it('상태별 문구', () => {
    const ko = (k: DictKey) => translate(k)
    expect(seatMetaLine(seat(), NOW, ko)).toBe('hong/mbp/w1 · 42초 전')
    expect(seatMetaLine(seat({ state: 'STALE' }), NOW, ko)).toBe('hong/mbp/w1 · 무응답 42초 전')
    expect(seatMetaLine(seat({ state: 'OFFLINE', phase: 'build' }), NOW, ko)).toBe('구현 단계에서 끊김 · 42초 전')
    expect(seatMetaLine(seat({ state: 'WAIT' }), NOW, ko)).toBe('승인 대기')
    expect(seatMetaLine(seat({ state: 'READY', agent: null }), NOW, ko)).toBe('미착수')
    expect(seatMetaLine(seat({ state: 'READY', agent: null, waitReason: { kind: 'agent_off', label: '에이전트 꺼짐', text: '…' } }), NOW, ko)).toBe('에이전트 꺼짐')
    expect(seatMetaLine(seat({ state: 'BLOCKED' }), NOW, ko)).toBe('hong/mbp/w1 · 결정 대기')
    expect(ko(STATE_LABEL.REJECTED)).toBe('반려 · 재작업')
  })
})

const zone = (over: Partial<Zone>): Zone => ({ key: 'z', code: 'WP-04', name: '주문 관리', seats: [], summary: { work: 0, wait: 0, ready: 0, done: 0 }, ...over })
const emptySeat = (n: number): Seat => seat({ orderId: `e${n}`, id8: `e${n}`, code: `TSK-05-0${n}`, name: `빈 항목 ${n}`, state: 'READY', phase: 'design', anim: 'empty', agent: null, progress: 0, lastSignalAt: null, heartbeatAt: null, heartbeatPhase: null })
const floor = (zones: Zone[]): Floor => ({ id: 'p1', name: 'proj-a', zones, seatCount: zones.reduce((n, z) => n + z.seats.length, 0), doneCount: 0, watchers: [] })

describe('ZoneBlock', () => {
  it('onFold 가 있으면 접기 버튼을 그리고 누르면 호출된다', () => {
    let folded = 0
    act(() => root.render(<ZoneBlock zone={zone({ seats: [emptySeat(1)], summary: { work: 0, wait: 0, ready: 1, done: 0 } })} selectedId={null} nowMs={NOW} busyOrderId={null} onSelect={() => {}} onOp={() => {}} onFold={() => { folded++ }} />))
    const fold = host.querySelector('button[aria-label="구역 접기"]') as HTMLButtonElement
    expect(fold).not.toBeNull()
    act(() => fold.click())
    expect(folded).toBe(1)
  })
  it('onFold 가 없으면 접기 버튼이 없다', () => {
    act(() => root.render(<ZoneBlock zone={zone({ seats: [seat()], summary: { work: 1, wait: 0, ready: 0, done: 0 } })} selectedId={null} nowMs={NOW} busyOrderId={null} onSelect={() => {}} onOp={() => {}} />))
    expect(host.querySelector('button[aria-label="구역 접기"]')).toBeNull()
  })
})

describe('FloorCard — 모든 구역은 기본 펼침이고, 접으면 아이콘이 된다(2026-09-19)', () => {
  const busy = zone({ key: 'a', code: 'WP-04', name: '주문 관리', seats: [seat({ state: 'WAIT', phase: 'reported', anim: 'idle_coffee' })], summary: { work: 0, wait: 1, ready: 0, done: 0 } })
  const empty = zone({ key: 'b', code: 'WP-05', name: '재고 관리', seats: [emptySeat(1), emptySeat(2)], summary: { work: 0, wait: 0, ready: 2, done: 0 } })
  const foldOf = (code: string) => [...host.querySelectorAll('button[aria-label="구역 접기"]')].find(b => b.parentElement?.textContent?.includes(code)) as HTMLButtonElement

  it('빈 구역도 처음부터 책상을 그린다 — 접힌 구역 아이콘 줄이 없다', () => {
    act(() => root.render(<FloorCard floor={floor([busy, empty])} selectedId={null} nowMs={NOW} busyOrderId={null} onSelect={() => {}} onOp={() => {}} />))
    expect(host.querySelector('button[aria-label^="TSK-04-02"]')).not.toBeNull()
    expect(host.querySelector('button[aria-label^="TSK-05-01"]')).not.toBeNull()
    expect(host.querySelector('button[aria-expanded="false"]')).toBeNull()
    expect(host.querySelector('[aria-label="접힌 구역"]')).toBeNull()
  })
  it('빈 구역을 접으면 빈자리 수를 단 아이콘이 되고, 아이콘을 누르면 다시 펼쳐진다', () => {
    act(() => root.render(<FloorCard floor={floor([busy, empty])} selectedId={null} nowMs={NOW} busyOrderId={null} onSelect={() => {}} onOp={() => {}} />))
    act(() => foldOf('WP-05').click())
    expect(host.querySelector('button[aria-label^="TSK-05-01"]')).toBeNull()
    const icon = host.querySelector('button[aria-expanded="false"]') as HTMLButtonElement
    expect(icon.getAttribute('aria-label')).toContain('WP-05')
    expect(icon.getAttribute('aria-label')).toContain('2 빈자리')
    expect(icon.textContent).toContain('2')
    act(() => icon.click())
    expect(host.querySelector('button[aria-label^="TSK-05-01"]')).not.toBeNull()
    expect(host.querySelector('button[aria-expanded="false"]')).toBeNull()
  })
  it('빈 구역의 좌석이 선택되어 있으면 펼쳐져 있다', () => {
    act(() => root.render(<FloorCard floor={floor([busy, empty])} selectedId="e2" nowMs={NOW} busyOrderId={null} onSelect={() => {}} onOp={() => {}} />))
    expect(host.querySelector('button[aria-label^="TSK-05-02"]')).not.toBeNull()
    expect(host.querySelector('button[aria-expanded="false"]')).toBeNull()
  })
  it('접힌 구역 아이콘은 빈 구역 empty, 승인 대기 구역 wait, 진행 중 구역 work 표시가 붙는다', () => {
    const working = zone({ key: 'c', code: 'WP-06', name: '배포', seats: [seat({ orderId: 'w1', id8: 'w1', code: 'TSK-06-01' })], summary: { work: 1, wait: 0, ready: 0, done: 0 } })
    act(() => root.render(<FloorCard floor={floor([busy, working, empty])} selectedId={null} nowMs={NOW} busyOrderId={null} onSelect={() => {}} onOp={() => {}} />))
    // 펼쳐진 구역마다 접기 버튼이 있다(빈 구역 포함)
    expect(host.querySelectorAll('button[aria-label="구역 접기"]')).toHaveLength(3)
    act(() => (host.querySelector('button[data-floor-fold-all]') as HTMLButtonElement).click())
    const icons = [...host.querySelectorAll('button[aria-expanded="false"]')] as HTMLButtonElement[]
    const byCode = (code: string) => icons.find(b => (b.getAttribute('aria-label') || '').startsWith(code))!
    expect(byCode('WP-04').dataset.kind).toBe('wait')
    expect(byCode('WP-04').getAttribute('aria-label')).toContain('1 승인 대기')
    expect(byCode('WP-06').dataset.kind).toBe('work')
    expect(byCode('WP-06').getAttribute('aria-label')).toContain('1 진행')
    expect(byCode('WP-05').dataset.kind).toBe('empty')
    act(() => byCode('WP-04').click())
    expect(host.querySelector('button[aria-label^="TSK-04-02"]')).not.toBeNull()
  })
})

describe('FloorCard — 접기는 선택을 풀고, 층 단위 모두 펼치기/접기', () => {
  const busy = zone({ key: 'a', code: 'WP-04', name: '주문 관리', seats: [seat({ state: 'WAIT', phase: 'reported', anim: 'idle_coffee' })], summary: { work: 0, wait: 1, ready: 0, done: 0 } })
  const empty = zone({ key: 'b', code: 'WP-05', name: '재고 관리', seats: [emptySeat(1), emptySeat(2)], summary: { work: 0, wait: 0, ready: 2, done: 0 } })
  const foldOf = (code: string) => [...host.querySelectorAll('button[aria-label="구역 접기"]')].find(b => b.parentElement?.textContent?.includes(code)) as HTMLButtonElement
  it('선택된 좌석이 든 구역을 접으면 onSelect(null) 이 불리고, 선택이 풀리면 아이콘으로 접힌다', () => {
    const onSelect = vi.fn()
    act(() => root.render(<FloorCard floor={floor([busy, empty])} selectedId="e2" nowMs={NOW} busyOrderId={null} onSelect={onSelect} onOp={() => {}} />))
    act(() => foldOf('WP-05').click())
    expect(onSelect).toHaveBeenCalledWith(null)
    act(() => root.render(<FloorCard floor={floor([busy, empty])} selectedId={null} nowMs={NOW} busyOrderId={null} onSelect={onSelect} onOp={() => {}} />))
    expect(host.querySelector('button[aria-label^="TSK-05-02"]')).toBeNull()
    expect(host.querySelector('button[aria-expanded="false"]')).not.toBeNull()
  })
  it('선택이 없는 구역을 접을 때는 onSelect 를 부르지 않는다', () => {
    const onSelect = vi.fn()
    act(() => root.render(<FloorCard floor={floor([busy, empty])} selectedId={null} nowMs={NOW} busyOrderId={null} onSelect={onSelect} onOp={() => {}} />))
    act(() => foldOf('WP-04').click())
    expect(onSelect).not.toHaveBeenCalled()
  })
  it('모두 접기 → 전 구역 아이콘(선택도 해제), 모두 펼치기 → 전 구역 책상', () => {
    const onSelect = vi.fn()
    act(() => root.render(<FloorCard floor={floor([busy, empty])} selectedId="e2" nowMs={NOW} busyOrderId={null} onSelect={onSelect} onOp={() => {}} />))
    act(() => (host.querySelector('button[data-floor-fold-all]') as HTMLButtonElement).click())
    expect(onSelect).toHaveBeenCalledWith(null)
    act(() => root.render(<FloorCard floor={floor([busy, empty])} selectedId={null} nowMs={NOW} busyOrderId={null} onSelect={onSelect} onOp={() => {}} />))
    expect(host.querySelectorAll('button[aria-expanded="false"]')).toHaveLength(2)
    expect(host.querySelectorAll('button[aria-label="구역 접기"]')).toHaveLength(0)
    act(() => (host.querySelector('button[data-floor-expand-all]') as HTMLButtonElement).click())
    expect(host.querySelectorAll('button[aria-expanded="false"]')).toHaveLength(0)
    expect(host.querySelectorAll('button[aria-label="구역 접기"]')).toHaveLength(2)
    expect(host.querySelector('button[aria-label^="TSK-05-01"]')).not.toBeNull()
  })
})
