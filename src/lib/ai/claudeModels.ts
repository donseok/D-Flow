export const CLAUDE_MODELS = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
  { id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6' },
] as const

// 기존 프로필의 표시명도 해석하되 사용자 지정 모델 ID는 그대로 둔다.
export function claudeModelId(value: string) {
  const name = value.trim().toLowerCase().replace(/^claude\s+/, '').replace(/\s+/g, ' ')
  return CLAUDE_MODELS.find(m => m.label.toLowerCase() === 'claude ' + name)?.id ?? value.trim()
}
