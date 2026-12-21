import { createHash, timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { agentApiEnabled, apiBadRequest, apiInternalError, apiNotFound } from '@/lib/agent/externalApi'
import { consumeRateFor, rateLimitedResponse } from '@/lib/http/rateLimit'
import { PAIR_MS } from '@/lib/domain/agentConnect'
import { createAdminClient } from '@/lib/supabase/admin'

/**
 * 발급 대기 중인 PC의 등록 확인. 등록 전 /me를 반복 호출하면 사무실의 공용 IP 전체가 잠긴다.
 * 이 응답은 인증을 대신할 수 없다. 원문 키로 /me를 통과해야 설치한다.
 */
export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  if (!agentApiEnabled()) return apiNotFound()
  const wait = consumeRateFor('pcPair', req.headers)
  if (wait) return rateLimitedResponse(wait)
  const data = await req.json().catch(() => null)
  if (typeof data?.prefix !== 'string' || !/^[a-f0-9]{12}$/.test(data.prefix)
    || typeof data.receipt !== 'string' || !/^[a-f0-9]{64}$/.test(data.receipt)) return apiBadRequest('연결 요청 형식을 확인하세요.')
  try {
    const now = Date.now()
    const { data: key, error } = await createAdminClient().from('integration_credentials')
      .select('token_hash, workspaces(archived_at)').eq('kind', 'agent_runner').eq('token_prefix', data.prefix)
      .gte('created_at', new Date(now - PAIR_MS).toISOString())
      .gt('expires_at', new Date(now).toISOString())
      .eq('enabled', true).is('revoked_at', null).maybeSingle()
    if (error) {
      console.error('[kit] 연결 승인 조회 실패:', error.message)
      return apiInternalError()
    }
    // 보관된 워크스페이스(0056)의 키는 없는 것으로 본다. 보관 시각을 읽지 못해도 닫는다(/me 의 판정과 같은 규칙).
    const embed = key?.workspaces as { archived_at?: unknown } | Array<{ archived_at?: unknown }> | null | undefined
    const workspace = Array.isArray(embed) ? embed[0] : embed
    const live = !!key && typeof key.token_hash === 'string' && !!workspace && workspace.archived_at === null
    // 키가 없어도 같은 길이의 값을 비교한다 — 응답 시간으로 접두사의 존재를 가릴 수 없게.
    const expected = createHash('sha256').update('dflow-pair:' + (live ? key.token_hash : '')).digest()
    const approved = timingSafeEqual(expected, Buffer.from(data.receipt, 'hex')) && live
    return NextResponse.json({ approved }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    console.error('[kit] 연결 승인 확인 실패:', e instanceof Error ? e.message : e)
    return apiInternalError()
  }
}

export const GET = apiNotFound
export const PUT = apiNotFound
export const DELETE = apiNotFound
export const PATCH = apiNotFound
export const OPTIONS = apiNotFound
