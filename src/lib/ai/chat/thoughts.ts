/** 답 글 앞에 섞여 온 생각 글(<think>…</think>)을 제거한다. */

const THINK_START = '<think>'
const THINK_END = '</think>'

export function stripThoughtTags(text: string, thinking = false): string {
  const trimmed = text.trimStart()
  const end = trimmed.indexOf(THINK_END)
  if (trimmed.startsWith(THINK_START)) {
    return end < 0 ? '' : trimmed.slice(end + THINK_END.length).trim()
  }
  if (thinking && end >= 0 && !trimmed.includes(THINK_START)) {
    return trimmed.slice(end + THINK_END.length).trim()
  }
  return text
}
