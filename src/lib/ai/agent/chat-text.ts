/** 채팅 답 글 파서 — 굵게·인라인 코드·목록·표·코드 블록만 안전하게 파싱한다(HTML 미해석). */

export interface ChatInline {
  kind: 'text' | 'bold' | 'code'
  text: string
}

export type ChatBlock =
  | { kind: 'p'; lines: ChatInline[][] }
  | { kind: 'ul'; items: ChatInline[][] }
  | { kind: 'ol'; items: ChatInline[][] }
  | { kind: 'table'; head: ChatInline[][]; rows: ChatInline[][][] }
  | { kind: 'pre'; text: string }

export function parseInline(text: string): ChatInline[] {
  const out: ChatInline[] = []
  const re = /\*\*([^*\n]+)\*\*|`([^`\n]+)`/g
  let at = 0
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > at) out.push({ kind: 'text', text: text.slice(at, m.index) })
    out.push(m[1] !== undefined ? { kind: 'bold', text: m[1] } : { kind: 'code', text: m[2] })
    at = m.index + m[0].length
  }
  if (at < text.length) out.push({ kind: 'text', text: text.slice(at) })
  return out
}

const UL = /^\s*[-*•]\s+(.*)$/
const OL = /^\s*\d+[.)]\s+(.*)$/
const ROW = /^\s*\|(.*)\|\s*$/
const RULE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/

const cells = (line: string): ChatInline[][] =>
  (ROW.exec(line)?.[1] ?? '').split('|').map(c => parseInline(c.trim()))

export function parseChatText(text: string): ChatBlock[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const out: ChatBlock[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (line.trim() === '') { i += 1; continue }
    if (line.trim().startsWith('```')) {
      const body: string[] = []
      for (i += 1; i < lines.length && !lines[i].trim().startsWith('```'); i += 1) body.push(lines[i])
      i += 1
      out.push({ kind: 'pre', text: body.join('\n') })
      continue
    }
    if (ROW.test(line) && RULE.test(lines[i + 1] ?? '')) {
      const head = cells(line)
      const rows: ChatInline[][][] = []
      for (i += 2; i < lines.length && ROW.test(lines[i]); i += 1) rows.push(cells(lines[i]))
      out.push({ kind: 'table', head, rows })
      continue
    }
    const listRe = UL.test(line) ? UL : OL.test(line) ? OL : null
    if (listRe) {
      const items: ChatInline[][] = []
      for (let m = listRe.exec(line); m; m = listRe.exec(lines[i] ?? '')) {
        items.push(parseInline(m[1]))
        i += 1
      }
      out.push({ kind: listRe === UL ? 'ul' : 'ol', items })
      continue
    }
    const para: ChatInline[][] = []
    while (
      i < lines.length
      && lines[i].trim() !== ''
      && !UL.test(lines[i])
      && !OL.test(lines[i])
      && !lines[i].trim().startsWith('```')
      && !(ROW.test(lines[i]) && RULE.test(lines[i + 1] ?? ''))
    ) {
      const h = /^\s*#{1,6}\s+(.*)$/.exec(lines[i])
      para.push(h ? [{ kind: 'bold', text: h[1] }] : parseInline(lines[i]))
      i += 1
    }
    out.push({ kind: 'p', lines: para })
  }
  return out
}
