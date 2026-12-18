/**
 * AI 도우미 대화를 단일 HTML 파일로 내려받는다(브라우저 전용, 서버 미전송).
 * 모든 텍스트를 이스케이프하고 CSP 로 외부 요청을 차단한다.
 */
import { parseChatText, type ChatInline } from './chat-text'

export interface ExportChange {
  label: string
  before: string
  after: string
  fixed?: boolean
}

export interface ExportChatItem {
  id: string
  kind: 'user' | 'assistant' | 'status' | 'error' | 'changes' | 'code'
  text?: string
  at?: Date
  screen?: string | null
  images?: readonly { name: string; url: string }[]
  links?: readonly { title: string }[]
  changes?: readonly ExportChange[]
  note?: string
}

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const esc = (s: string) => s.replace(/[&<>"']/g, c => ESC[c])

function stampParts(d: Date, timeZone?: string): { day: string; time: string; stamp: string } {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    ...(timeZone ? { timeZone } : {}),
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
  const parts = Object.fromEntries(fmt.formatToParts(d).map(p => [p.type, p.value]))
  const day = `${parts.year}-${parts.month}-${parts.day}`
  const hh = parts.hour === '24' ? '00' : parts.hour
  return { day, time: `${day} ${hh}:${parts.minute}`, stamp: `${parts.year}${parts.month}${parts.day}_${hh}${parts.minute}` }
}

const TAG = { text: '', bold: 'strong', code: 'code' } as const
/** 도움말 링크는 글과 경로로 — 내려받은 파일에서는 상대 경로(/help/…)가 열리지 않는다 */
const inlineHtml = (parts: ChatInline[]) =>
  parts.map(p => (p.kind === 'link' ? esc(`${p.text} (${p.href})`)
    : TAG[p.kind] ? `<${TAG[p.kind]}>${esc(p.text)}</${TAG[p.kind]}>` : esc(p.text))).join('')
const rowHtml = (tag: 'th' | 'td', row: ChatInline[][]) =>
  `<tr>${row.map(c => `<${tag}>${inlineHtml(c)}</${tag}>`).join('')}</tr>`

function answerHtml(text: string): string {
  return parseChatText(text)
    .map(b => {
      if (b.kind === 'pre') return `<pre>${esc(b.text)}</pre>`
      if (b.kind === 'table') return `<table>${rowHtml('th', b.head)}${b.rows.map(r => rowHtml('td', r)).join('')}</table>`
      if (b.kind === 'p') return `<p>${b.lines.map(inlineHtml).join('<br>')}</p>`
      return `<${b.kind}>${b.items.map(x => `<li>${inlineHtml(x)}</li>`).join('')}</${b.kind}>`
    })
    .join('\n')
}

function itemHtml(item: ExportChatItem): string {
  const text = item.text ?? ''
  switch (item.kind) {
    case 'user': {
      const head = ['질문', item.at ? stampParts(item.at).time : '', item.screen ? `화면: ${item.screen}` : ''].filter(Boolean)
      const images = (item.images ?? []).filter(i => /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(i.url))
      return `<section class="q"><h2>${esc(head.join(' · '))}</h2><p class="pre">${esc(text)}</p>${images.map(i => `<img src="${i.url}" alt="${esc(i.name)}">`).join('')}</section>`
    }
    case 'assistant':
      return `<section class="a">${answerHtml(text)}${item.links?.length ? `<p class="m">근거: ${esc(item.links.map(l => l.title).join(', '))}</p>` : ''}</section>`
    case 'changes': {
      const changes = item.changes ?? []
      const rows = changes
        .map(c => `<li>${esc(c.fixed ? `${c.label} · 되돌릴 수 없음` : `${c.label} ${c.before || '(빈값)'} → ${c.after || '(빈값)'}`)}</li>`)
        .join('')
      const cells = changes.filter(c => !c.fixed).length
      const head = [cells > 0 ? `바꾼 값 ${cells}개` : '', item.note ? esc(item.note) : ''].filter(Boolean).join(' · ')
      return `<section class="m">${head}<ul>${rows}</ul></section>`
    }
    case 'code':
      return `<details class="m"><summary>실행한 코드</summary><pre>${esc(text)}</pre></details>`
    default:
      return `<p class="${item.kind === 'error' ? 'e' : 'm'}">${esc(text)}</p>`
  }
}

const STYLE = `body{max-width:860px;margin:24px auto;padding:0 16px;font:14px/1.6 "Malgun Gothic","Apple SD Gothic Neo",sans-serif;color:#222}
.title{font-size:18px;font-weight:700;margin:0}h2{font-size:12px;margin:0 0 4px;color:#555;font-weight:600}
.q{margin:24px 0 8px;padding:10px 14px;background:#eef2fb;border-radius:6px}.q p{margin:0}.pre{white-space:pre-wrap}.q img{display:block;max-width:100%;margin-top:8px}
.m{color:#666;font-size:12px}.e{color:#b00020}table{border-collapse:collapse}th,td{border:1px solid #ccc;padding:4px 8px;text-align:left}
pre{padding:8px;background:#f5f5f5;white-space:pre-wrap;overflow-wrap:anywhere}`

export function chatFileName(now: Date, timeZone?: string): string {
  return `AI대화_${stampParts(now, timeZone).stamp}.html`
}

export function chatHtml(items: readonly ExportChatItem[], now: Date, truncated = false, timeZone?: string): string {
  const { time } = stampParts(now, timeZone)
  return `<!DOCTYPE html>
<html lang="ko"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<title>AI 도우미 대화 ${esc(time)}</title><style>${STYLE}</style></head>
<body><header class="title" role="heading" aria-level="1">AI 도우미 대화</header><p class="m">내려받은 시각 ${esc(time)}${truncated ? ' · 앞부분은 빠졌습니다' : ''}</p>
${items.map(itemHtml).join('\n')}
</body></html>
`
}

export function downloadChat(items: readonly ExportChatItem[], truncated = false): void {
  const now = new Date()
  const url = URL.createObjectURL(new Blob([chatHtml(items, now, truncated)], { type: 'text/html;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = chatFileName(now)
  a.style.display = 'none'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 0)
}
