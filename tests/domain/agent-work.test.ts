import { describe, expect, it } from 'vitest'
import {
  AGENT_CLAIM_STALE_HOURS, AGENT_NAME_RE, canTransition, isClaimStale, validateReport, isUuidLike, orderPriorityFromLabel,
  validateEvidence, isFinishedWork, FINISHED_WORK_FILTER, OPEN_WORK_FILTERS, orderIgnoredByHandoff,
} from '@/lib/domain/agentWork'
import { matchesOr } from '../fixtures/postgrestOr'

describe('agentWork 상태 머신', () => {
  it('허용 전이 전수', () => {
    expect(canTransition('ready', 'claimed')).toBe(true)
    expect(canTransition('ready', 'cancelled')).toBe(true)
    expect(canTransition('claimed', 'ready')).toBe(true)      // release/회수
    expect(canTransition('claimed', 'reported')).toBe(true)
    expect(canTransition('claimed', 'cancelled')).toBe(true)
    expect(canTransition('reported', 'claimed')).toBe(true)   // 반려 복귀
    expect(canTransition('reported', 'approved')).toBe(true)
    expect(canTransition('reported', 'cancelled')).toBe(true)
    // 사람이 승인을 무르는 두 경로(2026-08-27) — 검토 대기열 복귀 / 에이전트 재작업
    expect(canTransition('approved', 'reported')).toBe(true)
    expect(canTransition('approved', 'claimed')).toBe(true)
  })
  it('금지 전이 — 종료 상태에서 못 나오고, 건너뛰기 불가', () => {
    expect(canTransition('approved', 'ready')).toBe(false)
    expect(canTransition('cancelled', 'claimed')).toBe(false)
    expect(canTransition('ready', 'reported')).toBe(false)    // claim 없이 보고 불가
    expect(canTransition('ready', 'approved')).toBe(false)
    expect(canTransition('claimed', 'approved')).toBe(false)  // 보고 없이 승인 불가
  })
  it('progress 는 0~99 만 — 100 은 완료 요청 경로로 강제', () => {
    expect(validateReport('progress', 0)).toBeNull()
    expect(validateReport('progress', 99)).toBeNull()
    expect(validateReport('progress', 100)).toMatch(/completion/)
    expect(validateReport('progress', -1)).not.toBeNull()
    expect(validateReport('progress', 50.5)).not.toBeNull()   // 정수만
  })
  it('completion 은 100 고정', () => {
    expect(validateReport('completion', 100)).toBeNull()
    expect(validateReport('completion', 99)).not.toBeNull()
  })
  it('좀비 점유 판정 — 24h 경계', () => {
    const now = new Date('2026-08-01T12:00:00Z')
    const fresh = new Date(now.getTime() - (AGENT_CLAIM_STALE_HOURS - 1) * 3600_000).toISOString()
    const stale = new Date(now.getTime() - (AGENT_CLAIM_STALE_HOURS + 1) * 3600_000).toISOString()
    expect(isClaimStale(fresh, now)).toBe(false)
    expect(isClaimStale(stale, now)).toBe(true)
    expect(isClaimStale(null, now)).toBe(false)
  })
  it('에이전트 이름 형식', () => {
    expect(AGENT_NAME_RE.test('claude-cli.alice_1')).toBe(true)
    expect(AGENT_NAME_RE.test('')).toBe(false)
    expect(AGENT_NAME_RE.test('이름에 공백')).toBe(false)
    expect(AGENT_NAME_RE.test('x'.repeat(65))).toBe(false)
  })
  it('UUID 형식 검증', () => {
    expect(isUuidLike('11111111-1111-4111-8111-111111111111')).toBe(true)
    expect(isUuidLike('invalid-id')).toBe(false)
    expect(isUuidLike('11111111111141118111111111111111')).toBe(false)
  })
  it('priority 라벨 → 정수 매핑', () => {
    expect(orderPriorityFromLabel('critical')).toBe(100)
    expect(orderPriorityFromLabel('high')).toBe(50)
    expect(orderPriorityFromLabel('medium')).toBe(10)
    expect(orderPriorityFromLabel('low')).toBe(0)
    expect(orderPriorityFromLabel(null)).toBe(0)
    expect(orderPriorityFromLabel('urgent')).toBe(0) // 미지 라벨
  })
})

describe('validateEvidence', () => {
  it('정상 evidence 통과', () => {
    const r = validateEvidence({ branch: 'agent/abc-fix', head_sha: 'a'.repeat(40), repo_url: 'https://github.com/x/y', checks: [{ name: 'ci', status: 'pass' }] })
    expect(r.ok).toBe(true)
  })
  it('SHA 형식 위반·비 http URL·미지 필드 거부', () => {
    expect(validateEvidence({ head_sha: 'zzz' }).ok).toBe(false)
    expect(validateEvidence({ repo_url: 'ftp://x' }).ok).toBe(false)
    expect(validateEvidence({ unknown_field: 1 }).ok).toBe(false)
  })
  it('undefined 는 빈 evidence 로 통과(선택 필드)', () => {
    expect(validateEvidence(undefined)).toEqual({ ok: true, evidence: {} })
  })
})

// 끝난 작업에는 에이전트를 새로 붙이지 않는다(2026-12-23) — 착수는 단계를 '작업 중'으로, 실적을 그 단계의 크레딧으로 바꾸므로
// 끝난 작업이 다시 열리고 실적이 깎인다(임시 DB 재현: 승인된 작업 xx·100% → 착수 뒤 ip·30%).
describe('isFinishedWork — 끝난 작업 판정', () => {
  it('단계가 끝남(xx)이면 끝난 작업이다 — 실적 값과 무관하다', () => {
    expect(isFinishedWork({ stage: 'xx', actual_pct: 100 })).toBe(true)
    expect(isFinishedWork({ stage: 'xx', actual_pct: null })).toBe(true)
    expect(isFinishedWork({ stage: 'xx' })).toBe(true)
  })
  it('실적이 100% 이상이면 단계가 끝남이 아니어도 끝난 작업이다(사람이 실적으로 끝낸 작업·프로젝트 강제 완료)', () => {
    expect(isFinishedWork({ stage: 'as', actual_pct: 100 })).toBe(true)
    expect(isFinishedWork({ stage: null, actual_pct: 100 })).toBe(true)
    expect(isFinishedWork({ stage: 'ip', actual_pct: 120 })).toBe(true)
  })
  it('실적은 원시값으로 비교한다 — 99.6 은 끝난 것이 아니다(완료 숨김·선행 판정과 같은 규칙)', () => {
    expect(isFinishedWork({ stage: 'im', actual_pct: 99.6 })).toBe(false)
  })
  it('DB 가 숫자를 문자열로 돌려줘도 같은 답을 낸다', () => {
    expect(isFinishedWork({ stage: 'as', actual_pct: '100' })).toBe(true)
    expect(isFinishedWork({ stage: 'as', actual_pct: '100.00' })).toBe(true)
    expect(isFinishedWork({ stage: 'as', actual_pct: '80' })).toBe(false)
  })
  it('착수 전·작업 중·검수 대기는 끝난 작업이 아니다', () => {
    expect(isFinishedWork({ stage: null, actual_pct: null })).toBe(false)
    expect(isFinishedWork({ stage: 'as', actual_pct: 0 })).toBe(false)
    expect(isFinishedWork({ stage: 'ip', actual_pct: 30 })).toBe(false)
    expect(isFinishedWork({ stage: 'im', actual_pct: 80 })).toBe(false)
  })
  it('항목을 모르면(지워졌거나 못 읽음) 끝났다고 하지 않는다 — 끝남은 읽은 값으로만 말한다', () => {
    expect(isFinishedWork(null)).toBe(false)
    expect(isFinishedWork(undefined)).toBe(false)
    expect(isFinishedWork({ stage: 'as', actual_pct: 'abc' })).toBe(false)
  })
})

describe('OPEN_WORK_FILTERS·FINISHED_WORK_FILTER — 끝나지 않은·끝난 작업을 DB 에서 거르는 조건', () => {
  // 목록·수는 DB 가 거르고(쪽·상한이 끝난 작업의 주문으로 차지 않게), 착수·발행은 읽은 행으로 판정한다. 두 답이 갈리면 목록에 보이는데
  // 착수가 거부되거나(헛걸음), 착수할 수 있는데 목록에 없다(아무도 시작하지 않는다).
  const STAGES = [null, 'as', 'ip', 'im', 'xx']
  const PCTS = [null, 0, 30, 80, 99, 99.6, 100, 120]
  it('단계×실적의 모든 조합에서 isFinishedWork 와 정반대의 답을 낸다', () => {
    for (const stage of STAGES) for (const actual_pct of PCTS) {
      const row = { stage, actual_pct }
      expect(OPEN_WORK_FILTERS.every(f => matchesOr(row, f)), JSON.stringify(row)).toBe(!isFinishedWork(row))
    }
  })
  it('끝난 작업의 조건은 모든 조합에서 isFinishedWork 와 같은 답을 낸다 — 넓으면 아직 일감인 주문을 치우고, 좁으면 남긴다', () => {
    for (const stage of STAGES) for (const actual_pct of PCTS) {
      const row = { stage, actual_pct }
      expect(matchesOr(row, FINISHED_WORK_FILTER), JSON.stringify(row)).toBe(isFinishedWork(row))
    }
  })
})

describe('orderIgnoredByHandoff — 인수인계가 지나쳐도 되는 더 새 주문', () => {
  const DONE = { stage: 'xx', actual_pct: 100 }
  const untouched = { last_heartbeat_at: null, agent_work_reports: [] }
  it('끝난 작업의 착수 대기·취소 주문은 손댄 흔적이 없을 때만 지나친다', () => {
    for (const status of ['ready', 'cancelled']) {
      expect(orderIgnoredByHandoff({ status, ...untouched }, DONE)).toBe(true)
      // 신호만 있거나 보고만 있어도 흔적이다 — 신호 훅이 없는 세션은 보고만 남기고, 반납은 신호를 지운다
      expect(orderIgnoredByHandoff({ status, ...untouched, last_heartbeat_at: '2026-12-23T01:00:00Z' }, DONE)).toBe(false)
      expect(orderIgnoredByHandoff({ status, ...untouched, agent_work_reports: [{ id: 'r1' }] }, DONE)).toBe(false)
    }
  })
  it('작업 중·승인 대기·승인된 주문이나 끝나지 않은 작업의 주문은 지나치지 않는다', () => {
    for (const status of ['claimed', 'reported', 'approved']) expect(orderIgnoredByHandoff({ status, ...untouched }, DONE)).toBe(false)
    expect(orderIgnoredByHandoff({ status: 'cancelled', ...untouched }, { stage: 'ip', actual_pct: 30 })).toBe(false)
    expect(orderIgnoredByHandoff({ status: 'ready', ...untouched }, null)).toBe(false)
  })
})
