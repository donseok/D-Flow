// tests/skills/jq-binary-windows.test.ts
// Windows 의 네이티브 jq.exe 는 출력 줄끝을 CRLF 로 바꾼다 — $(jq -r …) 로 받은 값 끝에 CR 이 붙어 주소·비교·spec.md 가 깨진다
// (2026-12-22 Windows 러너에서 확인: 착수가 만든 spec.md 의 모든 줄이 CRLF 였다). 킷 스크립트는 Windows 에서만 jq 를 -b 로 부른다.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { onWindows, withPath } from './_platform'

const ROOT = process.cwd()
const DFLOW = join(ROOT, '.claude/skills/dflow-work/scripts/dflow.sh')
const PID = '11111111-1111-4111-8111-111111111111'
const TOKEN = `dflow_pat_AAAAAAAAAAAA_${'x'.repeat(24)}`

let tmp: string
beforeEach(() => { tmp = mkdtempSync(join(tmpdir(), 'dflow-jqb-')) })
afterEach(() => rmSync(tmp, { recursive: true, force: true }))

/** 가짜 uname(커널 이름만 바꾼다)·가짜 curl·jq 를 감싼 기록기를 PATH 앞에 두고 dflow.sh list 를 돌린다 — jq 가 받은 첫 인자를 돌려준다 */
function firstArgs(kernel: string | null): string[] {
  const bin = join(tmp, 'bin'), log = join(tmp, 'jq.log')
  mkdirSync(bin, { recursive: true })
  const real = spawnSync('sh', ['-c', 'command -v jq'], { encoding: 'utf8' }).stdout.trim()
  expect(real).not.toBe('')
  const put = (name: string, body: string) => { writeFileSync(join(bin, name), body); chmodSync(join(bin, name), 0o755) }
  put('jq', `#!/bin/sh\nprintf '%s\\n' "$1" >> "$JQ_LOG"\nexec "$REAL_JQ" "$@"\n`)
  put('curl', `#!/bin/sh
out=''
while [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift 2 ;; -X|-H|-w|--data) shift 2 ;; *) shift ;; esac; done
printf '%s' '{"claimed":[],"assigned":[],"available":[{"id":"99999999-9999-4999-8999-999999999999","project_id":"${PID}","status":"ready","priority":1,"item":{"name":"통합"}}]}' > "$out"
printf '200'
`)
  if (kernel) put('uname', `#!/bin/sh\necho '${kernel}'\n`)
  const r = spawnSync('sh', [DFLOW, 'list'], {
    encoding: 'utf8', cwd: tmp,
    env: {
      NODE_ENV: process.env.NODE_ENV, PATH: withPath(bin), HOME: join(tmp, 'home'), XDG_CACHE_HOME: join(tmp, 'cache'), JQ_LOG: log, REAL_JQ: real,
      DFLOW_ENV_FILE: join(tmp, 'no-such-env'), DFLOW_API_BASE: 'https://x.test', DFLOW_PATS: TOKEN, DFLOW_PROJECT_ID: PID,
    },
  })
  expect(r.status, r.stdout + r.stderr).toBe(0)
  expect(r.stdout).toContain('통합')
  return existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []
}

describe('킷 스크립트는 Windows 에서 jq 를 -b 로 부른다', () => {
  it.each(['MINGW64_NT-10.0-26100', 'MSYS_NT-10.0-26100'])('커널이 %s 면 dflow.sh 의 모든 jq 호출 첫 인자가 -b 다', (kernel) => {
    const args = firstArgs(kernel)
    expect(args.length).toBeGreaterThan(0)
    expect([...new Set(args)]).toEqual(['-b'])
  }, 60_000)

  // 진짜 Windows 에서는 가짜 uname 없이도 -b 가 붙으므로 이 단언은 그 밖의 OS 에서만 뜻이 있다
  it.skipIf(onWindows)('그 밖의 OS 에서는 -b 를 붙이지 않는다', () => {
    const args = firstArgs(null)
    expect(args.length).toBeGreaterThan(0)
    expect(args).not.toContain('-b')
  }, 60_000)

  it('jq 를 부르는 킷 셸 스크립트는 모두 그 보호를 갖고 있다', () => {
    const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
      const p = join(dir, n)
      return statSync(p).isDirectory() ? walk(p) : [p]
    })
    // 킷에 실리는 스킬(scripts/kit-build.sh 의 목록)과 kit/ 의 셸 스크립트
    const shipped = ['dflow-work', 'dflow-dev', 'dflow-poll', 'dflow-merge', 'dflow-team', 'dflow-export', 'dflow-wbs-nlevel']
    const files = [...shipped.flatMap((s) => walk(join(ROOT, '.claude/skills', s))), ...walk(join(ROOT, 'kit'))].filter((f) => f.endsWith('.sh'))
    const callsJq = (src: string) => src.split('\n').some((l) => !l.trim().startsWith('#') && /(^|[^A-Za-z0-9_.-])jq\s+-|"\$JQ"/.test(l))
    const users = files.filter((f) => callsJq(readFileSync(f, 'utf8'))).map((f) => relative(ROOT, f).split('\\').join('/')).sort()
    expect(users).toEqual([
      '.claude/skills/dflow-poll/scripts/poll.sh',
      '.claude/skills/dflow-team/scripts/live-leads.sh',
      '.claude/skills/dflow-work/scripts/dflow.sh',
      'kit/connect.sh',
      'kit/hooks/heartbeat.sh',
      'kit/install.sh',
    ])
    for (const f of users) {
      const src = readFileSync(join(ROOT, f), 'utf8')
      expect(src.includes('jq() { command jq -b "$@"; }') || src.includes('JQB=-b'), f).toBe(true)
    }
    // 훅은 jq 를 "$JQ" 로 부른다 — 한 곳이라도 $JQB 가 빠지면 그 값에 CR 이 남는다
    const hook = readFileSync(join(ROOT, 'kit/hooks/heartbeat.sh'), 'utf8')
    expect(hook.match(/"\$JQ" (?!\$JQB )/g)).toBeNull()
  })
})
