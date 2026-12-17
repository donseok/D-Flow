import 'server-only'
import { AsyncLocalStorage } from 'node:async_hooks'
import type { LlmConfig } from './provider'
import type { ServerTranslate } from '@/lib/i18n/serverDict'

// 명령 해석, 플래너, 합성, 스트리밍이 호출되는 비동기 범위에만 적용한다.
// 전역 프로필 캐시, 임베딩, 별도 백그라운드 작업은 바꾸지 않는다.
const requests = new AsyncLocalStorage<{ profile?: LlmConfig; signal: AbortSignal; thinking?: boolean }>()
export const chatRequest = () => requests.getStore()

/** 인증과 해당 모듈의 범위 확인을 마친 라우트에서만 호출한다. */
export async function withChatModel(
  req: Request, t: ServerTranslate, respond: () => Promise<Response>,
): Promise<Response> {
  const thinking = req.headers?.get('X-DFlow-Thinking') === '1'
  const id = req.headers?.get('X-DFlow-Model')
  if (id == null) return requests.run({ signal: req.signal, thinking }, respond)

  const unavailable = (status: number) => Response.json(
    { error: t('srv.llmConfig.unavailable'), code: 'MODEL_UNAVAILABLE' }, { status },
  )
  if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id))) return unavailable(400)
  const { resolveChatModel } = await import('./llm-override')
  const profile = await resolveChatModel(Number(id)).catch(() => null)
  if (!profile) return unavailable(409)
  return requests.run({ profile, signal: req.signal, thinking }, respond)
}
