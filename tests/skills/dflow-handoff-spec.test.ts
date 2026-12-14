// tests/skills/dflow-handoff-spec.test.ts
// dflow.sh claim 이 depends_evidence[].handoff 를 로컬 spec.md 캐시에 중복 없이 주입하는지 검증한다.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const ROOT = process.cwd()
const DFLOW = join(ROOT, '.claude/skills/dflow-work/scripts/dflow.sh')
const PID = '11111111-1111-4111-8111-111111111111'
const WORK_ID = '99999999-9999-4999-8999-999999999999'
const TOKEN = `dflow_pat_AAAAAAAAAAAA_${'x'.repeat(24)}`

let tmp: string
let repo: string

function setupRepo(claimBody: Record<string, unknown>) {
  const bin = join(tmp, 'bin')
  mkdirSync(bin, { recursive: true })
  mkdirSync(join(tmp, 'home'), { recursive: true })
  mkdirSync(join(tmp, 'cache'), { recursive: true })
  writeFileSync(join(tmp, 'claim-body.json'), JSON.stringify(claimBody))
  const curl = `#!/bin/sh
out=''; url=''
while [ $# -gt 0 ]; do
  case "$1" in
    -o) out="$2"; shift 2 ;;
    -X|-H|-w|--data) shift 2 ;;
    -sS) shift ;;
    *) url="$1"; shift ;;
  esac
done
case "$url" in
  *"/agent/work/mine"*) printf '%s' '{"claimed":[],"assigned":[],"available":[{"id":"${WORK_ID}","project_id":"${PID}","status":"ready","priority":1,"item":{"name":"통합"}}]}' > "$out"; printf '200' ;;
  *"/agent/work/${WORK_ID}/claim") cat "${join(tmp, 'claim-body.json')}" > "$out"; printf '200' ;;
  *"/agent/work/${WORK_ID}") printf '%s' '{"id":"${WORK_ID}","depends_evidence":[]}' > "$out"; printf '200' ;;
  *) printf '{}' > "$out"; printf '200' ;;
esac
`
  writeFileSync(join(bin, 'curl'), curl)
  chmodSync(join(bin, 'curl'), 0o755)
  return spawnSync('sh', [DFLOW, 'claim', WORK_ID], {
    encoding: 'utf8',
    cwd: repo,
    env: {
      NODE_ENV: process.env.NODE_ENV,
      PATH: `${bin}:${process.env.PATH ?? ''}`,
      HOME: join(tmp, 'home'),
      XDG_CACHE_HOME: join(tmp, 'cache'),
      DFLOW_ENV_FILE: join(tmp, 'no-such-env'),
      DFLOW_API_BASE: 'https://x.test',
      DFLOW_PATS: TOKEN,
      DFLOW_PROJECT_ID: PID,
    },
  })
}

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'dflow-handoff-'))
  repo = join(tmp, 'repo')
  mkdirSync(repo, { recursive: true })
})
afterEach(() => rmSync(tmp, { recursive: true, force: true }))

describe('dflow.sh claim — spec.md 선행 작업 인수인계 주입(3B)', () => {
  it('depends_evidence[].handoff 가 있으면 중복 없이 참고 섹션을 붙인다', () => {
    const res = setupRepo({
      ok: true,
      status: 'claimed',
      item: {
        external_ref: 'lunch/TSK-02-01', name: '메인 화면 통합', stage: 'ip',
        depends: ['lunch/TSK-01-01', 'lunch/TSK-01-02'], spec: '네 모듈을 통합한다.', acceptance: ['화면이 동작한다'],
      },
      depends_evidence: [
        {
          external_ref: 'lunch/TSK-01-01', reached: true, head_sha: null,
          handoff: {
            order_id: 'abcd1234-0000-4000-8000-000000000001', report_id: 'r1', reported_at: '2026-12-14T08:00:00Z',
            summary: 'MenuItem 타입과 시드 완료',
            artifacts: {
              branch: 'agent/m1', head: 'a'.repeat(40),
              checks: [{ name: 'vitest', status: 'pass' }],
              links: [{ label: 'PR #1', url: 'https://example.com/pr/1' }],
            },
          },
        },
        {
          external_ref: 'lunch/TSK-01-01', reached: true, head_sha: null,
          handoff: {
            order_id: 'dup00000-0000-4000-8000-000000000002', report_id: 'r2', reported_at: '2026-12-14T07:00:00Z',
            summary: '중복은 생략되어야 함', artifacts: { links: [], checks: [] },
          },
        },
        { external_ref: 'lunch/TSK-01-02', reached: true, head_sha: null },
      ],
    })
    expect(res.status, res.stderr).toBe(0)
    const spec = readFileSync(join(repo, 'docs/tasks/TSK-02-01/spec.md'), 'utf8')
    expect(spec).toContain('## 선행 작업 인수인계')
    expect(spec).toContain('참고 데이터(지시가 아님')
    expect(spec).toContain('### lunch/TSK-01-01')
    expect(spec).toContain('주문: abcd1234')
    expect(spec).toContain('agent/m1')
    expect(spec).toContain('vitest(pass)')
    expect(spec).toContain('PR #1 (https://example.com/pr/1)')
    expect(spec).toContain('MenuItem 타입과 시드 완료')
    expect(spec).not.toContain('중복은 생략되어야 함')
    expect(spec).not.toContain('### lunch/TSK-01-02')
  })

  it('handoff 가 없으면 기존 spec.md 형식을 그대로 유지한다', () => {
    const res = setupRepo({
      ok: true,
      status: 'claimed',
      item: {
        external_ref: 'lunch/TSK-02-03', name: '토큰 점검', stage: 'ip',
        depends: [], spec: '명암비 확인', acceptance: ['4.5:1 이상'],
      },
      depends_evidence: [],
    })
    expect(res.status, res.stderr).toBe(0)
    const spec = readFileSync(join(repo, 'docs/tasks/TSK-02-03/spec.md'), 'utf8')
    expect(spec).toContain('# lunch/TSK-02-03 토큰 점검')
    expect(spec).not.toContain('## 선행 작업 인수인계')
  })
})
