import { describe, it, expect } from 'vitest'
import { canAttachDeliverable, canEditActual, canEditWeight, canEditDeliverable, isAssignedToMe } from '@/lib/domain/permissions'
import type { ComputedItem } from '@/lib/domain/types'
import { makeActor, makeAdminActor, makeMemberActor, makeSuperuser, WS } from '../fixtures/actor'

const P = 'proj-1'

const superuser = makeSuperuser()
const admin = makeAdminActor(P)
const gagongMember = makeMemberActor(P, ['가공'])
// 명단에 팀('가공')은 있지만 access_role 이 없는 사람 — 조회 전용
const viewer = makeActor({
  projectWorkspace: new Map([[P, WS]]),
  memberIds: new Map([[P, 'm-viewer']]),
  rosterTeams: new Map([[P, { teamIds: ['t-가공'], teamCodes: ['가공'] }]]),
})

const item = (over: Partial<ComputedItem>): ComputedItem =>
  ({
    id: 'a', parentId: null, level: 'activity', code: 'a', sortOrder: 1, name: 'a',
    biz: null, deliverable: null, plannedStart: null, plannedEnd: null, weight: null, actualPct: 0,
    owners: [], plannedPct: 0, rolledActualPct: 0, achievement: null, status: 'not_started', children: [],
    ...over,
  }) as ComputedItem

describe('canEditActual', () => {
  it('비로그인은 불가', () => {
    expect(canEditActual(item({}), null, P)).toBe(false)
  })
  it('관리자·슈퍼유저는 담당이 없는 말단도 편집 가능', () => {
    expect(canEditActual(item({ owners: [] }), admin, P)).toBe(true)
    expect(canEditActual(item({ owners: [] }), superuser, P)).toBe(true)
  })
  // 롤업(computeNode)이 자식 유무로 말단을 판정하므로, 트리 어느 깊이(task든 phase든)의
  // 자식 없는 항목도 자기 actual_pct 를 그대로 상위로 올린다. 입력을 막으면 그 항목은 영영 0% 로 남는다.
  it('자식 없는 항목은 깊이(depth)와 무관하게 편집 가능', () => {
    expect(canEditActual(item({ depth: 1 }), admin, P)).toBe(true)
    expect(canEditActual(item({ depth: 0 }), admin, P)).toBe(true)
  })
  it('멤버는 자기 팀 담당(primary/support)만 가능', () => {
    expect(canEditActual(item({ owners: [{ team: '가공', kind: 'primary' }] }), gagongMember, P)).toBe(true)
    expect(canEditActual(item({ owners: [{ team: '가공', kind: 'support' }] }), gagongMember, P)).toBe(true)
    expect(canEditActual(item({ owners: [{ team: 'ERP', kind: 'primary' }] }), gagongMember, P)).toBe(false)
    expect(canEditActual(item({ owners: [] }), gagongMember, P)).toBe(false)
  })
  it('조회 전용은 담당 팀이어도 불가', () => {
    expect(canEditActual(item({ owners: [{ team: '가공', kind: 'primary' }] }), viewer, P)).toBe(false)
  })
  it('다른 프로젝트의 멤버는 불가', () => {
    expect(canEditActual(item({ owners: [{ team: '가공', kind: 'primary' }] }), gagongMember, 'proj-2')).toBe(false)
  })
  it('자식이 있으면(롤업 항목) 불가 — 역할이 높아도 예외 없음', () => {
    expect(canEditActual(item({ children: [item({})] }), admin, P)).toBe(false)
    expect(canEditActual(item({ children: [item({})] }), superuser, P)).toBe(false)
    expect(canEditActual(item({ children: [item({})], owners: [{ team: '가공', kind: 'primary' }] }), gagongMember, P)).toBe(false)
  })
})

// 담당자 본인(*_assignee_actual) — 담당자가 나이면 담당 팀이 비었거나 남의 팀이어도 넣는다.
describe('담당자가 나인 작업 — 실적·산출물·첨부가 같은 규칙이다', () => {
  const ALL = { canEditActual, canEditDeliverable, canAttachDeliverable }
  const noTeam = makeMemberActor(P)   // 명단 줄 id 는 m-proj-1
  const verdicts = (it: ComputedItem, actor: Parameters<typeof canEditActual>[1], pid = P) =>
    Object.fromEntries(Object.entries(ALL).map(([k, fn]) => [k, fn(it, actor, pid)]))
  const every = (v: boolean) => ({ canEditActual: v, canEditDeliverable: v, canAttachDeliverable: v })

  it('담당 팀이 비었거나 남의 팀이어도 담당자가 나면 가능', () => {
    expect(verdicts(item({ assigneeMemberId: 'm-proj-1' }), noTeam)).toEqual(every(true))
    expect(verdicts(item({ assigneeMemberId: 'm-proj-1', owners: [{ team: 'ERP', kind: 'primary' }] }), gagongMember)).toEqual(every(true))
  })
  it('담당자가 남이면 불가 — 내 팀이 담당이면 예전대로 가능', () => {
    expect(verdicts(item({ assigneeMemberId: 'm-other' }), noTeam)).toEqual(every(false))
    expect(verdicts(item({ assigneeMemberId: 'm-other', owners: [{ team: '가공', kind: 'primary' }] }), gagongMember)).toEqual(every(true))
  })
  it('둘 다 비어 있는 것은 "같다"가 아니다 — 명단 줄이 없는 멤버와 담당자 없는 작업', () => {
    const offRoster = makeMemberActor(P, [], { memberIds: new Map() })
    for (const assigneeMemberId of [undefined, null]) {
      expect(verdicts(item({ assigneeMemberId }), offRoster)).toEqual(every(false))
      expect(isAssignedToMe(offRoster, P, assigneeMemberId)).toBe(false)
    }
    // 빈 글자끼리도 같다고 보지 않는다
    expect(isAssignedToMe(makeMemberActor(P, [], { memberIds: new Map([[P, '']]) }), P, '')).toBe(false)
    expect(isAssignedToMe(null, P, 'm-proj-1')).toBe(false)
    expect(isAssignedToMe(noTeam, null, 'm-proj-1')).toBe(false)
  })
  it('조회 전용은 담당자여도 불가', () => {
    expect(verdicts(item({ assigneeMemberId: 'm-viewer' }), viewer)).toEqual(every(false))
  })
  it('하위가 있으면 실적·산출물은 불가, 첨부는 담당 팀과 같이 가능', () => {
    expect(verdicts(item({ assigneeMemberId: 'm-proj-1', children: [item({})] }), noTeam))
      .toEqual({ canEditActual: false, canEditDeliverable: false, canAttachDeliverable: true })
  })
  it('다른 프로젝트의 내 명단 줄로는 판정하지 않는다', () => {
    const two = makeMemberActor(P, [], { memberIds: new Map([[P, 'm-1'], ['proj-2', 'm-2']]) })
    expect(verdicts(item({ assigneeMemberId: 'm-2' }), two)).toEqual(every(false))
    expect(verdicts(item({ assigneeMemberId: 'm-1' }), two, 'proj-2')).toEqual(every(false))
  })
})

describe('canEditWeight', () => {
  it('관리자 이상만 가능', () => {
    expect(canEditWeight(superuser, P)).toBe(true)
    expect(canEditWeight(admin, P)).toBe(true)
    expect(canEditWeight(gagongMember, P)).toBe(false)
    expect(canEditWeight(viewer, P)).toBe(false)
    expect(canEditWeight(null, P)).toBe(false)
  })
})

describe('canEditDeliverable', () => {
  it('관리자 이상은 상위 항목도 가능', () => {
    expect(canEditDeliverable(item({ children: [item({})] }), admin, P)).toBe(true)
  })
  it('멤버는 말단 + 자기 팀 담당만', () => {
    expect(canEditDeliverable(item({ owners: [{ team: '가공', kind: 'primary' }] }), gagongMember, P)).toBe(true)
    expect(canEditDeliverable(item({ children: [item({})], owners: [{ team: '가공', kind: 'primary' }] }), gagongMember, P)).toBe(false)
  })
  it('조회 전용은 불가', () => {
    expect(canEditDeliverable(item({ owners: [{ team: '가공', kind: 'primary' }] }), viewer, P)).toBe(false)
  })
})
