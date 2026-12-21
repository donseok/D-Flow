// 연결 명령 한 줄 — 같은 문자열이 zsh·bash·Git Bash·Windows PowerShell 5.1·PowerShell 7 에서 돌아야 한다.
// 이 PC 에 있는 셸 전부에서 실제로 돌려 본다(가짜 서버가 실행기 자리에 "받은 인자를 적는" 스텁을 준다).
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { spawn, spawnSync } from 'node:child_process'
import { createServer, type Server } from 'node:http'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PAIR_SCRIPT, pairingCommand } from '@/lib/domain/agentConnect'

const P = '11111111-1111-4111-8111-111111111111', N = 'a'.repeat(32)
const ALL = ['sh', 'bash', 'zsh', 'pwsh', 'powershell'] as const
const argvFor = (shell: string, command: string) =>
  shell === 'pwsh' || shell === 'powershell' ? ['-NoProfile', '-Command', command] : ['-c', command]
const present = (shell: string) => spawnSync(shell, argvFor(shell, 'exit 0'), { stdio: 'ignore' }).status === 0
const required = (process.env.DFLOW_REQUIRE_SHELLS ?? '').split(',').map(s => s.trim()).filter(Boolean)
// 러너가 요구한 셸은 없어도 목록에 남긴다 — 건너뛰지 않고 실패해야 "돌려 봤다"는 말이 거짓이 되지 않는다
const shells = ALL.filter(s => required.includes(s) || present(s))

// 실행기 자리의 스텁 — 받은 인자를 자기 옆의 argv.json 에 적는다
const STUB = `import { writeFileSync } from 'node:fs'
writeFileSync(new URL('./argv.json', import.meta.url), JSON.stringify(process.argv.slice(2)))
`
let server: Server, origin = '', status = 200
beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url !== '/api/kit/agent.mjs' || status !== 200) { res.writeHead(status === 200 ? 404 : status).end('no'); return }
    res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(STUB)
  })
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
  const address = server.address()
  origin = 'http://127.0.0.1:' + (typeof address === 'object' && address ? address.port : 0)
})
afterAll(() => new Promise<void>(done => server.close(() => done())))

/** 공백·한글이 든 임시 홈에서 명령을 돌린다 — 서버가 같은 프로세스라 동기 실행은 쓰지 못한다 */
function runIn(shell: string, command: string) {
  const home = join(mkdtempSync(join(tmpdir(), 'dflow-pair-')), '홍 길동')
  mkdirSync(home, { recursive: true })
  return new Promise<{ code: number | null; home: string; err: string }>((done, fail) => {
    const child = spawn(shell, argvFor(shell, command), {
      env: { ...process.env, HOME: home, USERPROFILE: home }, stdio: ['ignore', 'ignore', 'pipe'],
    })
    let err = ''
    child.stderr.on('data', chunk => { err += chunk })
    child.on('error', fail)
    child.on('close', code => done({ code, home, err }))
  })
}

describe('연결 명령 한 줄', () => {
  it('스크립트에 셸마다 뜻이 달라지는 문자가 없다', () => {
    expect(PAIR_SCRIPT).not.toMatch(/[$`!"%\\\r\n]/)
  })

  it('명령은 node -e 한 줄이고 값은 인자로만 넘긴다', () => {
    expect(pairingCommand('https://example.org', P, N)).toBe(`node -e "${PAIR_SCRIPT}" https://example.org ${P} ${N}`)
    expect(PAIR_SCRIPT).not.toContain('example.org')
  })

  it('이 PC 에서 돌려 볼 셸이 하나는 있다', () => {
    expect(shells.length).toBeGreaterThan(0)
  })

  it.each(shells)('%s 에서 실행기를 받아 인자 그대로 실행한다', async (shell) => {
    const r = await runIn(shell, pairingCommand(origin, P, N) + ' --guided')
    try {
      expect(r.code, r.err).toBe(0)
      expect(existsSync(join(r.home, '.dflow', 'agent.mjs'))).toBe(true)
      expect(JSON.parse(readFileSync(join(r.home, '.dflow', 'argv.json'), 'utf8'))).toEqual([origin, P, N, '--guided'])
    } finally { rmSync(join(r.home, '..'), { recursive: true, force: true }) }
  }, 30_000)

  it('서버가 404 면 0 이 아닌 코드로 끝나고 파일을 남기지 않는다', async () => {
    status = 404
    try {
      const r = await runIn(shells[0], pairingCommand(origin, P, N) + ' --guided')
      try {
        expect(r.code).not.toBe(0)
        expect(r.err).toContain('HTTP 404')
        expect(existsSync(join(r.home, '.dflow', 'agent.mjs'))).toBe(false)
      } finally { rmSync(join(r.home, '..'), { recursive: true, force: true }) }
    } finally { status = 200 }
  }, 30_000)
})
