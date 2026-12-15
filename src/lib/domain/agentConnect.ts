// 「내 PC 연결」 패널의 순수 조립 — 명령 문장·키 이름 제안·.env 예시·연결 확인 판정.
// 화면(src/components/agent-hub/ConnectPcPanel.tsx)은 이 함수들로 글자를 만들고, 서버 액션 결과를 읽는 일만 한다.

/** origin 끝의 / 는 뗀다 */
function bare(origin: string): string {
  return origin.replace(/\/+$/, '')
}

/** 연결 명령 한 줄 — 서버가 킷을 직접 내려 주므로 별도 배포처 없이 이 주소 하나로 끝난다 */
export function connectCommand(origin: string, projectId: string): string {
  const o = bare(origin)
  return `curl -fsSL ${o}/api/kit/connect.sh | sh -s -- --server ${o} --project ${projectId}`
}

/** base 가 taken 에 없으면 base, 있으면 "base 2", "base 3" … 가운데 없는 첫 이름. 비교는 앞뒤 공백을 뗀 글자 그대로 */
export function suggestKeyName(base: string, taken: readonly string[]): string {
  const used = new Set(taken.map(n => n.trim()))
  if (!used.has(base)) return base
  for (let n = 2; ; n++) {
    const candidate = `${base} ${n}`
    if (!used.has(candidate)) return candidate
  }
}

/** 「직접 설정하기」의 .env 예시 — 키 자리에는 자리표시만 둔다(실제 키는 이 문장에 싣지 않는다) */
export function envExample(origin: string, projectId: string): string {
  return `DFLOW_API_BASE=${bare(origin)}\nDFLOW_PROJECT_ID=${projectId}\nDFLOW_PATS=<연결 키>`
}

/** 연결 확인이 읽는 내 키 한 줄(listMyAgentTokens 의 부분집합) */
export type ConnectKeyRow = {
  name: string
  project_ids: string[] | null
  revoked_at: string | null
  expires_at: string
  last_seen_at: string | null
  workspace_id?: string
}

/**
 * 이 프로젝트에 쓸 수 있는 키 가운데 가장 최근에 접속한 것. 없으면 null.
 * 쓸 수 있는 키 = 폐기·만료되지 않고, project_ids 가 null(전부)이거나 이 프로젝트를 담으며, 워크스페이스가 같은 것.
 * 만료·접속 시각을 읽을 수 없는 행은 세지 않는다 — 확신할 수 없는 행으로 "접속했습니다"라고 말하지 않는다.
 */
export function latestSeenKey(
  rows: readonly ConnectKeyRow[], projectId: string, workspaceId: string | null, now: number,
): { name: string; lastSeenAt: string } | null {
  let best: { name: string; lastSeenAt: string; at: number } | null = null
  for (const r of rows) {
    if (r.revoked_at) continue
    if (!(Date.parse(r.expires_at) > now)) continue
    if (r.project_ids !== null && !r.project_ids.includes(projectId)) continue
    if (workspaceId && r.workspace_id && r.workspace_id !== workspaceId) continue
    if (!r.last_seen_at) continue
    const at = Date.parse(r.last_seen_at)
    if (Number.isNaN(at)) continue
    if (!best || at > best.at) best = { name: r.name, lastSeenAt: r.last_seen_at, at }
  }
  return best ? { name: best.name, lastSeenAt: best.lastSeenAt } : null
}
