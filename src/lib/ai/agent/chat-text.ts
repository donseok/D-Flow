/** 채팅 답 글 파서 — 굵게·인라인 코드·도움말 링크·목록·표·코드 블록만 안전하게 파싱한다(HTML 미해석). */

export type ChatInline =
  | { kind: 'text' | 'bold' | 'code'; text: string }
  /** 내부 도움말 링크 `[글](/help…)` 뿐 — href 는 늘 `/help` 로 시작한다(parseInline 의 정규식이 보장) */
  | { kind: 'link'; text: string; href: string }

export type ChatBlock =
  | { kind: 'p'; lines: ChatInline[][] }
  | { kind: 'ul'; items: ChatInline[][] }
  | { kind: 'ol'; items: ChatInline[][] }
  | { kind: 'table'; head: ChatInline[][]; rows: ChatInline[][][] }
  | { kind: 'pre'; text: string }

export function parseInline(text: string): ChatInline[] {
  const out: ChatInline[] = []
  // 굵게 | 인라인 코드 | 도움말 링크 `[글](/help)`·`[글](/help/<장>)`·`[글](/help/<장>#<절>)`(지시문이 다는 근거 — 스펙 2026-12-18 §5.5).
  // 장 이름에는 `/`·`?`·`#`·`\\`·앞 `.`·인코딩된 `.`/`/`/`\\` 를 받지 않는다 — 다른 내부 화면으로 빠지거나 근거 가드(citations.ts)가 보지 않는 꼴이 링크가 되지 않게.
  // 그 밖의 `[x](y)`(외부·`//`·`javascript:`·다른 경로)는 글자 그대로 둔다. 경로에는 공백·괄호·역슬래시를 받지 않는다
  const re = /\*\*([^*\n]+)\*\*|`([^`\n]+)`|\[([^[\]\n]+)\]\((\/help(?:\/(?!\.)(?![^()\s\\#/?]*%(?:2[eEfF]|5[cC]))[^()\s\\#/?]+(?:#[^()\s\\]+)?)?)\)/g
  let at = 0
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > at) out.push({ kind: 'text', text: text.slice(at, m.index) })
    out.push(
      m[1] !== undefined ? { kind: 'bold', text: m[1] }
        : m[2] !== undefined ? { kind: 'code', text: m[2] }
          : { kind: 'link', text: m[3], href: m[4] },
    )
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
