/** 답 끝에 붙는 추천 질문 — 표식 줄 다음의 JSON 배열을 떼어 낸다. 모양이 깨지면 답 글만 남긴다. */

export const FOLLOWUPS_SENTINEL = '<<<FOLLOWUPS>>>'
const MAX = 3
const LENGTH_MAX = 100
const PARTIAL_MIN = 3

function firstArray(text: string): string | null {
  const start = text.indexOf('[')
  if (start < 0) return null
  let depth = 0
  let quoted = false
  for (let i = start; i < text.length; i += 1) {
    const c = text[i]
    if (quoted) {
      if (c === '\\') i += 1
      else if (c === '"') quoted = false
    } else if (c === '"') {
      quoted = true
    } else if (c === '[') {
      depth += 1
    } else if (c === ']' && --depth === 0) {
      return text.slice(start, i + 1)
    }
  }
  return null
}

function parseSuggestions(text: string): string[] {
  const json = firstArray(text)
  if (json == null) return []
  let list: unknown
  try {
    list = JSON.parse(json)
  } catch {
    return []
  }
  if (!Array.isArray(list)) return []
  const out = new Set<string>()
  for (const v of list) {
    if (typeof v !== 'string') continue
    const s = v.trim()
    if (s && s.length <= LENGTH_MAX && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(s)) out.add(s)
  }
  return [...out].slice(0, MAX)
}

function dropOpenFence(text: string): string {
  const t = text.trimEnd()
  const fences = t.split('\n').filter(l => /^[ \t]*```/.test(l)).length
  return fences % 2 === 1 ? t.replace(/(^|\n)[ \t]*```[\w-]*$/, '').trimEnd() : t
}

export function splitFollowups(raw: string): { text: string; suggestions: string[] } {
  const at = [...raw.matchAll(/^[ \t]*(?:<<<FOLLOWUPS>>>|<{2,3}FOLLOWUPS>{1,3}(?=[ \t]*\[))/gm)].at(-1)
  if (at && at.index !== undefined) {
    return {
      text: dropOpenFence(raw.slice(0, at.index)),
      suggestions: parseSuggestions(raw.slice(at.index + at[0].length)),
    }
  }
  const tail = /(?:^|\n)[ \t]*(<[<FOLLOWUPS>]*)\s*$/.exec(raw)
  if (tail && tail[1].length >= PARTIAL_MIN && FOLLOWUPS_SENTINEL.startsWith(tail[1])) {
    return { text: dropOpenFence(raw.slice(0, tail.index)), suggestions: [] }
  }
  return { text: raw, suggestions: [] }
}
