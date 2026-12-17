import 'server-only'
import type { ChatMessage, GenerateAnswerOptions } from './llm'
import type { LlmConfig } from './provider'
import { fetchWithRetry } from './util'

function claudeMessageContent(m: ChatMessage): string | Record<string, unknown>[] {
  if (!m.images?.length) return m.content
  return [
    ...m.images.map(img => ({
      type: 'image',
      source: { type: 'base64', media_type: img.mediaType, data: img.data },
    })),
    { type: 'text', text: m.content },
  ]
}

/** 연결 확인과 실제 호출이 동일한 Messages API를 사용한다. */
export function postClaude(
  cfg: Pick<LlmConfig, 'baseUrl' | 'apiKey' | 'model'>, system: string, messages: ChatMessage[],
  maxTokens: number, stream: boolean, signal: AbortSignal, thinking = false,
) {
  const effectiveMax = thinking ? Math.max(maxTokens, 4096) : maxTokens
  const budget = thinking ? Math.min(4096, Math.max(1024, Math.floor(effectiveMax / 2))) : 0
  return fetch(`${cfg.baseUrl}/messages`, {
    method: 'POST', signal,
    headers: { 'Content-Type': 'application/json', 'x-api-key': cfg.apiKey ?? '', 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({
      model: cfg.model,
      max_tokens: thinking ? Math.max(effectiveMax, budget + 1024) : maxTokens,
      stream,
      ...(thinking ? { thinking: { type: 'enabled', budget_tokens: budget } } : {}),
      ...(system ? { system } : {}),
      messages: messages.map(m => ({ role: m.role, content: claudeMessageContent(m) })),
    }),
  })
}

async function request(
  cfg: LlmConfig, system: string, messages: ChatMessage[], stream: boolean, options: GenerateAnswerOptions = {},
) {
  const thinking = options.thinking ?? cfg.thinking ?? false
  const maxTokens = options.maxOutputTokens ?? cfg.maxOutputTokens ?? (thinking ? 8192 : 4096)
  const call = (useThinking: boolean) => fetchWithRetry(signal =>
    postClaude(cfg, system, messages, maxTokens, stream, cfg.signal ? AbortSignal.any([cfg.signal, signal]) : signal, useThinking),
    { timeoutMs: options.timeoutMs ?? (useThinking ? 120_000 : undefined), retries: options.retries, retryRateLimit: options.retryRateLimit },
  )
  let res = await call(thinking)
  // 모델이 extended thinking 파라미터를 지원하지 않아 400 을 반환하면 생각 옵션 없이 1회 재시도한다.
  if (!res.ok && res.status === 400 && thinking) {
    res = await call(false)
  }
  if (!res.ok) throw new Error(`Claude ${res.status}`)
  return res
}

export async function claudeChat(cfg: LlmConfig, system: string, messages: ChatMessage[], options: GenerateAnswerOptions) {
  const res = await request(cfg, system, messages, false, options)
  const { content = [] } = await res.json() as { content?: { type: string; text?: string }[] }
  return content.filter(part => part.type === 'text').map(part => part.text).join('').trim() || null
}

export async function* claudeStream(cfg: LlmConfig, system: string, messages: ChatMessage[]): AsyncGenerator<string> {
  const res = await request(cfg, system, messages, true)
  if (!res.body) throw new Error('Claude empty stream')
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    while (true) {
      const { done, value } = await reader.read()
      buffer += decoder.decode(value, { stream: !done })
      const lines = buffer.split('\n')
      buffer = done ? '' : lines.pop() ?? ''
      for (const line of lines) {
        if (!line.startsWith('data:')) continue
        const raw = line.slice(5).trim()
        if (!raw || raw === '[DONE]') continue
        const event = JSON.parse(raw)
        if (event.type === 'message_stop') return
        if (event.type === 'error') throw new Error('Claude stream error')
        if (event.type === 'content_block_delta' && event.delta?.type === 'text_delta' && typeof event.delta.text === 'string') {
          yield event.delta.text
        }
      }
      if (done) throw new Error('Claude incomplete stream')
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}
