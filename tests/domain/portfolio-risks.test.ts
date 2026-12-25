// 아침 현황판의 위험 줄(설계 2026-12-25 §3) — 빨강·노랑에는 반드시 보이는 이유가 있다.
import { describe, expect, it } from 'vitest'
import { calendarOf } from '@/lib/domain/calendar'
import { buildExecSummary } from '@/lib/domain/dashboard'
import { computeTree } from '@/lib/domain/rollup'
import { collectLeaves } from '@/lib/domain/tree'
import { detectRiskSignals } from '@/lib/domain/riskSignals'
import { boardCounts, buildRiskLines, milestoneNote, riskIssueDraft } from '@/lib/domain/portfolioRisks'
import type { SnapshotPoint } from '@/lib/domain/trend'
import type { WbsRow } from '@/lib/domain/types'

const cal = calendarOf({ timezone: 'Asia/Seoul', workingDays: [1, 2, 3, 4, 5], weekStart: [{ day: 'sunday', from: null }] })
const TODAY = '2026-12-25'    // 금
const JUDGE = '2026-12-24'
const row = (over: Partial<WbsRow>): WbsRow => ({
  id: 'a', parentId: null, code: '1', sortOrder: 1, name: '작업', biz: null, deliverable: null,
  plannedStart: null, plannedEnd: null, weight: null, actualPct: null, owners: [], isOwnerSplit: false, ...over,
})
interface Opts { startDate?: string | null; endDate?: string | null; keywords?: string[]; snapshots?: SnapshotPoint[]; teams?: string[]; fresh?: boolean }
function lines(rows: WbsRow[], o: Opts = {}) {
  const items = computeTree(rows, JUDGE, cal, { subActTeamOrder: new Map() })
  const startDate = o.startDate ?? null, endDate = o.endDate ?? null, keywords = o.keywords ?? []
  const exec = buildExecSummary(items, { startDate, endDate, today: TODAY }, keywords)
  const { signals } = detectRiskSignals({ items, today: TODAY, realToday: TODAY, snapshots: o.snapshots ?? [], startDate, endDate, minuteSignals: [], teams: o.teams ?? [] })
  return { items, exec, signals, out: buildRiskLines({ items, today: TODAY, endDate, exec, signals, milestoneKeywords: keywords, newSince: o.fresh === false ? null : JUDGE }) }
}
const keys = (ls: { key: string }[]) => ls.map((l) => l.key)

describe('기한 지남과 뒤처짐을 나눈다', () => {
  const rows = [
    row({ id: 'old', code: '1', name: '오래 지난 작업', plannedStart: '2026-12-01', plannedEnd: '2026-12-10', actualPct: 50 }),
    row({ id: 'new', code: '2', name: '어제 지난 작업', plannedStart: '2026-12-21', plannedEnd: '2026-12-24', actualPct: 90 }),
    row({ id: 'late', code: '3', name: '뒤처진 작업', plannedStart: '2026-12-21', plannedEnd: '2026-12-28', actualPct: 10 }),
    row({ id: 'soon', code: '4', name: '계획대로 임박', plannedStart: '2026-12-21', plannedEnd: '2026-12-25', actualPct: 80 }),
    row({ id: 'done', code: '5', name: '끝난 작업', plannedStart: '2026-12-01', plannedEnd: '2026-12-10', actualPct: 100 }),
  ]
  it('건수 — 기한 지남 2 · 뒤처짐 1 · 임박 2', () => {
    expect(boardCounts(collectLeaves(lines(rows).items), TODAY)).toEqual({ overdue: 2, behind: 1, dueSoon: 2 })
  })
  it('기한 지난 줄 — 오래된 것부터, 직전 근무일에 넘긴 것만 새로 1건', () => {
    const l = lines(rows).out.find((x) => x.key === 'overdue_accumulation')!
    expect(l.title).toBe('기한 지난 작업 2건')
    expect(l.fresh).toBe(1)
    expect(l.tasks.map((t) => [t.id, t.overdueDays, t.isNew])).toEqual([['old', 15, false], ['new', 1, true]])
    expect(l.detail).toContain('가장 오래된 것 15일 지남')
  })
  it('뒤처진 줄 — 기한이 남은 작업만, 임박 건수를 함께 적는다', () => {
    const l = lines(rows).out.find((x) => x.key === 'behind')!
    expect(l.title).toBe('계획보다 뒤처진 작업 1건')
    expect(l.tasks.map((t) => t.id)).toEqual(['late'])
    expect(l.detail).toContain('7일 안에 기한 1건')
  })
  it('기준일을 고정한 프로젝트(newSince null)는 새로 넘긴 작업을 세지 않는다', () => {
    const l = lines(rows, { fresh: false }).out.find((x) => x.key === 'overdue_accumulation')!
    expect(l.fresh).toBe(0)
    expect(l.tasks.every((t) => !t.isNew)).toBe(true)
  })
  it('주말에 기한이 든 작업은 월요일 전에도 새로 넘긴 것으로 한 번 잡힌다 — [시작일, 오늘) 경계', () => {
    const at = (end: string) => lines([row({ plannedStart: '2026-12-21', plannedEnd: end, actualPct: 0 })]).out.find((x) => x.key === 'overdue_accumulation')
    expect(at('2026-12-23')!.fresh).toBe(0)
    expect(at('2026-12-24')!.fresh).toBe(1)
    expect(at('2026-12-25')).toBeUndefined()     // 오늘이 기한이면 아직 지나지 않았다
  })
})

describe('줄마다 이유', () => {
  it('뒤처진 작업 4건이면 위험, 기한 지난 줄이 함께 있으면 뒤처진 줄은 주의', () => {
    const late = (id: string) => row({ id, code: id, sortOrder: Number(id), plannedStart: '2026-12-21', plannedEnd: '2027-02-26', actualPct: 0, name: `작업 ${id}` })
    const only = lines(['1', '2', '3', '4'].map(late)).out
    expect(only.find((l) => l.key === 'behind')).toMatchObject({ severity: 'red', title: '계획보다 뒤처진 작업 4건' })
    const both = lines([...['1', '2', '3', '4'].map(late), row({ id: '9', code: '9', sortOrder: 9, plannedStart: '2026-12-21', plannedEnd: '2026-12-23', actualPct: 90 })]).out
    expect(both.find((l) => l.key === 'overdue_accumulation')!.severity).toBe('red')
    expect(both.find((l) => l.key === 'behind')!.severity).toBe('amber')
  })
  it('전체 진척이 뒤처지면 실적과 계획을 적는다', () => {
    const l = lines([row({ plannedStart: '2026-12-21', plannedEnd: '2026-12-31', actualPct: 10 })]).out.find((x) => x.key === 'progress_gap')!
    expect(l).toMatchObject({ severity: 'red', title: '전체 진척이 계획보다 34.4%p 뒤처짐', detail: '실적 10% · 계획 44.4%' })
  })
  it('종료일이 지난 프로젝트와 예상 종료가 늦는 프로젝트를 다르게 적는다', () => {
    const past = lines([row({ plannedStart: '2026-10-01', plannedEnd: '2026-12-20', actualPct: 90 })], { startDate: '2026-10-01', endDate: '2026-12-20' }).out
    expect(past.find((l) => l.key === 'schedule_slip')).toMatchObject({ severity: 'red', title: '종료일이 5일 지났는데 끝나지 않음' })
    const slow = lines([row({ plannedStart: '2026-10-01', plannedEnd: '2027-02-26', actualPct: 30 })], { startDate: '2026-10-01', endDate: '2027-02-26' }).out
    const s = slow.find((l) => l.key === 'schedule_slip')!
    expect(s.title).toMatch(/^예상 종료가 \d+일 늦음$/)
    expect(s.detail).toContain('계획 2027-02-26')
  })
  it('기한 지난 마일스톤은 위험이고, 가까운 마일스톤은 줄이 아니라 한 줄 이유다', () => {
    const over = lines([row({ name: '중간 보고회', plannedStart: '2026-12-20', plannedEnd: '2026-12-22', actualPct: 0 })], { keywords: ['보고회'] })
    expect(over.out.find((l) => l.key === 'milestone_overdue')).toMatchObject({ severity: 'red', title: '기한 지난 마일스톤 1건' })
    expect(milestoneNote(over.exec)).toBeNull()
    const near = lines([row({ name: '중간 보고회', plannedStart: '2026-12-30', plannedEnd: '2026-12-31', actualPct: 0 })], { keywords: ['보고회'] })
    expect(near.out).toEqual([])
    expect(near.exec.overall.signal).toBe('amber')
    expect(milestoneNote(near.exec)).toBe('마일스톤 D-6 · 중간 보고회')
  })
  it('SPI 연속 하락과 팀 과부하는 기존 신호를 그대로 옮긴다', () => {
    const rows = ['1', '2', '3'].map((id) => row({ id, code: id, sortOrder: Number(id), plannedStart: '2026-12-01', plannedEnd: '2027-01-29', actualPct: 1, owners: [{ team: 'DEV', kind: 'primary' }] }))
    const out = lines(rows, { teams: ['DEV'], snapshots: [
      { date: '2026-12-22', actual: 30, planned: 40 }, { date: '2026-12-23', actual: 30, planned: 42 }, { date: '2026-12-24', actual: 30, planned: 44 }] }).out
    expect(keys(out)).toEqual(expect.arrayContaining(['delay_trend', 'owner_overload:DEV']))
    expect(out.find((l) => l.key === 'owner_overload:DEV')!.tasks).toHaveLength(3)
  })
  it('팀 과부하의 근거는 그 팀의 끝나지 않은 작업 전부다 — 8건에서 끊기면 담당자가 한 사람인 것처럼 보인다', () => {
    const rows = Array.from({ length: 12 }, (_, i) => row({ id: `t${i}`, code: `${i}`, sortOrder: i, plannedStart: '2026-12-01', plannedEnd: '2026-12-10', actualPct: 10,
      owners: [{ team: 'DEV', kind: 'primary' }], assigneeMemberId: i < 8 ? 'kim' : 'lee' }))
    const l = lines(rows, { teams: ['DEV'] }).out.find((x) => x.key === 'owner_overload:DEV')!
    expect(l.tasks).toHaveLength(12)
    expect(riskIssueDraft(l, { judgeDay: JUDGE, sinceDay: JUDGE, sinceAt: '', nextDay: '2026-12-28', realToday: TODAY, pinned: false }).assigneeMemberIds).toEqual([])
  })
  it('위험 줄이 주의 줄보다 앞에 온다', () => {
    const out = lines([row({ plannedStart: '2026-12-01', plannedEnd: '2026-12-08', actualPct: 97 }),
      row({ id: 'b', code: '2', sortOrder: 2, plannedStart: '2026-12-21', plannedEnd: '2027-01-29', actualPct: 1 })]).out
    const order = out.map((l) => l.severity)
    expect(order).toEqual([...order].sort((a, b) => (a === b ? 0 : a === 'red' ? -1 : 1)))
    expect(order[0]).toBe('red')
  })
})

describe('빨강·노랑에는 반드시 보이는 이유가 있다(무작위 트리 2,000개)', () => {
  it('종합 신호의 심각도 이상인 줄이 있거나, 노랑이면 가까운 마일스톤 이유가 있다', () => {
    let seed = 20261225
    const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 }
    const day = (n: number) => new Date(Date.UTC(2026, 11, 25) + n * 86_400_000).toISOString().slice(0, 10)
    const seen = { red: 0, amber: 0, green: 0, top: 0 }
    for (let k = 0; k < 2000; k++) {
      const rows: WbsRow[] = []
      const phases = 1 + Math.floor(rnd() * 3)
      for (let p = 0; p < phases; p++) {
        rows.push(row({ id: `p${p}`, code: `${p}`, sortOrder: p, weight: rnd() < 0.5 ? null : Math.round(rnd() * 10) / 10 }))
        const n = 1 + Math.floor(rnd() * 5)
        for (let i = 0; i < n; i++) {
          const s = Math.floor(rnd() * 80) - 60, len = Math.floor(rnd() * 40)
          const dated = rnd() > 0.1
          rows.push(row({ id: `p${p}c${i}`, parentId: `p${p}`, code: `${p}.${i}`, sortOrder: i, name: rnd() < 0.1 ? '보고회' : '작업',
            plannedStart: dated ? day(s) : null, plannedEnd: dated ? day(s + len) : null,
            // 계획 근처의 실적(반올림 경계)과 아무 값을 섞는다
            actualPct: rnd() < 0.3 ? 100 : Math.round(rnd() * 1000) / 10 }))
        }
      }
      const { exec, out } = lines(rows, { keywords: ['보고회'], startDate: day(-70), endDate: day(Math.floor(rnd() * 60) - 10), teams: [] })
      const s = exec.overall.signal
      if (s === 'red') { seen.red++; expect(out.some((l) => l.severity === 'red'), JSON.stringify({ exec, out })).toBe(true) }
      else if (s === 'amber') { seen.amber++; expect(out.length > 0 || milestoneNote(exec) !== null, JSON.stringify({ exec, out })).toBe(true) }
      else seen.green++
      if (keys(out).includes('top_phase')) seen.top++
      expect(new Set(keys(out)).size).toBe(out.length)
      expect(out.every((l) => l.title && l.detail)).toBe(true)
    }
    expect(seen.red).toBeGreaterThan(50)
    expect(seen.amber).toBeGreaterThan(20)
    expect(seen.green).toBeGreaterThan(5)
  })
})

describe('riskIssueDraft — 등록 폼의 초깃값', () => {
  const rows = [row({ id: 'x', code: '1.2', name: '화면 설계', plannedStart: '2026-12-01', plannedEnd: '2026-12-10', actualPct: 50, assigneeMemberId: 'm1' })]
  const line = lines(rows).out.find((l) => l.key === 'overdue_accumulation')!
  const basis = { judgeDay: JUDGE, sinceDay: JUDGE, sinceAt: '', nextDay: '2026-12-28', realToday: '2026-12-25', pinned: false }
  it('제목·근거 작업·다음 근무일 기한을 채우고, 담당이 한 사람뿐이면 그 사람을 넣는다', () => {
    const d = riskIssueDraft(line, basis)
    expect(d).toMatchObject({ title: '기한 지난 작업 1건', dueDate: '2026-12-28', assigneeMemberIds: ['m1'], severity: 'high' })
    expect(d.body).toContain('2026-12-24까지의 계획으로 판정')
    expect(d.body).toContain('- 1.2 화면 설계 — 기한 2026-12-10 (15일 지남), 실적 50%')
  })
  it('담당이 여럿이면 비워 둔다 — 고르는 것은 사람이다', () => {
    const two = lines([...rows, row({ id: 'y', code: '2', plannedStart: '2026-12-01', plannedEnd: '2026-12-11', actualPct: 0, assigneeMemberId: 'm2' })]).out.find((l) => l.key === 'overdue_accumulation')!
    expect(riskIssueDraft(two, basis).assigneeMemberIds).toEqual([])
  })
})
