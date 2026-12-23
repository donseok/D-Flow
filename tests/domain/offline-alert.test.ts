// 끊김 알림(2026-12-23 결정 — 점검 보고 6.7-1)의 순수 판정: 어느 주문이 끊겼는가, 같은 끊김인가, 누구에게 알리는가.
import { describe, expect, it } from 'vitest'
import { offlineAlertDetail, offlineEpisodes, offlineOwnerName, offlineRecipients, type OfflineOrderRow, type RosterEntry } from '@/lib/domain/offlineAlert'

const NOW = Date.parse('2026-12-23T03:00:00Z')
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString()
const row = (over: Partial<OfflineOrderRow> = {}): OfflineOrderRow => ({
  id: 'o1', project_id: 'p1', wbs_item_id: 'i1', status: 'claimed',
  last_heartbeat_at: ago(31), heartbeat_phase: 'build', updated_at: ago(120),
  claimed_by: 'worker/mbp-1', claimed_by_user_id: 'u-claimer', heartbeat_agent: null, ...over,
})
const ids = (rows: OfflineOrderRow[], now = NOW) => offlineEpisodes(rows, now).map(e => e.order.id)

describe('offlineEpisodes — 화면의 "끊김" 과 같은 판정', () => {
  it('마지막 신호가 30분을 넘긴 점유 주문만 끊김이다', () => {
    const rows = [
      row({ id: 'o-31', last_heartbeat_at: ago(31) }),
      row({ id: 'o-30', last_heartbeat_at: ago(30) }), // 꼭 30분은 아직 "무응답" 이다
      row({ id: 'o-29', last_heartbeat_at: ago(29) }),
    ]
    expect(ids(rows)).toEqual(['o-31'])
  })
  it('마지막 신호는 심박과 갱신 시각 중 늦은 쪽이다 — 심박이 오래돼도 방금 진행 보고를 했으면 끊김이 아니다', () => {
    expect(ids([row({ last_heartbeat_at: ago(120), updated_at: ago(5) })])).toEqual([])
    // 심박을 보낸 적 없는 주문은 갱신 시각만으로 본다
    expect(ids([row({ id: 'o-nohb', last_heartbeat_at: null, updated_at: ago(45) })])).toEqual(['o-nohb'])
  })
  it('사람의 답을 기다리는 주문(blocked)은 끊김으로 세지 않는다 — 화면도 "결정 대기" 로 보인다', () => {
    expect(ids([row({ heartbeat_phase: 'blocked', last_heartbeat_at: ago(180) })])).toEqual([])
  })
  it('점유 중이 아닌 주문은 대상이 아니다', () => {
    const rows = ['ready', 'reported', 'approved', 'cancelled'].map(status => row({ id: `o-${status}`, status, last_heartbeat_at: ago(600), updated_at: ago(600) }))
    expect(ids(rows)).toEqual([])
  })
  it('같은 끊김은 언제 훑어도 같은 열쇠다 — 두 번 알리지 않는다', () => {
    const lastSignal = Date.parse('2026-12-23T02:29:00Z') // 31분 전
    const [first] = offlineEpisodes([row()], NOW)
    const [later] = offlineEpisodes([row()], NOW + 2 * 3600_000)
    expect(first.dedupeKey).toBe(`work.offline:o1:${lastSignal}`)
    expect(later.dedupeKey).toBe(first.dedupeKey)
  })
  it('신호가 돌아왔다가 다시 끊기면 다른 열쇠다 — 새 끊김으로 다시 알린다', () => {
    const [first] = offlineEpisodes([row()], NOW)
    // 한 시간 뒤: 그 사이(40분 전)에 심박이 한 번 더 왔고 다시 조용하다
    const laterNow = NOW + 60 * 60_000
    const [second] = offlineEpisodes([row({ last_heartbeat_at: new Date(laterNow - 40 * 60_000).toISOString() })], laterNow)
    expect(second.dedupeKey).not.toBe(first.dedupeKey)
  })
})

describe('offlineRecipients — 담당자·점유자·프로젝트 관리자', () => {
  const roster: RosterEntry[] = [
    { memberId: 'm-a', userId: 'u-a', accessRole: 'admin', name: '관리자A' },
    { memberId: 'm-b', userId: 'u-b', accessRole: 'member', name: '김담당' },
    { memberId: 'm-c', userId: 'u-c', accessRole: 'member', name: '이점유' },
    { memberId: 'm-d', userId: null, accessRole: 'member', name: '외부 인력' }, // 계정이 연결되지 않은 인력
    { memberId: 'm-e', userId: 'u-e', accessRole: 'admin', name: '관리자E' },
    { memberId: 'm-f', userId: 'u-f', accessRole: null, name: '조회만' },     // 조회 전용
  ]
  const sorted = (xs: string[]) => [...xs].sort()

  it('담당자와 점유자, 그리고 관리자 모두에게 — 그 밖의 멤버는 받지 않는다', () => {
    expect(sorted(offlineRecipients(roster, { assigneeMemberId: 'm-b', claimerUserId: 'u-c' }))).toEqual(['u-a', 'u-b', 'u-c', 'u-e'])
  })
  it('한 사람이 담당자·점유자·관리자를 겸해도 한 번만 받는다', () => {
    expect(sorted(offlineRecipients(roster, { assigneeMemberId: 'm-a', claimerUserId: 'u-a' }))).toEqual(['u-a', 'u-e'])
  })
  it('명단에 없는 점유자(빠진 사람)에게는 보내지 않는다', () => {
    expect(sorted(offlineRecipients(roster, { assigneeMemberId: 'm-b', claimerUserId: 'u-gone' }))).toEqual(['u-a', 'u-b', 'u-e'])
  })
  it('계정이 없는 담당자는 건너뛰고 나머지에게는 보낸다', () => {
    expect(sorted(offlineRecipients(roster, { assigneeMemberId: 'm-d', claimerUserId: null }))).toEqual(['u-a', 'u-e'])
  })
  it('관리자도 담당자도 점유자도 없으면 받는 사람이 없다', () => {
    expect(offlineRecipients([{ memberId: 'm-f', userId: 'u-f', accessRole: null, name: '조회만' }], { assigneeMemberId: null, claimerUserId: null })).toEqual([])
  })

  it('작업을 쥔 사람의 이름은 명단에서 찾는다 — 명단에 없거나 이름이 비면 모른다', () => {
    expect(offlineOwnerName(roster, 'u-c')).toBe('이점유')
    expect(offlineOwnerName(roster, 'u-gone')).toBeNull()
    expect(offlineOwnerName(roster, null)).toBeNull()
    expect(offlineOwnerName([{ memberId: 'm-x', userId: 'u-x', accessRole: 'member', name: '   ' }], 'u-x')).toBeNull()
  })
})

describe('offlineAlertDetail — 알림 문장', () => {
  it('주인을 알면 오피스의 명찰과 같은 말("○○의 에이전트")로 적는다 — 관리자가 누구에게 물을지 알 수 있게', () => {
    expect(offlineAlertDetail({ agent: 'kim/mbp-1/w2', ownerName: '이점유' })).toBe('에이전트 끊김 — 이점유의 에이전트(kim/mbp-1/w2) 신호가 30분 넘게 없습니다')
  })
  it('주인을 모르면 에이전트 이름만 적는다', () => {
    expect(offlineAlertDetail({ agent: 'kim/mbp-1/w2', ownerName: null })).toBe('에이전트 끊김 — kim/mbp-1/w2 의 신호가 30분 넘게 없습니다')
  })
  it('에이전트 이름이 없으면 주인만, 둘 다 없으면 "작업 PC"', () => {
    expect(offlineAlertDetail({ agent: null, ownerName: '이점유' })).toBe('에이전트 끊김 — 이점유의 에이전트 신호가 30분 넘게 없습니다')
    expect(offlineAlertDetail({ agent: null, ownerName: null })).toBe('에이전트 끊김 — 작업 PC 의 신호가 30분 넘게 없습니다')
  })
})
