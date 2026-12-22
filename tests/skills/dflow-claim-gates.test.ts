// tests/skills/dflow-claim-gates.test.ts
// dflow.sh claim 이 서버에 착수를 요청하기 전에 이 PC 에서 거르는 것들 — 가짜 curl 과 실제 git 저장소로 실행한다.
// 2026-12-23 점검(docs/2026-12-23-agent-flow-audit.md)에서 나온 것을 고정한다:
//  - 4.4-① 목록은 limit 에서 잘린다. 프로젝트 확인은 show 의 order.project_id(계약 v2.9)로 하고, 목록 조회는 상한(100)까지 받는다.
//  - 4.3-③ 선행이 승인 대기 중이면 그 커밋(pending.head_sha)이 현재 브랜치에 들어 있어야 착수한다.
//  - 선행 도달 검사는 마지막(하나뿐인) 선행도 본다 — 줄바꿈 없이 넘긴 마지막 줄을 read 반복이 버려, 선행이 하나면 검사가 돌지 않았다.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { withPath } from './_platform'

const DFLOW = join(process.cwd(), '.claude/skills/dflow-work/scripts/dflow.sh')
const TOKEN = `dflow_pat_AAAAAAAAAAAA_${'x'.repeat(24)}`
const PID = '11111111-1111-4111-8111-111111111111'
const OTHER_PID = '77777777-7777-4777-8777-777777777777'
const WORK_ID = '99999999-9999-4999-8999-999999999999'

// 가짜 curl — 부른 주소를 "<메서드> <주소>" 로 URL_LOG 에 남기고, show·mine 의 본문은 env 로 받는다.
const FAKE_CURL = `#!/bin/sh
out=''; url=''; method='GET'
while [ $# -gt 0 ]; do
  case "$1" in
    -o) out="$2"; shift 2 ;;
    -X) method="$2"; shift 2 ;;
    -H|-w|--data) shift 2 ;;
    -sS) shift ;;
    *) url="$1"; shift ;;
  esac
done
printf '%s %s\\n' "$method" "$url" >> "$URL_LOG"
case "$url" in
  *"/agent/work/mine"*) body="$FAKE_MINE" ;;
  *"/agent/work/${WORK_ID}/claim") body='{"ok":true,"status":"claimed","item":{}}' ;;
  *"/agent/work/${WORK_ID}") body="$FAKE_SHOW" ;;
  *) body='{}' ;;
esac
printf '%s' "$body" > "$out"; printf '200'
`

let tmp: string
let repo: string
let urlLog: string
const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim()
const calls = () => (existsSync(urlLog) ? readFileSync(urlLog, 'utf8').trim().split('\n').filter(Boolean) : [])
const claimed = () => calls().some((c) => c.startsWith('POST ') && c.endsWith(`/agent/work/${WORK_ID}/claim`))

type Dep = Record<string, unknown>
function run(args: string[], opts: { show?: { projectId?: string | null; deps?: Dep[] }; mine?: unknown } = {}) {
  const show = {
    ok: true,
    order: { id: WORK_ID, status: 'ready', ...(opts.show?.projectId === null ? {} : { project_id: opts.show?.projectId ?? PID }) },
    reports: [], depends_evidence: opts.show?.deps ?? [],
  }
  return spawnSync('sh', [DFLOW, ...args], {
    encoding: 'utf8', cwd: repo,
    env: {
      NODE_ENV: process.env.NODE_ENV,
      PATH: withPath(join(tmp, 'bin')), HOME: join(tmp, 'home'), XDG_CACHE_HOME: join(tmp, 'cache'),
      DFLOW_ENV_FILE: join(tmp, 'no-such-env'), DFLOW_API_BASE: 'https://x.test', DFLOW_PATS: TOKEN, DFLOW_PROJECT_ID: PID,
      URL_LOG: urlLog, FAKE_SHOW: JSON.stringify(show),
      FAKE_MINE: JSON.stringify(opts.mine ?? { claimed: [], assigned: [], available: [] }),
    },
  })
}
const mineWith = (projectId: string) => ({ claimed: [], assigned: [], available: [{ id: WORK_ID, project_id: projectId, status: 'ready', priority: 0, item: { name: 't' } }] })

/** 기본 브랜치에 없는 커밋 하나를 선행 브랜치에 만든다 — 현재 위치는 main 으로 되돌린다 */
function predecessorCommit(): string {
  git('switch', '-q', '-c', 'agent/aaaa1111-pred')
  writeFileSync(join(repo, 'pred.txt'), 'pred')
  git('add', 'pred.txt'); git('commit', '-q', '-m', 'pred')
  const sha = git('rev-parse', 'HEAD')
  git('switch', '-q', 'main')
  return sha
}

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'dflow-gates-'))
  mkdirSync(join(tmp, 'bin')); mkdirSync(join(tmp, 'home'))
  writeFileSync(join(tmp, 'bin/curl'), FAKE_CURL, { mode: 0o755 })
  urlLog = join(tmp, 'urls.log')
  repo = join(tmp, 'repo'); mkdirSync(repo)
  git('init', '-q', '-b', 'main'); git('config', 'user.email', 'test@test.local'); git('config', 'user.name', 'test')
  writeFileSync(join(repo, 'f.txt'), 'x'); git('add', 'f.txt'); git('commit', '-q', '-m', 'init')
})
afterEach(() => rmSync(tmp, { recursive: true, force: true }))

describe('claim — 주문의 프로젝트 확인', () => {
  it('show 가 project_id 를 주면 그 값으로 판정하고 목록은 부르지 않는다', () => {
    const r = run(['claim', WORK_ID])
    expect(r.status).toBe(0)
    expect(claimed()).toBe(true)
    expect(calls().some((c) => c.includes('/agent/work/mine'))).toBe(false)
  })

  it('show 의 project_id 가 바인딩 밖이면 exit 2 PROJECT_MISMATCH — 착수 요청을 보내지 않는다', () => {
    const r = run(['claim', WORK_ID], { show: { projectId: OTHER_PID } })
    expect(r.status).toBe(2)
    expect(r.stderr).toContain('PROJECT_MISMATCH')
    expect(claimed()).toBe(false)
  })

  it('옛 서버(show 에 project_id 없음)는 목록에서 찾는다 — 상한까지 받는다', () => {
    const r = run(['claim', WORK_ID], { show: { projectId: null }, mine: mineWith(PID) })
    expect(r.status).toBe(0)
    expect(calls()).toContain('GET https://x.test/api/v1/agent/work/mine?scope=all&limit=100')
    expect(claimed()).toBe(true)
  })

  it('옛 서버 + 목록에 없는 주문은 종전대로 거부한다', () => {
    const r = run(['claim', WORK_ID], { show: { projectId: null } })
    expect(r.status).toBe(2)
    expect(r.stderr).toContain('목록에서 찾지 못했습니다')
    expect(claimed()).toBe(false)
  })
})

describe('list — 건수', () => {
  it.each(['available', 'assigned'])('scope=%s 조회는 서버 상한(100)까지 받는다', (scope) => {
    expect(run(['list', '--scope', scope]).status).toBe(0)
    expect(calls()).toContain(`GET https://x.test/api/v1/agent/work/mine?scope=${scope}&limit=100`)
  })
})

describe('claim — 선행 도달 검사', () => {
  const approved = (sha: string): Dep => ({ external_ref: 'web/TSK-01-01', stage: 'xx', branch: 'agent/aaaa1111-pred', head_sha: sha, order_approved: true, reached: true })
  const pending = (sha: string, reached = true): Dep => ({
    external_ref: 'web/TSK-01-01', stage: 'im', branch: null, head_sha: null, order_approved: false, reached,
    pending: { order_id: 'aaaa1111-0000-4000-8000-000000000000', branch: 'agent/aaaa1111-pred', head_sha: sha },
  })

  it('승인된 선행이 하나뿐이어도 그 커밋이 현재 브랜치에 없으면 exit 4', () => {
    const r = run(['claim', WORK_ID], { show: { deps: [approved(predecessorCommit())] } })
    expect(r.status).toBe(4)
    expect(r.stderr).toContain('현재 브랜치에 반영되지 않았습니다')
    expect(claimed()).toBe(false)
  })

  it('승인된 선행의 커밋이 로컬에 없으면 exit 4', () => {
    const r = run(['claim', WORK_ID], { show: { deps: [approved('0123456789abcdef0123456789abcdef01234567')] } })
    expect(r.status).toBe(4)
    expect(r.stderr).toContain('로컬에 없습니다')
    expect(claimed()).toBe(false)
  })

  it('승인된 선행의 커밋이 현재 브랜치에 있으면 착수한다', () => {
    const sha = predecessorCommit()
    git('merge', '-q', '--no-ff', '-m', 'merge pred', 'agent/aaaa1111-pred')
    expect(run(['claim', WORK_ID], { show: { deps: [approved(sha)] } }).status).toBe(0)
    expect(claimed()).toBe(true)
  })

  it('승인 대기 중인 선행의 커밋이 현재 브랜치에 없으면 exit 4 — 선행 코드 없이 시작하지 않는다', () => {
    const r = run(['claim', WORK_ID], { show: { deps: [pending(predecessorCommit())] } })
    expect(r.status).toBe(4)
    expect(r.stderr).toContain('승인 대기 중')
    expect(r.stderr).toContain('agent/aaaa1111-pred')
    expect(claimed()).toBe(false)
  })

  it('승인 대기 중인 선행의 커밋이 로컬에 없으면 exit 4', () => {
    const r = run(['claim', WORK_ID], { show: { deps: [pending('0123456789abcdef0123456789abcdef01234567')] } })
    expect(r.status).toBe(4)
    expect(r.stderr).toContain('로컬에 없습니다')
    expect(claimed()).toBe(false)
  })

  it('선행 브랜치 위에서(스택) 시작하면 착수한다', () => {
    const sha = predecessorCommit()
    git('switch', '-q', '--detach', sha)
    expect(run(['claim', WORK_ID], { show: { deps: [pending(sha)] } }).status).toBe(0)
    expect(claimed()).toBe(true)
  })

  it('서버가 미충족으로 본 선행(reached=false)은 여기서 막지 않는다 — 거부는 서버의 claim 이 한다', () => {
    expect(run(['claim', WORK_ID], { show: { deps: [pending(predecessorCommit(), false)] } }).status).toBe(0)
    expect(claimed()).toBe(true)
  })

  it('pending 이 없는 선행(옛 서버·수기 완료)은 종전대로 통과한다', () => {
    const dep: Dep = { external_ref: 'web/TSK-01-01', stage: 'im', branch: null, head_sha: null, order_approved: false, reached: true }
    expect(run(['claim', WORK_ID], { show: { deps: [dep] } }).status).toBe(0)
    expect(claimed()).toBe(true)
  })
})
