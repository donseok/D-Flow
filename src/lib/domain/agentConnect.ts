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

// 브라우저가 시작한 요청만 받는다. 저장하는 값은 10분짜리 요청 ID와 시각뿐이다.
export const pairingKey = (project: string) => 'dflow:pair:' + project
export const PAIR_MS = 600_000
/**
 * 명령 한 줄 안의 Node 스크립트 — 실행기를 ~/.dflow/agent.mjs 로 받아 저장하고 받은 인자 그대로 이어서 실행한다.
 * 같은 문자열이 zsh·bash·Git Bash·Windows PowerShell 5.1·PowerShell 7 의 큰따옴표 안에서 그대로 돌아야 하므로
 * 셸마다 뜻이 달라지는 문자($ · 백틱 · ! · " · % · \ · 줄바꿈)를 쓰지 않는다(tests/domain/pairing-command.test.ts 가 고정한다).
 */
export const PAIR_SCRIPT =
  "const a=process.argv.slice(1),p=require('path'),fs=require('fs'),f=p.join(require('os').homedir(),'.dflow','agent.mjs');"
  + "fetch(a[0]+'/api/kit/agent.mjs',{redirect:'error'}).then(r=>r.ok?r.text():Promise.reject(Error('HTTP '+r.status)))"
  + ".then(s=>{fs.mkdirSync(p.dirname(f),{recursive:true});fs.writeFileSync(f,s);"
  + "process.exit(require('child_process').spawnSync(process.execPath,[f,...a],{stdio:'inherit'}).status??1)})"
  + ".catch(e=>{console.error(e.message);process.exit(1)})"

/** 값(서버·프로젝트·일회용 값)은 스크립트에 넣지 않고 인자로만 넘긴다. 뒤에 ` --guided` 를 붙이면 실행기에 그대로 전달된다 */
export function pairingCommand(origin: string, project: string, nonce: string): string | null {
  if (!/^https:\/\/[a-z0-9.-]+(:\d+)?$|^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(origin)
    || !/^[a-z0-9-]+$/i.test(project) || !/^[a-f0-9]{32}$/.test(nonce)) return null
  return `node -e "${PAIR_SCRIPT}" ${origin} ${project} ${nonce}`
}

/** 폴더 이름으로 쓸 수 있는 글자만 남긴다 — 제어 문자를 빼고 48자에서 자른다(주소는 믿을 수 없는 입력이다). */
export const PAIR_REPO_MAX = 48
function pairRepo(encoded: string | undefined): string | null {
  if (!encoded) return null
  try {
    const raw = atob(encoded.replace(/-/g, '+').replace(/_/g, '/'))
    const text = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(raw, c => c.charCodeAt(0)))
    return [...text.replace(/[\u0000-\u001f\u007f-\u009f]/g, '')].slice(0, PAIR_REPO_MAX).join('').trim() || null
  } catch { return null }
}

/**
 * 네 번째 조각은 실행기가 실은 저장소 폴더 이름(base64url)이다. 서버로는 보내지 않고 승인 화면에만 보여 준다 —
 * 연결 명령을 다른 저장소에 붙여 넣은 것을 허용 전에 알아챌 수 있게 한다. 옛 실행기의 주소에는 없다(repo: null).
 */
export function parsePairing(fragment: string, stored: string | null, now: number) {
  const match = /^#dflow-pair=([0-9a-f]{32})\.([0-9a-f]{12})\.([0-9a-f]{64})(?:\.([A-Za-z0-9_-]{1,256}))?$/.exec(fragment)
  if (!match || !stored) return null
  const [nonce, stamp] = stored.split('.')
  const age = now - Number(stamp)
  if (match[1] !== nonce || !(age >= 0 && age < PAIR_MS)) return null
  return { prefix: match[2], hash: match[3], nonce, repo: pairRepo(match[4]) }
}
