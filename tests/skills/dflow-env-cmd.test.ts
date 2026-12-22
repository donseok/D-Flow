// tests/skills/dflow-env-cmd.test.ts
// `dflow.sh env <KEY>` 와 스킬 지시문의 .env 소싱 제거를 검증한다(스펙 §10.1 — 지시문의 소싱도 없앤다, P12).
// 지시문이 `set -a; . ./.env; set +a` 를 붙이라고 하면 에이전트가 그 줄을 그대로 실행해 앱용 .env 의 줄이 명령으로 돈다.
// 그래서 지시문은 dflow.sh 를 그냥 부르고, 셸에서 .env 의 값이 필요하면 `dflow.sh env <KEY>` 로 읽는다 — 토큰은 내지 않는다.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { withPath } from './_platform'

const ROOT = process.cwd()
const DFLOW = join(ROOT, '.claude/skills/dflow-work/scripts/dflow.sh')
const SECRET = 'x'.repeat(24)
const TOKEN = `dflow_pat_AAAAAAAAAAAA_${SECRET}`
const P = '11111111-1111-4111-8111-111111111111'
// 실행 환경의 DFLOW_ 값이 섞이면 「환경이 이긴다」 때문에 결과가 달라진다 — 떼어 낸다.
// (process.env 를 펼친 것이라 NODE_ENV 도 들어 있다 — next build 의 타입 검사가 ProcessEnv 꼴을 요구한다.)
const BASE_ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('DFLOW_'))) as NodeJS.ProcessEnv
// 다섯 KEY 와 토큰을 모두 담은 .env. 앱 설정 줄도 섞는다 — 셸로 실행하면 PWNED 가 생긴다.
const FULL_ENV = [
  'APP_NAME=My Portal App', 'EVIL=$(touch PWNED)',
  'DFLOW_API_BASE=https://x.test',
  `DFLOW_PATS=${TOKEN}`,
  `DFLOW_PAT=${TOKEN}`,
  `DFLOW_SECRET=${SECRET}`,
  `DFLOW_PROJECT_ID=${P}`,
  `DFLOW_PROJECT_MAP=docs/a=${P}`,
  'DFLOW_AS=AAAAAAAAAAAA',
  'DFLOW_AUTOMERGE=1',
].join('\n') + '\n'

let tmp: string, repo: string, bin: string, curlLog: string

const writeEnv = (body: string) => writeFileSync(join(repo, '.env'), body)

function run(args: string[], env: Record<string, string> = {}) {
  return spawnSync('sh', [DFLOW, ...args], {
    encoding: 'utf8',
    cwd: repo,
    env: {
      ...BASE_ENV,
      PATH: withPath(bin),
      HOME: join(tmp, 'home'),
      XDG_CACHE_HOME: join(tmp, 'cache'),
      ...env,
    },
  })
}

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'dflow-envcmd-'))
  repo = join(tmp, 'repo'); bin = join(tmp, 'bin'); curlLog = join(tmp, 'curl.log')
  for (const d of [repo, bin, join(tmp, 'home'), join(tmp, 'cache')]) mkdirSync(d, { recursive: true })
  // 가짜 curl — 불리면 기록만 남긴다. env 는 서버를 부르지 않아야 하므로 이 기록이 생기면 실패다.
  writeFileSync(join(bin, 'curl'), `#!/bin/sh\nprintf '%s\\n' "$*" >> "${curlLog}"\nexit 6\n`)
  chmodSync(join(bin, 'curl'), 0o755)
  writeEnv(FULL_ENV)
})
afterEach(() => rmSync(tmp, { recursive: true, force: true }))

describe('dflow.sh env <KEY> — .env 의 값을 실행 없이 읽는다', () => {
  it.each([
    ['DFLOW_API_BASE', 'https://x.test'],
    ['DFLOW_PROJECT_ID', P],
    ['DFLOW_PROJECT_MAP', `docs/a=${P}`],
    ['DFLOW_AS', 'AAAAAAAAAAAA'],
    ['DFLOW_AUTOMERGE', '1'],
  ])('env %s 는 .env 의 값을 한 줄로 찍는다', (key, value) => {
    const r = run(['env', key])
    expect(r.status).toBe(0)
    expect(r.stdout).toBe(value + '\n')
    expect(r.stderr).toBe('')
    expect(existsSync(join(repo, 'PWNED'))).toBe(false)   // .env 를 셸로 실행하지 않았다
  })

  it('없는 값은 빈 줄이다', () => {
    writeEnv('DFLOW_API_BASE=https://x.test\n')
    const r = run(['env', 'DFLOW_AUTOMERGE'])
    expect(r.status).toBe(0)
    expect(r.stdout).toBe('\n')
  })

  it('.env 가 아예 없어도 빈 줄이다', () => {
    rmSync(join(repo, '.env'))
    const r = run(['env', 'DFLOW_PROJECT_ID'])
    expect(r.status).toBe(0)
    expect(r.stdout).toBe('\n')
  })

  it.each(['DFLOW_PATS', 'DFLOW_PAT', 'DFLOW_SECRET', 'HOME', 'PATH', ''])('env %j 는 거부하고 아무 값도 내지 않는다', (key) => {
    const r = run(['env', key])
    expect(r.status).toBe(2)
    expect(r.stdout).toBe('')
    expect(r.stderr).toContain('토큰을 내지 않습니다')
    expect(r.stderr.trim().split('\n')).toHaveLength(1)
    expect(r.stdout + r.stderr).not.toContain(SECRET)
  })

  it('KEY 가 없으면 거부한 KEY 처럼 exit 2 다', () => {
    const r = run(['env'])
    expect(r.status).toBe(2)
    expect(r.stdout).toBe('')
    expect(r.stderr).toContain('토큰을 내지 않습니다')
    expect(r.stderr.trim().split('\n')).toHaveLength(1)
  })

  it('KEY 뒤에 인자가 더 붙으면 값을 내지 않고 exit 2 다', () => {
    const r = run(['env', 'DFLOW_AS', 'DFLOW_PATS'])
    expect(r.status).toBe(2)
    expect(r.stdout).toBe('')
    expect(r.stdout + r.stderr).not.toContain(SECRET)
  })

  it('토큰과 서버 주소가 없어도 동작하고 서버를 부르지 않는다', () => {
    writeEnv(`DFLOW_PROJECT_ID=${P}\n`)
    const r = run(['env', 'DFLOW_PROJECT_ID'])
    expect(r.status).toBe(0)
    expect(r.stdout).toBe(P + '\n')
    expect(existsSync(curlLog)).toBe(false)
  })

  it('토큰이 있어도 서버를 부르지 않는다', () => {
    const r = run(['env', 'DFLOW_API_BASE'])
    expect(r.status).toBe(0)
    expect(existsSync(curlLog)).toBe(false)
  })

  it('환경의 값이 .env 를 이긴다', () => {
    expect(run(['env', 'DFLOW_AS'], { DFLOW_AS: 'BBBBBBBBBBBB' }).stdout).toBe('BBBBBBBBBBBB\n')
  })

  it('Windows 편집기로 저장한 .env(BOM·CRLF)의 값도 CR 없이 찍는다', () => {
    writeEnv(`﻿DFLOW_AUTOMERGE=1\r\nDFLOW_API_BASE=https://x.test/\r\n`)
    expect(run(['env', 'DFLOW_AUTOMERGE']).stdout).toBe('1\n')
    expect(run(['env', 'DFLOW_API_BASE']).stdout).toBe('https://x.test/\n')
  })

  // 후속 F1 — 키 꼴 값의 가림은 허용된 KEY 모두에 걸린다. 문구는 KEY 에 맞아야 한다(DFLOW_AS 전용 「prefix 12자만」을 다른 KEY 에 내지 않는다).
  it.each(['DFLOW_API_BASE', 'DFLOW_PROJECT_ID', 'DFLOW_PROJECT_MAP', 'DFLOW_AUTOMERGE'])(
    'env %s 의 값 자리에 연결 키가 있으면 값을 찍지 않고 2 — 키는 DFLOW_PATS 에만 적으라고 한다', (key) => {
      writeEnv(`${key}=${TOKEN}\n`)
      const r = run(['env', key])
      expect(r.status).toBe(2)
      expect(r.stdout).toBe('')
      expect(r.stderr).toContain(`${key} 자리에 연결 키가 들어 있습니다`)
      expect(r.stderr).toContain('DFLOW_PATS 에만')
      expect(r.stderr).not.toContain('prefix 12자')
      expect(r.stderr.trim().split('\n')).toHaveLength(1)
      expect(r.stdout + r.stderr).not.toContain(SECRET)
      expect(r.stdout + r.stderr).not.toContain('dflow_pat_AAAAAAAAAAAA')
    })

  it('env DFLOW_AS 의 값이 연결 키면 지금처럼 prefix 12자만 적으라고 한다(값은 찍지 않고 2)', () => {
    writeEnv(`DFLOW_AS=${TOKEN}\n`)
    const r = run(['env', 'DFLOW_AS'])
    expect(r.status).toBe(2)
    expect(r.stdout).toBe('')
    expect(r.stderr).toContain('prefix 12자만')
    expect(r.stderr).not.toContain('DFLOW_PATS 에만')
    expect(r.stdout + r.stderr).not.toContain(SECRET)
  })

  it('사용법에 env 명령이 있다', () => {
    const r = run([])
    expect(r.status).toBe(2)
    expect(r.stderr).toMatch(/\n {2}env <KEY>\s/)
  })
})

describe('스킬 지시문의 .env 소싱 제거(스펙 §10.1)', () => {
  // .claude/skills/dflow-*/ 아래의 모든 .md·.sh(dflow-work/README.md 포함)와 kit/hooks/*.sh, 킷 안내서 kit/README.md, 킷 설치기 kit/install.sh.
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((n) => {
      const p = join(dir, n)
      return statSync(p).isDirectory() ? walk(p) : [p]
    })
  const skills = join(ROOT, '.claude/skills')
  const files = [
    ...readdirSync(skills).filter((n) => n.startsWith('dflow-')).flatMap((n) => walk(join(skills, n))),
    ...readdirSync(join(ROOT, 'kit/hooks')).map((n) => join(ROOT, 'kit/hooks', n)),
    join(ROOT, 'kit/README.md'),
    join(ROOT, 'kit/install.sh'),
  ]
    .filter((f) => /\.(md|sh)$/.test(f))
  const rel = (f: string) => relative(ROOT, f).split('\\').join('/') // Windows 의 경로 구분자를 맞춘다

  it('검사 대상에 세 지시문과 훅·킷 안내서·설치기가 들어 있다', () => {
    const names = files.map(rel)
    for (const f of [
      '.claude/skills/dflow-team/SKILL.md',
      '.claude/skills/dflow-merge/SKILL.md',
      '.claude/skills/dflow-work/SKILL.md',
      '.claude/skills/dflow-work/scripts/dflow.sh',
      'kit/hooks/heartbeat.sh',
      '.claude/skills/dflow-work/README.md',
      'kit/README.md',
      'kit/install.sh',
    ]) expect(names, f).toContain(f)
  })

  it('스킬 지시문과 스크립트 어디에도 .env 를 셸로 실행하는 줄이 없다', () => {
    for (const f of files) expect(readFileSync(f, 'utf8'), rel(f)).not.toMatch(/set -a;\s*\.\s|^\s*\.\s+(\.\/)?\.env\b/m)
  })

  it('지시문은 .env 를 스스로 읽는다고 적고, 값은 dflow.sh env 로 읽게 한다', () => {
    const team = readFileSync(join(skills, 'dflow-team/SKILL.md'), 'utf8')
    const work = readFileSync(join(skills, 'dflow-work/SKILL.md'), 'utf8')
    for (const t of [team, work]) {
      expect(t).toContain('`.env` 를 스스로 읽는다(셸로 실행하지 않는다)')
      expect(t).toContain('`dflow.sh env <KEY>` 로 읽는다')
    }
    expect(team).toContain('[ "$(.claude/skills/dflow-work/scripts/dflow.sh env DFLOW_AUTOMERGE)" = 1 ]')
    const merge = readFileSync(join(skills, 'dflow-merge/SKILL.md'), 'utf8')
    expect(merge).toContain('api=$(.claude/skills/dflow-work/scripts/dflow.sh env DFLOW_API_BASE); api=${api%/}')
  })

  // 후속 F1 — DFLOW_AS 에 키 전체가 들어 있으면 env 가 빈 값·2 로 끝난다. 지시문이 그것을 「DFLOW_AS 없음」으로 읽으면
  // 사람이 적어 둔 DFLOW_AS 를 조용히 무시하고 키를 자동으로 골라 .env 끝에 또 DFLOW_AS 를 덧붙인다.
  it('/dflow-team 키 판정은 env DFLOW_AS 가 실패하면 「없음」으로 보지 않고 멈춘다', () => {
    const team = readFileSync(join(skills, 'dflow-team/SKILL.md'), 'utf8')
    expect(team).toContain('`dflow.sh env DFLOW_AS` 가 0 이 아닌 코드로 끝나면 「없음」으로 보지 않고 멈춘다')
    expect(team).toContain('`AS_UNREADABLE`')
    // 표의 첫 행이 실패 갈래다 — 「있다」·「없다」 갈래보다 먼저 본다
    const row = team.indexOf('| 첫 줄이 `DFLOW_AS=ENV_FAILED`')
    expect(row).toBeGreaterThan(-1)
    expect(row).toBeLessThan(team.indexOf('| `DFLOW_AS` 가 있다(값이 비어 있지 않다)'))
    expect(row).toBeLessThan(team.indexOf('| 없고 토큰이 1개'))
  })

  it('/dflow-team 키 판정 블록을 돌리면 env 실패는 ENV_FAILED, 빈 값은 없음, prefix 는 그대로 찍힌다(키는 찍지 않는다)', () => {
    const team = readFileSync(join(skills, 'dflow-team/SKILL.md'), 'utf8')
    const m = team.match(/\((if as=\$\(\.claude\/skills\/dflow-work\/scripts\/dflow\.sh env DFLOW_AS\);[^\n]*?fi);/)
    expect(m, '키 판정 블록의 env DFLOW_AS 부분').not.toBeNull()
    const snippet = m![1]
    const scripts = join(repo, '.claude/skills/dflow-work/scripts')
    mkdirSync(scripts, { recursive: true })
    writeFileSync(join(scripts, 'dflow.sh'), readFileSync(DFLOW))
    chmodSync(join(scripts, 'dflow.sh'), 0o755)
    const sh = () => spawnSync('sh', ['-c', snippet], {
      encoding: 'utf8', cwd: repo,
      env: { ...BASE_ENV, PATH: withPath(bin), HOME: join(tmp, 'home'), XDG_CACHE_HOME: join(tmp, 'cache') },
    })
    writeEnv(`DFLOW_PATS=${TOKEN}\nDFLOW_AS=${TOKEN}\n`)
    const bad = sh()
    expect(bad.stdout).toBe('DFLOW_AS=ENV_FAILED\n')
    expect(bad.stdout + bad.stderr).not.toContain(SECRET)
    writeEnv(`DFLOW_PATS=${TOKEN}\n`)
    expect(sh().stdout).toBe('DFLOW_AS=없음\n')
    writeEnv(`DFLOW_PATS=${TOKEN}\nDFLOW_AS=AAAAAAAAAAAA\n`)
    expect(sh().stdout).toBe('DFLOW_AS=AAAAAAAAAAAA\n')
  })
})
