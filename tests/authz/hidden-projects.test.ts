// 숨김 집합(getHiddenProjectIds) — 소속 워크스페이스의 프로젝트 가운데 **내가 읽을 수 없는 것**(Actor.projectWorkspace 에 없는 것)이다.
// 판정을 못 하면 막는다(fail-closed) — 조회가 실패하면 빈 집합(= 전부 보임)으로 진행하지 않고 던진다(UI-2a 최종 수정 FA1).
//
// 읽기 범위가 프로젝트 단위가 된 뒤(프로젝트 읽기 범위, 2026-12-23) 세션(RLS)은 읽지 못하는 프로젝트의 id 를 돌려주지 않는다. 그래서
// 숨길 대상은 service_role 로 읽는다 — 소속 워크스페이스로 좁혀 id 만. 열화(actor null)에서는 service_role 을 쓰지 않고 세션에 보이는 것 가운데
// 워크스페이스 공개가 아닌 것을 숨긴다.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ createServerClient: vi.fn(), createAdminClient: vi.fn(), getActorForView: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createServerClient: h.createServerClient }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: h.createAdminClient }))
vi.mock('@/lib/authz/index', () => ({ getActorForView: h.getActorForView }))
vi.mock('@/lib/authz', () => ({ getActorForView: h.getActorForView }))

import { getHiddenProjectIds, HiddenProjectsUnavailableError } from '@/lib/authz/visibility'
import { makeActor, makeSuperuser, WS } from '../fixtures/actor'

const MINE = 'p-mine', OTHER_A = 'p-other-a', OTHER_B = 'p-other-b'
type Row = { id: string; workspace_id?: string; is_private?: boolean | null }
// PostgREST 흉내 — 한 응답은 MAX_ROWS 에서 오류 없이 잘린다(supabase/config.toml max_rows). count: 'exact' 를 걸면 count 를 싣는다.
// 어느 단계에서 await 해도 응답한다(쪽 나눔 없이 바로 기다리는 꼴도 잘린 첫 묶음을 받는다 — HH1 의 옛 동작). .in() 필터는 실제로 거른다.
const MAX_ROWS = 1000
const client = (reply: { data: Row[] | null; error: { message: string } | null }, opts: { count?: number } = {}) => {
  const seen: { table: string; select: string; in: [string, unknown[]] | null }[] = []
  return {
    seen,
    from: (table: string) => {
      const call = { table, select: '', in: null as [string, unknown[]] | null }
      seen.push(call)
      let from = 0, to = Number.MAX_SAFE_INTEGER, withCount = false
      const q = {
        select: (c: string, o?: { count?: string }) => { call.select = c; withCount = o?.count === 'exact'; return q },
        eq: () => q,
        in: (col: string, vals: unknown[]) => { call.in = [col, vals]; return q },
        order: () => q,
        range: (f: number, t: number) => { from = f; to = t; return q },
        then: (ok: (r: unknown) => unknown, ko?: (e: unknown) => unknown) => {
          const all = reply.data?.filter((r) => !call.in || call.in[1].includes((r as Record<string, unknown>)[call.in[0]])) ?? null
          const rows = all?.slice(from, Math.min(to + 1, from + MAX_ROWS)) ?? null
          const count = withCount ? (opts.count ?? all?.length ?? null) : null
          return Promise.resolve(reply.error ? { data: null, error: reply.error, count: null } : { data: rows, error: null, count }).then(ok, ko)
        },
      }
      return q
    },
  }
}
const WS_ROWS: Row[] = [
  { id: MINE, workspace_id: WS }, { id: OTHER_A, workspace_id: WS }, { id: OTHER_B, workspace_id: WS },
  { id: 'p-foreign', workspace_id: 'ws-elsewhere' },
]
/** 명단에 MINE 하나만 있는 워크스페이스 멤버 — buildActor 가 읽을 수 있는 프로젝트만 projectWorkspace 에 싣는다 */
const memberOfMine = () => makeActor({ projectWorkspace: new Map([[MINE, WS]]), projectRoles: new Map([[MINE, 'member']]), memberIds: new Map([[MINE, 'm-1']]) })

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  h.getActorForView.mockResolvedValue(memberOfMine())
  h.createServerClient.mockImplementation(async () => { throw new Error('세션 클라이언트를 쓰면 안 되는 갈래') })
})

describe('getHiddenProjectIds — 소속 워크스페이스의 프로젝트 가운데 읽지 못하는 것', () => {
  it('명단 밖 프로젝트를 숨긴다 — 같은 워크스페이스의 다른 프로젝트가 목록·검색·달력에서 빠진다', async () => {
    const admin = client({ data: WS_ROWS, error: null })
    h.createAdminClient.mockReturnValue(admin)
    expect([...(await getHiddenProjectIds())].sort()).toEqual([OTHER_A, OTHER_B])
  })
  it('service_role 조회는 소속 워크스페이스로 좁히고 id 만 읽는다 — 남의 워크스페이스 프로젝트는 집합에도 들어가지 않는다', async () => {
    const admin = client({ data: WS_ROWS, error: null })
    h.createAdminClient.mockReturnValue(admin)
    const hidden = await getHiddenProjectIds()
    expect(admin.seen).toEqual([{ table: 'projects', select: 'id', in: ['workspace_id', [WS]] }])
    expect(hidden.has('p-foreign')).toBe(false)
  })
  it('읽을 수 있는 프로젝트(명단 행·워크스페이스 공개·워크스페이스 관리자 — projectWorkspace 에 있다)는 숨기지 않는다', async () => {
    h.getActorForView.mockResolvedValue(makeActor({ projectWorkspace: new Map([[MINE, WS], [OTHER_A, WS], [OTHER_B, WS]]) }))
    h.createAdminClient.mockReturnValue(client({ data: WS_ROWS, error: null }))
    expect([...(await getHiddenProjectIds())]).toEqual([])
  })
  it('플랫폼 관리자와 소속 없는 계정은 숨길 것이 없다 — service_role 을 만들지 않는다', async () => {
    h.getActorForView.mockResolvedValue(makeSuperuser())
    expect([...(await getHiddenProjectIds())]).toEqual([])
    h.getActorForView.mockResolvedValue(makeActor({ workspaceRoles: new Map() }))
    expect([...(await getHiddenProjectIds())]).toEqual([])
    expect(h.createAdminClient).not.toHaveBeenCalled()
  })
  it('조회가 실패하면 빈 집합(=전부 보임)으로 진행하지 않는다 — 던지고 로그를 남긴다(fail-closed)', async () => {
    h.createAdminClient.mockReturnValue(client({ data: null, error: { message: 'boom' } }))
    await expect(getHiddenProjectIds()).rejects.toBeInstanceOf(HiddenProjectsUnavailableError)
    expect(vi.mocked(console.error).mock.calls.some((c) => String(c[0]).includes('getHiddenProjectIds'))).toBe(true)
  })
  it('service_role 클라이언트를 만들지 못해도(환경변수 없음) 같은 판정 실패다', async () => {
    h.createAdminClient.mockImplementation(() => { throw new Error('service_role 환경변수 없음') })
    await expect(getHiddenProjectIds()).rejects.toBeInstanceOf(HiddenProjectsUnavailableError)
  })
  // HH1(GG 재리뷰 P3-1) — 한 응답은 max_rows(1000)에서 잘린다. 잘린 첫 묶음만 집합에 넣으면 나머지가 명단 밖 사람에게 열린다(fail-open)
  it('프로젝트가 max_rows 를 넘어도 끝까지 읽는다 — 1,001번째도 숨긴다', async () => {
    const rows = Array.from({ length: 1001 }, (_, i) => ({ id: `p-${String(i).padStart(4, '0')}`, workspace_id: WS }))
    h.createAdminClient.mockReturnValue(client({ data: rows, error: null }))
    const hidden = await getHiddenProjectIds()
    expect(hidden.size).toBe(1001)
    expect(hidden.has('p-1000')).toBe(true)
  })
  it('다 읽은 행 수가 count 와 어긋나면(잘림·읽는 중 변경) 판정 실패로 던지고 로그를 남긴다', async () => {
    h.createAdminClient.mockReturnValue(client({ data: WS_ROWS.slice(0, 3), error: null }, { count: 4 }))
    await expect(getHiddenProjectIds()).rejects.toBeInstanceOf(HiddenProjectsUnavailableError)
    expect(vi.mocked(console.error).mock.calls.some((c) => String(c[0]).includes('getHiddenProjectIds'))).toBe(true)
  })
  it('쪽 읽기 중 Next 제어 신호(동적 사용)는 판정 실패로 바꾸지 않고 그대로 던진다', async () => {
    const signal = Object.assign(new Error('signal'), { digest: 'DYNAMIC_SERVER_USAGE' })
    h.createAdminClient.mockReturnValue({ from: () => { throw signal } })
    await expect(getHiddenProjectIds()).rejects.toBe(signal)
  })
})

describe('getHiddenProjectIds — 권한 조회 열화(actor null)', () => {
  beforeEach(() => { h.getActorForView.mockResolvedValue(null) })
  it('세션에 보이는 프로젝트 가운데 워크스페이스 공개가 아닌 것을 숨긴다 — 명단을 확인할 수 없으니 공개만 남는다', async () => {
    const session = client({ data: [{ id: 'p-open', is_private: false }, { id: 'p-priv', is_private: true }, { id: 'p-unknown', is_private: null }], error: null })
    h.createServerClient.mockResolvedValue(session)
    expect([...(await getHiddenProjectIds())].sort()).toEqual(['p-priv', 'p-unknown'])
    expect(session.seen).toEqual([{ table: 'projects', select: 'id, is_private', in: null }])
  })
  it('열화에서는 service_role 을 쓰지 않는다 — 누구인지 모르는 요청에 RLS 를 건너뛰지 않는다', async () => {
    h.createServerClient.mockResolvedValue(client({ data: [], error: null }))
    await getHiddenProjectIds()
    expect(h.createAdminClient).not.toHaveBeenCalled()
  })
  it('세션 조회가 실패하면 던진다(fail-closed)', async () => {
    h.createServerClient.mockResolvedValue(client({ data: null, error: { message: 'boom' } }))
    await expect(getHiddenProjectIds()).rejects.toBeInstanceOf(HiddenProjectsUnavailableError)
  })
})
