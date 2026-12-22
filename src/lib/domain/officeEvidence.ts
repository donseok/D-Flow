type Reference = { url: string; label: string }
type Check = { name: string; status: string }
export type OfficeEvidence = { branch?: string; head?: string; links: Reference[]; checks: Check[] }

/**
 * 한 줄 자리에 실리는 값 — 줄바꿈·탭을 공백 하나로 접는다.
 * 이 값들은 화면뿐 아니라 API(depends_evidence[].handoff.artifacts)를 거쳐 다음 작업의 spec.md 에도 실린다.
 * 줄바꿈이 남으면 받는 쪽 문서에 새 절(제목·수용 기준)을 만들 수 있다.
 */
const oneLine = (s: string) => s.replace(/[\r\n\t]+/g, ' ').trim()

/** 실패로 적힌 검사인가 — 킷은 "실패(exit 1)"·"실패(충돌: …)" 로 적는다. 옛 보고의 failed·fail 도 실패로 본다. */
export const checkFailed = (status: string) => /^\s*(실패|fail)/i.test(status)

/** 보고자가 제출한 값. 링크는 사용자가 고른 경우에만 연다. */
export function officeEvidence(raw: unknown, links: unknown): OfficeEvidence {
  const e = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const references = new Map<string, Reference>()
  function add(value: unknown, label?: unknown) {
    if (typeof value !== 'string') return
    try {
      const url = new URL(value)
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return
      const title = typeof label === 'string' && label.trim() ? `${oneLine(label)} · ${url.host}` : url.host + url.pathname
      references.set(url.href, { url: url.href, label: title })
    } catch { /* 유효하지 않은 개별 링크만 제외한다. */ }
  }
  add(e.pr_url)
  add(e.repo_url)
  if (Array.isArray(links)) for (const link of links) add(link?.url, link?.label)
  const checks: Check[] = []
  if (Array.isArray(e.checks)) {
    for (const c of e.checks) {
      if (typeof c?.name === 'string' && typeof c.status === 'string') checks.push({ name: oneLine(c.name), status: oneLine(c.status) })
    }
  }
  return {
    branch: (typeof e.branch === 'string' && oneLine(e.branch)) || undefined,
    head: typeof e.head_sha === 'string' && /^[a-f0-9]{40}$/i.test(e.head_sha) ? e.head_sha : undefined,
    links: [...references.values()], checks,
  }
}
