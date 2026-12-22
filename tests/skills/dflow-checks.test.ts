// tests/skills/dflow-checks.test.ts
// 검사 결과가 승인 화면까지 흐르는지 — dflow.sh check 가 돌린 결과를 기록하고, done 이 그 기록을 evidence.checks 로 싣는다.
// 서버와 승인 화면은 처음부터 이 칸을 받았지만 킷이 채우지 않아, 검토자는 요약 글만 보고 승인했다(2026-12-22 실측:
// 명세의 테스트 명령이 다른 PC 에서 실패한다는 사실이 요약 끝에 적혔고 그대로 승인됐다).
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { withPath } from './_platform'

const ROOT = process.cwd()
const DFLOW = join(ROOT, '.claude/skills/dflow-work/scripts/dflow.sh')
const PID = '11111111-1111-4111-8111-111111111111'
const WORK_ID = '99999999-9999-4999-8999-999999999999'
const TOKEN = `dflow_pat_AAAAAAAAAAAA_${'x'.repeat(24)}`

let tmp: string
let repo: string

const git = (...args: string[]) => {
  const r = spawnSync('git', args, { cwd: repo, encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`)
  return r.stdout.trim()
}

function commit(file: string, body: string, message: string) {
  mkdirSync(join(repo, file, '..'), { recursive: true })
  writeFileSync(join(repo, file), body)
  git('add', file)
  git('commit', '-q', '-m', message)
  git('push', '-q', 'origin', 'HEAD')
}

function dflow(...args: string[]) {
  return spawnSync('sh', [DFLOW, ...args], {
    encoding: 'utf8',
    cwd: repo,
    env: {
      NODE_ENV: process.env.NODE_ENV,
      PATH: withPath(join(tmp, 'bin')),
      HOME: join(tmp, 'home'),
      XDG_CACHE_HOME: join(tmp, 'cache'),
      DFLOW_ENV_FILE: join(tmp, 'no-such-env'),
      DFLOW_API_BASE: 'https://x.test',
      DFLOW_PATS: TOKEN,
      DFLOW_PROJECT_ID: PID,
      DFLOW_HINTS: '0',
    },
  })
}

/** done 이 서버로 보낸 완료 보고 본문. 보내지 않았으면 null */
function reported(): { summary: string; evidence: { checks?: Array<{ name: string; status: string }>; head_sha?: string } } | null {
  const file = join(tmp, 'report-body.json')
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null
}

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'dflow-checks-'))
  repo = join(tmp, 'repo')
  for (const d of ['bin', 'home', 'cache', 'repo']) mkdirSync(join(tmp, d), { recursive: true })
  // 보고 요청의 본문만 파일로 남기는 가짜 curl
  writeFileSync(join(tmp, 'bin', 'curl'), `#!/bin/sh
out=''; url=''; data=''
while [ $# -gt 0 ]; do
  case "$1" in
    -o) out="$2"; shift 2 ;;
    --data) data="$2"; shift 2 ;;
    -X|-H|-w) shift 2 ;;
    -sS) shift ;;
    *) url="$1"; shift ;;
  esac
done
case "$url" in
  *"/agent/work/${WORK_ID}/report") printf '%s' "$data" > "${join(tmp, 'report-body.json')}"; printf '{"ok":true}' > "$out"; printf '200' ;;
  *) printf '{}' > "$out"; printf '200' ;;
esac
`)
  chmodSync(join(tmp, 'bin', 'curl'), 0o755)
  spawnSync('git', ['init', '-q', '--bare', join(tmp, 'origin.git')])
  git('init', '-q', '-b', 'agent/99999999-x')
  git('config', 'user.email', 'a@example.org')
  git('config', 'user.name', 'a')
  git('config', 'commit.gpgsign', 'false')
  git('remote', 'add', 'origin', join(tmp, 'origin.git'))
  commit('src/a.txt', '1\n', '첫 커밋')
})
afterEach(() => rmSync(tmp, { recursive: true, force: true }))

describe('dflow.sh check — 검사 한 건을 돌려 기록한다', () => {
  it('통과한 검사는 exit 0 이고, done 이 그 결과를 evidence.checks 로 싣는다', () => {
    const run = dflow('check', WORK_ID, '--name', '단위 시험', '--', 'sh', '-c', 'echo 돌았다; exit 0')
    expect(run.status).toBe(0)
    expect(run.stdout).toContain('돌았다') // 명령의 출력은 그대로 보인다
    expect(run.stdout).toContain('검사 기록: 단위 시험 · 통과')
    const done = dflow('done', WORK_ID, '구현했다', '--auto-links')
    expect(done.status).toBe(0)
    const body = reported()!
    expect(body.evidence.head_sha).toBe(git('rev-parse', 'HEAD'))
    expect(body.evidence.checks).toHaveLength(1)
    expect(body.evidence.checks![0].name).toBe('단위 시험')
    expect(body.evidence.checks![0].status).toMatch(/^통과/)
  })

  it('이름을 주지 않으면 돌린 명령이 이름이다 — 검토자는 무엇을 돌렸는지 그대로 본다', () => {
    dflow('check', WORK_ID, '--', 'sh', '-c', 'exit 0')
    dflow('done', WORK_ID, '구현했다')
    expect(reported()!.evidence.checks![0].name).toBe('sh -c exit 0')
  })

  it('명령을 생략하면 저장소의 .dflow/project.json 의 test 를 돌린다 — PC 마다 다른 명령을 고르지 않는다', () => {
    commit('.dflow/project.json', JSON.stringify({ test: ['sh', '-c', 'echo 프로젝트검사'] }), '검사 명령')
    const run = dflow('check', WORK_ID)
    expect(run.status).toBe(0)
    expect(run.stdout).toContain('프로젝트검사')
    dflow('done', WORK_ID, '구현했다')
    expect(reported()!.evidence.checks![0].name).toBe('sh -c echo 프로젝트검사')
  })

  it('명령도 없고 project.json 의 test 도 없으면 돌리지 않고 무엇을 적어야 하는지 알린다', () => {
    const run = dflow('check', WORK_ID)
    expect(run.status).toBe(2)
    expect(run.stderr).toContain('.dflow/project.json')
    commit('.dflow/project.json', JSON.stringify({ test: 'npm test' }), '잘못된 형식')
    expect(dflow('check', WORK_ID).status).toBe(2) // 문자열 한 줄은 셸로 풀지 않는다
  })

  it('실패한 검사는 exit 1 이고 명령의 종료 코드를 기록한다', () => {
    const run = dflow('check', WORK_ID, '--name', '단위 시험', '--', 'sh', '-c', 'exit 3')
    expect(run.status).toBe(1)
    expect(run.stdout).toContain('검사 기록: 단위 시험 · 실패(exit 3)')
  })

  it('project.json 이 정한 node 주 버전과 다르면 결과에 그 사실이 남는다', () => {
    commit('.dflow/project.json', JSON.stringify({ node: 1, test: ['sh', '-c', 'exit 0'] }), '버전 지정')
    const run = dflow('check', WORK_ID)
    expect(run.stdout).toMatch(/node v\d+[^\n]*프로젝트 지정 1 과 다름/)
  })
})

describe('dflow.sh done — 검사 기록을 숨기고 보고할 수 없다', () => {
  it('마지막 결과가 실패인 검사가 있으면 보고를 거부한다', () => {
    dflow('check', WORK_ID, '--name', '단위 시험', '--', 'sh', '-c', 'exit 3')
    const done = dflow('done', WORK_ID, '구현했다', '--auto-links')
    expect(done.status).toBe(2)
    expect(done.stderr).toContain('단위 시험')
    expect(done.stderr).toContain('--allow-failed')
    expect(reported()).toBeNull()
  })

  it('--allow-failed 를 주면 실패를 실패로 적어 보고한다 — 검토자가 보고 판단한다', () => {
    dflow('check', WORK_ID, '--name', '단위 시험', '--', 'sh', '-c', 'exit 3')
    const done = dflow('done', WORK_ID, '구현했다', '--auto-links', '--allow-failed')
    expect(done.status).toBe(0)
    expect(reported()!.evidence.checks![0].status).toMatch(/^실패\(exit 3\)/)
  })

  it('같은 이름의 검사는 마지막 결과만 싣는다 — 고쳐서 다시 돌린 것이 이긴다', () => {
    dflow('check', WORK_ID, '--name', '단위 시험', '--', 'sh', '-c', 'exit 3')
    dflow('check', WORK_ID, '--name', '단위 시험', '--', 'sh', '-c', 'exit 0')
    dflow('check', WORK_ID, '--name', '린트', '--', 'sh', '-c', 'exit 0')
    expect(dflow('done', WORK_ID, '구현했다').status).toBe(0)
    const checks = reported()!.evidence.checks!
    expect(checks.map(c => c.name)).toEqual(['단위 시험', '린트'])
    expect(checks.every(c => c.status.startsWith('통과'))).toBe(true)
  })

  it('검사 뒤에 코드가 바뀌었으면 그 사실을 결과에 붙인다. 작업 기록(docs/tasks)만 바뀐 것은 세지 않는다', () => {
    dflow('check', WORK_ID, '--name', '단위 시험', '--', 'sh', '-c', 'exit 0')
    commit('docs/tasks/x/state.json', '{}', '상태 기록')
    dflow('done', WORK_ID, '구현했다')
    expect(reported()!.evidence.checks![0].status).not.toContain('이후 코드 변경')
    commit('src/a.txt', '2\n', '코드 변경')
    dflow('done', WORK_ID, '구현했다')
    expect(reported()!.evidence.checks![0].status).toContain('이후 코드 변경')
  })

  it('커밋하지 않은 변경 위에서 돌린 검사는 그렇게 적는다', () => {
    writeFileSync(join(repo, 'src/a.txt'), '고치는 중\n')
    dflow('check', WORK_ID, '--name', '단위 시험', '--', 'sh', '-c', 'exit 0')
    git('checkout', '--', 'src/a.txt')
    dflow('done', WORK_ID, '구현했다')
    expect(reported()!.evidence.checks![0].status).toContain('커밋 안 된 변경 포함')
  })

  it('이 저장소의 이력이 아닌 커밋에서 남은 기록은 싣지 않는다', () => {
    const file = join(tmp, 'cache', 'dflow', 'checks', `${WORK_ID}.jsonl`)
    mkdirSync(join(file, '..'), { recursive: true })
    writeFileSync(file, JSON.stringify({ name: '다른 클론', exit: 0, head: 'f'.repeat(40), env: '', dirty: false }) + '\n')
    const done = dflow('done', WORK_ID, '구현했다')
    expect(done.status).toBe(0)
    expect(reported()!.evidence.checks ?? []).toEqual([])
  })

  it('검사 기록이 하나도 없으면 보고는 하되, 검토자 화면에 어떻게 보이는지 알린다', () => {
    const done = dflow('done', WORK_ID, '문서만 고쳤다', '--auto-links')
    expect(done.status).toBe(0)
    expect(done.stderr).toContain('검사 기록 없이 보고합니다')
    expect(reported()!.summary).toBe('문서만 고쳤다')
  })

  it('모르는 옵션은 보고하지 않고 멈춘다', () => {
    expect(dflow('done', WORK_ID, '구현했다', '--auto-link').status).toBe(2)
    expect(reported()).toBeNull()
  })
})

// 작업 하나는 자기 브랜치에서만 검사된다. 기본 브랜치가 그사이 움직였거나 다른 작업이 승인을 기다리고 있으면
// 합쳐진 결과는 아무도 돌려 보지 않은 채 머지된다(2026-12-22 실측: 따로는 초록인 세 브랜치를 합치자 시험 1건이 깨졌다).
describe('dflow.sh rehearse — 합쳐질 상태를 미리 돌려 본다', () => {
  // 따로는 통과하고 합치면 실패하는 검사: a.txt 가 2 이면서 b.txt 가 있으면 실패
  const TEST = ['sh', '-c', '[ "$(cat src/a.txt)" != 2 ] || [ ! -f src/b.txt ]']
  const branch = () => git('branch', '--show-current')

  beforeEach(() => {
    // 기본 브랜치 main 을 만들고, 작업 브랜치는 그 위에서 a.txt 를 2 로 바꾼다
    commit('.dflow/project.json', JSON.stringify({ test: TEST }), '검사 명령')
    git('push', '-q', 'origin', 'HEAD:main')
    spawnSync('git', ['symbolic-ref', 'HEAD', 'refs/heads/main'], { cwd: join(tmp, 'origin.git') })
    commit('src/a.txt', '2\n', '작업')
  })

  /** 다른 사람이 원격 브랜치에 올린 커밋 — 별도 클론에서 만들어 push 한다 */
  function pushElsewhere(target: string, file: string, body: string, more: Record<string, string> = {}) {
    const other = join(tmp, 'other-' + target.replace(/\W/g, '-'))
    const run = (...args: string[]) => {
      const r = spawnSync('git', args, { cwd: other, encoding: 'utf8' })
      if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`)
    }
    spawnSync('git', ['clone', '-q', '--branch', 'main', join(tmp, 'origin.git'), other])
    run('config', 'user.email', 'b@example.org'); run('config', 'user.name', 'b'); run('config', 'commit.gpgsign', 'false')
    for (const [f, b] of Object.entries({ [file]: body, ...more })) {
      mkdirSync(join(other, f, '..'), { recursive: true })
      writeFileSync(join(other, f), b)
      run('add', f)
    }
    run('commit', '-q', '-m', '다른 사람의 작업'); run('push', '-q', 'origin', 'HEAD:' + target)
  }
  /** 보고를 마치고 승인을 기다리는 작업 브랜치가 tip 에 남기는 상태 파일 */
  const state = (id8: string, over: Record<string, string> = {}) => ({
    [`docs/tasks/${id8}/state.json`]: JSON.stringify({
      order: `${id8}-0000-4000-8000-000000000000`, phase: 'reported', api_base: 'https://x.test', ...over,
    }),
  })

  it('기본 브랜치와 합쳐도 통과하면 exit 0 이고 그 결과가 완료 보고에 실린다', () => {
    pushElsewhere('main', 'src/c.txt', 'x\n')
    const head = git('rev-parse', 'HEAD')
    const run = dflow('rehearse', WORK_ID)
    expect(run.status).toBe(0)
    expect(run.stdout).toContain('검사 기록: 통합 예행(origin/main) · 통과')
    expect(branch()).toBe('agent/99999999-x')
    expect(git('rev-parse', 'HEAD')).toBe(head) // 작업 브랜치는 그대로다 — 합친 커밋을 남기지 않는다
    expect(dflow('done', WORK_ID, '구현했다').status).toBe(0)
    expect(reported()!.evidence.checks!.map(c => c.name)).toEqual(['통합 예행(origin/main)'])
  })

  it('따로는 통과해도 합치면 실패하는 변경을 잡는다 — 보고 전에 드러난다', () => {
    expect(dflow('check', WORK_ID).status).toBe(0) // 내 브랜치만으로는 초록
    pushElsewhere('main', 'src/b.txt', 'x\n')
    const run = dflow('rehearse', WORK_ID)
    expect(run.status).toBe(1)
    expect(run.stdout).toContain('검사 기록: 통합 예행(origin/main) · 실패(exit 1)')
    expect(branch()).toBe('agent/99999999-x')
    expect(git('status', '--porcelain')).toBe('')
    const done = dflow('done', WORK_ID, '구현했다')
    expect(done.status).toBe(2)
    expect(done.stderr).toContain('통합 예행(origin/main)')
  })

  it('충돌하면 어느 파일인지 적고 작업 트리를 되돌린다', () => {
    pushElsewhere('main', 'src/a.txt', '9\n')
    const run = dflow('rehearse', WORK_ID)
    expect(run.status).toBe(1)
    expect(run.stdout).toContain('검사 기록: 통합 예행(origin/main) · 실패(충돌: src/a.txt)')
    expect(branch()).toBe('agent/99999999-x')
    expect(git('status', '--porcelain')).toBe('')
    expect(readFileSync(join(repo, 'src/a.txt'), 'utf8')).toBe('2\n')
  })

  it('승인을 기다리는 다른 작업 브랜치를 넘기면 그것까지 합쳐 돌린다', () => {
    pushElsewhere('agent/aaaaaaaa-other', 'src/b.txt', 'x\n')
    const run = dflow('rehearse', WORK_ID, 'origin/agent/aaaaaaaa-other')
    expect(run.status).toBe(1)
    expect(run.stdout).toContain('검사 기록: 통합 예행(origin/main + origin/agent/aaaaaaaa-other) · 실패(exit 1)')
    expect(branch()).toBe('agent/99999999-x')
  })

  it('--pending 은 승인을 기다리는 다른 작업 브랜치를 스스로 찾아 합친다 — 기본 브랜치만 합친 결과와 따로 적는다', () => {
    pushElsewhere('agent/aaaaaaaa-other', 'src/b.txt', 'x\n', state('aaaaaaaa'))
    const run = dflow('rehearse', WORK_ID, '--pending')
    expect(run.status).toBe(1)
    expect(run.stdout).toContain('검사 기록: 통합 예행(origin/main) · 통과')
    expect(run.stdout).toContain('검사 기록: 통합 예행(origin/main + origin/agent/aaaaaaaa-other) · 실패(exit 1)')
    expect(branch()).toBe('agent/99999999-x')
  })

  it('--pending 은 보고 전이거나, 다른 서버의 작업이거나, 상태 파일이 없는 브랜치는 합치지 않는다', () => {
    pushElsewhere('agent/bbbbbbbb-wip', 'src/b.txt', 'x\n', state('bbbbbbbb', { phase: 'build' }))
    pushElsewhere('agent/cccccccc-elsewhere', 'src/b.txt', 'x\n', state('cccccccc', { api_base: 'https://other.test' }))
    pushElsewhere('agent/dddddddd-manual', 'src/b.txt', 'x\n')
    const run = dflow('rehearse', WORK_ID, '--pending')
    expect(run.status).toBe(0)
    expect(run.stdout).toContain('검사 기록: 통합 예행(origin/main) · 통과')
    expect(run.stdout).not.toContain(' + ')
  })

  it('커밋하지 않은 변경이 있으면 아무것도 하지 않는다', () => {
    writeFileSync(join(repo, 'src/a.txt'), '고치는 중\n')
    const run = dflow('rehearse', WORK_ID)
    expect(run.status).toBe(2)
    expect(readFileSync(join(repo, 'src/a.txt'), 'utf8')).toBe('고치는 중\n')
    expect(branch()).toBe('agent/99999999-x')
  })
})
