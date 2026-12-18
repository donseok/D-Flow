/* ── AI 답의 도움말 근거 링크 가드(순수) — 스펙 2026-12-18 §5.5 "근거".
   이 턴에 실제로 help read 한 절(readRefs, `slug#id`)만 링크로 남기고, 읽지 않은 절을 가리키는 `[글](/help/<slug>#<id>)` 는 글만 남긴다.
   절이 없는 `/help/<slug>`·`/help` 와 다른 링크는 건드리지 않는다(dmes 의 citedSources 와 같은 방어). ── */

const HELP_SECTION_LINK_RE = /\[([^\[\]\n]+)\]\(\/help\/([^)\s#/?]+)#([^)\s]+)\)/g

function decode(s: string): string {
  try { return decodeURIComponent(s).normalize('NFC') } catch { return s.normalize('NFC') }
}

export function guardHelpCitations(text: string, readRefs: ReadonlySet<string>): string {
  const read = new Set([...readRefs].map(decode))
  return text.replace(HELP_SECTION_LINK_RE, (whole, label: string, slug: string, id: string) =>
    read.has(`${decode(slug)}#${decode(id)}`) ? whole : label,
  )
}
