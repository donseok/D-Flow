// @vitest-environment jsdom
// 3D 보기 — 장면(three.js)은 가짜로 바꾸고, 자리를 어떻게 넘기고 무엇을 여는지를 본다.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Roster, RosterDesk } from '@/lib/domain/agentRoster'
import type { OfficeSceneOptions } from '@/components/agents/office3dScene'
import { LocaleProvider } from '@/components/providers/LocaleProvider'

const scene = vi.hoisted(() => ({ opt: null as unknown, fail: false, setDesks: vi.fn(), focus: vi.fn(), zoom: vi.fn(), dispose: vi.fn() }))
vi.mock('@/components/agents/office3dScene', () => ({
  createOfficeScene: (opt: unknown) => { if (scene.fail) throw new Error('webgl 없음'); scene.opt = opt; return scene },
}))
import { MAX_DESKS, Office3D, officeDesks } from '@/components/agents/Office3D'

const NOW = Date.parse('2026-12-23T03:00:00Z')
const seat = (n: number, over: object = {}) => ({ orderId: `o${n}`, code: `T-${n}`, name: `작업 ${n}`, state: 'ACTIVE', phase: 'build', anim: 'typing', character: 'cat', progress: 40, agent: 'a', lastSignalAt: null, note: null, ...over })
const desk = (n: number, kind: string, over: object = {}) => ({ key: `d${n}`, slot: `w${n}`, raw: `r${n}`, label: `팀원 ${n}`, kind, seat: kind === 'empty' ? null : seat(n, over), watcher: null }) as unknown as RosterDesk
const roster = (desks: RosterDesk[]) => ({ hosts: [{ id: 'h', label: 'hong/mbp', desks, watcher: null, conforming: true }] }) as unknown as Roster

let host: HTMLDivElement, root: Root
beforeEach(() => { scene.fail = false; vi.clearAllMocks(); host = document.createElement('div'); document.body.append(host); root = createRoot(host) })
afterEach(() => { act(() => root.unmount()); host.remove() })
const show = async (r: Roster, onSelect = vi.fn(), onLeave = vi.fn()) => {
  await act(async () => { root.render(<LocaleProvider><Office3D roster={r} nowMs={NOW} timeZone="Asia/Seoul" onSelect={onSelect} onLeave={onLeave} /></LocaleProvider>) })
  await act(async () => { await vi.dynamicImportSettled() })
  return { onSelect, onLeave }
}

describe('3D 보기', () => {
  it('일하는 자리는 인물과 켜진 화면으로, 빈자리는 의자만 앉힌다', async () => {
    await show(roster([desk(1, 'member'), desk(2, 'empty')]))
    const sent = scene.setDesks.mock.calls.at(-1)![0]
    expect(sent[0]).toMatchObject({ key: 'd1', screen: 'work', person: { motion: 'type', eyesClosed: false } })
    expect(sent[1]).toMatchObject({ key: 'd2', screen: 'off', person: null })
    expect(host.querySelector('[data-office3d-desk="w1"]')?.textContent).toBe('팀원 1구현')
  })
  it('이름표를 누르거나 장면에서 책상을 누르면 다가가고 상세 카드를 연다. 빈자리는 다가가기만 한다', async () => {
    const { onSelect } = await show(roster([desk(1, 'member'), desk(2, 'empty')]))
    act(() => (host.querySelector('[data-office3d-desk="w1"]') as HTMLButtonElement).click())
    expect(scene.focus).toHaveBeenLastCalledWith('d1'); expect(onSelect).toHaveBeenLastCalledWith('o1')
    act(() => (scene.opt as OfficeSceneOptions).onPick('d2'))
    expect(scene.focus).toHaveBeenLastCalledWith('d2'); expect(onSelect).toHaveBeenCalledTimes(1)
  })
  it('장면을 열지 못하면 안내하고 에이전트 보기로 보낸다', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    scene.fail = true
    const { onLeave } = await show(roster([desk(1, 'member')]))
    act(() => (host.querySelector('[data-office3d-failed] button') as HTMLButtonElement).click())
    expect(onLeave).toHaveBeenCalledOnce(); expect(warn).toHaveBeenCalled(); warn.mockRestore()
  })
  it('화면을 떠나면 장면을 정리한다', async () => {
    await show(roster([desk(1, 'member')]))
    act(() => root.render(<div />))
    expect(scene.dispose).toHaveBeenCalledOnce()
  })
  it('자리가 많으면 일하는 자리부터 앉히고 남은 수를 센다', () => {
    const many = [...Array.from({ length: MAX_DESKS }, (_, i) => desk(i, 'empty')), desk(900, 'member'), desk(901, 'resting')]
    const { shown, hidden } = officeDesks(roster(many))
    expect(shown).toHaveLength(MAX_DESKS); expect(hidden).toBe(2)
    expect(shown.map(x => x.desk.key)).toEqual(expect.arrayContaining(['d900', 'd901']))
  })
})
