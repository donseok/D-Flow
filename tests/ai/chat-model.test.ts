import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  mode: 'env',
  rows: [
    { id: 1, provider: 'anthropic', model: 'claude-test', name: 'Claude', base_url: 'https://example.test/', auth_token: 'fake-claude', max_output_tokens: 600, chat_enabled: true },
    { id: 2, provider: 'openai', model: 'local-test', name: 'Local', base_url: 'http://localhost:11434/v1/', auth_token: '', chat_enabled: true },
    { id: 3, provider: 'gemini', model: 'gemini-test', name: 'Gemini', base_url: '', auth_token: 'fake-google', chat_enabled: false },
  ],
}))
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from(table: string) {
      let rows = [...db.rows]
      const chain = {
        select: () => chain,
        eq: (key: keyof typeof rows[number], value: unknown) => {
          rows = rows.filter(r => r[key] === value)
          return chain
        },
        maybeSingle: async () => ({ data: table === 'llm_config' ? { mode: db.mode } : rows[0] ?? null }),
        order: async () => ({ data: rows }),
      }
      return chain
    },
  }),
}))

import { listChatModels } from '@/lib/ai/llm-override'
import { withChatModel } from '@/lib/ai/chat-model'
import { embedConfig, llmConfig } from '@/lib/ai/provider'
import { generateAnswer, generateAnswerStream } from '@/lib/ai/llm'

const run = (id: string, handler: () => Promise<Response>) =>
  withChatModel(new Request('http://localhost', { headers: { 'X-DFlow-Model': id } }), key => key, handler)
const messages = [{ role: 'user' as const, content: 'question' }]

beforeEach(() => {
  db.mode = 'env'
  db.rows[0].chat_enabled = true
  db.rows[2].chat_enabled = false
  vi.stubGlobal('fetch', vi.fn())
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('어시스턴트 모델 격리', () => {
  it('승인된 ID와 표시 정보만 목록에 남긴다', async () => {
    expect(await listChatModels()).toEqual([
      { id: 1, name: 'Claude', model: 'claude-test' }, { id: 2, name: 'Local', model: 'local-test' },
    ])
    db.mode = 'none'
    expect(await listChatModels()).toEqual([])
  })

  it('미승인·철회·잘못된 ID·전역 차단은 기본 모델로 재시도하지 않는다', async () => {
    const respond = vi.fn(async () => new Response('unexpected'))
    for (const id of ['-1', '1e3', 'http://other', '2.5', '9007199254740992', '']) {
      expect((await run(id, respond)).status).toBe(400)
    }
    db.rows[0].chat_enabled = false
    for (const id of ['1', '3', '4']) expect((await run(id, respond)).status).toBe(409)
    db.mode = 'none'
    expect((await run('2', respond)).status).toBe(409)
    expect(respond).not.toHaveBeenCalled()
  })

  it('동시 응답과 지연된 스트림 모두 자기 프로필만 사용하고 기본값·임베딩은 보존한다', async () => {
    const defaults = llmConfig()
    const embedding = embedConfig()
    let resume!: () => void
    const ready = new Promise<void>(resolve => { resume = resolve })
    const responses = await Promise.all(['1', '2'].map(id => run(id, async () => new Response(
      new ReadableStream({
        async start(controller) {
          await ready
          expect(embedConfig()).toEqual(embedding)
          controller.enqueue(new TextEncoder().encode(llmConfig().model))
          controller.close()
        },
      }),
    ))))
    expect(llmConfig()).toEqual(defaults)
    resume()
    expect(await Promise.all(responses.map(r => r.text()))).toEqual(['claude-test', 'local-test'])
  })

  it('Claude 일반 응답과 분할 SSE 모두 텍스트만 취한다', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ content: [
      { type: 'thinking', text: 'hidden' }, { type: 'text', text: 'result' },
    ] }))
    const bytes = new TextEncoder().encode('data: \n\ndata: [DONE]\n\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"결정"}}\n\ndata: {"type":"message_stop"}\n')
    vi.mocked(fetch).mockResolvedValueOnce(new Response(new ReadableStream({
      start(c) { for (const byte of bytes) c.enqueue(Uint8Array.of(byte)); c.close() },
    })))
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({}))
    await run('1', async () => {
      expect(await generateAnswer('system', messages)).toBe('result')
      const stream = await generateAnswerStream('system', messages)
      const chunks = []
      for await (const text of stream!) chunks.push(text)
      expect(chunks).toEqual(['결정'])
      expect(await generateAnswer('system', messages)).toBeNull()
      return new Response()
    })
    const [url, opts] = vi.mocked(fetch).mock.calls[1]
    expect(url).toBe('https://example.test/v1/messages')
    expect(opts?.headers).toMatchObject({ 'x-api-key': 'fake-claude', 'anthropic-version': '2023-06-01' })
    expect(JSON.parse(String(opts?.body))).toMatchObject({ system: 'system', max_tokens: 600, model: 'claude-test', stream: true, messages })
  })

  it('직접 고른 Gemini가 실패해도 다른 모델로 바꾸지 않는다', async () => {
    db.rows[2].chat_enabled = true
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(fetch).mockImplementation(async () => new Response('', { status: 400 }))
    await run('3', async () => {
      expect(await generateAnswer('system', messages)).toBeNull()
      const stream = await generateAnswerStream('system', messages)
      await expect(stream!.next()).rejects.toThrow()
      return new Response()
    })
    expect(fetch).toHaveBeenCalledTimes(2)
    for (const [url] of vi.mocked(fetch).mock.calls) expect(url).toContain('gemini-test')
  })
})
