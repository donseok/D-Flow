#!/usr/bin/env node
// D'Flow Agent. Node.js 20+, macOS/Linux/WSL/Windows(Git for Windows). No npm dependencies.
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { homedir, release } from 'node:os'
import { mkdirSync, writeFileSync, existsSync, readFileSync, lstatSync, realpathSync, statSync } from 'node:fs'
import { basename, delimiter, resolve, win32 } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createInterface } from 'node:readline/promises'
import { setTimeout as delay } from 'node:timers/promises'

const script = '.claude/skills/dflow-work/scripts/dflow.sh'
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i
const stop = message => { throw new Error(message) }

// ── 플랫폼 층 — 킷은 POSIX sh 스크립트라 Windows 에서는 Git for Windows 의 sh 로 돌린다 ─────────────────────
export function osName(platform, kernelRelease, env) {
  if (platform === 'win32') return 'windows'
  if (platform === 'darwin') return 'macos'
  return /microsoft/i.test(kernelRelease) || env.WSL_DISTRO_NAME ? 'wsl' : 'linux'
}

/** 킷을 돌릴 셸. Windows 에서 PATH 에 sh 가 없으면(Git for Windows 기본 설치) Git 실행 폴더에서 위로 올라가며 usr\bin\sh.exe 를 찾는다 */
export function findShell(platform, probe) {
  if (platform !== 'win32' || probe.shOnPath) return { sh: 'sh', prepend: [] }
  if (!probe.gitExecPath) return null
  const exec = win32.normalize(probe.gitExecPath)
  let dir = exec
  // 배치마다 깊이가 다르다(mingw64\libexec\git-core · clangarm64\… · scoop 의 current\…). 다섯 단계 안에서만 찾는다
  for (let depth = 0; depth < 5; depth++) {
    const parent = win32.dirname(dir)
    if (parent === dir) break
    dir = parent
    const bin = win32.join(dir, 'usr', 'bin')
    if (!probe.exists(win32.join(bin, 'sh.exe'))) continue
    // Git Bash 와 같은 도구를 쓰게 Git 의 curl 폴더도 앞에 둔다. curl 은 usr\bin 이 아니라 <환경>\bin 에 있고, 환경 이름은 판마다 다르다
    // (mingw64 · 2.56 부터 ucrt64 · ARM64 는 clangarm64) — exec-path(<루트>\<환경>\libexec\git-core)가 알려 준 이름을 먼저 쓴다.
    const named = win32.relative(dir, exec).split(win32.sep)[0]
    const tools = [...new Set([named, 'ucrt64', 'mingw64', 'clangarm64', 'mingw32'])].filter(name => name && name !== '..')
      .map(name => win32.join(dir, name, 'bin')).filter(d => probe.exists(win32.join(d, 'curl.exe')))
    return { sh: win32.join(bin, 'sh.exe'), prepend: [...tools.slice(0, 1), bin] }
  }
  return null
}

/** 주소에 # 이 있어 셸·cmd 해석을 거치지 않고 인자 하나로 넘긴다 */
export function browserArgv(platform, link, hasWslview) {
  if (platform === 'darwin') return ['open', link]
  if (platform === 'win32') return ['rundll32', 'url.dll,FileProtocolHandler', link]
  return [hasWslview ? 'wslview' : 'xdg-open', link]
}

/**
 * Git 의 sh 에 넘길 홈 — Git Bash 와 같은 규칙(HOME → HOMEDRIVE+HOMEPATH 가 폴더면 그것 → USERPROFILE).
 * sh 를 직접 띄우면 HOME 이 없을 때 sh 가 HOMEPATH 를 그 PC 의 코드 페이지로 읽어, 그 코드 페이지에 없는 글자(영어 Windows 의 한글 이름 등)가 깨진다.
 */
export function windowsHome(env, isDir) {
  if (env.HOME) return env.HOME
  const network = env.HOMEDRIVE && env.HOMEPATH ? env.HOMEDRIVE + env.HOMEPATH : ''
  if (network && isDir(network)) return network
  return env.USERPROFILE || null
}
const isDir = path => { try { return statSync(path).isDirectory() } catch { return false } }

let found
function shell() {
  if (found) return found
  const shOnPath = spawnSync('sh', ['-c', 'exit 0'], { stdio: 'ignore' }).status === 0
  let gitExecPath = null
  if (process.platform === 'win32' && !shOnPath) {
    const git = spawnSync('git', ['--exec-path'], { encoding: 'utf8' })
    if (git.status === 0) gitExecPath = git.stdout.trim()
  }
  found = findShell(process.platform, { shOnPath, gitExecPath, exists: existsSync })
    ?? stop('Git for Windows 를 설치하세요. https://git-scm.com/download/win')
  return found
}

/** 자식 프로세스의 환경 — 찾은 셸과 Git 도구의 폴더를 PATH 앞에 더한다(tar·coreutils · curl). Windows 는 변수 이름이 Path 일 수 있어 실제 이름을 찾는다 */
function childEnv(extra = {}) {
  const key = Object.keys(process.env).find(k => k.toUpperCase() === 'PATH') ?? 'PATH'
  const home = process.platform === 'win32' ? windowsHome(process.env, isDir) : null
  return { ...process.env, ...(home ? { HOME: home } : {}), ...extra, [key]: [...shell().prepend, ...extraPath, process.env[key] ?? ''].join(delimiter) }
}
// 이 실행에서만 자식 프로세스 PATH 에 더하는 폴더 — winget 이 깐 jq 는 새로 여는 터미널에서만 PATH 에 보인다
const extraPath = []

/**
 * Windows 명령줄에 인자 하나를 적는 꼴 — 늘 큰따옴표로 감싼다. Git 의 sh(MSYS)는 Windows 프로세스가 넘긴 명령줄을 스스로 다시 나누면서
 * 감싸지 않은 인자의 작은따옴표를 인용 부호로 읽고(it's → its, 뒤 인자까지 삼킨다) * ? [ 를 파일 이름으로 펼치고 @이름 을 파일 내용으로 바꾼다.
 * Node 는 공백·큰따옴표가 없는 인자를 감싸지 않아 보고 문장 같은 인자가 그대로 깨진다.
 */
export function winQuote(arg) {
  return '"' + String(arg).replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1') + '"'
}

/** 찾은 셸을 인자 목록으로 돌린다. Windows 는 명령줄을 직접 만든다(winQuote) */
function spawnSh(argv, options = {}) {
  const file = shell().sh, env = childEnv(options.env)
  if (process.platform !== 'win32') return spawnSync(file, argv, { ...options, env })
  return spawnSync(file, argv.map(winQuote), { ...options, env, argv0: winQuote(file), windowsVerbatimArguments: true })
}

/** 찾은 셸로 스크립트 한 줄을 돌린다. 인자는 문자열로 합치지 않고 "$@" 로 넘긴다 */
function sh(script, args = [], options = {}) {
  return spawnSh(['-c', script, 'sh', ...args], options)
}
const has = cmd => sh('command -v "$1"', [cmd], { stdio: 'ignore' }).status === 0

/**
 * winget 이 jq 를 두는 곳 — 링크 폴더, 링크를 만들 수 없는 PC 는 패키지 폴더. 없으면 null.
 * winget 은 LOCALAPPDATA 환경변수가 아니라 사용자 프로필에서 폴더를 정하므로 프로필 쪽도 보고, 기기 전체 설치(Program Files)도 본다.
 */
export function wingetJqDir(env, exists) {
  const programs = env.ProgramFiles ?? env.PROGRAMFILES
  const bases = [
    env.LOCALAPPDATA && win32.join(env.LOCALAPPDATA, 'Microsoft', 'WinGet'),
    env.USERPROFILE && win32.join(env.USERPROFILE, 'AppData', 'Local', 'Microsoft', 'WinGet'),
    programs && win32.join(programs, 'WinGet'),
  ].filter(Boolean)
  return bases.flatMap(base => [win32.join(base, 'Links'), win32.join(base, 'Packages', 'jqlang.jq_Microsoft.Winget.Source_8wekyb3d8bbwe')])
    .find(dir => exists(win32.join(dir, 'jq.exe'))) ?? null
}

/**
 * jq 가 없으면 OS 의 패키지 관리자로 설치한다. dir 은 이 실행의 PATH 에 더할 폴더(Windows — 새 터미널을 열어야 PATH 에 보인다).
 * 설치하지 못했거나 설치 뒤에도 찾지 못하면 멈춘다 — jq 없이 "연결됨"으로 넘어가면 dflow.sh 가 돌지 않는 반쪽 연결이 된다.
 */
export async function ensureJq({ platform, guided, has, exec, ask, env, exists, log }) {
  if (has('jq')) return { installed: false, dir: null }
  const again = '설치 뒤 IDE 를 다시 열고 요청을 새로 복사하세요.'
  const consent = async tool => {
    if (guided) return log('jq 가 없어 ' + tool + ' 로 설치합니다.')
    if (await ask('jq 가 필요합니다. ' + tool + ' 로 설치할까요? [y/N]') !== 'y') stop('jq 를 설치한 뒤 다시 실행하세요. ' + again)
  }
  if (platform === 'win32') {
    const manual = 'jq 가 필요합니다. PowerShell 에서 winget install jqlang.jq 를 실행하세요(winget 이 없으면 https://jqlang.org/download/). ' + again
    const present = wingetJqDir(env, exists)
    if (present) return { installed: false, dir: present }
    if (!has('winget')) stop(manual)
    await consent('winget')
    const code = exec(['winget', 'install', '--id', 'jqlang.jq', '-e', '--accept-source-agreements', '--accept-package-agreements', '--disable-interactivity'])
    const dir = wingetJqDir(env, exists)
    if (dir) return { installed: true, dir }
    if (code !== 0) stop('winget 으로 jq 를 설치하지 못했습니다. ' + manual)
    if (has('jq')) return { installed: true, dir: null }
    stop('jq 를 설치했지만 위치를 찾지 못했습니다. IDE 를 다시 열고 요청을 새로 복사하세요.')
  }
  if (platform === 'darwin') {
    const manual = 'jq 가 필요합니다. 터미널에서 brew install jq 를 실행하세요(Homebrew: https://brew.sh). ' + again
    if (!has('brew')) stop(manual)
    await consent('brew')
    if (exec(['brew', 'install', 'jq']) !== 0 || !has('jq')) stop('brew 로 jq 를 설치하지 못했습니다. ' + manual)
    return { installed: true, dir: null }
  }
  stop('jq 가 필요합니다. Ubuntu: sudo apt install jq · 그 밖의 배포판은 패키지 관리자로 jq 를 설치하세요. ' + again)
}

// Windows 에서 winget 은 앱 실행 별칭이라 Git 의 sh 를 거치지 않고 직접 부른다
const hasTool = cmd => process.platform === 'win32' && cmd === 'winget'
  ? spawnSync('winget', ['--version'], { stdio: 'ignore' }).status === 0 : has(cmd)
const installWith = argv => (process.platform === 'win32'
  ? spawnSync(argv[0], argv.slice(1), { stdio: 'inherit' }) : sh('exec "$@"', argv, { stdio: 'inherit' })).status ?? 1

/** 이미 깔렸지만 이 터미널의 PATH 에는 아직 없는 jq(IDE 를 다시 열기 전)를 이 실행에서 쓴다 */
function adoptJq() {
  if (process.platform !== 'win32' || has('jq')) return
  const dir = wingetJqDir(process.env, existsSync)
  if (dir) extraPath.push(dir)
}
let jqNote = ''
const noteJq = () => { if (jqNote) console.log(jqNote) }

// 승인 화면에 보여 줄 저장소 폴더 이름 — 제어 문자를 빼고 48자에서 자른다. 주소의 # 뒤에만 실려 서버로는 가지 않는다
function repoLabel(name) {
  const text = [...String(name ?? '').replace(/[\u0000-\u001f\u007f-\u009f]/g, '')].slice(0, 48).join('').trim()
  return text ? '.' + Buffer.from(text, 'utf8').toString('base64url') : ''
}

export function connection(origin, project, nonce, repo) {
  const url = new URL(origin)
  if (url.origin !== origin || !(url.protocol === 'https:' ||
    (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))
    || !uuid.test(project) || !/^[0-9a-f]{32}$/.test(nonce)) stop('내 PC 연결에서 새 명령을 복사하세요.')
  const prefix = randomBytes(6).toString('hex')
  const token = 'dflow_pat_' + prefix + '_' + randomBytes(32).toString('base64url')
  const hash = createHash('sha256').update(token).digest('hex')
  const receipt = createHash('sha256').update('dflow-pair:' + hash).digest('hex')
  return { token, prefix, receipt, link: origin + '/p/' + project + '/agents#dflow-pair=' + [nonce, prefix, hash].join('.') + repoLabel(repo) }
}

export function projectConfig(raw) {
  const config = JSON.parse(raw)
  if (!config || typeof config !== 'object' || Array.isArray(config) ||
    Object.keys(config).some(k => !['node', 'setup', 'test', 'build', 'start'].includes(k))) stop('.dflow/project.json 항목을 확인하세요.')
  if (config.node !== undefined && (!Number.isInteger(config.node) || config.node < 1)) stop('node에는 주 버전 숫자를 지정하세요.')
  if (config.setup !== undefined && !Array.isArray(config.setup)) stop('setup은 명령 배열이어야 합니다.')
  const commands = [...(config.setup ?? []), ...['test','build','start'].filter(k => k in config).map(k => config[k])]
  for (const args of commands) {
    if (!Array.isArray(args) || !args.length || !args.every(s => typeof s === 'string' && s && !/[\x00-\x1f\x7f]/.test(s))
      || !/^[a-zA-Z0-9._-]+$/.test(args[0])) stop('각 명령은 실행 파일과 인자 배열로 작성하세요.')
  }
  return config
}

// 도구는 셸의 exec 로 부른다 — Windows 에서 .cmd·.exe·sh 래퍼 가운데 무엇으로 깔렸든 셸이 찾는다
function run(args, options = {}) {
  const result = sh('exec "$@"', args, { stdio: 'inherit', ...options })
  if (result.status !== 0) stop(args[0] + ' 실행 실패. 위 안내를 확인한 뒤 다시 시도하세요.')
}

async function ask(prompt) {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  try { return (await rl.question(prompt + ' ')).trim() } finally { rl.close() }
}

async function prepare(initial) {
  const file = '.dflow/project.json'
  if (!existsSync(file)) return {}
  const config = projectConfig(readFileSync(file, 'utf8'))
  if (config.node && config.node !== Number(process.versions.node.split('.')[0])) stop('Node.js ' + config.node + ' 버전으로 전환하세요.')
  if (initial && config.setup?.length) {
    console.log('프로젝트 초기 설정 명령', JSON.stringify(config.setup, null, 2))
    if (await ask('신뢰하는 저장소에서 위 명령을 실행할까요? [y/N]') === 'y') {
      for (const args of config.setup) run(args)
    }
  }
  return config
}

function installationId(origin, project) {
  const dir = resolve(homedir(), '.dflow')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const path = resolve(dir, 'installation-id')
  try { writeFileSync(path, randomUUID(), { flag: 'wx', mode: 0o600 }) }
  catch (err) { if (err.code !== 'EEXIST') throw err }
  if (!lstatSync(path).isFile()) stop('PC 식별 파일을 확인하세요.')
  const id = readFileSync(path, 'utf8').trim()
  if (!uuid.test(id)) stop('PC 식별 파일을 확인하세요.')
  // 프로젝트 간에 동일한 기기 번호를 공유하지 않는다.
  const hex = createHash('sha256').update([id, origin, project].join('/')).digest('hex')
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20,32)].join('-')
}

export function localKey(raw, selected) {
  const env = new Map()
  for (const line of raw.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    // dflow.sh 의 load_dflow_env 와 같은 규칙. 뒤의 줄이 이기고, 따옴표 값은 첫 닫는 따옴표까지, 그 밖에는 공백 뒤의 # 부터 버린다.
    const match = /^\s*(?:export\s+)?(DFLOW_[A-Z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line)
    if (!match) continue
    const quoted = /^(['"])((?:(?!\1).)*)\1(?:\s+#.*)?$/.exec(match[2])
    env.set(match[1], quoted ? quoted[2] : match[2].replace(/\s+#.*$/, '').trim())
  }
  const origin = env.get('DFLOW_API_BASE'), project = env.get('DFLOW_PROJECT_ID')
  if (!origin || !project) stop('개발 폴더의 .env 연결 설정을 확인하세요.')
  connection(origin, project, '0'.repeat(32))
  const prefix = selected || env.get('DFLOW_AS')
  const tokens = (env.get('DFLOW_PATS') || env.get('DFLOW_PAT') || '').split(/[\s,]+/)
    .filter(t => /^dflow_pat_[a-zA-Z0-9]{12}_[a-zA-Z0-9_-]{20,}$/.test(t) && (!prefix || t.startsWith('dflow_pat_' + prefix + '_')))
  if (tokens.length !== 1) stop('내 PC 연결 키를 확인하세요. 키가 여러 개면 DFLOW_AS에 키의 12자리 접두어를 지정하세요.')
  return { origin, project, token: tokens[0] }
}

/** 점검을 보낸다. renew 면 죽은 키(만료·폐기 401, 다른 PC 의 키 409)에서 멈추지 않고 'dead' 를 돌려준다 — 부른 쪽이 키를 새로 만든다 */
async function diagnose({ origin, project, token }, { renew = false } = {}) {
  const os = osName(process.platform, release(), process.env)
  const checks = {
    git: has('git'), repo: spawnSync('git', ['rev-parse', '--show-toplevel'], { stdio: 'ignore' }).status === 0,
    kit: existsSync(script), claude: has('claude'), codex: has('codex'), jq: has('jq'), curl: has('curl'), tar: has('tar'),
  }
  console.log('PC 점검', os, '· 프로젝트', project)
  for (const [name, ok] of Object.entries(checks)) console.log(ok ? '✓' : '–', name)
  if (!checks.claude && !checks.codex) console.warn('개발 AI를 사용하려면 Claude Code 또는 Codex를 설치하고 로그인하세요.')
  const body = { project_id: project, installation_id: installationId(origin, project), os, checks }
  const res = await fetch(origin + '/api/v1/agent/diagnostics', {
    method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    redirect: 'error', signal: AbortSignal.timeout(10000), body: JSON.stringify(body),
  }).catch(() => stop('점검 전송 실패. 네트워크와 서버 주소를 확인하세요.'))
  if (renew && (res.status === 401 || res.status === 409)) return 'dead'
  if (res.status === 409) stop('다른 PC에서 등록한 키입니다. 이 PC에서 내 PC 연결로 새 키를 만드세요.')
  if (!res.ok) stop('점검 전송 실패 (' + res.status + '). 연결 키와 프로젝트 권한, 서버 버전을 확인하세요.')
  const result = await res.json()
  if (!result.ok) stop('점검 결과를 확인할 수 없습니다.')
  console.log('✓ 관리자 PC 점검에 전송했습니다.')
  if (!result.can_claim) console.warn('조회 전용 키입니다. 작업을 시작하려면 내 PC 연결로 다시 연결하세요.')
  return result.can_claim && checks.git && checks.repo && checks.kit && checks.jq && checks.curl && checks.tar && (checks.claude || checks.codex)
}

function readConnection() {
  if (!existsSync('.env') || !lstatSync('.env').isFile()) stop('연결된 프로젝트의 최상위 폴더에서 실행하세요.')
  return localKey(readFileSync('.env', 'utf8'), process.env.DFLOW_AS)
}

async function register(origin, project, nonce, guided) {
  const { token, prefix, receipt, link } = connection(origin, project, nonce, basename(process.cwd()))
  if (existsSync('.env') && (lstatSync('.env').isSymbolicLink() ||
    spawnSync('git', ['ls-files', '--error-unmatch', '.env'], { stdio: 'ignore' }).status === 0)) stop('.env가 링크이거나 Git 추적 중입니다. 먼저 저장소 설정을 확인하세요.')
  console.log('저장소', process.cwd(), '\n서버', origin, '\n프로젝트', project)
  console.log('킷 설치 시 .env, .claude 설정, Git 제외 규칙과 사용자 신호 훅이 변경될 수 있습니다.')
  console.log('관리자는 PC 이름, 프로젝트별 설치 번호, OS, 도구 설치 여부와 점검 시각을 확인할 수 있습니다.')
  if (!guided && await ask('이 저장소와 서버를 신뢰하고 연결할까요? [y/N]') !== 'y') return false
  const res = await fetch(origin + '/api/kit/connect.sh', { redirect: 'error', signal: AbortSignal.timeout(15000) })
  if (!res.ok) stop('서버에서 설치 파일을 받지 못했습니다.')
  const installer = await res.text()
  console.log('확인 번호', prefix, '\n명령을 복사한 브라우저에서 다음 주소를 열어 연결을 허용하세요.\n' + link)
  if (!noBrowser) {
    // 못 열어도 주소는 위에 출력했으므로 계속한다
    const browser = browserArgv(process.platform, link, process.platform === 'linux' && has('wslview'))
    if (process.platform === 'win32' || has(browser[0])) spawnSync(browser[0], browser.slice(1), { stdio: 'ignore', timeout: 5000 })
  }
  if (!guided) await ask('브라우저에서 연결을 허용한 뒤 여기서 Enter를 누르세요.')
  // 등록을 마친 뒤에만 실제 키로 인증한다. 브라우저 대기 시간은 인증 실패 횟수에 영향을 주지 않는다.
  for (const seconds of (guided ? [2, 3, 4, 5, 8, 10, 15, 20, 30, 30, 30] : [0, 3, 5, 10])) {
    await delay(seconds * 1000)
    const pending = await fetch(origin + '/api/kit/pairing', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prefix, receipt }),
      redirect: 'error', signal: AbortSignal.timeout(10000),
    })
    if (pending.status === 429) {
      const retry = Math.min(30, Math.max(1, Number(pending.headers.get('retry-after')) || 5))
      await delay(retry * 1000)
      continue
    }
    if (!pending.ok) stop('연결 승인 확인 실패 (' + pending.status + '). 서버 버전과 에이전트 API 설정을 확인하세요.')
    if (!(await pending.json()).approved) continue
    const me = await fetch(origin + '/api/v1/agent/me', {
      headers: { Authorization: 'Bearer ' + token }, redirect: 'error', signal: AbortSignal.timeout(10000),
    })
    if (me.status === 429) stop('연결 요청이 많습니다. 잠시 뒤 내 PC 연결에서 다시 시도하세요.')
    if (!me.ok) stop('연결 확인 실패 (' + me.status + '). 프로젝트의 에이전트 API 설정을 확인하세요.')
    const data = await me.json()
    if (data.token_prefix !== prefix || !data.projects?.some(p => p.id === project)) stop('연결한 계정의 프로젝트 권한을 확인하세요.')
    run(['sh', '-s', '--', '--server', origin, '--project', project], {
      stdio: ['pipe', 'inherit', 'inherit'], input: installer,
      // 키는 이 자식 프로세스의 환경에만 있다 — connect.sh 가 "터미널에서 unset 하세요" 안내를 내지 않게 표시한다
      env: { DFLOW_TOKEN: token, DFLOW_TOKEN_EPHEMERAL: '1' },
    })
    try { await diagnose({ origin, project, token }) }
    catch (e) { console.warn('연결은 완료했지만 PC 점검이 필요합니다.', e.message) }
    return true
  }
  stop('연결 시간이 지났습니다. 웹에서 새 실행 명령을 복사하세요.')
}

/** AI 경유 연결의 끝 — 내 작업을 실행기가 직접 출력한다(AI 의 셸에 sh·jq 가 없어도 같은 결과가 나오게) */
function myWork() {
  console.log('내 작업')
  if (spawnSh([script, 'list', '--scope', 'assigned'], { stdio: 'inherit' }).status !== 0) {
    console.warn('내 작업을 불러오지 못했습니다. 위 안내를 확인한 뒤 저장소에서 doctor 로 점검하세요.')
    process.exitCode = 1
  }
}

// 검증 스크립트가 브라우저를 띄우지 않게 한다. main 이 DFLOW_* 를 지우기 전에 읽어 둔다
let noBrowser = false

export async function main(args) {
  const guided = args.length === 4 && args[3] === '--guided'
  if (guided) args = args.slice(0, 3)
  if (Number(process.versions.node.split('.')[0]) < 20) stop('Node.js 20 이상을 사용하세요.')
  noBrowser = process.env.DFLOW_NO_BROWSER === '1'
  if (args.length === 1 && args[0] === '--diagnose') {
    adoptJq()
    if (!await diagnose(readConnection())) process.exitCode = 1
    return
  }
  if (args[0] === 'dflow') {
    // sh 가 PATH 에 없는 셸(Windows PowerShell 등)에서 dflow.sh 를 부르는 통과 명령. 환경변수(DFLOW_AS 등)는 그대로 넘긴다
    const top = spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' })
    if (top.status !== 0) stop('개발할 Git 저장소 안에서 실행하세요.')
    process.chdir(top.stdout.trim())
    if (!existsSync(script)) stop('먼저 웹의 내 PC 연결에서 실행 명령을 복사하세요.')
    adoptJq()
    process.exitCode = spawnSh([script, ...args.slice(1)], { stdio: 'inherit' }).status ?? 1
    return
  }
  if (!guided && !process.stdin.isTTY) stop('터미널에서 실행하세요.')
  if (args.length) {
    if (args.length !== 3) stop('내 PC 연결에서 명령 전체를 복사하세요.')
    connection(...args)
  }
  const missing = ['sh','git','curl','tar'].filter(tool => !has(tool))
  if (missing.length) stop('설치가 필요합니다. ' + missing.join(', '))
  const jq = await ensureJq({ platform: process.platform, guided, has: hasTool, exec: installWith, ask, env: process.env, exists: existsSync, log: console.log })
  if (jq.dir) {
    extraPath.push(jq.dir)
    // 이 실행은 위 폴더로 끝까지 돌지만, 사용자의 터미널과 AI 의 셸에는 IDE 를 다시 열어야 jq 가 보인다
    jqNote = (jq.installed ? 'jq 를 설치했습니다.' : 'jq 가 설치돼 있지만 이 터미널의 PATH 에는 아직 없습니다.') + ' 이 IDE 를 한 번 다시 열면 이후 명령에서 쓸 수 있습니다.'
  }
  for (const name of Object.keys(process.env)) if (name.startsWith('DFLOW_')) delete process.env[name]
  const repo = spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' })
  if (repo.status !== 0) {
    if (guided) stop('개발할 Git 저장소 안에서 실행하세요.')
    const from = await ask('기존 저장소 폴더 또는 복제할 HTTPS Git 주소를 입력하세요.')
    if (!from) return
    if (from.startsWith('https://')) {
      const url = new URL(from)
      if (url.username || url.password || url.search || url.hash) stop('인증 정보가 없는 Git 주소를 입력하세요.')
      const dest = await ask('새로 만들 폴더 이름')
      if (!dest || existsSync(dest)) stop('새 폴더를 지정하세요.')
      run(['git', 'clone', '--', url.href, resolve(dest)])
      process.chdir(dest)
    } else process.chdir(from)
    const top = spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' })
    if (top.status !== 0) stop('Git 저장소 안에서 실행하세요.')
    process.chdir(top.stdout.trim())
  } else process.chdir(repo.stdout.trim())
  console.log('✓ Git · jq · curl · tar\n개발 폴더', process.cwd())
  console.log('Claude Code', has('claude') ? '✓' : '미설치', '· Codex', has('codex') ? '✓' : '미설치')
  const config = guided ? {} : await prepare(args.length > 0)
  const env = existsSync('.env') && lstatSync('.env').isFile() ? readFileSync('.env','utf8') : ''
  if (args.length && /^\s*(?:export\s+)?DFLOW_PATS?\s*=\s*\S/m.test(env)) {
    if (guided) {
      // 같은 요청을 다시 붙여 넣은 경우 — 같은 서버·프로젝트면 키를 만들지 않고 점검만 한다
      const kept = '기존 연결이 있어 변경하지 않았습니다. 같은 프로젝트인지 확인한 후 doctor로 점검하세요.'
      let current
      try { current = localKey(env) } catch { stop(kept) }
      if (current.origin !== args[0] || current.project !== args[1]) stop(kept)
      if (!existsSync(script)) stop(kept)
      console.log('이미 연결된 저장소입니다. 연결은 바꾸지 않고 점검만 합니다.')
      if (await diagnose(current, { renew: true }) !== 'dead') {
        myWork()
        return noteJq()
      }
      // 같은 서버·프로젝트의 키가 죽은 경우만 여기로 온다. 점검에서 멈추면 "새로 연결하세요"를 따라도 같은 자리로 돌아온다
      console.log('기존 연결 키를 쓸 수 없습니다(만료·폐기됐거나 다른 PC 의 키). 이 PC 의 키를 새로 만듭니다.')
    } else if (await ask('기존 연결 키가 있습니다. 교체하려면 replace를 입력하세요. 그 외에는 취소합니다.') !== 'replace') return
  }
  if (args.length) {
    if (!await register(...args, guided)) return
    if (guided) { myWork(); return noteJq() }
  } else {
    if (!existsSync(script)) stop('먼저 웹의 내 PC 연결에서 실행 명령을 복사하세요.')
    await diagnose(readConnection())
    run(['sh', script, 'doctor', '--strict'])
  }
  noteJq()
  console.log('1 내 작업 확인   2 자동 작업   3 팀 개발 도움말   4 Codex로 내 작업 확인   Enter 종료')
  console.log('자동 작업과 팀 개발은 맡긴 작업을 가져옵니다. 기존 승인 작업이 병합될 수 있습니다.')
  for (const k of ['test','build','start']) if (config[k]) console.log(k, JSON.stringify(config[k]))
  const mode = await ask('실행할 번호 또는 명령 이름')
  if (['test','build','start'].includes(mode) && config[mode]) run(config[mode])
  else if (mode === '4') run(['codex', 'Read .claude/skills/dflow-work/SKILL.md. List my assigned D\'Flow work in Korean using dflow.sh list --scope assigned. If this shell has no sh (Windows PowerShell), call the same command as: node "$HOME/.dflow/agent.mjs" dflow list --scope assigned. Do not print credentials, claim work or modify files.'])
  else if (['1','2','3'].includes(mode)) {
    if (!has('claude')) stop('Claude Code를 설치하고 로그인한 뒤 실행기를 다시 여세요.')
    // Git Bash 는 / 로 시작하는 인자를 Windows 경로로 바꾼다 — 슬래시 명령이 깨지지 않게 그 변환을 끈다
    run(['claude', { 1: '/dflow-work', 2: '/dflow-poll', 3: '/dflow-team help' }[mode]], { env: { MSYS_NO_PATHCONV: '1' } })
  }
}

if (process.argv[1] && existsSync(process.argv[1]) && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main(process.argv.slice(2)).catch(error => { console.error('✗', error.message); process.exitCode = 1 })
}
