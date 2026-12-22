// tests/skills/dflow-errors.test.ts
// dflow.sh 의 오류가 다음 할 일을 말하는지 검증한다(스펙 §10.1, P10·P14·P15). 종료 코드는 그대로다.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { withPath } from './_platform'

const ROOT = process.cwd()
const DFLOW = join(ROOT, '.claude/skills/dflow-work/scripts/dflow.sh')
const TOKEN = `dflow_pat_AAAAAAAAAAAA_${'x'.repeat(24)}`
const P = '11111111-1111-4111-8111-111111111111'

let tmp: string, repo: string, bin: string, curlLog: string

const writeEnv = (body: string) => writeFileSync(join(repo, '.env'), body)

function run(args: string[], env: Record<string, string> = {}) {
  return spawnSync('sh', [DFLOW, ...args], {
    encoding: 'utf8',
    cwd: repo,
    env: {
      NODE_ENV: process.env.NODE_ENV,
      PATH: withPath(bin),
      HOME: join(tmp, 'home'),
      XDG_CACHE_HOME: join(tmp, 'cache'),
      ...env,
    },
  })
}

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'dflow-err-'))
  repo = join(tmp, 'repo'); bin = join(tmp, 'bin'); curlLog = join(tmp, 'curl.log')
  for (const d of [repo, bin, join(tmp, 'home'), join(tmp, 'cache')]) mkdirSync(d, { recursive: true })
  // 가짜 curl — FAKE_CURL_EXIT 면 그 코드로 죽고(네트워크 실패), FAKE_CODE·FAKE_BODY 가 있으면 그대로 답한다.
  writeFileSync(join(bin, 'curl'), `#!/bin/sh
printf '%s\\n' "$*" >> "${curlLog}"
[ -z "\${FAKE_CURL_EXIT:-}" ] || exit "$FAKE_CURL_EXIT"
out=''; url=''
while [ $# -gt 0 ]; do
  case "$1" in
    -o) out="$2"; shift 2 ;;
    -X|-H|-w|--data) shift 2 ;;
    -*) shift ;;
    *) url="$1"; shift ;;
  esac
done
if [ -n "\${FAKE_CODE:-}" ]; then printf '%s' "\${FAKE_BODY:-}" > "$out"; printf '%s' "$FAKE_CODE"; exit 0; fi
case "$url" in
  */api/v1/agent/work/mine*) printf '%s' "\${FAKE_MINE:-}" > "$out"; printf '200' ;;
  *) printf '{}' > "$out"; printf '200' ;;
esac
`)
  chmodSync(join(bin, 'curl'), 0o755)
  writeEnv(`DFLOW_API_BASE=https://x.test\nDFLOW_PATS=${TOKEN}\nDFLOW_PROJECT_ID=${P}\n`)
})
afterEach(() => rmSync(tmp, { recursive: true, force: true }))

describe('dflow.sh — 오류 뒤 한 줄 처방', () => {
  it.each([
    [401, '{"error":"인증이 필요합니다.","code":"unauthorized"}', 3, /연결 키.*(만료|폐기)/],
    [403, '{"error":"이 작업에는 work:read 스코프가 필요합니다.","code":"insufficient_scope"}', 5, /두 권한/],
    [403, '{"error":"그 프로젝트의 멤버 이상만 실행할 수 있습니다.","code":"forbidden_role"}', 5, /멤버 권한/],
    [404, '{"error":"Not Found"}', 7, /주소.*에이전트 기능/],
  ])('HTTP %i %s → 서버 본문 뒤에 처방 한 줄', (code, body, exit, hint) => {
    const r = run(['me'], { FAKE_CODE: String(code), FAKE_BODY: body })
    expect(r.status).toBe(exit)
    expect(r.stderr).toContain(body)
    expect(r.stderr).toMatch(hint)
    expect(r.stderr.indexOf(body)).toBeLessThan(r.stderr.search(hint))   // 본문이 먼저, 처방은 그 뒤
  })

  it('처방이 없는 403(선행 미충족)은 본문만 내고 종료 코드도 그대로다', () => {
    const body = '{"error":"선행 작업이 끝나지 않았습니다.","code":"dependency_not_met"}'
    const r = run(['me'], { FAKE_CODE: '403', FAKE_BODY: body })
    expect(r.status).toBe(4)
    expect(r.stderr.trim()).toBe(body)
  })

  it('DFLOW_HINTS=0 이면 처방을 찍지 않는다', () => {
    const body = '{"error":"인증이 필요합니다.","code":"unauthorized"}'
    const r = run(['me'], { FAKE_CODE: '401', FAKE_BODY: body, DFLOW_HINTS: '0' })
    expect(r.status).toBe(3)
    expect(r.stderr.trim()).toBe(body)
  })

  it('서버에 닿지 않으면 시도한 주소를 말한다', () => {
    const r = run(['me'], { FAKE_CURL_EXIT: '7' })
    expect(r.status).toBe(6); expect(r.stderr).toContain('https://x.test')
  })

  it('참조를 풀지 못하면 서버를 부르지 않고 끝난다', () => {
    const r = run(['show', 'zzzzzzzz'])
    expect(r.status).toBe(2); expect(existsSync(curlLog) ? readFileSync(curlLog, 'utf8') : '').toBe('')
  })

  it.each([
    ['claim', ['claim', 'zzzzzzzz']],
    ['progress', ['progress', 'zzzzzzzz', '10', '요약']],
    ['heartbeat', ['heartbeat', 'zzzzzzzz']],
    ['done', ['done', 'zzzzzzzz', '요약']],
    ['release', ['release', 'zzzzzzzz']],
  ])('%s 도 참조를 풀지 못하면 서버를 부르지 않는다', (_name, args) => {
    const r = run(args)
    expect(r.status).toBe(2); expect(existsSync(curlLog) ? readFileSync(curlLog, 'utf8') : '').toBe('')
  })

  it('토큰이 없으면 그 한 줄만 찍는다', () => {
    writeEnv('DFLOW_API_BASE=https://x.test\n')
    const r = run(['list'])
    expect(r.status).toBe(2)
    expect(r.stderr.trim().split('\n')).toHaveLength(1)
    expect(r.stderr).toContain('DFLOW_PATS'); expect(r.stderr).not.toContain('DFLOW_AS')
  })

  it('.env 가 없으면 그 사실과 폴더를 말한다', () => {
    rmSync(join(repo, '.env'))
    const r = run(['doctor'])
    expect(r.status).toBe(2); expect(r.stderr).toContain('.env 가 없습니다')
    // Windows 의 Git sh 는 같은 폴더를 /tmp/… 꼴로 적는다 — 끝의 두 칸(임시 폴더 이름/repo)으로 본다
    expect(r.stderr).toContain(repo.split(sep).slice(-2).join('/'))
  })

  it('목록이 비면 표준출력은 비우고, 안내는 표준오류로만 낸다', () => {
    const empty = JSON.stringify({ claimed: [], assigned: [], available: [] })
    const on = run(['list'], { FAKE_MINE: empty, DFLOW_HINTS: '1' })
    expect(on.status).toBe(0); expect(on.stdout).toBe('')
    expect(on.stderr).toMatch(/위임/); expect(on.stderr).toMatch(/doctor/)
    expect(run(['list'], { FAKE_MINE: empty, DFLOW_HINTS: '0' }).stderr).toBe('')
    expect(run(['list'], { FAKE_MINE: empty }).stderr).toBe('')          // 터미널이 아니면 조용하다(다른 스크립트가 읽는다)
  })

  it('list --all 은 프록시가 200 으로 HTML 을 줘도 셸 산술 오류 없이 예전처럼 0 으로 끝난다', () => {
    // 건수 jq 가 빈 파일에서 아무것도 내지 않으면 $((_cnt + )) 가 되어 셸이 죽었다(4dd0de0c 의 회귀).
    const r = run(['list', '--all'], { FAKE_CODE: '200', FAKE_BODY: '<html>proxy login</html>' })
    expect(r.stderr).not.toMatch(/syntax error|arithmetic|operand expected/)
    expect(r.status).toBe(0)
  })

  it('목록이 차 있으면 안내하지 않는다', () => {
    const mine = JSON.stringify({ claimed: [], assigned: [], available: [
      { id: 'aaaaaaaa-0000-4000-8000-000000000001', project_id: P, status: 'ready', priority: 1, item: { name: '내 것' } }] })
    const r = run(['list'], { FAKE_MINE: mine, DFLOW_HINTS: '1' })
    expect(r.status).toBe(0); expect(r.stdout).toContain('내 것'); expect(r.stderr).toBe('')
  })
})
