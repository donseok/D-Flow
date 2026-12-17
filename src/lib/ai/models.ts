/** 서버 기본값과 설정 폼이 함께 사용하는 Gemini 생성 모델. 비밀 값은 포함하지 않는다. */
export const DEFAULT_GEMINI_MODEL = 'gemini-3.8-flash'

/**
 * LLM 프로필 폼(Gemini 제공자)의 모델 선택 목록. 첫 항목이 기본값이다.
 * 표시 문구는 사전(`llm.profile.modelOption.*`)에 둔다 — 여기에는 ID 만.
 * 목록에 없는 모델은 폼의 '직접 입력'으로 넣는다.
 */
export const GEMINI_MODEL_OPTIONS = [
  'gemini-3.8-flash',
  'gemini-3.5-flash-lite',
  'gemini-4-hydrogen',
] as const satisfies readonly string[]

export type GeminiModelOption = (typeof GEMINI_MODEL_OPTIONS)[number]

export function isGeminiModelOption(model: string): model is GeminiModelOption {
  return (GEMINI_MODEL_OPTIONS as readonly string[]).includes(model)
}
