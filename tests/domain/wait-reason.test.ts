// tests/domain/wait-reason.test.ts
import { describe, expect, it } from 'vitest'
import { deriveWaitReason, stageText, unmetDepends, unmetDependsList, type PredecessorLike, type WatcherLike } from '@/lib/domain/waitReason'

const pred = (over: Partial<PredecessorLike> = {}): PredecessorLike => ({ external_ref: 'M/T1', code: 'TSK-04-01', name: '목록', stage: 'ip', order_approved: false, ...over })
const lookup = (rows: PredecessorLike[]) => (ref: string) => rows.find(r => r.external_ref === ref)
const watcher = (over: Partial<WatcherLike> = {}): WatcherLike => ({ agent: 'hong/mbp', user_id: 'u1', slots: 2, busy: 0, until_label: null, ...over })
/** 담당자(홍길동, 계정 u1)가 지정된 작업 — 감시자 기본값(hong/mbp)이 그 사람의 PC 다 */
const base = { depends: null, predecessorByRef: lookup([]), assignee: { name: '홍길동', user_id: 'u1' }, watchers: [watcher()] }

describe('stageText', () => {
  it('코드와 정본 라벨(stageLabels)을 같이 쓴다. 모르는 코드는 코드만, null 은 "단계 없음"', () => {
    expect(stageText('ip')).toBe('ip(작업 중)')
    expect(stageText('im')).toBe('im(검수 대기)')
    expect(stageText('fp')).toBe('fp') // 0096 에서 제거된 코드 — 모르는 코드와 같다
    expect(stageText('zz')).toBe('zz')
    expect(stageText(null)).toBe('단계 없음')
  })
})

describe('unmetDepends — 클레임 API dependency_not_met 와 같은 축', () => {
  it('im 이상·승인된 주문·실적 100 중 하나면 충족, 아니면 미충족. 프로젝트에 없는 ref 도 미충족(fail-closed)', () => {
    const rows = [
      pred(),
      pred({ external_ref: 'M/T2', code: 'TSK-04-02', stage: 'im' }),
      pred({ external_ref: 'M/T3', code: 'TSK-04-03', stage: 'as', order_approved: true }),
      pred({ external_ref: 'M/T4', code: 'TSK-04-04', stage: null, actual_pct: 100 }), // 위임하지 않은 사람 Task
      pred({ external_ref: 'M/T5', code: 'TSK-04-05', stage: null, actual_pct: 99.5 }),
    ]
    const u = unmetDepends(['M/T1', 'M/T2', 'M/T3', 'M/T4', 'M/T5', 'M/T9'], lookup(rows))
    expect(u.map(x => x.ref)).toEqual(['M/T1', 'M/T5', 'M/T9'])
    expect(u[0]).toMatchObject({ found: true, code: 'TSK-04-01', name: '목록', stage: 'ip' })
    expect(u[2]).toMatchObject({ found: false })
  })
  it('depends 가 null·빈 배열이면 빈 목록', () => {
    expect(unmetDepends(null, lookup([]))).toEqual([])
    expect(unmetDepends([], lookup([]))).toEqual([])
  })
  it('목록 문구: 코드 이름(현재 단계) · 없는 항목은 ref(프로젝트에 없는 항목)', () => {
    const u = unmetDepends(['M/T1', 'M/T9'], lookup([pred()]))
    expect(unmetDependsList(u)).toBe('TSK-04-01 목록(현재 ip(작업 중)), M/T9(프로젝트에 없는 항목)')
  })
})

describe('deriveWaitReason — 첫 일치 하나, 순서 선행 → 담당자 없음 → 에이전트 꺼짐 → 바쁨 → 착수 대기', () => {
  it('선행 미충족이면 감시자가 있어도 dependency', () => {
    const r = deriveWaitReason({ ...base, depends: ['M/T1'], predecessorByRef: lookup([pred()]) })
    expect(r.kind).toBe('dependency'); expect(r.label).toBe('선행 대기')
    expect(r.text).toBe('선행 작업이 아직 끝나지 않았습니다: TSK-04-01 목록(현재 ip(작업 중)). 선행이 검수 대기(im) 이상이 되거나, 그 주문이 승인되거나, 실적이 100% 가 돼야 이 작업을 집어갈 수 있습니다.')
  })
  it('담당자 있음 + 담당자 계정의 감시자 없음 → agent_off, 담당자 이름과 다른 사람 에이전트 수를 말한다', () => {
    const r = deriveWaitReason({ ...base, assignee: { name: '홍길동', user_id: 'u7' }, watchers: [watcher(), watcher({ agent: 'kim/pc', user_id: 'u2' })] })
    expect(r.kind).toBe('agent_off')
    expect(r.text).toBe('담당자 홍길동 의 에이전트가 켜져 있지 않습니다. 이 작업은 담당자가 지정돼 있어 홍길동 의 에이전트만 집어갈 수 있습니다. 홍길동 이(가) 자기 PC 에서 /dflow-team 또는 /dflow-poll 을 켜야 시작됩니다. 지금 켜진 에이전트 2개(hong/mbp, kim/pc)는 다른 사람 것이라 이 작업을 집어갈 수 없습니다.')
  })
  it('담당자 있음 + 감시자 0 → 다른 사람 문장은 붙지 않는다', () => {
    const r = deriveWaitReason({ ...base, assignee: { name: '홍길동', user_id: 'u7' }, watchers: [] })
    expect(r.text.endsWith('/dflow-poll 을 켜야 시작됩니다.')).toBe(true)
  })
  it('담당자 로스터 행에 user_id 가 없으면 어느 에이전트도 못 집는다고 덧붙인다', () => {
    const r = deriveWaitReason({ ...base, assignee: { name: '홍길동', user_id: null }, watchers: [watcher()] })
    expect(r.kind).toBe('agent_off')
    expect(r.text).toContain('담당자 계정이 로스터에 연결돼 있지 않아 어느 에이전트도 집어갈 수 없습니다. 멤버 화면에서 계정을 연결하세요.')
  })
  it('담당자 있음 + 담당자 계정의 감시자 있음 → agent_off 아님(pickup)', () => {
    const r = deriveWaitReason({ ...base, assignee: { name: '홍길동', user_id: 'u1' } })
    expect(r.kind).toBe('pickup')
  })
  it('자격 있는 감시자가 전부 busy ≥ slots → agents_busy, 누가 언제까지 바쁜지', () => {
    const r = deriveWaitReason({ ...base, watchers: [watcher({ slots: 2, busy: 2, until_label: '15:30' }), watcher({ agent: 'hong/pc2', slots: 1, busy: 1 })] })
    expect(r.kind).toBe('agents_busy'); expect(r.label).toBe('에이전트 바쁨')
    expect(r.text).toBe('에이전트 2개가 켜져 있지만 모두 다른 작업 중입니다(hong/mbp 2/2 ~15:30, hong/pc2 1/1). 자리가 비면 다음 확인 주기에 자동으로 집어갑니다.')
  })
  it('slots 를 모르는(null) 감시자는 바쁘지 않다고 본다 → pickup', () => {
    const r = deriveWaitReason({ ...base, watchers: [watcher({ slots: null, busy: null })] })
    expect(r.kind).toBe('pickup'); expect(r.label).toBe('착수 대기')
    expect(r.text).toBe('집어갈 수 있는 에이전트가 있습니다(hong/mbp). 다음 확인 주기에 착수합니다. 이 상태가 오래 가면 그 에이전트의 로그를 확인하세요.')
  })
  it('pickup 목록에는 여유 있는 에이전트만 든다', () => {
    const r = deriveWaitReason({ ...base, watchers: [watcher({ slots: 1, busy: 1 }), watcher({ agent: 'hong/pc2', slots: 3, busy: 1 })] })
    expect(r.kind).toBe('pickup'); expect(r.text).toContain('(hong/pc2)')
  })
})

// 감시 루프는 자기 담당 작업만 조회한다(킷의 list --scope assigned). 담당자 없는 위임 작업은 켜진 에이전트가 있어도 아무도 집지 않는다 —
// 그런데 사유는 담당자가 없으면 모든 감시자를 자격자로 쳐서 "곧 집어갑니다" 라고 말했다(점검 보고 4.1-①).
describe('deriveWaitReason — 담당자 없는 위임 작업은 저절로 시작되지 않는다', () => {
  const unassigned = { ...base, assignee: null }
  const TEXT = '담당자가 지정되지 않은 작업입니다. 감시 중인 에이전트는 자기 담당 작업만 가져가므로 이 작업은 저절로 시작되지 않습니다. 담당자를 지정하면 그 사람의 에이전트가 가져갑니다.'
  it('여유 있는 감시자가 있어도 착수 대기(pickup)가 아니다 — "곧 집어갑니다" 라고 말하지 않는다', () => {
    const r = deriveWaitReason(unassigned)
    expect(r.kind).toBe('unassigned'); expect(r.label).toBe('담당자 없음')
    expect(r.text).toBe(TEXT)
  })
  it('감시자가 하나도 없어도 같은 사유다 — "누구든 켜면 시작됩니다" 라고 말하지 않는다', () => {
    const r = deriveWaitReason({ ...unassigned, watchers: [] })
    expect(r.kind).toBe('unassigned'); expect(r.text).toBe(TEXT)
  })
  it('감시자가 모두 바빠도 같은 사유다 — 자리가 나도 집어가지 않는다', () => {
    expect(deriveWaitReason({ ...unassigned, watchers: [watcher({ slots: 1, busy: 1 })] }).kind).toBe('unassigned')
  })
  it('선행이 남았으면 선행 대기가 먼저다', () => {
    expect(deriveWaitReason({ ...unassigned, depends: ['M/T1'], predecessorByRef: lookup([pred()]) }).kind).toBe('dependency')
  })
})

// 계약 v2.8 — 화면에서 그은 선후행 선도 claim 게이트가 막는다. 사유가 그 선을 모르면 서버는 거부하는데 화면은 "곧 집어갑니다" 라고 말한다.
describe('deriveWaitReason — 화면에서 그은 선의 선행(manualUnmet)', () => {
  const manual = { ref: 'WP-2', itemId: 'p9', found: true, code: 'WP-2', name: '시스템 개발', stage: null }
  it('depends 가 없어도 화면 선의 선행이 남았으면 dependency', () => {
    const r = deriveWaitReason({ ...base, manualUnmet: [manual] })
    expect(r.kind).toBe('dependency')
    expect(r.unmet).toEqual([manual])
    expect(r.text).toContain('WP-2 시스템 개발(현재 단계 없음)')
  })
  it('같은 선행이 depends 에도 있으면 한 번만 적는다', () => {
    const r = deriveWaitReason({ ...base, depends: ['M/T1'], predecessorByRef: lookup([pred({ id: 'p9' })]), manualUnmet: [manual] })
    expect(r.unmet).toHaveLength(1)
    expect(r.unmet![0].ref).toBe('M/T1')
  })
  it('비어 있으면 종전과 같다', () => {
    expect(deriveWaitReason({ ...base, manualUnmet: [] }).kind).toBe('pickup')
  })
})
