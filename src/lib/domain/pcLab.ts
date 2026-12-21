import { ownsPcClaim } from './agentPc'
import { tokenUsable } from './agentToken'
import { canTransition, predecessorReachedFor, validateReport, type AgentOrderStatus } from './agentWork'
import { canApproveCompletion } from './authz'
import { deriveSeatState, OFFLINE_MS } from './seatState'

/** 브라우저에서 한 번에 그리는 실습 범위. 실제 프로젝트나 등록에는 적용하지 않는다. */
export function parsePcCounts(raw: string): number[] | null {
  const parts = raw.split(',').map(n => n.trim())
  if (parts.some(n => !/^[1-9]\d*$/.test(n))) return null
  const counts = parts.map(Number)
  return counts.reduce((a,b) => a + b, 0) <= 1000 ? counts : null
}

export function labDevices(counts: number[]) {
  return counts.flatMap((n, i) => Array.from({ length: n }, (_, j) => ({
    owner: String(i+1), pc: String(j+1), key: (i+1) + '/' + (j+1),
  })))
}

export const labSteps = ['assign', 'collision', 'isolate', 'resume', 'review', 'approve'] as const

/** 서버와 같은 소유권·상태·승인 규칙을 가상 시간으로 실행한다. DB나 AI 호출은 없다. */
export function runPcLab(counts: number[]) {
  const devices = labDevices(counts)
  const now = Date.UTC(2026, 0, 1)
  const at = new Date(now).toISOString()
  const orders = devices.map(({ owner }) => ({
    assignee: owner, status: 'ready' as AgentOrderStatus, claimed_by_user_id: null as string | null,
    claimed_by_credential_id: null as string | null,
  }))
  type Order = typeof orders[number]
  type Device = typeof devices[number]
  function move(o: Order, status: AgentOrderStatus) {
    if (!canTransition(o.status, status)) return false
    o.status = status
    return true
  }
  function claim(o: Order, d: Device) {
    if (o.assignee !== d.owner || o.status !== 'ready' || !move(o, 'claimed')) return false
    o.claimed_by_user_id = d.owner
    o.claimed_by_credential_id = d.key
    return true
  }
  function report(o: Order, d: Device) {
    return ownsPcClaim(o, d.owner, d.key) && validateReport('completion', 100) === null && move(o, 'reported')
  }
  const reviewer = { isAdmin: true, subtreeManager: false, assigneeMine: false, claimedByMe: false }
  const seat = { status: 'claimed' as const, heartbeatPhase: null, lastReview: null, actualPct: 10, updatedAt: at, lastHeartbeatAt: at }
  const token = { enabled: true, revoked_at: null, expires_at: new Date(now+OFFLINE_MS).toISOString() }
  const later = now + OFFLINE_MS + 1
  return devices.map((d, i) => {
    const o = orders[i]
    const peer = devices[i+1]?.owner === d.owner ? devices[i+1] : devices[i-1]?.owner === d.owner
      ? devices[i-1] : { ...d, key: d.key + '/other' }
    const assign = !claim(o, { ...d, owner: 'other', key: 'other' }) && claim(o, d)
    const collision = !claim(o, peer) && !claim(o, d)
    const isolate = !report(o, peer) && !report(o, { ...d, owner: 'other' }) && validateReport('progress', 50) === null
    const resume = deriveSeatState(seat, later) === 'OFFLINE' && !tokenUsable(token, new Date(later)).ok
      && tokenUsable(token, new Date(now)).ok && ownsPcClaim(o, d.owner, d.key)
      && deriveSeatState({ ...seat, lastHeartbeatAt: new Date(later).toISOString() }, later) === 'ACTIVE'
    const review = report(o, d) && !predecessorReachedFor({ stage: 'im', actualPct: 100, devWorkflow: true }, 'final')
      && !canApproveCompletion({ ...reviewer, isAdmin: false, claimedByMe: true, assigneeMine: true })
      && move(o, 'claimed') && report(o, d)
    const approve = canApproveCompletion(reviewer) && move(o, 'approved')
      && predecessorReachedFor({ stage: 'xx', devWorkflow: true }, 'final')
    const steps = { assign, collision, isolate, resume, review, approve }
    return { ...d, steps, ok: labSteps.every(step => steps[step]) }
  })
}
