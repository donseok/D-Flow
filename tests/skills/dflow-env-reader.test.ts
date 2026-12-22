// tests/skills/dflow-env-reader.test.ts
// dflow.sh·poll.sh·heartbeat.sh 가 .env 를 셸로 실행하지 않고 DFLOW_ 줄만 읽는지 검증한다(스펙 §10.1, P12·P13).
// 실제 프로젝트 리포에는 앱용 .env 가 있다 — 그 줄이 명령으로 돌거나 토큰이 오류 문구로 찍히면 안 된다.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { withPath } from './_platform'

const ROOT = process.cwd()
const DFLOW = join(ROOT, '.claude/skills/dflow-work/scripts/dflow.sh')
const POLL = join(ROOT, '.claude/skills/dflow-poll/scripts/poll.sh')
const HOOK = join(ROOT, 'kit/hooks/heartbeat.sh')
const SCRIPTS = ['.claude/skills/dflow-work/scripts/dflow.sh', '.claude/skills/dflow-poll/scripts/poll.sh', 'kit/hooks/heartbeat.sh']
const TOKEN = `dflow_pat_AAAAAAAAAAAA_${'x'.repeat(24)}`
const P = '11111111-1111-4111-8111-111111111111', Q = '22222222-2222-4222-8222-222222222222'
const ME = '{"ok":true,"contract_version":"2.5","user_email":"me@x.test","token_name":"맥북","scopes":["work:read","work:claim"],"projects":[]}'
// 앱용 .env 가 섞인 저장소 — 셸로 실행하면 PWNED·PWNED2 가 생기고 `Portal: command not found` 가 찍힌다.
const APP_ENV = ['APP_NAME=My Portal App', 'EVIL=$(touch PWNED)', '`touch PWNED2`', '# 주석',
  'export DFLOW_API_BASE="https://x.test/"', `DFLOW_PATS = '${TOKEN}'`].join('\n')

let tmp: string, repo: string, bin: string, curlLog: string

const writeEnv = (body: string) => writeFileSync(join(repo, '.env'), body)
const logged = () => (existsSync(curlLog) ? readFileSync(curlLog, 'utf8') : '')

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
  tmp = mkdtempSync(join(tmpdir(), 'dflow-env-'))
  repo = join(tmp, 'repo'); bin = join(tmp, 'bin'); curlLog = join(tmp, 'curl.log')
  for (const d of [repo, bin, join(tmp, 'home'), join(tmp, 'cache')]) mkdirSync(d, { recursive: true })
  // 가짜 curl — 받은 인자를 한 줄로 남기고(Authorization 헤더 포함) dflow.sh 의 -o/-w 꼴로 답한다.
  writeFileSync(join(bin, 'curl'), `#!/bin/sh
printf '%s\\n' "$*" >> "${curlLog}"
out=''; url=''
while [ $# -gt 0 ]; do
  case "$1" in
    -o) out="$2"; shift 2 ;;
    -X|-H|-w|--data) shift 2 ;;
    -*) shift ;;
    *) url="$1"; shift ;;
  esac
done
[ -n "$out" ] || out=/dev/null   # heartbeat 훅은 -o 없이 본문을 표준출력으로 받는다
mine=\${FAKE_MINE:-}; [ -n "$mine" ] || mine='{"claimed":[],"assigned":[],"available":[]}'
case "$url" in
  */api/v1/agent/me) printf '%s' '${ME}' > "$out"; printf '200' ;;
  */api/v1/agent/work/mine*) printf '%s' "$mine" > "$out"; printf '200' ;;
  *) printf '{}' > "$out"; printf '200' ;;
esac
`)
  chmodSync(join(bin, 'curl'), 0o755)
})
afterEach(() => rmSync(tmp, { recursive: true, force: true }))

describe('load_dflow_env — .env 를 실행하지 않고 읽는다', () => {
  it('DFLOW_ 줄만 읽고 다른 줄은 실행하지 않는다', () => {
    writeEnv(APP_ENV)
    const r = run(['doctor'])
    expect(r.stderr).not.toMatch(/command not found/)
    expect(existsSync(join(repo, 'PWNED'))).toBe(false)
    expect(existsSync(join(repo, 'PWNED2'))).toBe(false)
    expect(r.stdout).toContain('base: https://x.test')
    expect(logged()).toContain(`Bearer ${TOKEN}`)
  })

  it('BOM 과 CRLF 로 저장된 .env 도 첫 줄부터 읽는다', () => {
    writeEnv(`﻿DFLOW_API_BASE=https://x.test\r\nDFLOW_PATS=${TOKEN}\r\n`)
    const r = run(['doctor'])
    expect(r.stdout).toContain('base: https://x.test')
    expect(logged()).toContain(`Bearer ${TOKEN} -H`)   // 헤더 끝에 CR 이 붙지 않는다
  })

  it('토큰 줄에 Bearer·공백이 섞여도 토큰이 화면에 찍히지 않는다', () => {
    // 공백만 섞인 줄을 셸로 실행하면 토큰이 명령 이름이 되어 `dflow_pat_…: command not found` 로 찍힌다.
    for (const line of [`DFLOW_PATS= Bearer ${TOKEN}`, `DFLOW_PATS= ${TOKEN}`]) {
      writeEnv(`DFLOW_API_BASE=https://x.test\n${line}\n`)
      const r = run(['doctor'])
      expect(r.stdout + r.stderr).not.toContain('x'.repeat(24))
    }
  })

  it('환경에 토큰이 있어도 .env 의 프로젝트 ID 는 읽는다', () => {
    writeEnv(`DFLOW_API_BASE=https://x.test\nDFLOW_PATS=dflow_pat_BBBBBBBBBBBB_${'y'.repeat(24)}\nDFLOW_PROJECT_ID=${P}\n`)
    const mine = { claimed: [], assigned: [], available: [
      { id: 'aaaaaaaa-0000-4000-8000-000000000001', project_id: P, status: 'ready', priority: 1, item: { name: '내 것' } },
      { id: 'bbbbbbbb-0000-4000-8000-000000000002', project_id: Q, status: 'ready', priority: 1, item: { name: '남의 것' } }] }
    const r = run(['list'], { DFLOW_PATS: TOKEN, FAKE_MINE: JSON.stringify(mine) })
    expect(logged()).toContain(`Bearer ${TOKEN}`)     // 환경의 토큰이 이긴다
    expect(r.stdout).toContain('내 것'); expect(r.stdout).not.toContain('남의 것')   // .env 의 프로젝트로 거른다
  })

  it('따옴표 한 쌍만 벗기고 값 안의 $·백틱·; 는 글자 그대로 둔다', () => {
    // DFLOW_AS 는 맞는 토큰이 없으면 doctor 가 그 값을 경고 줄에 그대로 찍는다 — 읽은 값을 보는 창구로 쓴다.
    writeEnv(`DFLOW_API_BASE=https://x.test\nDFLOW_PATS=${TOKEN}\nDFLOW_AS = "'$(touch PWNED3);\`id\`'"  \n`)
    const r = run(['doctor'])
    expect(existsSync(join(repo, 'PWNED3'))).toBe(false)
    expect(r.stdout).toContain("DFLOW_AS='$(touch PWNED3);`id`' 에 맞는 토큰이 없습니다")
  })

  it('문서가 안내하는 줄 끝 주석은 값에 들어가지 않는다(dflow-wbs references/dflow-integration.md)', () => {
    writeEnv([
      'DFLOW_API_BASE=https://x.test   # 서버',
      `DFLOW_PATS=${TOKEN}`,
      `DFLOW_PROJECT_ID=${P}             # 리포 전체가 한 프로젝트일 때`,
      `DFLOW_PROJECT_MAP=docs/c10=${Q}  # 모듈 폴더마다 프로젝트가 다를 때`,
    ].join('\n'))
    const mine = { claimed: [], assigned: [], available: [
      { id: 'aaaaaaaa-0000-4000-8000-000000000001', project_id: P, status: 'ready', priority: 1, item: { name: '단일 프로젝트' } },
      { id: 'bbbbbbbb-0000-4000-8000-000000000002', project_id: Q, status: 'ready', priority: 1, item: { name: '모듈 프로젝트' } }] }
    const r = run(['list'], { FAKE_MINE: JSON.stringify(mine) })
    expect(r.status).toBe(0)
    expect(r.stdout).toContain('단일 프로젝트'); expect(r.stdout).toContain('모듈 프로젝트')
    expect(logged()).toContain(' https://x.test/api/v1/agent/work/mine?scope=available&limit=100\n')   // 주소에 공백·# 이 섞이지 않는다
    expect(logged()).not.toContain('#')
  })

  describe('값 규칙(블록을 직접 돌려 읽은 값을 본다)', () => {
    const block = readFileSync(DFLOW, 'utf8').split('# >>> load_dflow_env')[1].split('# <<< load_dflow_env')[0]
    const shells = ['sh', ...(spawnSync('dash', ['-c', ':']).status === 0 ? ['dash'] : [])]
    const value = (shell: string, line: string) => {
      const f = join(tmp, 'unit.env')
      writeFileSync(f, `${line}\n`)
      const r = spawnSync(shell, ['-c', `${block}\nload_dflow_env "$1"; printf '[%s]' "\${DFLOW_X-unset}"`, 'unit', f],
        { encoding: 'utf8', cwd: tmp, env: { NODE_ENV: process.env.NODE_ENV, PATH: process.env.PATH ?? '' } })
      expect(r.stderr).toBe('')
      return r.stdout
    }
    it.each([
      ['DFLOW_X=   # 설명', '[]'],                       // 공백 뒤 # 은 주석 — 값이 빈다
      ['DFLOW_X=#abc', '[#abc]'],                         // 앞에 공백이 없는 # 은 글자
      ['DFLOW_X=a=b#c', '[a=b#c]'],
      ['DFLOW_X=a b\t# 설명', '[a b]'],                    // 탭 뒤 # 도 주석
      ['DFLOW_X="a # b"', '[a # b]'],                     // 따옴표 안의 # 은 글자
      ["DFLOW_X='a # b'   # 설명", '[a # b]'],            // 닫는 따옴표 뒤 주석은 버린다
      ['DFLOW_X="a b"   # 설명', '[a b]'],
      ['DFLOW_X="v"', '[v]'],
      ["DFLOW_X='v'", '[v]'],
      ['DFLOW_X=""', '[]'],
      ['DFLOW_X="a"b # 설명', '["a"b]'],                  // 닫는 따옴표 뒤에 다른 글자가 오면 따옴표 없는 규칙
      ['DFLOW_X = "$(touch PWNED4);`id`" # 설명', '[$(touch PWNED4);`id`]'],
    ])('%s → %s', (line, want) => {
      for (const sh of shells) expect(value(sh, line), sh).toBe(want)
      expect(existsSync(join(tmp, 'PWNED4'))).toBe(false)
    })
  })

  it('세 스크립트의 load_dflow_env 는 글자까지 같고, 셸로 .env 를 실행하는 줄은 없다', () => {
    const block = (f: string) => readFileSync(join(ROOT, f), 'utf8').split('# >>> load_dflow_env')[1]?.split('# <<< load_dflow_env')[0]
    const a = block(SCRIPTS[0])
    expect(a).toBeTruthy()
    expect(block(SCRIPTS[1])).toBe(a)
    expect(block(SCRIPTS[2])).toBe(a)
    for (const f of SCRIPTS) expect(readFileSync(join(ROOT, f), 'utf8')).not.toMatch(/set -a;\s*\./)
  })

  it('poll.sh 도 앱용 .env 줄을 실행하지 않고 DFLOW_ 값을 export 한다', () => {
    writeEnv(`${APP_ENV}\nDFLOW_PROJECT_ID=${P}\n`)
    // 가짜 dflow.sh — 받은 환경을 남기고 인증 실패(3)로 끝내 poll 루프를 한 바퀴에 멈춘다.
    const fake = join(bin, 'fake-dflow.sh'), seen = join(tmp, 'dflow-env.log')
    writeFileSync(fake, `#!/bin/sh\nprintf '%s|%s|%s\\n' "$DFLOW_API_BASE" "$DFLOW_PROJECT_ID" "$DFLOW_PATS" >> "${seen}"\nexit 3\n`)
    chmodSync(fake, 0o755)
    const r = spawnSync('sh', [POLL, '--until', 'none', '--interval', '1'], {
      encoding: 'utf8', cwd: repo,
      env: { NODE_ENV: process.env.NODE_ENV, PATH: withPath(bin), HOME: join(tmp, 'home'),
        XDG_CACHE_HOME: join(tmp, 'cache'), DFLOW_SH: fake, DFLOW_WATCH: '0' },
    })
    expect(r.status).toBe(3)
    expect(r.stderr).not.toMatch(/command not found/)
    expect(existsSync(join(repo, 'PWNED'))).toBe(false)
    expect(existsSync(join(repo, 'PWNED2'))).toBe(false)
    expect(readFileSync(seen, 'utf8')).toContain(`https://x.test/|${P}|${TOKEN}`)
  })

  it('heartbeat 훅도 앱용 .env 줄을 실행하지 않는다', () => {
    const git = (...a: string[]) => execFileSync('git', a, { cwd: repo, stdio: 'ignore' })
    git('init', '-q', '-b', 'main'); git('config', 'user.email', 't@t'); git('config', 'user.name', 't')
    writeEnv(APP_ENV)
    mkdirSync(join(repo, 'docs/tasks/TSK-01'), { recursive: true })
    writeFileSync(join(repo, 'docs/tasks/TSK-01/state.json'), JSON.stringify({ tsk: 'TSK-01', order: Q, phase: 'build' }))
    writeFileSync(join(repo, 'README'), 'x'); git('add', 'README'); git('commit', '-q', '-m', 'init')
    git('switch', '-q', '-c', 'agent/abcd1234-slug')
    const r = spawnSync('sh', [HOOK], {
      encoding: 'utf8', cwd: repo, input: JSON.stringify({ cwd: repo, tool_name: 'Bash' }),
      env: { NODE_ENV: process.env.NODE_ENV, PATH: process.env.PATH ?? '', HOME: join(tmp, 'home'), CURL: join(bin, 'curl') },
    })
    expect(r.status).toBe(0)
    expect(r.stderr).not.toMatch(/command not found/)
    expect(existsSync(join(repo, 'PWNED'))).toBe(false)
    expect(existsSync(join(repo, 'PWNED2'))).toBe(false)
    expect(logged()).toContain(`Bearer ${TOKEN}`)
    expect(logged()).toContain(`https://x.test/api/v1/agent/work/${Q}/heartbeat`)
  })
})
