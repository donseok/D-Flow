import { describe, expect, it } from 'vitest'
import { summarizeProviderError } from '@/lib/ai/providerError'
import { serverKoTranslate as t } from '@/lib/i18n/serverDict'

const HEAD = 'You exceeded your current quota, please check your plan and billing details. For more information on this error, head to: https://ai.google.dev/gemini-api/docs/rate-limits.'

function gemini429(quotaId: string, quotaValue: string, retryDelay?: string) {
  return JSON.stringify({
    error: {
      code: 429,
      message: `${HEAD}\n* Quota exceeded for metric: generate_content_free_tier_requests, limit: ${quotaValue}, model: gemini-3.8-flash`,
      status: 'RESOURCE_EXHAUSTED',
      details: [
        {
          '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
          violations: [{ quotaMetric: 'generativelanguage.googleapis.com/generate_content_free_tier_requests', quotaId, quotaDimensions: { location: 'global', model: 'gemini-3.8-flash' }, quotaValue }],
        },
        { '@type': 'type.googleapis.com/google.rpc.Help', links: [] },
        ...(retryDelay ? [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay }] : []),
      ],
    },
  })
}

describe('summarizeProviderError', () => {
  it('하루 무료 한도 초과는 한도 종류·값·모델·재시도 시간을 원문 앞에 둔다', () => {
    const out = summarizeProviderError(gemini429('GenerateRequestsPerDayPerProjectPerModel-FreeTier', '20', '41s'), t)
    expect(out.startsWith('한도 초과: 하루 요청(무료 티어) 20 (모델 gemini-3.8-flash) · 약 41초 뒤 다시 시도할 수 있습니다 · ')).toBe(true)
    expect(out).toContain(HEAD)
  })

  it('분당 한도는 분당으로 읽는다', () => {
    const out = summarizeProviderError(gemini429('GenerateRequestsPerMinutePerProjectPerModel-FreeTier', '5', '12.3s'), t)
    expect(out).toContain('한도 초과: 분당 요청(무료 티어) 5 (모델 gemini-3.8-flash)')
    expect(out).toContain('약 13초 뒤')
  })

  it('한도 0 은 이 키에 무료 한도가 없다고 알린다', () => {
    const out = summarizeProviderError(gemini429('GenerateRequestsPerDayPerProjectPerModel-FreeTier', '0'), t)
    expect(out).toMatch(/^이 키에는 모델 gemini-3\.8-flash 의 무료 한도가 없습니다/)
  })

  it('JSON 이 아니거나 error 가 없으면 원문 그대로', () => {
    expect(summarizeProviderError('Bad Gateway', t)).toBe('Bad Gateway')
    expect(summarizeProviderError('{"foo":1}', t)).toBe('{"foo":1}')
  })

  it('details 가 없는 오류(OpenAI 꼴)는 error.message 만', () => {
    expect(summarizeProviderError(JSON.stringify({ error: { message: 'Invalid model', type: 'invalid_request_error' } }), t)).toBe('Invalid model')
  })
})
