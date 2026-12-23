import { formatDayIn, formatStampIn } from '@/lib/i18n/format'
import type { Seat, Seatmap } from './seatmap'
import type { UnmetDepend } from './waitReason'

type Task = { project: string; seat: Seat }
type Barrier = {
  project: string
  projectId: string
  dependency: UnmetDepend
  waiting: Task[]
}
type Update = Task & { at: string; kind: 'completion' | 'progress'; summary: string }

/** 필터를 통과한 좌석만 집계한다. 후속 작업 하나가 여러 선행 작업을 기다릴 수 있다. */
export function buildOfficeBrief(map: Seatmap, timeZone: string) {
  const stamp = formatStampIn(map.fetchedAt, timeZone)
  const today = stamp.slice(0, 10)
  const updates: Update[] = []
  const attention: Task[] = []
  const next: Task[] = []
  const barriers = new Map<string, Barrier>()
  const waiting = new Set<string>()
  for (const floor of map.floors) {
    for (const zone of floor.zones) {
      for (const seat of zone.seats) {
        const task = { project: floor.name, seat }
        const { state, waitReason, lastReport, completionReportedAt } = seat
        // 승인 완료 좌석은 말풍선용 lastReport가 없어도 완료 보고 시각·요약이 남아 있다.
        const latest = completionReportedAt && (!lastReport || Date.parse(completionReportedAt) > Date.parse(lastReport.at))
          ? { at: completionReportedAt, kind: 'completion' as const, summary: seat.completionSummary ?? '' }
          : lastReport
        if (latest && formatDayIn(latest.at, timeZone) === today) updates.push({ ...task, ...latest })
        if (state === 'BLOCKED' || state === 'STALE' || state === 'OFFLINE' || state === 'REJECTED' || waitReason?.kind === 'agent_off' || waitReason?.kind === 'unassigned') attention.push(task)
        if (state !== 'READY') continue
        if (waitReason?.kind === 'pickup') next.push(task)
        if (waitReason?.kind !== 'dependency') continue
        const taskKey = JSON.stringify([floor.id, seat.itemId ?? seat.orderId])
        if (waiting.has(taskKey)) continue
        waiting.add(taskKey)
        const seen = new Set<string>()
        for (const dependency of waitReason.unmet ?? []) {
          if (seen.has(dependency.ref)) continue
          seen.add(dependency.ref)
          const key = JSON.stringify([floor.id, dependency.ref])
          const group = barriers.get(key) ?? { project: floor.name, projectId: floor.id, dependency, waiting: [] as Task[] }
          group.waiting.push(task)
          barriers.set(key, group)
        }
      }
    }
  }
  updates.sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
  return {
    stamp, updates, attention, next, waitingCount: waiting.size,
    barriers: [...barriers.values()].sort((a, b) => b.waiting.length - a.waiting.length || a.dependency.ref.localeCompare(b.dependency.ref)),
  }
}
