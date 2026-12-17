// ============================================================================
// 제공자 비종속(provider-agnostic) AI 설정.
// 기본값 = Google Gemini 무료 티어. 키가 없으면 hasLLM/hasEmbeddings 가 false →
// 호출측이 결정형(deterministic) 경로로 자동 폴백한다.
// AI_PROVIDER=openai 로 두면 OpenAI 호환 엔드포인트(Groq/OpenRouter/사내 LLM 등)로 전환.
//
// 텍스트 생성 LLM 에 한해, 관리 화면(/admin/llm-config)에서 저장한 서버 전역 설정이
// env 보다 우선한다(llm-override.ts 캐시). 임베딩은 env 전용 그대로다.
// ============================================================================

import type { LlmProvider } from '@/lib/ai/endpoints'
import { chatRequest } from './chat-model'
import { llmOverrideSync } from './llm-override'
import { DEFAULT_GEMINI_BASE_URL, DEFAULT_OPENAI_BASE_URL } from './endpoints'
import { KNOWLEDGE_EMBEDDING_DIMENSIONS } from '@/lib/ai/index/types'
import { DEFAULT_GEMINI_MODEL } from './models'

export type AiProvider = 'gemini' | 'openai'

export function aiProvider(): AiProvider {
  return process.env.AI_PROVIDER === 'openai' ? 'openai' : 'gemini'
}

export interface LlmConfig {
  explicit?: boolean
  signal?: AbortSignal
  thinking?: boolean
  provider: LlmProvider
  apiKey?: string
  baseUrl: string
  model: string
  /** 프로필의 '최대 출력 토큰'. env 모드에는 없다(미지정이면 llm.ts 의 기본값 사용). */
  maxOutputTokens?: number
}

function envLlmConfig(): LlmConfig {
  if (aiProvider() === 'openai') {
    return {
      provider: 'openai',
      apiKey: process.env.LLM_API_KEY || process.env.OPENAI_API_KEY,
      baseUrl: process.env.LLM_BASE_URL || DEFAULT_OPENAI_BASE_URL,
      model: process.env.LLM_MODEL || 'gpt-4o-mini',
    }
  }
  return {
    provider: 'gemini',
    apiKey: process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY,
    baseUrl: process.env.GEMINI_BASE_URL || DEFAULT_GEMINI_BASE_URL,
    // 공식 모델 문서(2026-12-17 확인): Gemini 4 Hydrogen(3.8 Flash 후속, 무료 티어 지원)은
    // low/medium/high/xhigh를 지원하며 minimal은 미지원(기본값 high).
    // https://ai.google.dev/gemini-api/docs/models
    // llm.ts의 3.x/4.x 요청 파라미터(thinkingLevel)를 유지한다. 별칭 대신 모델 ID를 고정한다.
    model: process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL,
  }
}

export function llmConfig(): LlmConfig {
  const request = chatRequest()
  if (request?.profile) {
    return { ...request.profile, explicit: true, signal: request.signal, ...(request.thinking ? { thinking: true } : {}) }
  }
  const config = defaultLlmConfig()
  return request ? { ...config, signal: request.signal, ...(request.thinking ? { thinking: true } : {}) } : config
}

function defaultLlmConfig(): LlmConfig {
  const ov = llmOverrideSync()
  // 활성 프로필이 선택돼 있으면 provider 까지 프로필 값을 따른다(env 의 AI_PROVIDER 무시).
  if (ov.mode === 'profile' && ov.profile) {
    return { ...ov.profile }
  }
  // '선택 안함' = 키 미설정과 동일하게 취급 — 소비처의 기존 폴백 경로가 그대로 동작한다.
  if (ov.mode === 'none') {
    return { ...envLlmConfig(), apiKey: undefined }
  }
  return envLlmConfig()
}

/** 임베딩 차원 — 768 고정. vector(768)(wbs_embeddings·minute_embeddings·ai_documents)과 ai_documents 의 embedding_dimensions CHECK,
 *  pgvector HNSW 2000차원 상한에 묶여 있다. 바꾸려면 마이그레이션과 전체 재색인이 필요하다(스펙 §5.4.5) — env 로 바꾸지 않는다. */
export const EMBED_DIM = KNOWLEDGE_EMBEDDING_DIMENSIONS

export interface EmbedConfig extends LlmConfig {
  provider: AiProvider
  dim: number
}

export function embedConfig(): EmbedConfig {
  if (aiProvider() === 'openai') {
    return {
      provider: 'openai',
      apiKey: process.env.LLM_API_KEY || process.env.OPENAI_API_KEY,
      baseUrl: process.env.LLM_BASE_URL || DEFAULT_OPENAI_BASE_URL,
      model: process.env.EMBED_MODEL || 'text-embedding-3-small',
      // 마이그레이션 vector(768)에 맞추기 위해 768로 고정(text-embedding-3-* 는 dimensions 파라미터로 축소 지원).
      dim: EMBED_DIM,
    }
  }
  return {
    provider: 'gemini',
    apiKey: process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY,
    baseUrl: process.env.GEMINI_BASE_URL || DEFAULT_GEMINI_BASE_URL,
    // gemini-embedding-001 = 현행 GA 임베딩 모델(text-embedding-004 후속). 기본 3072차원 →
    // outputDimensionality 로 768 로 축소(마이그레이션 vector(768) 및 pgvector HNSW 2000차원 한계에 맞춤).
    model: process.env.GEMINI_EMBED_MODEL || 'gemini-embedding-001',
    dim: EMBED_DIM,
  }
}

/** LLM 답변 생성 키가 설정돼 있는가. false 면 결정형 답변으로 폴백. */
export function hasLLM(): boolean {
  // '선택 안함'은 env 에 키가 있어도 차단. 프로필/env 모드는 llmConfig() 가 이미 오버라이드를
  // 반영한 값을 주므로(openai 프로필은 placeholder 키까지 보장) 키 유무만 보면 된다.
  return !!llmConfig().apiKey
}

/** 임베딩(의미검색) 키가 설정돼 있는가. false 면 구조화 질의만 사용. */
export function hasEmbeddings(): boolean {
  return !!embedConfig().apiKey
}
