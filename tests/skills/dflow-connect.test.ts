// tests/skills/dflow-connect.test.ts
// 한 줄 연결 스크립트 kit/connect.sh(스펙 §6.2)를 실제로 돌려 본다 — `cat kit/connect.sh | sh -s -- …` 꼴(표준입력이 스크립트다).
// 격리: 임시 HOME·원격 없는 임시 git 저장소·가짜 curl(킷 묶음과 /api/v1/agent/me 를 흉내 낸다). 실제 홈과 서버는 건드리지 않는다.
// 킷 묶음은 beforeAll 에서 scripts/kit-pack.mjs 로 한 번 만든다 — 연결 스크립트는 그 묶음을 받아 풀고 그 안의 dflow.sh 로 점검한다.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { spawnSync, type SpawnSyncReturns } from 'node:child_process'
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { modeOf, onWindows, withPath } from './_platform'

const ROOT = process.cwd()
const CONNECT = join(ROOT, 'kit/connect.sh')
// 가짜 연결 키. 형식만 서버 PAT_RE 를 따른다. 실제 키가 아니다. 비밀 부분이 어디에도 새지 않는지 본다.
const SECRET = 'x'.repeat(24)
const TOKEN = `dflow_pat_AAAAAAAAAAAA_${SECRET}`
const SECRET2 = 'q'.repeat(24)
const TOKEN2 = `dflow_pat_BBBBBBBBBBBB_${SECRET2}`
const P = '11111111-1111-4111-8111-111111111111'
const ARGS = ['--server', 'https://x.test', '--project', P]
const DFLOW_REL = '.claude/skills/dflow-work/scripts/dflow.sh'

const iso = (days: number) => new Date(Date.now() + days * 864e5).toISOString()
const ME = (over: Record<string, unknown> = {}) => JSON.stringify({ ok: true, contract_version: '2.5', user_email: 'me@x.test', token_name: '맥북',
  scopes: ['work:read', 'work:claim'], token_expires_at: iso(+60), projects: [{ id: P, name: 'MES 재구축', role: 'member' }], ...over })

let dist: string // kit-pack 산출물(dflow-kit.tgz)
let tmp: string, repo: string, home: string, bin: string, curlLog: string, outside: string

/** 부모 환경을 그대로 펼친 뒤(NODE_ENV 등 유지) DFLOW_*·GIT_* 만 걷어 낸다 — 개발자 셸의 값이 시험에 섞이지 않게 */
function baseEnv(): NodeJS.ProcessEnv {
  const e: NodeJS.ProcessEnv = { ...process.env }
  for (const k of Object.keys(e)) if (k.startsWith('DFLOW_') || k.startsWith('GIT_')) delete e[k]
  return e
}

function git(...args: string[]): string {
  const r = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', env: { ...baseEnv(), HOME: home } })
  expect(r.status, r.stderr).toBe(0)
  return r.stdout
}

type RunOpts = { args?: string[]; env?: Record<string, string | undefined>; cwd?: string; path?: string }
function run(opts: RunOpts = {}): SpawnSyncReturns<string> {
  const env: NodeJS.ProcessEnv = {
    ...baseEnv(),
    PATH: opts.path ?? withPath(bin),
    HOME: home,
    XDG_CACHE_HOME: join(tmp, 'cache'),
    DFLOW_TOKEN: TOKEN,
    FAKE_BODY: ME(),
    // spawnSync 의 자식은 개발자 터미널을 물려받을 수 있다 — 프롬프트가 진짜 터미널에서 기다리지 않게 늘 막아 둔다.
    DFLOW_CONNECT_TTY: join(tmp, 'no-such-dir', 'tty'),
  }
  for (const [k, v] of Object.entries(opts.env ?? {})) {
    if (v === undefined) delete env[k]
    else env[k] = v
  }
  return spawnSync('sh', ['-s', '--', ...(opts.args ?? ARGS)], {
    cwd: opts.cwd ?? repo, input: readFileSync(CONNECT), encoding: 'utf8', env, timeout: 60_000,
  })
}

/** 폴더 아래 모든 파일·폴더 이름 */
function namesUnder(dir: string): string[] {
  const out: string[] = []
  const walk = (d: string) => {
    for (const ent of readdirSync(d, { withFileTypes: true })) {
      out.push(ent.name)
      if (ent.isDirectory() && !ent.isSymbolicLink()) walk(join(d, ent.name))
    }
  }
  if (existsSync(dir)) walk(dir)
  return out
}

/** 연결 키의 비밀 부분이 출력·킷 내려받기 로그·파일 이름 어디에도 없다 */
function expectNoLeak(r: SpawnSyncReturns<string>, secret = SECRET) {
  expect(r.stdout + r.stderr).not.toContain(secret)
  const log = existsSync(curlLog) ? readFileSync(curlLog, 'utf8') : ''
  const kitCalls = log.split('\n').filter((l) => l.includes('/api/kit/'))
  expect(kitCalls.length).toBeGreaterThan(0)
  for (const l of kitCalls) expect(l).not.toContain(secret)
  for (const n of namesUnder(tmp)) expect(n).not.toContain(secret)
}

const readEnv = (dir = repo) => readFileSync(join(dir, '.env'), 'utf8')
const settingsPath = () => join(home, '.claude/settings.json')
const readSettings = () => JSON.parse(readFileSync(settingsPath(), 'utf8'))

function makeRepo(dir: string) {
  mkdirSync(dir, { recursive: true })
  const env = { ...baseEnv(), HOME: home }
  expect(spawnSync('git', ['init', '-q', dir], { env }).status).toBe(0)
  expect(spawnSync('git', ['-C', dir, 'config', 'user.name', 'tester'], { env }).status).toBe(0)
  expect(spawnSync('git', ['-C', dir, 'config', 'user.email', 'tester@example.invalid'], { env }).status).toBe(0)
  expect(spawnSync('git', ['-C', dir, 'config', 'commit.gpgsign', 'false'], { env }).status).toBe(0)
}

/** 첫 테스트의 단언 — 빈 저장소에서 한 번에 연결까지 갔다 */
function expectConnected(r: SpawnSyncReturns<string>, dir: string) {
  expect(r.status, r.stdout + r.stderr).toBe(0)
  expect(r.stdout.trim().split('\n').some((l) => l.startsWith('연결 준비 완료'))).toBe(true)
  expect(r.stdout).toMatch(/^ {2}✓ /m)
  expectNoLeak(r)
  const env = readEnv(dir)
  expect(env).toContain('APP_NAME=My Portal App')
  expect(env).toMatch(/^DFLOW_API_BASE=https:\/\/x\.test$/m)
  expect(env).toMatch(new RegExp(`^DFLOW_PROJECT_ID=${P}$`, 'm'))
  expect(env).toMatch(new RegExp(`^DFLOW_PATS=${TOKEN}$`, 'm'))
  expect(modeOf(join(dir, '.env'), 0o600, statSync)).toBe(0o600)
  expect(readFileSync(join(dir, '.gitignore'), 'utf8')).toMatch(/^\.env$/m)
  expect(existsSync(join(dir, DFLOW_REL))).toBe(true)
  const s = readSettings()
  expect(s.theme).toBe('x')
  expect(s.hooks.PostToolUse).toHaveLength(2)
  expect(s.hooks.PostToolUse[0].hooks[0].command).toBe('echo other')
  expect(s.hooks.PostToolUse[1]).toEqual({ matcher: '*', hooks: [{ type: 'command', timeout: 5,
    command: 'if [ -x "${HOME-}/.dflow/hooks/heartbeat.sh" ]; then /bin/sh "${HOME-}/.dflow/hooks/heartbeat.sh"; else cat >/dev/null 2>&1 || :; fi' }] })
  expect(existsSync(join(home, '.claude/settings.json.dflow-bak'))).toBe(true)
  expect(JSON.parse(readFileSync(join(home, '.claude/settings.json.dflow-bak'), 'utf8')).hooks.PostToolUse).toHaveLength(1)
  expect(existsSync(join(home, '.dflow/hooks/heartbeat.sh'))).toBe(true)
  if (!onWindows) expect(statSync(join(home, '.dflow/hooks/heartbeat.sh')).mode & 0o111).not.toBe(0) // NTFS 에는 실행 권한 비트가 없다
}

const seedFirstRun = (dir: string) => {
  writeFileSync(join(dir, '.env'), 'APP_NAME=My Portal App\n')
  writeFileSync(settingsPath(), JSON.stringify({ theme: 'x', hooks: { PostToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo other' }] }] } }))
}

/** which 로 찾은 명령을 심링크한 PATH 폴더 — stty 처럼 일부러 뺀 명령은 "없는 PC" 를 흉내 낸다 */
function binWith(dir: string, names: string[]): string {
  mkdirSync(dir, { recursive: true })
  for (const n of names) {
    const r = spawnSync('sh', ['-c', `command -v ${n}`], { encoding: 'utf8' })
    const p = r.stdout.trim()
    if (r.status === 0 && p.startsWith('/')) symlinkSync(p, join(dir, n))
  }
  return dir
}
const TOOLS = ['sh', 'git', 'jq', 'tar', 'gzip', 'mktemp', 'cp', 'rm', 'mv', 'mkdir', 'cat', 'chmod', 'grep', 'find', 'dirname', 'basename',
  'date', 'tr', 'sed', 'head', 'tail', 'cut', 'sort', 'uname', 'cmp', 'touch', 'ls', 'wc', 'env', 'hostname', 'cksum', 'od', 'awk', 'pwd', 'id', 'xargs', 'uniq']

/** 가짜 stty — 호출을 적고, -g 에는 저장 상태 문자열을 낸다. FAKE_STTY_FAIL 이면 실패한다. FAKE_STTY_ECHO_FAIL 이면 -echo 만 실패한다 */
function fakeStty(): { dir: string; log: string } {
  const dir = join(tmp, 'sttybin')
  const log = join(tmp, 'stty.log')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'stty'), `#!/bin/sh
printf '%s\\n' "$*" >> "${log}"
[ -z "\${FAKE_STTY_FAIL:-}" ] || exit 1
[ -z "\${FAKE_STTY_ECHO_FAIL:-}" ] || [ "\${1:-}" != -echo ] || exit 1
case "\${1:-}" in -g) printf 'saved:state\\n' ;; esac
exit 0
`)
  chmodSync(join(dir, 'stty'), 0o755)
  return { dir, log }
}

beforeAll(() => {
  dist = mkdtempSync(join(tmpdir(), 'dflow-connect-dist-'))
  const r = spawnSync(process.execPath, [join(ROOT, 'scripts/kit-pack.mjs')], { cwd: ROOT, encoding: 'utf8', env: { ...baseEnv(), DFLOW_KIT_DIST: dist, DFLOW_KIT_SOURCE: 'test1234' } })
  expect(r.status, r.stderr).toBe(0)
  expect(existsSync(join(dist, 'dflow-kit.tgz'))).toBe(true)
}, 60_000)
afterAll(() => rmSync(dist, { recursive: true, force: true }))

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'dflow-connect-'))
  repo = join(tmp, 'repo'); home = join(tmp, 'home'); bin = join(tmp, 'bin'); curlLog = join(tmp, 'curl.log'); outside = join(tmp, 'outside')
  for (const d of [home, bin, outside, join(tmp, 'cache'), join(home, '.claude')]) mkdirSync(d, { recursive: true })
  makeRepo(repo)
  // 가짜 curl — 인자를 적고(-o 파일·-w 형식·-H·-X·--data 를 받는다), 주소로 답을 고른다.
  //   …/api/kit/dflow-kit.tgz → 묶음(FAKE_KIT_HTML 이면 로그인 화면 HTML, FAKE_KIT_FAIL 이면 실패)
  //   …/api/v1/agent/me      → FAKE_BODY(200)
  //   …/api/v1/agent/work/mine → 빈 목록(200) — 실행기가 연결 끝에 내 작업을 직접 조회한다
  writeFileSync(join(bin, 'curl'), `#!/bin/sh
printf '%s\\n' "$*" >> "${curlLog}"
out=''; wfmt=''; url=''
while [ $# -gt 0 ]; do
  case "$1" in
    -o) out="$2"; shift 2 ;;
    -w) wfmt="$2"; shift 2 ;;
    -H|-X|--data|--connect-timeout|--max-time) shift 2 ;;
    -*) shift ;;
    *) url="$1"; shift ;;
  esac
done
emit() { if [ -n "$out" ]; then cat > "$out"; else cat; fi; }
case "$url" in
  */api/kit/dflow-kit.tgz)
    [ -z "\${FAKE_KIT_FAIL:-}" ] || { echo "curl: (22) The requested URL returned error: 404" >&2; exit 22; }
    [ -z "\${FAKE_KIT_TIMEOUT:-}" ] || { echo "curl: (28) Operation timed out after 300000 milliseconds" >&2; exit 28; }
    if [ -n "\${FAKE_KIT_HTML:-}" ]; then printf '<!doctype html><html><title>로그인</title></html>' | emit
    else emit < "${join(dist, 'dflow-kit.tgz')}"; fi ;;
  */api/v1/agent/me)
    body=\${FAKE_BODY:-}; [ -n "$body" ] || body='{}'
    printf '%s' "$body" | emit ;;
  */api/v1/agent/work/mine*)
    printf '%s' '{"ok":true,"claimed":[],"assigned":[],"available":[]}' | emit ;;
  *) echo "curl: (6) Could not resolve host" >&2; exit 6 ;;
esac
[ -z "$wfmt" ] || printf '200'
exit 0
`)
  chmodSync(join(bin, 'curl'), 0o755)
})
afterEach(() => rmSync(tmp, { recursive: true, force: true }))

describe('connect.sh — 한 줄 연결', () => {
  it('빈 저장소에서 한 번에 연결까지 간다', () => {
    seedFirstRun(repo)
    const r = run()
    expectConnected(r, repo)
    // 점검은 서버 키로 했다(가짜 /me 를 불렀다)
    expect(readFileSync(curlLog, 'utf8')).toContain('https://x.test/api/v1/agent/me')
    expect(r.stdout).toContain('다음:')
  }, 60_000)

  it('다시 실행해도 훅이 늘지 않고 .env 가 같다', () => {
    // settings.json 이 없으면 새로 만든다(백업할 것이 없다)
    rmSync(settingsPath(), { force: true })
    const a = run()
    expect(a.status, a.stdout + a.stderr).toBe(0)
    const env1 = readFileSync(join(repo, '.env'))
    expect(readSettings().hooks.PostToolUse).toHaveLength(1)
    const b = run()
    expect(b.status, b.stdout + b.stderr).toBe(0)
    expect(readFileSync(join(repo, '.env')).equals(env1)).toBe(true)
    expect(readSettings().hooks.PostToolUse).toHaveLength(1)
    expect(existsSync(join(home, '.claude/settings.json.dflow-bak'))).toBe(false)
    expect(b.stdout).toContain('이미 등록')
  }, 60_000)

  it('스킬이 이미 커밋된 저장소에서는 공유 파일을 건드리지 않는다', () => {
    expect(run().status).toBe(0)
    git('add', '-A', '.claude', '.gitattributes', '.gitignore'); git('commit', '-qm', 'kit')
    rmSync(join(repo, '.env'))
    rmSync(join(home, '.dflow'), { recursive: true, force: true })
    const r = run()
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(git('status', '--porcelain').trim()).toBe('') // .env 는 ignore, 추적 파일 변경 0
    expect(r.stdout).toContain('스킬은 저장소에 있는 것을 씁니다')
    expect(r.stderr).not.toContain('--update-skills') // 같은 판이면 판 차이 경고가 없다
    expect(readEnv()).toMatch(new RegExp(`^DFLOW_PATS=${TOKEN}$`, 'm'))
    // 훅 파일은 사용자 PC 의 것이라 스킬을 건너뛰어도 킷의 것으로 둔다
    expect(existsSync(join(home, '.dflow/hooks/heartbeat.sh'))).toBe(true)
  }, 60_000)

  it('--update-skills 는 커밋된 스킬도 다시 설치한다', () => {
    expect(run().status).toBe(0)
    git('add', '-A', '.claude', '.gitattributes', '.gitignore'); git('commit', '-qm', 'kit')
    appendFileSync(join(repo, DFLOW_REL), '# 저장소에서 고친 줄\n')
    git('commit', '-qam', 'local edit')
    const r = run({ args: [...ARGS, '--update-skills'] })
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(readFileSync(join(repo, DFLOW_REL), 'utf8')).not.toContain('# 저장소에서 고친 줄')
    expect(git('status', '--porcelain')).toContain(DFLOW_REL)
    expect(r.stdout).not.toContain('스킬은 저장소에 있는 것을 씁니다')
  }, 60_000)

  it('저장소의 스킬이 서버 킷과 다른 판이면 점검은 킷의 dflow.sh 로 하고 갱신을 권한다', () => {
    expect(run().status).toBe(0)
    git('add', '-A', '.claude', '.gitattributes', '.gitignore'); git('commit', '-qm', 'kit')
    // --strict 를 모르는 옛 판처럼 늘 「연결 준비 완료」를 찍고 0 으로 끝나는 dflow.sh 를 커밋해 둔다
    writeFileSync(join(repo, DFLOW_REL), '#!/bin/sh\necho STUB-DOCTOR\necho 연결 준비 완료\nexit 0\n')
    git('commit', '-qam', 'old skills')
    const r = run({ env: { FAKE_BODY: ME({ scopes: ['work:read'] }) } })
    expect(r.status, r.stdout + r.stderr).toBe(1) // 저장소 판이었다면 0 으로 거짓 통과했다
    expect(r.stdout).not.toContain('STUB-DOCTOR')
    expect(r.stdout).toMatch(/착수/)
    expect(r.stderr).toMatch(/다른 판/)
    expect(r.stderr).toContain('--update-skills')
    expect(readFileSync(join(repo, DFLOW_REL), 'utf8')).toContain('STUB-DOCTOR') // 공유 파일은 그대로
  }, 60_000)

  it('.env 가 git 에 올라가 있으면 토큰을 쓰지 않고 멈춘다', () => {
    writeFileSync(join(repo, '.env'), 'A=1\n'); git('add', '-f', '.env'); git('commit', '-qm', 'env')
    const r = run()
    expect(r.status).toBe(2)
    expect(r.stderr).toContain('git rm --cached .env')
    expect(readFileSync(join(repo, '.env'), 'utf8')).toBe('A=1\n')
    expect(existsSync(join(repo, '.claude'))).toBe(false) // 킷도 설치하지 않았다
    expect(existsSync(join(home, '.dflow'))).toBe(false)
    expect(r.stdout + r.stderr).not.toContain(SECRET)
  }, 60_000)

  it('받은 것이 킷이 아니면(로그인 화면) 아무것도 설치하지 않는다', () => {
    writeFileSync(settingsPath(), '{"theme":"x"}')
    const r = run({ env: { FAKE_KIT_HTML: '1' } })
    expect(r.status).toBe(6)
    expect(r.stderr).toMatch(/서버 주소/)
    expect(existsSync(join(repo, '.claude'))).toBe(false)
    expect(existsSync(join(repo, '.env'))).toBe(false)
    expect(existsSync(join(repo, '.gitignore'))).toBe(false)
    expect(existsSync(join(home, '.dflow'))).toBe(false)
    expect(readFileSync(settingsPath(), 'utf8')).toBe('{"theme":"x"}')
    expect(readdirSync(join(home, '.claude'))).toEqual(['settings.json'])
  }, 60_000)

  it('킷을 받지 못하면(404) 6 으로 끝나고 서버 주소를 보라고 한다', () => {
    const r = run({ env: { FAKE_KIT_FAIL: '1' } })
    expect(r.status).toBe(6)
    expect(r.stderr).toMatch(/서버 주소/)
    expect(existsSync(join(repo, '.claude'))).toBe(false)
  }, 60_000)

  it.each([
    ['저장소 밖', () => ({ cwd: outside }), /프로젝트 저장소 폴더/],
    ['--project 없음', () => ({ args: ['--server', 'https://x.test'] }), /내 PC 연결/],
    ['UUID 가 아닌 --project', () => ({ args: ['--server', 'https://x.test', '--project', 'abc'] }), /내 PC 연결/],
    ['http 가 아닌 --server', () => ({ args: ['--server', 'x.test', '--project', P] }), /내 PC 연결/],
    ['알 수 없는 인자', () => ({ args: [...ARGS, '--hooks'] }), /내 PC 연결/],
    ['형식이 틀린 토큰', () => ({ env: { DFLOW_TOKEN: 'Bearer abc' } }), /dflow_pat_/],
    ['토큰을 받을 길이 없음', () => ({ env: { DFLOW_TOKEN: '' } }), /DFLOW_TOKEN/], // 터미널을 막아 두었다
  ] as [string, () => RunOpts, RegExp][])('%s → 2 로 끝나고 할 일을 말한다', (_n, over, hint) => {
    const r = run(over())
    expect(r.status, r.stdout + r.stderr).toBe(2)
    expect(r.stderr).toMatch(hint)
    expect(existsSync(join(repo, '.env')) ? readEnv() : '').not.toContain('DFLOW_PATS')
    // 사용법·환경 검사는 어떤 파일보다 먼저다 — 저장소·홈에 아무것도 생기지 않는다
    expect(existsSync(join(repo, '.claude'))).toBe(false)
    expect(existsSync(join(home, '.dflow'))).toBe(false)
    expect(r.stdout + r.stderr).not.toContain('Bearer abc')
    expect(r.stdout + r.stderr).not.toContain(SECRET)
  }, 60_000)

  it('점검에 문제가 있으면 1 로 끝나고 doctor 의 말을 그대로 보여 준다', () => {
    const r = run({ env: { FAKE_BODY: ME({ scopes: ['work:read'] }) } })
    expect(r.status).toBe(1)
    expect(r.stdout).toMatch(/착수/)
    expect(r.stdout).toMatch(/^ {2}✗ /m)
    expect(r.stdout).not.toContain('연결 준비 완료')
    // 설치·.env 는 이미 마쳤다
    expect(readEnv()).toMatch(new RegExp(`^DFLOW_PATS=${TOKEN}$`, 'm'))
  }, 60_000)

  it('--no-hooks 는 홈의 설정을 건드리지 않는다', () => {
    rmSync(settingsPath(), { force: true })
    const r = run({ args: [...ARGS, '--no-hooks'] })
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(existsSync(settingsPath())).toBe(false)
    expect(existsSync(join(home, '.dflow/hooks'))).toBe(false)
    expect(r.stdout).toMatch(/^ {2}⚠ .*실시간 상태/m) // doctor 의 훅 경고(문제가 아니라 0)
    expect(readEnv()).toMatch(new RegExp(`^DFLOW_PATS=${TOKEN}$`, 'm'))
  }, 60_000)

  it('읽을 수 없는 settings.json 은 손대지 않고 경고만 한다', () => {
    writeFileSync(settingsPath(), '{ not json')
    const r = run()
    expect(r.status, r.stdout + r.stderr).not.toBe(2)
    expect(readFileSync(settingsPath(), 'utf8')).toBe('{ not json')
    expect(existsSync(join(home, '.claude/settings.json.dflow-bak'))).toBe(false)
    expect(r.stderr).toMatch(/손으로 등록/)
    expect(r.stderr).toContain('.dflow/hooks/heartbeat.sh')
    expect(readEnv()).toMatch(new RegExp(`^DFLOW_PATS=${TOKEN}$`, 'm')) // 나머지는 계속했다
    expect(r.status).toBe(0) // doctor 는 settings.json 에서 heartbeat.sh 를 찾지 못해 경고만 한다
  }, 60_000)

  it('.env 의 다른 줄은 그대로 두고 DFLOW_ 세 키만 한 줄씩 둔다', () => {
    writeFileSync(join(repo, '.env'),
      '# 앱 설정\nAPP=1\n\nexport DFLOW_API_BASE=https://old.test\nDFLOW_PATS=dflow_pat_OOOOOOOOOOOO_oldoldoldoldoldoldoldold\nDFLOW_AS=OOOOOOOOOOOO\nDFLOW_API_BASE=https://dup.test\nSPACED = keep  me \nLAST=z')
    const r = run()
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(readEnv()).toBe(
      `# 앱 설정\nAPP=1\n\nexport DFLOW_API_BASE=https://x.test\nDFLOW_PATS=${TOKEN}\nDFLOW_AS=\nSPACED = keep  me \nLAST=z\n` +
      `# D-Flow 에이전트 연결(connect.sh) — 이 파일은 git 에 올리지 않는다\nDFLOW_PROJECT_ID=${P}\n`)
    expect(modeOf(join(repo, '.env'), 0o600, statSync)).toBe(0o600)
  }, 60_000)

  it('CRLF·BOM 으로 저장된 .env 도 줄 모양을 지킨다', () => {
    writeFileSync(join(repo, '.env'), `﻿DFLOW_API_BASE=https://old.test\r\nAPP=1\r\n`)
    const r = run()
    expect(r.status, r.stdout + r.stderr).toBe(0)
    const env = readEnv()
    expect(env.startsWith('﻿DFLOW_API_BASE=https://x.test\r\nAPP=1\r\n')).toBe(true)
    expect(env).toMatch(new RegExp(`^DFLOW_PATS=${TOKEN}$`, 'm'))
  }, 60_000)

  it('같은 키면 DFLOW_AS 를 그대로 둔다(따옴표·끝 주석이 붙은 기존 값도 같은 키로 읽는다)', () => {
    writeFileSync(join(repo, '.env'), `DFLOW_PATS="${TOKEN}"   # 맥북\nDFLOW_AS=AAAAAAAAAAAA\n`)
    const r = run()
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(readEnv()).toMatch(/^DFLOW_AS=AAAAAAAAAAAA$/m)
    expect(readEnv()).toMatch(new RegExp(`^DFLOW_PATS=${TOKEN}$`, 'm'))
  }, 60_000)
})

// 리뷰 fix 1 — 모드·쓰기 실패·키가 든 임시 파일의 자리·줄바꿈 주입
const isRoot = typeof process.getuid === 'function' && process.getuid() === 0 // root 는 권한을 무시해 쓰기 실패를 만들 수 없다
// Windows 도 같다 — NTFS 에는 chmod 로 끌 쓰기 권한이 없어 "쓸 수 없는 폴더"를 만들 수 없다
const cannotDeny = isRoot || onWindows
/** 키가 든 .env 임시 파일(옛 이름·새 이름) — 저장소 작업 폴더와 git 디렉터리 어디에도 남지 않아야 한다 */
const envTemps = (dir: string) => namesUnder(dir).filter((n) => /dflow-env\.tmp|\.env\.dflow-tmp/.test(n))

describe('connect.sh — 파일을 안전하게 쓴다', () => {
  it.each([
    ['600 이던 settings.json 은 600 그대로', 0o600],
    ['644 이던 settings.json 은 644 그대로', 0o644],
  ])('%s', (_n, mode) => {
    writeFileSync(settingsPath(), JSON.stringify({ env: { SECRET_X: '1' } }))
    chmodSync(settingsPath(), mode)
    const r = run()
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(readSettings().hooks.PostToolUse).toHaveLength(1)
    expect(readSettings().env).toEqual({ SECRET_X: '1' })
    expect(modeOf(settingsPath(), mode, statSync)).toBe(mode)
    expect(modeOf(join(home, '.claude/settings.json.dflow-bak'), mode, statSync)).toBe(mode)
  }, 60_000)

  it('없던 settings.json 은 600 으로 만든다', () => {
    rmSync(settingsPath(), { force: true })
    const r = run()
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(modeOf(settingsPath(), 0o600, statSync)).toBe(0o600)
  }, 60_000)

  it.skipIf(cannotDeny)('settings.json 을 고쳐 쓸 수 없으면 원본을 바이트 그대로 두고 손 등록을 안내한다', () => {
    const body = JSON.stringify({ theme: 'x' })
    writeFileSync(settingsPath(), body)
    writeFileSync(join(home, '.claude/settings.json.dflow-bak'), body) // 백업은 이미 있다 → 다시 쓰는 길까지 간다
    chmodSync(join(home, '.claude'), 0o555) // 임시 파일을 만들 수 없다
    try {
      const r = run()
      expect(r.status, r.stdout + r.stderr).toBe(0) // 훅만 빠지고 연결은 계속한다(doctor 는 경고)
      expect(r.stderr).toMatch(/손으로 등록/)
      expect(readFileSync(settingsPath(), 'utf8')).toBe(body)
      expect(readdirSync(join(home, '.claude')).sort()).toEqual(['settings.json', 'settings.json.dflow-bak'])
    } finally {
      chmodSync(join(home, '.claude'), 0o755)
    }
  }, 60_000)

  it.skipIf(cannotDeny)('.env 임시 파일을 쓸 수 없으면 원래 .env 를 바이트 그대로 두고 6 으로 끝난다', () => {
    const before = `APP=1\nDFLOW_PATS=${TOKEN2}\nDFLOW_AS=ZZZZZZZZZZZZ\nLAST=z`
    writeFileSync(join(repo, '.env'), before)
    // 키가 든 임시 파일은 git 디렉터리에 둔다 — 그곳을 쓰기 불가로 하면 쓰기가 실패한다(작업 폴더에 두었다면 이 시험은 성공해 버린다)
    chmodSync(join(repo, '.git'), 0o555)
    try {
      const r = run()
      expect(r.status, r.stdout + r.stderr).toBe(6)
      expect(r.stderr).toMatch(/\.env 를 쓰지 못했습니다/)
      expect(readFileSync(join(repo, '.env'), 'utf8')).toBe(before)
      expect(envTemps(repo)).toEqual([])
      expectNoLeak(r)
    } finally {
      chmodSync(join(repo, '.git'), 0o755)
    }
  }, 60_000)

  it.each(['sh', 'dash'])('%s: .env 를 그리다가 쓰기가 실패하면 render_env 가 실패를 돌려준다(반쪽 파일로 덮지 않는다)', (shell) => {
    const w = spawnSync('sh', ['-c', `command -v ${shell}`], { encoding: 'utf8' })
    if (w.status !== 0) return // 그 셸이 없는 PC
    // 맨 끝의 main 호출만 빼고 함수를 읽어 들인 뒤, 닫힌 표준출력(쓰기마다 EBADF)으로 render_env 를 돌린다.
    const src = readFileSync(CONNECT, 'utf8').replace(/\nmain "\$@" <\/dev\/null\n?$/, '\n')
    expect(src).not.toMatch(/^main "\$@"/m)
    writeFileSync(join(repo, '.env'), 'APP=1\nB=2\n')
    const harness = `${src}
C_TAB=$(printf '\\t'); C_CR=$(printf '\\r'); C_BOM=$(printf '\\357\\273\\277')
C_TOP=$1; C_SERVER=https://x.test; C_PROJECT=${P}; C_TOKEN=''; C_TOKEN_CHANGED=1
if render_env >&- 2>/dev/null; then echo RC=0; else echo RC=1; fi
if render_env >/dev/null; then echo OK=0; else echo OK=1; fi
`
    // 파일로 넘긴다 — 스크립트 전체를 -c 인자로 넘기면 Windows 의 명령줄 길이·인용 규칙에 걸린다
    writeFileSync(join(tmp, 'harness.sh'), harness)
    const r = spawnSync(shell, [join(tmp, 'harness.sh'), repo], { encoding: 'utf8', env: { ...baseEnv(), HOME: home } })
    expect(r.stdout, r.stderr).toContain('RC=1')
    expect(r.stdout).toContain('OK=0') // 정상 쓰기는 0
  }, 60_000)

  it('성공·점검 실패 뒤에도 키가 든 임시 파일이 작업 폴더·git 디렉터리 어디에도 없다', () => {
    const a = run()
    expect(a.status, a.stdout + a.stderr).toBe(0)
    expect(envTemps(repo)).toEqual([])
    const b = run({ env: { DFLOW_TOKEN: TOKEN2, FAKE_BODY: ME({ scopes: ['work:read'] }) } })
    expect(b.status, b.stdout + b.stderr).toBe(1)
    expect(envTemps(repo)).toEqual([])
    expect(git('status', '--porcelain', '--ignored')).not.toMatch(/dflow-env|dflow-tmp/)
  }, 60_000)

  it.each([
    ['--server 에 줄바꿈', ['--server', 'https://x.test\nDFLOW_AS=ZZZ', '--project', P]],
    ['--server 에 CR', ['--server', 'https://x.test\rDFLOW_AS=ZZZ', '--project', P]],
    ['--project 에 줄바꿈', ['--server', 'https://x.test', '--project', `${P}\nDFLOW_AS=ZZZ`]],
  ])('%s → 2 로 끝나고 아무것도 쓰지 않는다', (_n, args) => {
    const r = run({ args })
    expect(r.status, r.stdout + r.stderr).toBe(2)
    expect(r.stderr).toMatch(/내 PC 연결/)
    expect(existsSync(join(repo, '.env'))).toBe(false)
    expect(existsSync(join(repo, '.claude'))).toBe(false)
    expect(existsSync(join(home, '.dflow'))).toBe(false)
  }, 60_000)
})

describe('connect.sh — 키 받기', () => {
  it('터미널에서 빈 입력이면 .env 의 기존 키를 그대로 쓰고, 숨김 입력을 켰다가 되돌린다', () => {
    const stty = fakeStty()
    writeFileSync(join(repo, '.env'), `DFLOW_PATS=${TOKEN}\nDFLOW_AS=AAAAAAAAAAAA\n`)
    const r = run({ env: { DFLOW_TOKEN: undefined, DFLOW_CONNECT_TTY: '/dev/null' }, path: withPath(stty.dir, withPath(bin)) })
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(readEnv()).toMatch(new RegExp(`^DFLOW_PATS=${TOKEN}$`, 'm'))
    expect(readEnv()).toMatch(/^DFLOW_AS=AAAAAAAAAAAA$/m) // 키가 바뀌지 않았다
    const calls = readFileSync(stty.log, 'utf8').trim().split('\n')
    expect(calls).toContain('-g')
    expect(calls).toContain('-echo')
    expect(calls.at(-1)).toBe('saved:state') // 마지막에 저장한 상태로 되돌렸다
    expectNoLeak(r)
  }, 60_000)

  it('터미널에서 형식이 맞는 키를 세 번 못 받으면 2 로 끝나고 아무것도 설치하지 않는다', () => {
    const stty = fakeStty()
    const r = run({ env: { DFLOW_TOKEN: undefined, DFLOW_CONNECT_TTY: '/dev/null' }, path: withPath(stty.dir, withPath(bin)) })
    expect(r.status, r.stdout + r.stderr).toBe(2)
    expect(r.stderr).toMatch(/dflow_pat_/)
    expect(existsSync(join(repo, '.claude'))).toBe(false)
    expect(readFileSync(stty.log, 'utf8').trim().split('\n').at(-1)).toBe('saved:state')
  }, 60_000)

  it.each([
    ['stty 가 실패', { FAKE_STTY_FAIL: '1' }],
  ])('숨김 입력을 할 수 없으면(%s) 보이게 받지 않고 DFLOW_TOKEN 을 안내한다', (_n, extra) => {
    const stty = fakeStty()
    const r = run({ env: { DFLOW_TOKEN: undefined, DFLOW_CONNECT_TTY: '/dev/null', ...extra }, path: withPath(stty.dir, withPath(bin)) })
    expect(r.status).toBe(2)
    expect(r.stderr).toContain('DFLOW_TOKEN')
    expect(existsSync(join(repo, '.claude'))).toBe(false)
  }, 60_000)

  // Windows 의 Git 은 stty 를 sh 와 같은 폴더(usr\\bin)에 두고 심볼릭 링크 폴더도 쓸 수 없어, stty 만 뺀 PATH 를 만들 수 없다
  it.skipIf(onWindows)('stty 가 없는 PC 에서 DFLOW_TOKEN 이 없으면 보이게 받지 않고 DFLOW_TOKEN 을 안내한다', () => {
    const min = binWith(join(tmp, 'minbin'), TOOLS)
    const path = `${bin}:${min}`
    expect(spawnSync('sh', ['-c', 'command -v stty'], { env: { ...baseEnv(), PATH: path } }).status).not.toBe(0)
    const r = run({ env: { DFLOW_TOKEN: undefined, DFLOW_CONNECT_TTY: '/dev/null' }, path })
    expect(r.status, r.stdout + r.stderr).toBe(2)
    expect(r.stderr).toContain('DFLOW_TOKEN')
    expect(r.stderr).toContain('stty')
  }, 60_000)
})

// Review Focus — 실제 사용자 PC 에서 가장 먼저 깨질 것
describe('connect.sh — Review Focus', () => {
  it('경로에 공백·한글이 있어도 된다', () => {
    const spaced = join(tmp, '내 작업', 'mes repo')
    makeRepo(spaced)
    seedFirstRun(spaced)
    const r = run({ cwd: spaced })
    expectConnected(r, spaced)
    expect(r.stdout).toContain('mes repo')
  }, 60_000)

  it('키 앞뒤의 공백·줄바꿈·따옴표를 다듬는다', () => {
    const r = run({ env: { DFLOW_TOKEN: `  "${TOKEN}"\n` } })
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(readEnv()).toMatch(new RegExp(`^DFLOW_PATS=${TOKEN}$`, 'm'))
    expectNoLeak(r)
  }, 60_000)

  it('서버 주소 끝의 / 를 뗀다', () => {
    const r = run({ args: ['--server', 'https://x.test//', '--project', P] })
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(readEnv()).toMatch(/^DFLOW_API_BASE=https:\/\/x\.test$/m)
    const log = readFileSync(curlLog, 'utf8')
    expect(log).toContain('https://x.test/api/kit/dflow-kit.tgz')
    expect(log).not.toContain('x.test//api')
  }, 60_000)

  it.skipIf(onWindows)('stty 가 없어도 DFLOW_TOKEN 으로 된다', () => { // 위 stty 테스트와 같은 이유
    const min = binWith(join(tmp, 'minbin'), TOOLS)
    const path = `${bin}:${min}`
    expect(spawnSync('sh', ['-c', 'command -v stty'], { env: { ...baseEnv(), PATH: path } }).status).not.toBe(0)
    const r = run({ path })
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(readEnv()).toMatch(new RegExp(`^DFLOW_PATS=${TOKEN}$`, 'm'))
  }, 60_000)

  it('토큰이 바뀌면 옛 DFLOW_AS 를 비운다', () => {
    writeFileSync(join(repo, '.env'), `DFLOW_PATS=${TOKEN2}\nDFLOW_AS=ZZZZZZZZZZZZ\n`)
    const r = run()
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(readEnv()).toMatch(/^DFLOW_AS=$/m)
    expect(readEnv()).not.toContain('ZZZZZZZZZZZZ')
    expect(readEnv()).not.toContain(SECRET2)
    expectNoLeak(r)
  }, 60_000)
})

// 최종 리뷰 B1 — 키가 여럿인 .env(DFLOW_PATS=a,b + DFLOW_AS, /dflow-team 의 정식 구성)에서 다시 연결해도 다른 키가 사라지지 않는다
const SECRET3 = 'r'.repeat(24)
const TOKEN3 = `dflow_pat_CCCCCCCCCCCC_${SECRET3}`
const PREFIXES = ['AAAAAAAAAAAA', 'BBBBBBBBBBBB', 'CCCCCCCCCCCC']

describe('connect.sh — 키가 여럿인 .env', () => {
  it('받은 키가 그 가운데 하나면 토큰 줄과 DFLOW_AS 를 바이트 그대로 두고 주소만 맞춘다', () => {
    // 따옴표·끝 주석이 붙은 토큰 줄도 글자 그대로 남아야 한다
    const tokenLines = `DFLOW_PATS="${TOKEN2},${TOKEN}"   # 노트북·데스크톱\nDFLOW_AS=BBBBBBBBBBBB\n`
    writeFileSync(join(repo, '.env'), `APP=1\nDFLOW_API_BASE=https://old.test\n${tokenLines}DFLOW_PROJECT_ID=${P}\n`)
    const r = run() // DFLOW_TOKEN=TOKEN — 둘째 키
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(r.stdout).toContain('키가 여럿인 .env — 토큰 줄은 그대로 둡니다')
    expect(readEnv()).toBe(`APP=1\nDFLOW_API_BASE=https://x.test\n${tokenLines}DFLOW_PROJECT_ID=${P}\n`)
    // 다시 실행해도 바이트가 같다
    const once = readFileSync(join(repo, '.env'))
    const again = run()
    expect(again.status, again.stdout + again.stderr).toBe(0)
    expect(readFileSync(join(repo, '.env')).equals(once)).toBe(true)
    expectNoLeak(r)
    expectNoLeak(r, SECRET2)
  }, 60_000)

  it('받은 키가 그 어느 것과도 다르면 아무것도 쓰기 전에 2 로 멈추고 개수만 말한다', () => {
    const before = `APP=1\nDFLOW_API_BASE=https://old.test\nDFLOW_PATS=${TOKEN2},${TOKEN3}\nDFLOW_AS=BBBBBBBBBBBB\n`
    writeFileSync(join(repo, '.env'), before)
    const settings = JSON.stringify({ theme: 'x' })
    writeFileSync(settingsPath(), settings)
    const r = run() // DFLOW_TOKEN=TOKEN — 어느 키와도 다르다
    expect(r.status, r.stdout + r.stderr).toBe(2)
    expect(r.stderr).toContain('연결 키가 2개')
    expect(r.stderr).toMatch(/DFLOW_PATS 에서 바꿀 키를 손으로/)
    expect(r.stderr).toMatch(/입력을 비운 채 Enter/)
    expect(r.stderr).toContain('unset DFLOW_TOKEN') // 환경변수로 넘겼으면 그것부터 지워야 키를 묻는다
    // 저장소·홈은 바이트 그대로 — 스킬·훅·.gitignore 도 없다
    expect(readFileSync(join(repo, '.env'), 'utf8')).toBe(before)
    expect(existsSync(join(repo, '.claude'))).toBe(false)
    expect(existsSync(join(repo, '.gitignore'))).toBe(false)
    expect(existsSync(join(home, '.dflow'))).toBe(false)
    expect(readFileSync(settingsPath(), 'utf8')).toBe(settings)
    expect(readdirSync(join(home, '.claude'))).toEqual(['settings.json'])
    // 키 값은 어느 것도(비밀도 prefix 도) 찍지 않는다
    for (const s of [SECRET, SECRET2, SECRET3, ...PREFIXES]) expect(r.stdout + r.stderr).not.toContain(s)
    expectNoLeak(r)
  }, 60_000)

  it('빈 입력이면 기존 키들과 DFLOW_AS 를 그대로 쓴다', () => {
    const stty = fakeStty()
    writeFileSync(join(repo, '.env'), `DFLOW_PATS=${TOKEN},${TOKEN2}\nDFLOW_AS=BBBBBBBBBBBB\n`)
    const r = run({ env: { DFLOW_TOKEN: undefined, DFLOW_CONNECT_TTY: '/dev/null' }, path: withPath(stty.dir, withPath(bin)) })
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(readEnv()).toMatch(new RegExp(`^DFLOW_PATS=${TOKEN},${TOKEN2}$`, 'm'))
    expect(readEnv()).toMatch(/^DFLOW_AS=BBBBBBBBBBBB$/m)
    // 키를 터미널에서 받았으면 unset 안내는 없다(B2 는 DFLOW_TOKEN 으로 받았을 때만)
    expect(r.stdout + r.stderr).not.toContain('unset DFLOW_TOKEN')
    expectNoLeak(r)
    expectNoLeak(r, SECRET2)
  }, 60_000)
})

// 최종 리뷰 B2 — connect.sh 의 unset 은 자기 프로세스에만 듣는다. DFLOW_TOKEN 으로 받았으면 사용자 창에서 지우라고 말한다
describe('connect.sh — DFLOW_TOKEN 을 지우라는 안내', () => {
  const UNSET = '이 터미널에서 unset DFLOW_TOKEN 을 실행하세요'
  it('성공하면 표준출력에 한 줄 찍는다', () => {
    const r = run()
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(r.stdout).toContain(UNSET)
    expectNoLeak(r)
  }, 60_000)

  it('점검에 문제가 있어도(1) 찍는다', () => {
    const r = run({ env: { FAKE_BODY: ME({ scopes: ['work:read'] }) } })
    expect(r.status, r.stdout + r.stderr).toBe(1)
    expect(r.stderr).toContain(UNSET)
    expectNoLeak(r)
  }, 60_000)

  it('키를 물을 수 없을 때의 DFLOW_TOKEN 안내도 연결이 끝나면 지우라고 한다', () => {
    const r = run({ env: { DFLOW_TOKEN: '' } }) // 터미널을 막아 두었다
    expect(r.status, r.stdout + r.stderr).toBe(2)
    expect(r.stderr).toContain('read -rs DFLOW_TOKEN && export DFLOW_TOKEN')
    expect(r.stderr).toMatch(/연결이 끝나면 .*unset DFLOW_TOKEN/)
  }, 60_000)

  it('실행기가 넘긴 키(DFLOW_TOKEN_EPHEMERAL=1)면 unset 안내를 내지 않는다 — 사용자 터미널에는 그 변수가 없다', () => {
    const r = run({ env: { DFLOW_TOKEN_EPHEMERAL: '1' } })
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(r.stdout).toContain('연결 키 받음(환경변수 DFLOW_TOKEN)') // 키를 env 에서 받는 동작 자체는 그대로다
    expect(r.stdout + r.stderr).not.toContain('unset DFLOW_TOKEN')
    expectNoLeak(r)
  }, 60_000)

  it('점검이 실패해도 마찬가지다', () => {
    const r = run({ env: { DFLOW_TOKEN_EPHEMERAL: '1', FAKE_BODY: ME({ scopes: ['work:read'] }) } })
    expect(r.status, r.stdout + r.stderr).toBe(1)
    expect(r.stderr).toContain('점검에서 문제가 나왔습니다')
    expect(r.stdout + r.stderr).not.toContain('unset DFLOW_TOKEN')
  }, 60_000)

  it('1 이 아닌 값은 표식으로 치지 않는다', () => {
    const r = run({ env: { DFLOW_TOKEN_EPHEMERAL: 'yes' } })
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(r.stdout).toContain(UNSET)
  }, 60_000)
})

// 후속 수정(2026-12-15) — F5 키 세기·F6 시간 제한·F7 .gitignore 판정·F8 http 경고·F9 터미널 없는 다시 실행
describe('connect.sh — 후속 수정', () => {
  // Windows 러너(2026-12-22): 홈 경로에 한글이 있으면 curl -o <홈 아래 경로> 가 23(쓰기 실패)으로 끝나 점검이 「서버에 닿지 않습니다」가 됐다.
  // Git 의 curl·Windows 의 curl 은 네이티브 프로그램이라 그 PC 의 코드 페이지로 못 적는 글자가 든 경로를 열지 못한다. 폴더로 옮겨 간 뒤 이름만 넘긴다.
  it('curl 에는 받을 파일의 경로가 아니라 이름만 넘긴다(킷 받기 · 점검)', () => {
    const r = run()
    expect(r.status, r.stdout + r.stderr).toBe(0)
    const outs = readFileSync(curlLog, 'utf8').split('\n').map((l) => / -o (\S+)/.exec(l)?.[1]).filter(Boolean)
    expect(outs.length).toBeGreaterThanOrEqual(2)
    for (const out of outs) expect(out).toMatch(/^[A-Za-z0-9._-]+$/)
  }, 60_000)

  it('그냥 저장소 밖이면 git 의 말을 덧붙이지 않는다(언어 설정이 한국어여도)', () => {
    const r = run({ cwd: outside, env: { LANG: 'ko_KR.UTF-8', LC_ALL: 'ko_KR.UTF-8' } })
    expect(r.status, r.stdout + r.stderr).toBe(2)
    expect(r.stderr).toContain('git 저장소 안이 아닙니다')
    expect(r.stderr).not.toContain('git 이 알린 이유')
  }, 60_000)

  // Windows 러너(2026-12-22)에서 저장소 안인데도 이 문구로 멈췄고, git 의 오류를 버려서 원인을 알 수 없었다.
  // 저장소가 맞는데 git 이 거부하는 경우(소유자 불일치 등)는 "옮기세요"가 틀린 안내다 — git 이 말한 이유를 그대로 보여 준다.
  it('git 이 다른 이유로 저장소를 거부하면 그 이유를 한 줄 보여 준다', () => {
    const gitbin = join(tmp, 'gitbin')
    mkdirSync(gitbin)
    writeFileSync(join(gitbin, 'git'), `#!/bin/sh\necho "fatal: detected dubious ownership in repository at 'C:/work/demo'" >&2\necho "To add an exception for this directory, call:" >&2\nexit 128\n`)
    chmodSync(join(gitbin, 'git'), 0o755)
    const r = run({ path: withPath(gitbin, withPath(bin)) })
    expect(r.status, r.stdout + r.stderr).toBe(2)
    expect(r.stderr).toContain('git 저장소 안이 아닙니다')
    expect(r.stderr).toContain("git 이 알린 이유: fatal: detected dubious ownership in repository at 'C:/work/demo'")
    expect(r.stderr).not.toContain('To add an exception')
  }, 60_000)

  // F5: dflow.sh 의 pick_token 은 쉼표와 공백 어디서든 나눈 낱말을 키로 쓴다. 세는 규칙이 쉼표 칸뿐이면
  // `DFLOW_PATS=a b` 를 키 하나로 보고 줄을 새 키로 통째로 바꿔 다른 키가 사라진다.
  it('공백으로 나눈 키 둘이 있는 .env 에 다른 새 키를 받으면 2 로 멈추고 .env 가 바이트 그대로다', () => {
    const before = `APP=1\nDFLOW_PATS=${TOKEN2} ${TOKEN3}\nDFLOW_AS=BBBBBBBBBBBB\n`
    writeFileSync(join(repo, '.env'), before)
    const r = run() // DFLOW_TOKEN=TOKEN — 어느 키와도 다르다
    expect(r.status, r.stdout + r.stderr).toBe(2)
    expect(r.stderr).toContain('연결 키가 2개')
    expect(readFileSync(join(repo, '.env'), 'utf8')).toBe(before)
    expect(existsSync(join(repo, '.claude'))).toBe(false)
    expect(existsSync(join(home, '.dflow'))).toBe(false)
    for (const s of [SECRET, SECRET2, SECRET3, ...PREFIXES]) expect(r.stdout + r.stderr).not.toContain(s)
  }, 60_000)

  it('공백으로 나눈 키 둘이 있는 .env 에 그 가운데 하나를 받으면 토큰 줄을 글자 그대로 둔다', () => {
    const tokenLine = `DFLOW_PATS=${TOKEN2} ${TOKEN}`
    writeFileSync(join(repo, '.env'), `APP=1\n${tokenLine}\nDFLOW_AS=AAAAAAAAAAAA\n`)
    const r = run() // DFLOW_TOKEN=TOKEN — 둘째 낱말
    expect(r.stdout).toContain('키가 여럿인 .env — 토큰 줄은 그대로 둡니다')
    const env = readEnv()
    expect(env).toContain(`\n${tokenLine}\n`)
    expect(env).toMatch(/^DFLOW_AS=AAAAAAAAAAAA$/m)
    // 공백으로 나눈 칸은 점검이 형식이 틀린 키로 본다(쉼표로 고치라는 할 일) — 연결 명령은 줄을 고치지 않고 그 말을 보여 준다
    expect(r.status, r.stdout + r.stderr).toBe(1)
    expect(r.stdout).toContain('(형식이 틀린 키)')
    expectNoLeak(r)
    expectNoLeak(r, SECRET2)
  }, 60_000)

  // 리뷰 I1: 키 모양(dflow_pat_…)이 아닌 낱말(Bearer 등)은 키로 세지 않는다 — `Bearer <키>` 는 키 하나라 줄을 깨끗한 키로 바꾼다.
  // (doctor·매뉴얼이 이 경우에 「연결 명령을 다시 실행」을 처방한다 — 「키가 여럿」으로 멈추면 막다른 길이 된다.)
  it('`Bearer <키>` 줄에 같은 키를 다시 받으면 줄을 깨끗한 키 하나로 바꾸고 0', () => {
    writeFileSync(join(repo, '.env'), `APP=1\nDFLOW_PATS=Bearer ${TOKEN}\n`)
    const r = run() // DFLOW_TOKEN=TOKEN
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(readEnv()).toMatch(new RegExp(`^DFLOW_PATS=${TOKEN}$`, 'm'))
    expect(readEnv()).not.toContain('Bearer')
    expect(r.stdout).not.toContain('키가 여럿인 .env')
    expectNoLeak(r)
  }, 60_000)

  it('`Bearer <키>` 줄에 다른 새 키를 받으면 줄을 새 키로 바꾼다(2 로 멈추지 않는다)', () => {
    writeFileSync(join(repo, '.env'), `APP=1\nDFLOW_PATS=Bearer ${TOKEN2}\n`)
    const r = run() // DFLOW_TOKEN=TOKEN
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(readEnv()).toMatch(new RegExp(`^DFLOW_PATS=${TOKEN}$`, 'm'))
    expect(readEnv()).not.toContain('Bearer')
    expect(r.stderr).not.toContain('연결 키가')
    expectNoLeak(r)
    expectNoLeak(r, SECRET2)
  }, 60_000)

  it('멈춤 문구의 개수는 키 모양 낱말만 센다(Bearer 는 빼고 진짜 키 둘)', () => {
    const before = `DFLOW_PATS=Bearer ${TOKEN2}, ${TOKEN3}\n`
    writeFileSync(join(repo, '.env'), before)
    const r = run() // DFLOW_TOKEN=TOKEN — 어느 키와도 다르다
    expect(r.status, r.stdout + r.stderr).toBe(2)
    expect(r.stderr).toContain('연결 키가 2개')
    expect(readFileSync(join(repo, '.env'), 'utf8')).toBe(before)
    for (const s of [SECRET, SECRET2, SECRET3, ...PREFIXES]) expect(r.stdout + r.stderr).not.toContain(s)
  }, 60_000)

  // F6: 킷 내려받기에 시간 제한 — 서버가 답하지 않으면 영원히 기다리지 않는다
  it('킷을 받을 때 연결 15초·전체 300초 제한을 준다', () => {
    const r = run()
    expect(r.status, r.stdout + r.stderr).toBe(0)
    const kit = readFileSync(curlLog, 'utf8').split('\n').filter((l) => l.includes('/api/kit/dflow-kit.tgz'))
    expect(kit).toHaveLength(1)
    expect(kit[0]).toContain('--connect-timeout 15')
    expect(kit[0]).toContain('--max-time 300')
  }, 60_000)

  it('시간 초과는 「킷을 받지 못했습니다」로 6 이고 아무것도 설치하지 않는다', () => {
    const r = run({ env: { FAKE_KIT_TIMEOUT: '1' } })
    expect(r.status, r.stdout + r.stderr).toBe(6)
    expect(r.stderr).toContain('킷을 받지 못했습니다')
    expect(r.stderr).toContain('Operation timed out')
    expect(existsSync(join(repo, '.claude'))).toBe(false)
    expect(existsSync(join(repo, '.env'))).toBe(false)
  }, 60_000)

  // F7: .gitignore 의 다른 패턴(.env*)이 이미 .env 를 무시하면 줄을 더하지 않는다(설치기 install.sh 도 같은 판정)
  it('.gitignore 에 .env* 만 있는 저장소 — .env 는 이미 무시되므로 .gitignore 가 늘지 않는다', () => {
    writeFileSync(join(repo, '.gitignore'), '.env*\n')
    const r = run()
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(readFileSync(join(repo, '.gitignore'), 'utf8')).toBe('.env*\n')
    expect(r.stdout).not.toContain('.gitignore 에 .env 추가')
    expect(r.stderr).not.toContain('git 에서 무시되지 않습니다')
    expect(spawnSync('git', ['-C', repo, 'check-ignore', '-q', '.env']).status).toBe(0)
  }, 60_000)

  it('.gitignore 가 .env 를 무시하지 않으면 지금처럼 .env 줄을 넣는다', () => {
    writeFileSync(join(repo, '.gitignore'), 'node_modules\n')
    const r = run()
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(readFileSync(join(repo, '.gitignore'), 'utf8')).toMatch(/^\.env$/m)
    expect(readFileSync(join(repo, '.gitignore'), 'utf8').match(/^\.env$/gm)).toHaveLength(1) // 설치기와 연결 명령이 두 번 넣지 않는다
  }, 60_000)

  // F8: http:// 서버(로컬이 아닌 곳)는 막지 않고 경고만 한다
  it.each(['http://x.test', 'http://192.168.0.10:3000'])('--server %s 는 암호화 없이 오간다고 경고한다(막지는 않는다)', (server) => {
    const r = run({ args: ['--server', server, '--project', P] })
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(r.stderr).toMatch(/^ {2}⚠ .*암호화.*https:\/\//m)
    expectNoLeak(r)
  }, 60_000)

  it.each(['http://localhost:3000', 'http://127.0.0.1:3000', 'http://[::1]:3000', 'https://x.test'])('--server %s 는 경고하지 않는다', (server) => {
    const r = run({ args: ['--server', server, '--project', P] })
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(r.stderr).not.toMatch(/암호화/)
  }, 60_000)

  // F9: 터미널이 없고 DFLOW_TOKEN 도 없는데 .env 에 키가 있으면 빈 입력 Enter 와 같은 길 — 기존 키를 그대로 쓴다
  it('터미널이 없어도 .env 에 키가 있으면 묻지 않고 그 키를 그대로 쓴다', () => {
    writeFileSync(join(repo, '.env'), `APP=1\nDFLOW_PATS=${TOKEN}\nDFLOW_AS=AAAAAAAAAAAA\n`)
    const r = run({ env: { DFLOW_TOKEN: undefined } }) // 터미널은 막아 두었다
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(r.stdout).toContain('터미널이 없어 키를 묻지 않았습니다 — .env 의 기존 키를 그대로 씁니다')
    expect(readEnv()).toMatch(new RegExp(`^DFLOW_PATS=${TOKEN}$`, 'm'))
    expect(readEnv()).toMatch(/^DFLOW_AS=AAAAAAAAAAAA$/m)
    expect(r.stdout + r.stderr).not.toContain('unset DFLOW_TOKEN') // 환경변수로 받지 않았다
    expectNoLeak(r)
  }, 60_000)

  it('숨김 입력을 켤 수 없어도(stty 실패) .env 에 키가 있으면 그대로 쓴다 — 화면에 보이게 받지 않는다', () => {
    const stty = fakeStty()
    writeFileSync(join(repo, '.env'), `DFLOW_PATS=${TOKEN}\n`)
    const r = run({ env: { DFLOW_TOKEN: undefined, DFLOW_CONNECT_TTY: '/dev/null', FAKE_STTY_FAIL: '1' }, path: withPath(stty.dir, withPath(bin)) })
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(r.stdout).toContain('키를 묻지 않았습니다 — .env 의 기존 키를 그대로 씁니다')
    expect(readEnv()).toMatch(new RegExp(`^DFLOW_PATS=${TOKEN}$`, 'm'))
    expectNoLeak(r)
  }, 60_000)

  // 리뷰 M1: 저장(stty -g)은 됐는데 화면 표시 끄기(-echo)만 실패 — 기존 키로 이어 가고 저장한 상태로 되돌린다
  it('stty -echo 만 실패해도 .env 에 키가 있으면 그대로 쓰고 터미널을 저장한 상태로 되돌린다', () => {
    const stty = fakeStty()
    writeFileSync(join(repo, '.env'), `DFLOW_PATS=${TOKEN}\n`)
    const r = run({ env: { DFLOW_TOKEN: undefined, DFLOW_CONNECT_TTY: '/dev/null', FAKE_STTY_ECHO_FAIL: '1' }, path: withPath(stty.dir, withPath(bin)) })
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(r.stdout).toContain('터미널의 화면 표시를 끄지 못해 키를 묻지 않았습니다 — .env 의 기존 키를 그대로 씁니다')
    expect(readEnv()).toMatch(new RegExp(`^DFLOW_PATS=${TOKEN}$`, 'm'))
    const calls = readFileSync(stty.log, 'utf8').trim().split('\n')
    expect(calls).toEqual(['-g', '-echo', 'saved:state']) // 저장 → 끄기 실패 → 저장한 상태로 복원(한 번)
    expectNoLeak(r)
  }, 60_000)

  it('터미널이 없고 .env 에 키도 없으면 지금처럼 2 로 멈추고 DFLOW_TOKEN 을 안내한다(아무것도 바꾸지 않는다)', () => {
    writeFileSync(join(repo, '.env'), 'APP=1\nDFLOW_PATS=\n')
    const r = run({ env: { DFLOW_TOKEN: undefined } })
    expect(r.status, r.stdout + r.stderr).toBe(2)
    expect(r.stderr).toContain('DFLOW_TOKEN')
    expect(readFileSync(join(repo, '.env'), 'utf8')).toBe('APP=1\nDFLOW_PATS=\n')
    expect(existsSync(join(repo, '.claude'))).toBe(false)
    expect(existsSync(join(repo, '.gitignore'))).toBe(false)
    expect(existsSync(join(home, '.dflow'))).toBe(false)
  }, 60_000)
})

it('AI 설정 요청은 별도 키 입력 없이 허용된 프로젝트 한 곳에 연결하고 기존 키는 교체하지 않는다', () => {
  seedFirstRun(repo)
  for (const tool of ['open','xdg-open','wslview']) {
    writeFileSync(join(bin, tool), '#!/bin/sh\nexit 0\n', { mode: 0o755 })
  }
  const stub = join(tmp, 'server.mjs')
  writeFileSync(stub, `
    import { readFileSync } from 'node:fs'
    globalThis.fetch = async (url, init) => {
      if (url === 'https://x.test/api/kit/connect.sh') return new Response(readFileSync(process.env.INSTALLER))
      if (url === 'https://x.test/api/kit/pairing' && !init.body.includes('dflow_pat_') && JSON.parse(init.body).receipt) return Response.json({ approved: true })
      if (url === 'https://x.test/api/v1/agent/diagnostics') {
        // 죽은 키(만료·폐기 401, 다른 PC 의 키 409) 흉내 — DEAD_PREFIX 의 키로 온 점검만 거절한다
        if (process.env.DEAD_PREFIX && init.headers.Authorization.includes('dflow_pat_' + process.env.DEAD_PREFIX + '_')) return new Response('{}', { status: Number(process.env.DEAD_STATUS) })
        const report = JSON.parse(init.body)
        if (report.checks.kit && report.checks.repo && !init.body.includes('dflow_pat_')) return Response.json({ ok: true, can_claim: true })
      }
      if (url !== 'https://x.test/api/v1/agent/me') throw Error('unexpected request')
      const token_prefix = init.headers.Authorization.split('_')[2]
      return Response.json({ ...JSON.parse(process.env.FAKE_BODY), token_prefix })
    }
  `)
  const launch = (extra: Record<string, string> = {}) => spawnSync(process.execPath, ['--import', pathToFileURL(stub).href, join(dist, 'agent.mjs'), 'https://x.test', P, 'b'.repeat(32), '--guided'], {
    cwd: repo, encoding: 'utf8', timeout: 60_000, env: {
      ...baseEnv(), PATH: withPath(bin), HOME: home, INSTALLER: CONNECT, FAKE_BODY: ME(), ...extra,
    },
  })
  const result = launch()
  expect(result.status, result.stdout + result.stderr).toBe(0)
  expect(result.stdout).toContain('연결 준비 완료')
  expect(result.stdout).toContain('/agents#dflow-pair=')
  expect(result.stdout).toContain('관리자 PC 점검에 전송')
  const env = readEnv(repo)
  const token = env.match(/^DFLOW_PATS=(.+)$/m)?.[1]
  expect(token).toMatch(/^dflow_pat_[a-f0-9]{12}_/)
  expect(result.stdout + result.stderr).not.toContain(token)
  expect(modeOf(join(repo, '.env'), 0o600, statSync)).toBe(0o600)
  // 끝에 실행기가 내 작업을 직접 조회해 보여 준다(AI 의 셸에 sh·jq 가 없어도 같은 결과)
  expect(result.stdout).toContain('내 작업')
  // 키는 실행기의 자식 환경에만 있었다 — 사용자 터미널에서 지우라는 안내는 틀린 말이라 내지 않는다
  expect(result.stdout + result.stderr).not.toContain('unset DFLOW_TOKEN')
  expect(readFileSync(curlLog, 'utf8')).toContain('/api/v1/agent/work/mine?scope=assigned')
  // 같은 요청을 다시 받으면 오류가 아니라 점검만 한다 — 키를 새로 만들지 않고 .env 는 그대로다
  const again = launch()
  expect(again.status, again.stdout + again.stderr).toBe(0)
  expect(again.stdout).toContain('이미 연결된 저장소')
  expect(again.stdout).not.toContain('/agents#dflow-pair=')
  expect(readEnv(repo)).toBe(env)
  // 기존 키가 죽었으면(만료·폐기 401, 다른 PC 에서 복사한 키 409) 점검에서 멈추지 않고 이 PC 의 키를 새로 만든다 —
  // 멈추면 안내("내 PC 연결에서 새로 만드세요")대로 다시 붙여 넣어도 같은 자리에서 되풀이된다
  let live = token!
  for (const status of ['401', '409']) {
    const renewed = launch({ DEAD_PREFIX: live.split('_')[2], DEAD_STATUS: status })
    expect(renewed.status, status + '\n' + renewed.stdout + renewed.stderr).toBe(0)
    expect(renewed.stdout).toContain('키를 새로 만듭니다')
    expect(renewed.stdout).toContain('/agents#dflow-pair=')
    expect(renewed.stdout).toContain('내 작업')
    const next = readEnv(repo).match(/^DFLOW_PATS=(.+)$/m)?.[1]
    expect(next).toMatch(/^dflow_pat_[a-f0-9]{12}_/)
    expect(next).not.toBe(live)
    expect(readEnv(repo)).not.toContain(live)
    expect(renewed.stdout + renewed.stderr).not.toContain(next)
    live = next!
  }
  // 그 밖의 거절(권한 없음 등)은 키를 바꿔도 낫지 않는다 — 연결을 건드리지 않고 멈춘다
  const before = readEnv(repo)
  const denied = launch({ DEAD_PREFIX: live.split('_')[2], DEAD_STATUS: '403' })
  expect(denied.status).toBe(1)
  expect(denied.stdout).not.toContain('/agents#dflow-pair=')
  expect(readEnv(repo)).toBe(before)
}, 60000)
