// tests/skills/kit-pack.test.ts
// 킷 묶기(scripts/kit-pack.mjs)·킷 조립(scripts/kit-build.sh)·설치(kit/install.sh)의 실제 동작을 임시 폴더에서 돌려 본다.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const ROOT = process.cwd()
const NODE = process.execPath
const PACK = join(ROOT, 'scripts/kit-pack.mjs')

let tmp: string
let out: string // kit-build.sh 의 출력(= 풀어 놓은 킷)

/** which 로 찾은 명령을 심링크한 PATH 폴더 — 없는 명령은 일부러 빼서 "설치돼 있지 않은 PC" 를 흉내 낸다 */
function binWith(dir: string, names: string[]): string {
  mkdirSync(dir, { recursive: true })
  for (const n of names) {
    const r = spawnSync('sh', ['-c', `command -v ${n}`], { encoding: 'utf8' })
    const p = r.stdout.trim()
    if (r.status === 0 && p.startsWith('/')) symlinkSync(p, join(dir, n))
  }
  return dir
}

const BASIC = ['sh', 'cp', 'rm', 'mv', 'mkdir', 'cat', 'touch', 'chmod', 'grep', 'find', 'dirname', 'basename', 'date', 'tr', 'sed', 'head', 'ls', 'mktemp', 'wc', 'printf', 'env', 'uname', 'sort', 'cut', 'awk', 'ln', 'tail', 'pwd']

beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), 'dflow-kit-pack-'))
  out = join(tmp, 'kit')
  const r = spawnSync('sh', ['scripts/kit-build.sh', out], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, DFLOW_KIT_SOURCE: 'abc12345' } })
  expect(r.status, r.stderr).toBe(0)
})
afterAll(() => rmSync(tmp, { recursive: true, force: true }))

describe('kit-build.sh', () => {
  it('git 없이도 VERSION 을 쓴다', () => {
    expect(readFileSync(join(out, 'VERSION'), 'utf8')).toMatch(/^source: d-flow abc12345$/m)
    const bin = binWith(join(tmp, 'bin-nogit'), BASIC)
    const o2 = join(tmp, 'kit-nogit')
    const r = spawnSync('sh', [join(ROOT, 'scripts/kit-build.sh'), o2], { encoding: 'utf8', env: { ...process.env, PATH: bin } })
    expect(r.status, r.stderr).toBe(0)
    expect(readFileSync(join(o2, 'VERSION'), 'utf8')).toMatch(/^source: d-flow unknown$/m)
  })
})

describe('줄끝', () => {
  it('scripts 의 셸 스크립트는 Windows 체크아웃에서도 LF 로 남는다(CRLF 면 sh 가 첫 줄부터 깨져 킷을 묶지 못한다)', () => {
    const files = spawnSync('git', ['ls-files', 'scripts/*.sh'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim().split('\n')
    expect(files).toContain('scripts/kit-build.sh')
    const attrs = spawnSync('git', ['check-attr', 'eol', '--', ...files], { cwd: ROOT, encoding: 'utf8' }).stdout.trim().split('\n')
    expect(attrs).toEqual(files.map(f => `${f}: eol: lf`))
  })
})

describe('kit-pack.mjs', () => {
  it('묶음 파일을 상대 이름으로 만든다(Windows 의 GNU tar 는 C:\\… 의 C: 를 원격 호스트로 읽는다)', () => {
    const dist = join(tmp, 'dist-relative'), bin = join(tmp, 'bin-tar'), log = join(tmp, 'tar-args.log')
    mkdirSync(bin, { recursive: true })
    const real = spawnSync('sh', ['-c', 'command -v tar'], { encoding: 'utf8' }).stdout.trim()
    writeFileSync(join(bin, 'tar'), `#!/bin/sh\nprintf '%s\\n' "$@" > '${log}'\nexec '${real}' "$@"\n`, { mode: 0o755 })
    const r = spawnSync(NODE, [PACK], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, DFLOW_KIT_DIST: dist, PATH: `${bin}:${process.env.PATH}` } })
    expect(r.status, r.stderr).toBe(0)
    expect(existsSync(join(dist, 'dflow-kit.tgz'))).toBe(true)
    const args = readFileSync(log, 'utf8').trim().split('\n')
    expect(args[0]).toBe('czf')
    expect(args[1]).toBe('dflow-kit.tgz')
  })
  it('풀면 바로 쓸 수 있는 묶음과 VERSION 을 만든다', () => {
    const dist = join(tmp, 'dist-ok')
    const r = spawnSync(NODE, [PACK], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, DFLOW_KIT_DIST: dist, VERCEL_GIT_COMMIT_SHA: 'deadbeefcafe0000', DFLOW_KIT_SOURCE: '' } })
    expect(r.status, r.stderr).toBe(0)
    const names = spawnSync('tar', ['tzf', join(dist, 'dflow-kit.tgz')], { encoding: 'utf8' }).stdout.split('\n').map((s) => s.replace(/^\.\//, ''))
    for (const f of ['install.sh', 'connect.sh', 'VERSION', 'hooks/heartbeat.sh', 'skills/dflow-work/scripts/dflow.sh', 'worker-allow.json', '.env.example']) expect(names).toContain(f)
    expect(readFileSync(join(dist, 'VERSION'), 'utf8')).toContain('d-flow deadbeef')
    expect(readFileSync(join(dist, 'VERSION'), 'utf8')).not.toContain('deadbeefc')
    // 풀어서 install.sh 를 쓸 수 있는 꼴이어야 한다(감싸는 폴더 없음)
    const ex = join(tmp, 'extracted')
    mkdirSync(ex)
    expect(spawnSync('tar', ['xzf', join(dist, 'dflow-kit.tgz'), '-C', ex]).status).toBe(0)
    expect(existsSync(join(ex, 'install.sh'))).toBe(true)
  })

  it('connect.sh 를 kit-dist 에 늘 싣는다(서버가 /api/kit/connect.sh 로 내려 준다)', () => {
    const dist = join(tmp, 'dist-connect')
    const r = spawnSync(NODE, [PACK], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, DFLOW_KIT_DIST: dist } })
    expect(r.status, r.stderr).toBe(0)
    expect(readFileSync(join(dist, 'connect.sh'), 'utf8')).toBe(readFileSync(join(ROOT, 'kit/connect.sh'), 'utf8'))
    expect(readFileSync(join(dist, 'agent.mjs'), 'utf8')).toBe(readFileSync(join(ROOT, 'kit/agent.mjs'), 'utf8'))
    expect(readdirSync(dist).sort()).toEqual(['VERSION', 'agent.mjs', 'connect.sh', 'dflow-kit.tgz'])
  })

  it('connect.sh 가 빠진 킷은 조립·묶기 모두 실패한다(연결 명령이 404 인 서버를 내보내지 않는다)', () => {
    // 저장소를 임시 폴더에 옮겨 kit/connect.sh 만 뺀다 — kit-build.sh·kit-pack.mjs 는 자기 위치로 저장소 뿌리를 찾는다.
    const fake = join(tmp, 'root-noconnect')
    mkdirSync(join(fake, 'scripts'), { recursive: true })
    cpSync(join(ROOT, '.claude/skills'), join(fake, '.claude/skills'), { recursive: true })
    cpSync(join(ROOT, 'kit'), join(fake, 'kit'), { recursive: true })
    rmSync(join(fake, 'kit/connect.sh'))
    copyFileSync(join(ROOT, 'scripts/kit-build.sh'), join(fake, 'scripts/kit-build.sh'))
    copyFileSync(PACK, join(fake, 'scripts/kit-pack.mjs'))
    const env = { ...process.env, DFLOW_KIT_SOURCE: 'abc12345' }
    const build = spawnSync('sh', [join(fake, 'scripts/kit-build.sh'), join(tmp, 'out-noconnect')], { encoding: 'utf8', env })
    expect(build.status).not.toBe(0)
    expect(build.stderr).toContain('connect.sh')
    const dist = join(tmp, 'dist-noconnect')
    const pack = spawnSync(NODE, [join(fake, 'scripts/kit-pack.mjs')], { encoding: 'utf8', env: { ...env, DFLOW_KIT_DIST: dist } })
    expect(pack.status).toBe(1)
    expect(pack.stderr).toContain('connect.sh')
    expect(existsSync(join(dist, 'dflow-kit.tgz'))).toBe(false)
    // 조립 스크립트가 connect.sh 를 빠뜨려도(옛 판) 묶기가 스스로 막는다
    writeFileSync(join(fake, 'scripts/kit-build.sh'), '#!/bin/sh\nset -eu\nmkdir -p "$1"\necho "source: d-flow stub" > "$1/VERSION"\n')
    const pack2 = spawnSync(NODE, [join(fake, 'scripts/kit-pack.mjs')], { encoding: 'utf8', env: { ...env, DFLOW_KIT_DIST: dist } })
    expect(pack2.status).toBe(1)
    expect(pack2.stderr).toContain('connect.sh')
    expect(existsSync(join(dist, 'VERSION'))).toBe(false)
    // --soft 는 지금처럼 경고만 하고 넘어간다
    const soft = spawnSync(NODE, [join(fake, 'scripts/kit-pack.mjs'), '--soft'], { encoding: 'utf8', env: { ...env, DFLOW_KIT_DIST: dist } })
    expect(soft.status).toBe(0)
    expect(soft.stderr).toContain('connect.sh')
  })

  it('묶기에 실패하면 빌드를 실패시키고, --soft 와 DFLOW_KIT_SKIP 만 넘어간다', () => {
    const dist = join(tmp, 'dist-fail')
    const bin = binWith(join(tmp, 'bin-notar'), BASIC.concat(['git']))
    const env = { ...process.env, DFLOW_KIT_DIST: dist, PATH: bin }
    const hard = spawnSync(NODE, [PACK], { cwd: ROOT, encoding: 'utf8', env })
    expect(hard.status).toBe(1)
    expect(hard.stderr).toContain('tar')
    // 실패한 묶기가 반쯤 쓴 출력을 남기지 않는다
    expect(existsSync(join(dist, 'dflow-kit.tgz'))).toBe(false)
    expect(existsSync(join(dist, 'VERSION'))).toBe(false)
    const soft = spawnSync(NODE, [PACK, '--soft'], { cwd: ROOT, encoding: 'utf8', env })
    expect(soft.status).toBe(0)
    expect(soft.stderr).toContain('경고')
    expect(spawnSync(NODE, [PACK], { cwd: ROOT, encoding: 'utf8', env: { ...env, DFLOW_KIT_SKIP: '1' } }).status).toBe(0)
    expect(existsSync(join(dist, 'dflow-kit.tgz'))).toBe(false)
  })

  it('다시 묶을 때 이전 산출물을 새 것으로 바꾼다(임시 파일이 남지 않는다)', () => {
    const dist = join(tmp, 'dist-twice')
    const env = { ...process.env, DFLOW_KIT_DIST: dist }
    expect(spawnSync(NODE, [PACK], { cwd: ROOT, encoding: 'utf8', env }).status).toBe(0)
    expect(spawnSync(NODE, [PACK], { cwd: ROOT, encoding: 'utf8', env }).status).toBe(0)
    expect(readdirSync(dist).filter((n) => n.includes('.tmp'))).toEqual([])
  })
})

describe('install.sh', () => {
  it('--hooks 를 앞에 써도 받고, gh·node 가 없어도 설치한다', () => {
    const bin = binWith(join(tmp, 'bin-min'), BASIC.concat(['git', 'curl', 'jq']))
    const home = join(tmp, 'home')
    const target = join(tmp, 'target')
    mkdirSync(home, { recursive: true })
    mkdirSync(target, { recursive: true })
    expect(spawnSync('git', ['init', '-q', target]).status).toBe(0)
    const env = { ...process.env, PATH: bin, HOME: home }
    const r = spawnSync('sh', [join(out, 'install.sh'), '--hooks', target], { encoding: 'utf8', env })
    expect(r.status, r.stderr).toBe(0)
    expect(existsSync(join(target, '.claude/skills/dflow-work/scripts/dflow.sh'))).toBe(true)
    expect(existsSync(join(home, '.dflow/hooks/heartbeat.sh'))).toBe(true)
    const all = r.stdout + r.stderr
    expect(all).toMatch(/경고:.*gh/)
    expect(all).toMatch(/경고:.*node/)
    expect(all).not.toMatch(/set -a/)
    expect(all).toContain('dflow.sh doctor')
  })

  it('git·curl·jq 가 없으면 설치하지 않고 이유를 말한다', () => {
    const bin = binWith(join(tmp, 'bin-nojq'), BASIC.concat(['git', 'curl']))
    const target = join(tmp, 'target2')
    mkdirSync(target, { recursive: true })
    const r = spawnSync('sh', [join(out, 'install.sh'), target], { encoding: 'utf8', env: { ...process.env, PATH: bin, HOME: join(tmp, 'home2') } })
    expect(r.status).toBe(2)
    expect(r.stderr).toContain('jq')
    expect(existsSync(join(target, '.claude'))).toBe(false)
  })
})

describe('package.json', () => {
  it('빌드 앞에 킷을 묶는다', () => {
    const s = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).scripts
    expect(s.prebuild).toBe('node scripts/kit-pack.mjs')
    expect(s.predev).toBe('node scripts/check-env-target.mjs && node scripts/kit-pack.mjs --soft')
  })
  it('kit-dist 는 git 에 올리지 않는다', () => {
    expect(readFileSync(join(ROOT, '.gitignore'), 'utf8')).toMatch(/^\/kit-dist\/$/m)
  })
  it('서버리스 번들이 kit-dist 를 싣는다', () => {
    expect(readFileSync(join(ROOT, 'next.config.ts'), 'utf8')).toContain('"/api/kit/[file]": ["./kit-dist/**"]')
  })
})
