#!/usr/bin/env node
// scripts/connect-e2e.mjs — 「내 PC 연결」 전 과정을 가짜 D'Flow 서버 + 진짜 킷 스크립트로 돌린다.
// 사용법: npm run test:connect -- --shell <sh|bash|zsh|pwsh|powershell> [--no-jq] [--keep]
//   통과하면 종료 0 과 `CONNECT_E2E_OK <os> <shell>` 한 줄. 어긋나면 그 단계 이름을 찍고 종료 1.
// 하는 일: 킷 묶기 → 가짜 서버 → 공백·한글이 든 임시 홈과 임시 저장소 → 화면이 주는 명령 한 줄(+ --guided)을 그 셸로 실행
//   → .env·킷·PC 점검·출력 확인 → 같은 명령 재실행(점검만) → CRLF .env 로 통과 명령 → poll.sh 1회.
// --no-jq 는 PATH 에서 jq 가 든 폴더를 빼 실행기의 설치 길(winget)을 실제로 돌린다.
// 실제 홈·저장소·서버는 건드리지 않는다. 연결 키는 어디에도 찍지 않는다(출력은 가려서 보여 준다).
// 가상 PC 테스트(scripts/pc-worker.mjs)는 도구를 빈 스텁으로 대신하므로 이 검증을 대신하지 못한다.
import { spawn, spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { release, tmpdir, userInfo } from 'node:os'
import { delimiter, dirname, join, parse, resolve, win32 } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { findShell, osName, wingetJqDir } from '../kit/agent.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SHELLS = ['sh', 'bash', 'zsh', 'pwsh', 'powershell']
const argv = process.argv.slice(2)
const shell = argv[argv.indexOf('--shell') + 1]
const noJq = argv.includes('--no-jq'), keep = argv.includes('--keep')
if (!argv.includes('--shell') || !SHELLS.includes(shell)) {
  console.error('사용법: connect-e2e.mjs --shell <' + SHELLS.join('|') + '> [--no-jq] [--keep]')
  process.exit(2)
}
const onWindows = process.platform === 'win32'
const powershell = shell === 'pwsh' || shell === 'powershell'
const PROJECT = '11111111-1111-4111-8111-111111111111'
const ORDER = { id: '33333333-3333-4333-8333-333333333333', name: '연결 확인용 작업' }

// 화면이 쓰는 함수 그대로 — 타입만 지우면 되는 파일이라 Node 가 직접 읽는다(22.18+)
const { pairingCommand } = await import('../src/lib/domain/agentConnect.ts').catch(e => {
  console.error('CONNECT_E2E_FAIL 준비: src/lib/domain/agentConnect.ts 를 읽지 못했습니다(Node 22.18 이상이 필요합니다). ' + e.message)
  process.exit(1)
})

const mask = text => String(text).replace(/dflow_pat_[A-Za-z0-9_-]+/g, 'dflow_pat_<가림>')
let current = '준비', root = '', server, probing = false
class Failure extends Error {}
function fail(message, output = '') {
  console.error('CONNECT_E2E_FAIL ' + current + ': ' + mask(message))
  if (output) console.error('--- 출력(끝 60줄) ---\n' + mask(output).split('\n').slice(-60).join('\n'))
  // Windows 는 이 PC 에서 다시 돌려 볼 수 없다 — 끝내기 전에 같은 셸·같은 환경의 상태를 찍는다(아래 probe)
  if (probing) throw new Failure(message)
  finish(1)
}
function finish(code) {
  server?.close()
  if (root && !keep) rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  else if (root) console.error('임시 폴더를 남겼습니다: ' + root)
  process.exit(code)
}
const check = (ok, message, output) => { if (!ok) fail(message, output) }
const step = name => { current = name; console.log('· ' + name) }

// ── PATH ─────────────────────────────────────────────────────────────────────────────────────────
const pathKey = Object.keys(process.env).find(k => k.toUpperCase() === 'PATH') ?? 'PATH'
const dirs = (process.env[pathKey] ?? '').split(delimiter).filter(Boolean)
const holds = (dir, names) => names.some(name => existsSync(join(dir, name)))
// 킷을 묶고 poll.sh 를 돌릴 셸 — 실행기와 같은 방법으로 찾는다
const shOnPath = spawnSync('sh', ['-c', 'exit 0'], { stdio: 'ignore' }).status === 0
const gitExec = spawnSync('git', ['--exec-path'], { encoding: 'utf8' })
const posix = findShell(process.platform, { shOnPath, gitExecPath: gitExec.status === 0 ? gitExec.stdout.trim() : null, exists: existsSync })
if (!posix) fail('sh 를 찾지 못했습니다 — Git for Windows 를 설치하세요.')
// Windows: Git 설치 폴더(…\Git). 러너는 Git 의 bin·usr\bin·mingw64\bin 을 모두 PATH 에 두지만 기본 설치한 PC 는 Git\cmd 만 둔다.
const gitSh = onWindows ? findShell('win32', { shOnPath: false, gitExecPath: gitExec.status === 0 ? gitExec.stdout.trim() : null, exists: existsSync })?.sh : null
const gitRoot = gitSh ? win32.dirname(win32.dirname(win32.dirname(gitSh))) : null
const underGit = dir => !!gitRoot && win32.normalize(dir).toLowerCase().replace(/\\+$/, '').startsWith(gitRoot.toLowerCase() + '\\')
const gitCmd = dir => !!gitRoot && win32.normalize(dir).toLowerCase().replace(/\\+$/, '') === win32.join(gitRoot, 'cmd').toLowerCase()
const JQ = ['jq', 'jq.exe']
/**
 * jq 를 가린 PATH 폴더 목록. Windows 는 jq 가 든 폴더를 뺀다. 그 밖의 OS 는 그 폴더(예: macOS 15 의 /usr/bin)에 git·curl 도 있어
 * 뺄 수 없으므로, jq 만 빠진 심볼릭 링크 폴더로 바꿔 끼운다. 검증을 시작할 때 jq 가 없던 폴더(brew 가 새로 깔 곳)는 그대로 둔다.
 */
function withoutJq(list, farmRoot) {
  return list.flatMap((dir, i) => {
    if (!holds(dir, JQ)) return [dir]
    if (onWindows) return []
    const farm = join(farmRoot, String(i))
    mkdirSync(farm, { recursive: true })
    for (const name of readdirSync(dir)) if (!JQ.includes(name)) symlinkSync(join(dir, name), join(farm, name))
    return [farm]
  })
}

// ── 1. 킷 묶기 ───────────────────────────────────────────────────────────────────────────────────
step('킷 묶기')
root = realpathSync.native(mkdtempSync(join(tmpdir(), 'dflow-e2e-')))
// 사용자의 터미널을 흉내 낸 PATH:
//  · --no-jq 면 jq 를 가린다
//  · Windows 의 PowerShell 이면 Git 폴더 중 Git\cmd 만 남기고, 그 밖에 sh.exe 가 든 폴더도 뺀다 — 기본 설치한 PC 의 PATH 와 같게
//    (실행기가 git --exec-path 로 sh 를 찾고 Git 의 도구 폴더를 스스로 앞에 두는 길을 실제로 탄다)
const plainDirs = noJq ? withoutJq(dirs, join(root, 'path')) : dirs
const userDirs = plainDirs.filter(dir => !(onWindows && powershell && ((underGit(dir) && !gitCmd(dir)) || holds(dir, ['sh.exe']))))
const dist = join(root, 'kit')
const packed = spawnSync(process.execPath, [join(ROOT, 'scripts/kit-pack.mjs')], {
  cwd: ROOT, encoding: 'utf8', env: { ...process.env, DFLOW_KIT_DIST: dist, [pathKey]: [...posix.prepend, ...dirs].join(delimiter) },
})
check(packed.status === 0, 'kit-pack 실패', packed.stdout + packed.stderr)
for (const name of ['agent.mjs', 'connect.sh', 'dflow-kit.tgz']) check(existsSync(join(dist, name)), name + ' 가 없습니다')

// ── 2. 가짜 서버 ─────────────────────────────────────────────────────────────────────────────────
step('가짜 서버')
const seen = { pairing: 0, diagnostics: [], shown: 0, tokens: new Set(), unexpected: [] }
const order = { id: ORDER.id, project_id: PROJECT, status: 'ready', priority: 10, instructions: '', item: { id: ORDER.id, code: 'TSK-01-01', name: ORDER.name } }
server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x')
  const json = (code, body) => res.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(body))
  let raw = ''
  for await (const chunk of req) raw += chunk
  const token = /^Bearer (dflow_pat_([A-Za-z0-9]{12})_.+)$/.exec(req.headers.authorization ?? '')
  if (token) seen.tokens.add(token[1])
  if (req.method === 'GET' && ['/api/kit/agent.mjs', '/api/kit/connect.sh', '/api/kit/dflow-kit.tgz'].includes(url.pathname)) {
    const name = url.pathname.split('/').pop()
    return res.writeHead(200, { 'Content-Type': name.endsWith('.tgz') ? 'application/gzip' : name.endsWith('.mjs') ? 'text/javascript' : 'text/plain' })
      .end(readFileSync(join(dist, name)))
  }
  if (req.method === 'POST' && url.pathname === '/api/kit/pairing') { seen.pairing++; return json(200, { approved: true }) }
  if (url.pathname.startsWith('/api/v1/agent/') && !token) return json(401, { ok: false, code: 'unauthorized' })
  if (req.method === 'GET' && url.pathname === '/api/v1/agent/me') {
    return json(200, {
      ok: true, contract_version: '2.7', user_email: 'me@example.test', token_name: 'PC ' + token[2], token_prefix: token[2], kind: 'user_pat',
      scopes: ['work:read', 'work:claim'], token_expires_at: new Date(Date.now() + 60 * 86_400_000).toISOString(),
      projects: [{ id: PROJECT, name: '연결 확인 프로젝트', role: 'member' }],
    })
  }
  if (req.method === 'POST' && url.pathname === '/api/v1/agent/diagnostics') { seen.diagnostics.push(JSON.parse(raw)); return json(200, { ok: true, can_claim: true }) }
  if (req.method === 'GET' && url.pathname === '/api/v1/agent/work/mine') {
    const scope = url.searchParams.get('scope') ?? 'available'
    const pick = name => scope === name || scope === 'all' ? [order] : []
    return json(200, { ok: true, scope, claimed: [], available: pick('available'), assigned: pick('assigned') })
  }
  if (req.method === 'POST' && url.pathname === '/api/v1/agent/watch') return json(200, { ok: true })
  if (req.method === 'GET' && url.pathname === '/api/v1/agent/work/' + ORDER.id) { seen.shown++; return json(200, { ok: true, order, reports: [], depends_evidence: [] }) }
  seen.unexpected.push(req.method + ' ' + url.pathname)
  json(404, { ok: false, code: 'not_found' })
})
await new Promise(done => server.listen(0, '127.0.0.1', done))
const origin = 'http://127.0.0.1:' + server.address().port

// ── 3. 임시 홈과 저장소 ──────────────────────────────────────────────────────────────────────────
step('임시 홈과 저장소')
const home = join(root, '홍 길동'), repo = join(home, 'src', 'demo')
mkdirSync(repo, { recursive: true })
const env = {}
for (const [key, value] of Object.entries(process.env)) if (!/^(DFLOW_|GIT_)/i.test(key) && key !== pathKey && key.toUpperCase() !== 'HOME') env[key] = value
Object.assign(env, { USERPROFILE: home, DFLOW_NO_BROWSER: '1', [pathKey]: userDirs.join(delimiter) })
// Windows 에는 HOME 이 없다 — Node 는 USERPROFILE, Git 의 sh 는 HOMEDRIVE+HOMEPATH(없으면 USERPROFILE)에서 홈을 정한다.
// 일부러 HOME 을 주지 않아, 실행기(Node)와 킷(sh)이 같은 홈에 쓰는지 아래에서 확인한다.
if (onWindows) Object.assign(env, { HOMEDRIVE: parse(home).root.replace(/\\$/, ''), HOMEPATH: home.slice(parse(home).root.length - 1) })
else env.HOME = home
check(spawnSync('git', ['init', '-q', repo], { env }).status === 0, 'git init 실패(이 PATH 에서 git 을 찾지 못했을 수 있습니다)')

const shellArgs = command => powershell ? ['-NoProfile', '-Command', command] : ['-c', command]
// Windows 의 bash 는 Git Bash 다 — PATH 의 bash 는 WSL 실행기(System32\bash.exe)일 수 있다
const shellCmd = onWindows && shell === 'bash' && gitRoot ? win32.join(gitRoot, 'bin', 'bash.exe') : shell
function run(command, { cmd = shellCmd, args = shellArgs(command), extra = {}, timeout = 420_000 } = {}) {
  return new Promise(done => {
    const child = spawn(cmd, args, { cwd: repo, env: { ...env, ...extra }, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    child.stdout.on('data', chunk => { out += chunk })
    child.stderr.on('data', chunk => { out += chunk })
    const timer = setTimeout(() => child.kill(), timeout)
    child.on('error', error => { clearTimeout(timer); done({ code: null, out: out + '\n' + error.message }) })
    child.on('close', code => { clearTimeout(timer); done({ code, out }) })
  })
}
const nonce = 'e2e0'.repeat(8).replace(/[^0-9a-f]/g, 'a')
const command = pairingCommand(origin, PROJECT, nonce)
check(command, 'pairingCommand 가 명령을 만들지 못했습니다')
const envFile = join(repo, '.env'), kit = join(repo, '.claude/skills/dflow-work/scripts/dflow.sh')

/**
 * 실패한 Windows 실행의 상태 — 실행기와 같은 방법으로 찾은 sh 를 같은 셸·같은 환경에서 돌려 홈·도구 위치·git·jq 줄끝·curl 의 파일 쓰기를 찍는다.
 * 가짜 서버가 답해야 하므로 비동기로 돌린다(연결 키는 쓰지 않는다 — /me 는 401 이면 된다).
 */
async function probe() {
  const slash = file => file.split('\\').join('/')
  const script = join(root, 'probe.sh'), runner = join(root, 'probe.mjs')
  writeFileSync(script, [
    'echo "HOME=$HOME"; echo "PWD=$PWD"; echo "MSYSTEM=${MSYSTEM:-} LANG=${LANG:-} LC_ALL=${LC_ALL:-}"; uname -s',
    'for t in sh git curl jq tar; do printf "%s -> %s\\n" "$t" "$(command -v "$t" 2>&1)"; done',
    'git --version; git rev-parse --show-toplevel; echo "git rev-parse rc=$?"',
    'ls -ld . .git 2>&1',
    'printf \'{"a":"x"}\' | jq -r .a | od -c | head -n 2',
    'printf \'{"a":"x"}\' | jq -b -r .a | od -c | head -n 2',
    'curl --version | head -n 1',
    'mkdir -p "$HOME/.cache/probe"',
    'curl -sS -o "$HOME/.cache/probe/body.txt" -w "%{http_code}" "$1/api/v1/agent/me"; echo " <- curl -o 홈 경로, rc=$?"',
    '( cd "$HOME/.cache/probe" && curl -sS -o body2.txt -w "%{http_code}" "$1/api/v1/agent/me"; echo " <- curl -o 상대 경로, rc=$?" )',
    'ls -l "$HOME/.cache/probe" 2>&1',
    '',
  ].join('\n'))
  writeFileSync(runner, [
    "import { spawnSync } from 'node:child_process'",
    "import { existsSync } from 'node:fs'",
    "import { delimiter } from 'node:path'",
    'import { findShell, wingetJqDir } from ' + JSON.stringify(pathToFileURL(join(ROOT, 'kit/agent.mjs')).href),
    "const shOnPath = spawnSync('sh', ['-c', 'exit 0'], { stdio: 'ignore' }).status === 0",
    "const git = spawnSync('git', ['--exec-path'], { encoding: 'utf8' })",
    "const found = findShell(process.platform, { shOnPath, gitExecPath: git.status === 0 ? git.stdout.trim() : null, exists: existsSync })",
    "console.log('실행기가 찾을 셸', JSON.stringify(found), '· PATH 에 sh', shOnPath, '· git --exec-path', JSON.stringify(git.stdout?.trim()))",
    "console.log('winget jq 폴더', wingetJqDir(process.env, existsSync), '· LOCALAPPDATA', process.env.LOCALAPPDATA, '· USERPROFILE', process.env.USERPROFILE)",
    "const key = Object.keys(process.env).find(k => k.toUpperCase() === 'PATH') ?? 'PATH'",
    "const r = spawnSync(found.sh, [process.argv[2], process.argv[3]], { encoding: 'utf8', env: { ...process.env, [key]: [...found.prepend, process.env[key] ?? ''].join(delimiter) } })",
    "console.log(r.stdout + r.stderr + '탐침 종료 코드 ' + r.status)",
    '',
  ].join('\n'))
  // winget 이 실제로 둔 곳 — 환경변수가 아니라 OS 가 아는 사용자 폴더 기준으로도 본다
  for (const base of new Set([process.env.LOCALAPPDATA, join(home, 'AppData', 'Local'), join(userInfo().homedir, 'AppData', 'Local')])) {
    for (const sub of ['Links', join('Packages', 'jqlang.jq_Microsoft.Winget.Source_8wekyb3d8bbwe')]) {
      const dir = join(base ?? '', 'Microsoft', 'WinGet', sub)
      console.error('  ' + dir + ' → ' + (existsSync(dir) ? readdirSync(dir).join(', ') || '(비어 있음)' : '없음'))
    }
  }
  const out = await run("node '" + slash(runner) + "' '" + slash(script) + "' '" + origin + "'", { timeout: 60_000 })
  console.error('--- 탐침(' + shell + ') ---\n' + mask(out.out))
}

probing = onWindows
try {
// ── 4·5. 화면의 명령 한 줄을 그 셸로 실행 ────────────────────────────────────────────────────────
step('연결(' + shell + (noJq ? ' · jq 없음' : '') + ')')
const first = await run(command + ' --guided')
check(first.code === 0, '종료 코드 ' + first.code, first.out)
check(existsSync(envFile), '.env 가 없습니다', first.out)
const envText = readFileSync(envFile, 'utf8')
check(envText.includes('DFLOW_API_BASE=' + origin) && envText.includes('DFLOW_PROJECT_ID=' + PROJECT) && /^DFLOW_PATS=dflow_pat_/m.test(envText), '.env 에 서버·프로젝트·키가 없습니다')
check(existsSync(kit), '킷(dflow.sh)이 설치되지 않았습니다', first.out)
const want = osName(process.platform, release(), process.env)
check(seen.diagnostics.length === 1, 'PC 점검이 ' + seen.diagnostics.length + '번 왔습니다(1번이어야 합니다)', first.out)
check(seen.diagnostics[0].os === want, 'PC 점검의 os 가 ' + seen.diagnostics[0].os + ' 입니다(' + want + ' 이어야 합니다)')
for (const name of ['git', 'repo', 'kit', 'jq', 'curl', 'tar']) check(seen.diagnostics[0].checks[name] === true, 'PC 점검의 ' + name + ' 가 true 가 아닙니다', first.out)
for (const token of seen.tokens) check(!first.out.includes(token), '출력에 연결 키 원문이 있습니다')
check(!first.out.includes('unset DFLOW_TOKEN'), '출력에 unset DFLOW_TOKEN 안내가 있습니다', first.out)
check(first.out.includes(ORDER.name), '출력에 내 작업이 없습니다', first.out)
// 설치 길을 실제로 탔는지 — "IDE 를 다시 열면" 문장은 이미 깔려 있던 jq 에도 나오므로 설치 문장을 본다
if (noJq) check(first.out.includes('jq 가 없어 ' + (onWindows ? 'winget' : 'brew') + ' 로 설치합니다.'), '실행기가 jq 를 설치하지 않았습니다(러너에 이미 깔려 있었을 수 있습니다)', first.out)
if (noJq && onWindows) check(first.out.includes('jq 를 설치했습니다.') && first.out.includes('IDE 를 한 번 다시 열면'), 'jq 를 설치한 뒤의 안내가 없습니다', first.out)
// 실행기(Node 의 홈)와 킷(sh 의 $HOME)이 같은 홈에 썼는지 — 훅 파일과 훅 등록
check(existsSync(join(home, '.dflow', 'hooks', 'heartbeat.sh')), '홈에 훅 파일(~/.dflow/hooks/heartbeat.sh)이 없습니다 — sh 의 $HOME 이 Node 의 홈과 다를 수 있습니다', first.out)
check(existsSync(join(home, '.claude', 'settings.json')), '홈에 훅 등록(~/.claude/settings.json)이 없습니다 — sh 의 $HOME 이 Node 의 홈과 다를 수 있습니다', first.out)

// ── 6. 같은 요청을 다시 — 점검만 ─────────────────────────────────────────────────────────────────
step('같은 명령 재실행')
const again = await run(command + ' --guided')
check(again.code === 0, '종료 코드 ' + again.code, again.out)
check(readFileSync(envFile, 'utf8') === envText, '.env 가 바뀌었습니다')
check(seen.diagnostics.length === 2 && seen.pairing === 1, '점검 ' + seen.diagnostics.length + '회 · 승인 확인 ' + seen.pairing + '회(2회·1회여야 합니다)', again.out)
check(again.out.includes(ORDER.name), '출력에 내 작업이 없습니다', again.out)

// ── 7. CRLF .env + 통과 명령 ─────────────────────────────────────────────────────────────────────
step('CRLF .env · 통과 명령')
writeFileSync(envFile, envText.replace(/\r?\n/g, '\r\n'))
// 셸의 $HOME 은 쓰지 않는다 — PowerShell 7 의 $HOME 은 환경변수가 아니라 실제 사용자 폴더에서 와 임시 홈과 어긋난다
const through = await run('', { cmd: process.execPath, args: [join(home, '.dflow', 'agent.mjs'), 'dflow', 'list', '--scope', 'assigned'] })
check(through.code === 0, '종료 코드 ' + through.code, through.out)
check(through.out.includes(ORDER.name), '통과 명령의 출력에 내 작업이 없습니다', through.out)

// 목록의 순번을 주소로 바꾸는 길 — jq 출력에 CR 이 섞이면(Windows 네이티브 jq.exe) 여기서 주소가 깨진다
step('통과 명령 · 작업 보기')
const shown = await run('', { cmd: process.execPath, args: [join(home, '.dflow', 'agent.mjs'), 'dflow', 'show', '1'] })
check(shown.code === 0, '종료 코드 ' + shown.code, shown.out)
check(seen.shown === 1 && shown.out.includes(ORDER.id), '작업 상세를 받지 못했습니다(서버가 받은 요청 ' + seen.shown + '건)', shown.out)

// ── 8. 자동 가져오기 1회 ─────────────────────────────────────────────────────────────────────────
step('poll.sh 1회')
// IDE 를 다시 연 뒤의 터미널을 흉내 낸다 — 방금 깐 jq 가 PATH 에 보인다
const wingetDir = noJq && onWindows ? wingetJqDir(env, existsSync) : null
const pollPath = [...posix.prepend, ...(wingetDir ? [wingetDir] : []), ...plainDirs].join(delimiter)
const poll = await run('', {
  cmd: posix.sh, args: [join(repo, '.claude/skills/dflow-poll/scripts/poll.sh'), '--interval', '1', '--until', 'none'],
  // Git Bash 는 HOME 을 스스로 정해 준다(실행 파일 래퍼) — sh 를 직접 띄우는 여기서는 그 값을 넣어 준다
  extra: { [pathKey]: pollPath, ...(onWindows ? { HOME: home } : {}) }, timeout: 60_000,
})
check(poll.code === 0, '종료 코드 ' + poll.code + '(0 = ready 발견)', poll.out)
check(poll.out.includes(ORDER.id.slice(0, 8)) && poll.out.includes(ORDER.name), 'ready 작업을 찾지 못했습니다', poll.out)

step('마무리')
check(seen.unexpected.length === 0, '가짜 서버가 모르는 요청을 받았습니다: ' + [...new Set(seen.unexpected)].join(', '))
console.log('CONNECT_E2E_OK ' + want + ' ' + shell + (noJq ? ' no-jq' : ''))
finish(0)
} catch (error) {
  if (!(error instanceof Failure)) throw error
  probing = false
  await probe().catch(e => console.error('탐침 실패: ' + e.message))
  finish(1)
}
