import { tokenUsable, type TokenRowState } from './agentToken'
import { isUuidLike } from './validate'

const tools = ['git', 'repo', 'kit', 'claude', 'codex', 'jq', 'curl', 'tar'] as const
type PcChecks = Record<typeof tools[number], boolean>
/** PC 점검이 받는 OS 값 — agent_pc_checks.os 의 check 제약과 같은 목록이다. windows 는 Windows 에 직접 설치한 PC(계약 2.7), wsl 은 그 안의 Linux */
export const PC_OS = ['macos', 'windows', 'wsl', 'linux'] as const
export type PcReport = {
  project_id: string
  installation_id: string
  os: typeof PC_OS[number]
  checks: PcChecks
}

/** 관리자 화면의 OS 표기 */
export function pcOsLabel(os: PcReport['os']): string {
  return { macos: 'macOS', windows: 'Windows', wsl: 'Windows (WSL)', linux: 'Linux' }[os]
}

function exactKeys(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k))
}

/** 임의의 로그·경로·호스트명은 받지 않는다. 소유자와 키는 서버에서 결정한다. */
export function isPcReport(body: unknown): body is PcReport {
  return exactKeys(body, ['project_id', 'installation_id', 'os', 'checks'])
    && typeof body.project_id === 'string' && isUuidLike(body.project_id)
    && typeof body.installation_id === 'string' && isUuidLike(body.installation_id)
    && typeof body.os === 'string' && (PC_OS as readonly string[]).includes(body.os)
    && exactKeys(body.checks, tools) && Object.values(body.checks).every(v => typeof v === 'boolean')
}

export type CheckRow = Omit<PcReport, 'project_id'> & {
  credential_id: string
  checked_at: string
  integration_credentials: TokenRowState & {
    owner_user_id: string | null
    name: string
    project_ids: string[] | null
    scopes: string[]
  }
}
export type ProjectPc = {
  owner: string
  name: string
  os: PcReport['os']
  checkedAt: string
  state: 'inactive' | 'stale' | 'missing' | 'ready' | 'readOnly'
  missing: string[]
  running: number
  stranded: number
}

/** 같은 계정·설치의 키 재발급은 한 줄로 합친다. 옛 키의 미반납 작업도 포함한다. */
export function projectPcs(project: string, rows: CheckRow[], claims: (string | null)[], now = new Date()): ProjectPc[] {
  const counts = new Map<string, number>()
  for (const key of claims) if (key) counts.set(key, (counts.get(key) ?? 0) + 1)
  const devices = new Map<string, ProjectPc>()
  for (const row of [...rows].sort((a, b) => Date.parse(b.checked_at) - Date.parse(a.checked_at))) {
    const c = row.integration_credentials
    if (!c.owner_user_id) continue
    const id = c.owner_user_id + '/' + row.installation_id
    const current = devices.get(id)
    const count = counts.get(row.credential_id) ?? 0
    const valid = tokenUsable(c, now).ok && (c.project_ids === null || c.project_ids.includes(project)) && c.scopes.includes('work:read')
    const writable = c.scopes.includes('work:claim') || c.scopes.includes('work:report')
    const checks = row.checks
    const missing: string[] = tools.filter(k => k !== 'claude' && k !== 'codex' && !checks[k])
    if (!checks.claude && !checks.codex) missing.push('Claude Code / Codex')
    const state = !valid ? 'inactive' : !writable ? 'readOnly'
      : now.getTime() - Date.parse(row.checked_at) > 86_400_000 ? 'stale' : missing.length ? 'missing' : 'ready'
    const pc: ProjectPc = current && (current.state !== 'inactive' || !valid) ? current : {
      owner: c.owner_user_id, name: c.project_ids?.length === 1 && c.project_ids[0] === project ? c.name : '',
      os: row.os, checkedAt: row.checked_at, state, missing, running: current?.running ?? 0, stranded: current?.stranded ?? 0,
    }
    pc.running += count
    if (!valid || !writable) pc.stranded += count
    devices.set(id, pc)
  }
  return [...devices.values()]
}

/** 마이그레이션 전에 착수한 작업은 계정만 확인할 수 있다. */
export function ownsPcClaim(order: { claimed_by_user_id: string | null; claimed_by_credential_id?: string | null }, userId: string, key: string) {
  return order.claimed_by_user_id === userId && (!order.claimed_by_credential_id || order.claimed_by_credential_id === key)
}
