// @vitest-environment node
// POST /api/kit/pairing — 새 PC 가 브라우저 승인을 기다리며 묻는 길(무인증). 승인 여부 한 칸만 답한다.
// 여기서 보는 것: 형식이 아닌 요청은 조회하지 않는다, 확인값이 맞아야 승인이다, 보관된 워크스페이스·읽지 못한 보관 시각은 닫는다,
// 조회 장애는 "미승인"으로 위장하지 않는다(500 + 로그), 요청 수 제한은 인증 실패 통과 따로 센다.
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  result: { data: null as unknown, error: null as unknown },
  calls: [] as Array<[string, ...unknown[]]>,
  from: vi.fn(),
}))
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      h.from(table)
      const chain: Record<string, (...a: unknown[]) => unknown> = {}
      for (const op of ['select', 'eq', 'gte', 'gt', 'is']) chain[op] = (...a: unknown[]) => { h.calls.push([op, ...a]); return chain }
      chain.maybeSingle = async () => h.result
      return chain
    },
  }),
}))

import { DELETE, GET, OPTIONS, PATCH, POST, PUT } from '@/app/api/kit/pairing/route'
import { connection } from '../../kit/agent.mjs'
import { hashToken } from '@/lib/agent/token'
import { PAIR_MS } from '@/lib/domain/agentConnect'
import { RATE_RULES, noteRateFailureFor, rateLimitedFor } from '@/lib/http/rateLimit'

const project = '11111111-1111-4111-8111-111111111111'
const pc = connection('https://example.org', project, '1'.repeat(32))
const live = { token_hash: hashToken(pc.token), workspaces: { archived_at: null } }
let n = 0
const freshIp = () => { n += 1; return `198.51.100.${n}` }
const post = (body: unknown, ip = freshIp()) => POST(new Request('https://x.test/api/kit/pairing', {
  method: 'POST', headers: { 'x-forwarded-for': ip, 'content-type': 'application/json' },
  body: typeof body === 'string' ? body : JSON.stringify(body),
}))

beforeEach(() => {
  vi.stubEnv('AGENT_API_ENABLED', 'true')
  h.result = { data: live, error: null }
  h.calls.length = 0
  h.from.mockClear()
})
afterEach(() => { process.env.RATE_LIMIT = 'off'; vi.unstubAllEnvs(); vi.restoreAllMocks(); vi.useRealTimers() })

describe('POST /api/kit/pairing', () => {
  it('실행기가 만든 확인값이 등록된 키와 맞으면 승인이다 — 키 원문·해시는 요청에도 응답에도 없다', async () => {
    const body = { prefix: pc.prefix, receipt: pc.receipt }
    expect(JSON.stringify(body)).not.toContain(pc.token)
    expect(JSON.stringify(body)).not.toContain(live.token_hash)
    const res = await post(body)
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(await res.json()).toEqual({ approved: true })
    expect(h.from).toHaveBeenCalledWith('integration_credentials')
  })

  it('조회는 방금(10분 안) 발급돼 지금 쓸 수 있는 에이전트 키 한 건으로 좁힌다', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-21T12:00:00Z') })
    await post({ prefix: pc.prefix, receipt: pc.receipt })
    expect(h.calls).toEqual([
      ['select', 'token_hash, workspaces(archived_at)'],
      ['eq', 'kind', 'agent_runner'],
      ['eq', 'token_prefix', pc.prefix],
      ['gte', 'created_at', new Date(Date.parse('2026-12-21T12:00:00Z') - PAIR_MS).toISOString()],
      ['gt', 'expires_at', '2026-12-21T12:00:00.000Z'],
      ['eq', 'enabled', true],
      ['is', 'revoked_at', null],
    ])
  })

  it('아직 등록되지 않은 접두사·다른 키의 확인값은 같은 꼴의 미승인이다', async () => {
    h.result = { data: null, error: null }
    const missing = await post({ prefix: pc.prefix, receipt: pc.receipt })
    expect([missing.status, await missing.json()]).toEqual([200, { approved: false }])
    // 접두사만 아는 사람(화면의 확인 번호를 본 사람)은 승인 여부를 알아낼 수 없다 — 키가 없을 때의 비교값을 대도 마찬가지다
    h.result = { data: live, error: null }
    const empty = createHash('sha256').update('dflow-pair:').digest('hex')
    for (const receipt of ['0'.repeat(64), empty, live.token_hash, connection('https://example.org', project, '1'.repeat(32)).receipt]) {
      expect(await (await post({ prefix: pc.prefix, receipt })).json()).toEqual({ approved: false })
    }
    h.result = { data: null, error: null }
    expect(await (await post({ prefix: pc.prefix, receipt: empty })).json()).toEqual({ approved: false })
  })

  it.each([
    ['보관된 워크스페이스', { archived_at: '2026-12-01T00:00:00Z' }],
    ['보관 시각을 읽지 못한 행(임베드 없음)', undefined],
    ['보관 시각을 읽지 못한 행(null)', null],
    ['보관 시각 칸이 없는 행', {}],
  ])('%s 의 키는 확인값이 맞아도 미승인이다(fail-closed)', async (_name, workspaces) => {
    h.result = { data: { token_hash: live.token_hash, workspaces }, error: null }
    expect(await (await post({ prefix: pc.prefix, receipt: pc.receipt })).json()).toEqual({ approved: false })
  })

  it('배열로 온 워크스페이스 임베드도 같은 판정이다', async () => {
    h.result = { data: { token_hash: live.token_hash, workspaces: [{ archived_at: null }] }, error: null }
    expect(await (await post({ prefix: pc.prefix, receipt: pc.receipt })).json()).toEqual({ approved: true })
    h.result = { data: { token_hash: live.token_hash, workspaces: [] }, error: null }
    expect(await (await post({ prefix: pc.prefix, receipt: pc.receipt })).json()).toEqual({ approved: false })
  })

  it.each([
    ['본문 없음', ''],
    ['JSON 이 아님', '{'],
    ['null', 'null'],
    ['배열', '[]'],
    ['접두사 대문자', { prefix: pc.prefix.toUpperCase().replace(/\d/g, 'A'), receipt: pc.receipt }],
    ['접두사 길이', { prefix: pc.prefix + 'a', receipt: pc.receipt }],
    ['접두사에 필터 문자', { prefix: 'abc,def.eq.1', receipt: pc.receipt }],
    ['접두사가 문자열이 아님', { prefix: 123456789012, receipt: pc.receipt }],
    ['확인값 길이', { prefix: pc.prefix, receipt: pc.receipt.slice(1) }],
    ['확인값이 16진수가 아님', { prefix: pc.prefix, receipt: 'z'.repeat(64) }],
    ['확인값 자리에 키 원문', { prefix: pc.prefix, receipt: pc.token }],
  ])('형식이 아닌 요청(%s)은 400 이고 조회하지 않는다', async (_name, body) => {
    const res = await post(body)
    expect(res.status).toBe(400)
    expect(h.from).not.toHaveBeenCalled()
  })

  it('조회 장애는 미승인으로 위장하지 않는다 — 500 과 로그', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    h.result = { data: null, error: { message: 'boom' } }
    const res = await post({ prefix: pc.prefix, receipt: pc.receipt })
    expect(res.status).toBe(500)
    expect(await res.json()).not.toHaveProperty('approved')
    expect(String(err.mock.calls[0].join(' '))).toContain('boom')
  })

  it('에이전트 API 가 꺼져 있으면 조회·집계보다 먼저 404 다', async () => {
    delete process.env.RATE_LIMIT
    vi.stubEnv('AGENT_API_ENABLED', 'false')
    const ip = freshIp()
    for (let i = 0; i < 3; i++) expect((await post({ prefix: pc.prefix, receipt: pc.receipt }, ip)).status).toBe(404)
    expect(h.from).not.toHaveBeenCalled()
    expect(rateLimitedFor('pcPair', new Headers({ 'x-forwarded-for': ip }))).toBe(0)
  })

  it('POST 가 아닌 메서드는 404 다', async () => {
    for (const fn of [GET, PUT, DELETE, PATCH, OPTIONS]) expect((await fn()).status).toBe(404)
  })
})

describe('요청 수 제한(pcPair)', () => {
  beforeEach(() => { delete process.env.RATE_LIMIT })

  it('한 IP 가 한도를 넘기면 429 + Retry-After — 그 뒤로는 조회하지 않고, 다른 IP 는 그대로 통과한다', async () => {
    const ip = freshIp()
    const body = { prefix: pc.prefix, receipt: pc.receipt }
    // 형식이 아닌 요청도 센다(무인증이라 요청마다 센다)
    for (let i = 0; i < RATE_RULES.pcPair.limit; i++) expect((await post(i % 2 ? body : '{', ip)).status).toBe(i % 2 ? 200 : 400)
    h.from.mockClear()
    const blocked = await post(body, ip)
    expect(blocked.status).toBe(429)
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0)
    expect(Number(blocked.headers.get('retry-after'))).toBeLessThanOrEqual(RATE_RULES.pcPair.windowMs / 1000)
    expect(await blocked.json()).toEqual({ error: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.', code: 'rate_limited' })
    expect(h.from).not.toHaveBeenCalled()
    expect((await post(body)).status).toBe(200)
  })

  it('승인 대기는 인증 실패 통을 쓰지 않는다 — 같은 사무실 IP 에서 여러 PC 가 기다려도 /me 가 막히지 않고, 그 반대도 같다', async () => {
    const ip = freshIp()
    const bag = new Headers({ 'x-forwarded-for': ip })
    for (let i = 0; i < RATE_RULES.apiCredential.limit + 5; i++) await post({ prefix: pc.prefix, receipt: pc.receipt }, ip)
    expect(rateLimitedFor('apiCredential', bag)).toBe(0)
    for (let i = 0; i < RATE_RULES.apiCredential.limit; i++) noteRateFailureFor('apiCredential', bag)
    expect(rateLimitedFor('apiCredential', bag)).toBeGreaterThan(0)
    expect((await post({ prefix: pc.prefix, receipt: pc.receipt }, ip)).status).toBe(200)
  })

  it('한 대의 대기(가장 긴 안내 연결의 조회 횟수)는 한도의 일부만 쓴다 — 한 IP 에서 수십 대가 함께 기다릴 수 있다', () => {
    // kit/agent.mjs register() 의 안내 연결 대기 일정(11회)보다 넉넉히 잡은 값
    expect(RATE_RULES.pcPair.limit / 12).toBeGreaterThanOrEqual(50)
  })
})
