type Reference = { url: string; label: string }
type Check = { name: string; status: string }
export type OfficeEvidence = { branch?: string; head?: string; links: Reference[]; checks: Check[] }

/** 보고자가 제출한 값. 링크는 사용자가 고른 경우에만 연다. */
export function officeEvidence(raw: unknown, links: unknown): OfficeEvidence {
  const e = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const references = new Map<string, Reference>()
  function add(value: unknown, label?: unknown) {
    if (typeof value !== 'string') return
    try {
      const url = new URL(value)
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return
      const title = typeof label === 'string' && label.trim() ? `${label.trim()} · ${url.host}` : url.host + url.pathname
      references.set(url.href, { url: url.href, label: title })
    } catch { /* 유효하지 않은 개별 링크만 제외한다. */ }
  }
  add(e.pr_url)
  add(e.repo_url)
  if (Array.isArray(links)) for (const link of links) add(link?.url, link?.label)
  const checks: Check[] = []
  if (Array.isArray(e.checks)) {
    for (const c of e.checks) {
      if (typeof c?.name === 'string' && typeof c.status === 'string') checks.push({ name: c.name, status: c.status })
    }
  }
  return {
    branch: typeof e.branch === 'string' ? e.branch : undefined,
    head: typeof e.head_sha === 'string' && /^[a-f0-9]{40}$/i.test(e.head_sha) ? e.head_sha : undefined,
    links: [...references.values()], checks,
  }
}
