import { afterEach, expect, it, vi } from 'vitest'
import { executeAgentStep } from '@/lib/ai/agent/llm-step'
import { llmConfig } from '@/lib/ai/provider'

vi.mock('@/lib/ai/provider', () => ({ llmConfig: vi.fn() }))
afterEach(() => vi.unstubAllGlobals())

it.each(['anthropic', 'openai', 'gemini'] as const)('%s 모델에 도구를 전달하고 회의록 실행 요청을 해석한다', async provider => {
  vi.mocked(llmConfig).mockReturnValue({ provider, apiKey: 'test', model: 'test-model', baseUrl: 'https://example.test/v1' })
  const input = { code: 'return await screen.searchMinutes("결제")' }
  const name = 'run_code'
  const responses = {
    anthropic: { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'call1', name, input }] },
    openai: { choices: [{ finish_reason: 'tool_calls', message: { tool_calls: [
      { id: 'call1', type: 'function', function: { name, arguments: JSON.stringify(input) } },
    ] } }] },
    gemini: { candidates: [{ finishReason: 'STOP', content: { parts: [{ functionCall: { name, args: input } }] } }] },
  }
  const post = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => Response.json(responses[provider]))
  vi.stubGlobal('fetch', post)
  const reply = await executeAgentStep('user', {
    turnId: 't1', stepNo: 0, pagePath: '/', messages: [{ role: 'user', text: '결제 회의록 찾아줘' }],
  })
  expect(reply).toMatchObject({ finish: 'tool', toolCalls: [{ name, input }] })
  const tools = JSON.stringify(JSON.parse(String(post.mock.calls[0][1].body)).tools)
  for (const tool of ['run_code', 'show_ui', 'menu_cli']) expect(tools).toContain(tool)
})
