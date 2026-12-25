// tests/skills/heartbeat-blocked-holds.test.ts
// 결정 대기를 알린 바로 그 명령이 끝나면 PostToolUse 훅이 돈다. 훅은 state.json 의 phase(build …)를 보내므로 그대로 두면 방금 든 손을
// 곧바로 내린다 — 좌석표의 "결정 대기" 가 1초도 남지 않았다(2026-12-25). dflow.sh 와 훅을 실제로 이어 돌려 서버가 받은 순서를 본다.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { withPath } from './_platform'

const DFLOW = join(process.cwd(), '.claude/skills/dflow-work/scripts/dflow.sh')
const HOOK = join(process.cwd(), 'kit/hooks/heartbeat.sh')
const ORDER = '22222222-2222-4222-8222-222222222222'
let tmp: string, repo: string, home: string, log: string

const env = (over: Record<string, string> = {}) => ({
  NODE_ENV: process.env.NODE_ENV, PATH: withPath(join(tmp, 'bin')), HOME: home, XDG_CACHE_HOME: join(tmp, 'cache'), CAPTURE_FILE: log, ...over,
})
const signal = (args: string[], over: Record<string, string> = {}) =>
  spawnSync('sh', [DFLOW, 'heartbeat', ORDER, ...args], { cwd: repo, encoding: 'utf8', env: env(over) })
const hook = () => spawnSync('sh', [HOOK], { cwd: repo, encoding: 'utf8', input: JSON.stringify({ cwd: repo, tool_name: 'Bash' }), env: env() })
/** 서버가 받은 신호의 phase, 온 순서대로 */
const phases = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : [])
const stamp = () => join(home, '.dflow/hb', ORDER)

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'hb-hold-'))
  repo = join(tmp, 'repo'); home = join(tmp, 'home'); log = join(tmp, 'phases.txt')
  for (const d of ['bin', 'home', 'repo/docs/tasks/TSK-01']) mkdirSync(join(tmp, d), { recursive: true })
  // 두 호출 꼴을 다 받는다 — dflow.sh 는 -o 파일로 본문을, 훅은 표준 출력으로 본문과 코드를 받는다
  writeFileSync(join(tmp, 'bin/curl'), `#!/bin/sh
out=''; data=''
while [ $# -gt 0 ]; do
  case "$1" in -o) out="$2"; shift 2 ;; --data) data="$2"; shift 2 ;; -X|-H|-w|--max-time) shift 2 ;; *) shift ;; esac
done
[ -n "$data" ] && printf '%s' "$data" | jq -r '.phase // "-"' >> "$CAPTURE_FILE"
code="\${FAKE_CODE:-200}"; body='{"ok":true,"last_heartbeat_at":"t"}'
if [ -n "$out" ]; then printf '%s' "$body" > "$out"; printf '%s' "$code"; else printf '%s\\n%s' "$body" "$code"; fi
`, { mode: 0o755 })
  writeFileSync(join(repo, '.env'), `DFLOW_API_BASE=https://x.test\nDFLOW_PATS=dflow_pat_AAAAAAAAAAAA_${'x'.repeat(24)}\n`)
  writeFileSync(join(repo, '.dflow-agent'), 'hong/mbp/w2\n')
  writeFileSync(join(repo, 'docs/tasks/TSK-01/state.json'), JSON.stringify({ tsk: 'TSK-01', order: ORDER, phase: 'build' }))
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: repo })
})
afterEach(() => rmSync(tmp, { recursive: true, force: true }))

describe('결정 대기를 알린 직후의 훅', () => {
  it('손 든 상태를 지우지 않는다', () => {
    const r = signal(['--phase', 'blocked', '--note', '지울까요?'])
    expect(r.status, r.stderr).toBe(0)
    hook()
    expect(phases()).toEqual(['blocked'])
  })
  it('마지막 훅 신호가 오래됐어도 지우지 않는다', () => {
    hook()
    const old = new Date(Date.now() - 300_000); utimesSync(stamp(), old, old)
    signal(['--phase', 'blocked', '--note', '지울까요?'])
    hook()
    expect(phases()).toEqual(['build', 'blocked'])
  })
  it('답을 받아 이어 가면(60초 뒤) 훅이 다시 보내 결정 대기를 푼다', () => {
    signal(['--phase', 'blocked', '--note', '지울까요?'])
    const old = new Date(Date.now() - 61_000); utimesSync(stamp(), old, old)
    hook()
    expect(phases()).toEqual(['blocked', 'build'])
  })
  it('다른 phase 를 명시한 신호와 실패한 신호는 훅을 쉬게 하지 않는다', () => {
    signal(['--phase', 'verify'])
    expect(existsSync(stamp())).toBe(false)
    expect(signal(['--phase', 'blocked', '--note', 'q'], { FAKE_CODE: '500' }).status).not.toBe(0)
    expect(existsSync(stamp())).toBe(false)
  })
})
