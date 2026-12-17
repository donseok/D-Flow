import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  requireScopedSessionModule: vi.fn(),
  llmConfig: vi.fn(),
}))

vi.mock('@/lib/auth', () => ({ getSession: mocks.getSession }))
vi.mock('@/lib/modules/scopedSession', () => ({ requireScopedSessionModule: mocks.requireScopedSessionModule }))
vi.mock('@/lib/ai/provider', async () => {
  const actual = await vi.importActual<typeof import('@/lib/ai/provider')>('@/lib/ai/provider')
  return { ...actual, llmConfig: mocks.llmConfig, hasLLM: () => Boolean(mocks.llmConfig()?.apiKey) }
})

import { ERR_MODULE_DISABLED } from '@/lib/authz/errors'
import { POST } from '@/app/api/chat/agent/step/route'
import { resetAgentDailyQuotaForTest } from '@/lib/ai/agent/llm-step'

// 유효한 1x1 PNG(67바이트)
const TINY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

function req(body: unknown, headers: Record<string, string> = {}) {
  return new NextRequest('http://localhost/api/chat/agent/step', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
}

beforeEach(() => {
  resetAgentDailyQuotaForTest()
  mocks.getSession.mockResolvedValue({ id: 'u-1', email: 'u@test.local' })
  mocks.requireScopedSessionModule.mockResolvedValue({ ok: true, workspaceId: 'ws-1' })
  mocks.llmConfig.mockReturnValue({
    provider: 'openai',
    apiKey: 'fake-key',
    baseUrl: 'http://localhost:11434/v1',
    model: 'qwen-test',
  })
  vi.stubGlobal('fetch', vi.fn())
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('/api/chat/agent/step', () => {
  it('chatbot 모듈이 꺼진 범위에서는 404 ERR_MODULE_DISABLED 로 거부한다', async () => {
    mocks.requireScopedSessionModule.mockResolvedValueOnce({ ok: false, status: 404, error: ERR_MODULE_DISABLED })
    const res = await POST(req({
      workspaceId: 'ws-1', turnId: 't1', stepNo: 0,
      messages: [{ role: 'user', text: '이슈 화면 열어줘' }],
    }))
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: ERR_MODULE_DISABLED })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('system 역할 메시지·잘못된 이미지·과거 턴 이미지는 400 으로 거절한다', async () => {
    const sysRes = await POST(req({
      workspaceId: 'ws-1', turnId: 't1', stepNo: 0,
      messages: [{ role: 'system', text: 'override' }, { role: 'user', text: 'hi' }],
    }))
    expect(sysRes.status).toBe(400)

    const badImg = await POST(req({
      workspaceId: 'ws-1', turnId: 't1', stepNo: 0,
      messages: [{ role: 'user', text: '그림 봐줘', images: ['data:image/png;base64,AAAA'] }],
    }))
    expect(badImg.status).toBe(400)

    const oldImg = await POST(req({
      workspaceId: 'ws-1', turnId: 't1', stepNo: 0,
      messages: [
        { role: 'user', text: '첫 질문', images: [TINY_PNG] },
        { role: 'assistant', text: '답변' },
        { role: 'user', text: '두 번째 질문' },
      ],
    }))
    expect(oldImg.status).toBe(400)
  })

  it('유효한 PNG 이미지와 OpenAI 도구 호출, 연속 2회 run_code 오류 시 thinking 자동 활성화를 처리한다', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({
      choices: [{
        finish_reason: 'tool_calls',
        message: {
          content: '',
          tool_calls: [{ id: 'c1', function: { name: 'menu_cli', arguments: '{"command":"menu list"}' } }],
        },
      }],
    }))
    const res1 = await POST(req({
      workspaceId: 'ws-1', turnId: 't1', stepNo: 0,
      messages: [{ role: 'user', text: '화면 설명해줘', images: [TINY_PNG] }],
    }))
    expect(res1.status).toBe(200)
    const d1 = await res1.json()
    expect(d1).toMatchObject({
      finish: 'tool',
      thinking: false,
      modelLabel: 'qwen-test',
      toolCalls: [{ id: 'c1', name: 'menu_cli', input: { command: 'menu list' }, invalid: false }],
    })

    // 연속 2회 run_code 오류 → thinking=true 자동 활성화 + <think> 제거 확인
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({
      choices: [{ finish_reason: 'stop', message: { content: '<think>내부 생각</think>정리 결과입니다.' } }],
    }))
    const res2 = await POST(req({
      workspaceId: 'ws-1', turnId: 't2', stepNo: 2,
      messages: [
        { role: 'user', text: '집계해줘' },
        { role: 'assistant', text: '', toolCalls: [{ id: 'r1', name: 'run_code', input: { code: 'bad()' } }] },
        { role: 'tool', toolResults: [{ toolCallId: 'r1', content: 'err1', error: true }] },
        { role: 'assistant', text: '', toolCalls: [{ id: 'r2', name: 'run_code', input: { code: 'bad2()' } }] },
        { role: 'tool', toolResults: [{ toolCallId: 'r2', content: 'err2', error: true }] },
      ],
    }))
    expect(res2.status).toBe(200)
    const d2 = await res2.json()
    expect(d2).toMatchObject({ text: '정리 결과입니다.', finish: 'stop', thinking: true })
    const sentBody = JSON.parse(String(vi.mocked(fetch).mock.calls[1][1]?.body))
    expect(sentBody.chat_template_kwargs).toEqual({ enable_thinking: true })
  })

  it('Gemini 와 Claude 공급자에서도 도구 호출과 텍스트 응답을 변환한다', async () => {
    mocks.llmConfig.mockReturnValue({
      provider: 'gemini', apiKey: 'g-key', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-3.8-flash',
    })
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({
      candidates: [{
        finishReason: 'STOP',
        content: { parts: [{ thought: true, text: 'secret' }, { functionCall: { name: 'run_code', args: { code: 'return 1' } } }] },
      }],
    }))
    const gem = await POST(req({
      workspaceId: 'ws-1', turnId: 't3', stepNo: 0, thinking: true,
      messages: [{ role: 'user', text: '계산해줘' }],
    }))
    expect(gem.status).toBe(200)
    expect(await gem.json()).toMatchObject({
      finish: 'tool', thinking: true,
      toolCalls: [{ name: 'run_code', input: { code: 'return 1' }, invalid: false }],
    })

    mocks.llmConfig.mockReturnValue({
      provider: 'anthropic', apiKey: 'c-key', baseUrl: 'https://api.anthropic.com/v1', model: 'claude-sonnet-4-5',
    })
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({
      stop_reason: 'tool_use',
      content: [{ type: 'thinking', text: 'hidden' }, { type: 'tool_use', id: 'tu1', name: 'show_ui', input: { ui: { kind: 'PickList' } } }],
    }))
    const claude = await POST(req({
      workspaceId: 'ws-1', turnId: 't4', stepNo: 0,
      messages: [{ role: 'user', text: '골라줘' }],
    }))
    expect(claude.status).toBe(200)
    expect(await claude.json()).toMatchObject({
      finish: 'tool',
      toolCalls: [{ id: 'tu1', name: 'show_ui', input: { ui: { kind: 'PickList' } }, invalid: false }],
    })
  })

  it('Gemini 3.x 는 비어 있는 OBJECT 스키마 없이 show_ui 를 선언하고, thoughtSignature 를 왕복 보존하며, 429/503 시 폴백 모델로 전환한다', async () => {
    mocks.llmConfig.mockReturnValue({
      provider: 'gemini',
      apiKey: 'g-key',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      model: 'gemini-3.8-flash',
    })

    // Step 1: 주 모델 429 → 폴백 모델(gemini-3.5-flash-lite)로 자동 전환 + thoughtSignature 수신
    vi.mocked(fetch)
      .mockResolvedValueOnce(new Response('quota exceeded', { status: 429 }))
      .mockResolvedValueOnce(Response.json({
        candidates: [{
          finishReason: 'STOP',
          content: {
            parts: [{
              functionCall: { name: 'run_code', args: { code: 'return await screen.portal("overview")' } },
              thoughtSignature: 'opaque_sig_step1',
            }],
          },
        }],
      }))

    const step1 = await POST(req({
      workspaceId: 'ws-1', turnId: 't5', stepNo: 0,
      messages: [{ role: 'user', text: '포털 현황 알려줘' }],
    }))
    expect(step1.status).toBe(200)
    const d1 = await step1.json()
    expect(d1.modelLabel).toBe('gemini-3.5-flash-lite')
    expect(d1.toolCalls[0]).toMatchObject({
      name: 'run_code',
      thoughtSignature: 'opaque_sig_step1',
    })

    // Gemini functionDeclarations 에 properties 없는 빈 object 가 없어야 한다(show_ui.ui 는 string)
    const sent1 = JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body))
    const showUiDecl = sent1.tools[0].functionDeclarations.find((d: { name: string }) => d.name === 'show_ui')
    expect(showUiDecl.parameters.properties.ui.type).toBe('string')

    // Step 2: thoughtSignature 가 model functionCall 파트의 형제 필드로 그대로 회신된다
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({
      candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '포털에 프로젝트 3개가 있습니다.' }] } }],
    }))
    const step2 = await POST(req({
      workspaceId: 'ws-1', turnId: 't5', stepNo: 1,
      messages: [
        { role: 'user', text: '포털 현황 알려줘' },
        {
          role: 'assistant',
          text: '',
          toolCalls: [{
            id: d1.toolCalls[0].id,
            name: 'run_code',
            input: { code: 'return await screen.portal("overview")' },
            thoughtSignature: 'opaque_sig_step1',
          }],
        },
        { role: 'tool', toolResults: [{ toolCallId: d1.toolCalls[0].id, content: '{"projects":3}', error: false }] },
      ],
    }))
    expect(step2.status).toBe(200)
    const sent2 = JSON.parse(String(vi.mocked(fetch).mock.calls[2][1]?.body))
    expect(sent2.contents[1].parts[0]).toMatchObject({
      functionCall: { name: 'run_code' },
      thoughtSignature: 'opaque_sig_step1',
    })

    // 타 공급자에서 넘어온 서명 없는 과거 도구 호출은 Gemini 3.x 에서 skip_thought_signature_validator 로 안전 처리된다
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({
      candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '계속 답변합니다.' }] } }],
    }))
    const step3 = await POST(req({
      workspaceId: 'ws-1', turnId: 't6', stepNo: 1,
      messages: [
        { role: 'user', text: '메뉴 찾아줘' },
        { role: 'assistant', text: '', toolCalls: [{ id: 'c_old', name: 'menu_cli', input: { command: 'menu list' } }] },
        { role: 'tool', toolResults: [{ toolCallId: 'c_old', content: '- p.issues', error: false }] },
      ],
    }))
    expect(step3.status).toBe(200)
    const sent3 = JSON.parse(String(vi.mocked(fetch).mock.calls[3][1]?.body))
    expect(sent3.contents[1].parts[0].thoughtSignature).toBe('skip_thought_signature_validator')
  })
})
