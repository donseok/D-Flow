import type { ServerTranslate } from '@/lib/i18n/serverDict'

/**
 * LLM 제공자의 오류 응답 본문을 화면에 보일 한 줄로 줄인다(연결 테스트용).
 *
 * Gemini 429 의 원문은 앞부분이 늘 같은 안내("You exceeded your current quota…")라 길이로 자르면
 * 원인을 가르는 부분(어느 한도인지·한도 값·다시 시도까지 남은 시간)이 잘려 나간다. 그래서 JSON 이면
 * `error.details` 의 QuotaFailure·RetryInfo 를 먼저 읽어 요약을 앞에 붙이고, 그 뒤에 원문 메시지를 둔다.
 * JSON 이 아니면 원문 그대로 돌려준다(마스킹·길이 제한은 호출측 몫).
 */
export function summarizeProviderError(body: string, t: ServerTranslate): string {
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    return body
  }
  const root = Array.isArray(parsed) ? parsed[0] : parsed
  const err = isRecord(root) && isRecord(root.error) ? root.error : null
  if (!err) return body

  const message = typeof err.message === 'string' ? err.message : ''
  const details = Array.isArray(err.details) ? err.details.filter(isRecord) : []
  const parts: string[] = []

  for (const d of details) {
    if (!String(d['@type'] ?? '').endsWith('QuotaFailure') || !Array.isArray(d.violations)) continue
    for (const v of d.violations.filter(isRecord)) {
      const quotaId = String(v.quotaId ?? '')
      const value = v.quotaValue == null ? '' : String(v.quotaValue)
      const dims = isRecord(v.quotaDimensions) ? v.quotaDimensions : {}
      const model = typeof dims.model === 'string' ? dims.model : ''
      if (value === '0') {
        parts.push(t('srv.llmConfig.quotaZero').replace('{model}', () => model || '?'))
        continue
      }
      parts.push(
        t('srv.llmConfig.quotaHit')
          .replace('{kind}', () => quotaKind(quotaId, t))
          .replace('{value}', () => value || '?')
          .replace('{model}', () => model || '?'),
      )
    }
  }
  for (const d of details) {
    if (!String(d['@type'] ?? '').endsWith('RetryInfo')) continue
    const secs = parseFloat(String(d.retryDelay ?? ''))
    if (Number.isFinite(secs)) parts.push(t('srv.llmConfig.retryAfter').replace('{secs}', () => String(Math.ceil(secs))))
  }

  return [...parts, message].filter(Boolean).join(' · ') || body
}

/** quotaId(예: GenerateRequestsPerDayPerProjectPerModel-FreeTier)를 '하루 요청(무료 티어)' 같은 말로. */
function quotaKind(quotaId: string, t: ServerTranslate): string {
  const period = /PerDay/i.test(quotaId)
    ? t('srv.llmConfig.quotaPerDay')
    : /PerMinute/i.test(quotaId)
    ? t('srv.llmConfig.quotaPerMinute')
    : ''
  const unit = /Token/i.test(quotaId) ? t('srv.llmConfig.quotaTokens') : t('srv.llmConfig.quotaRequests')
  const free = /FreeTier/i.test(quotaId) ? t('srv.llmConfig.quotaFreeTier') : ''
  return `${period}${unit}${free}`
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}
