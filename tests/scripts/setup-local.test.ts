import { it, expect } from 'vitest'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

it('설정 재실행은 로컬 데이터·기존 환경을 보존하며 원격 대상이면 시작 전에 거부한다', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'dflow-setup-'))
  const envPath = join(cwd, '.env.local')
  const stub = join(cwd, 'fake.mjs')
  const log = join(cwd, 'log')
  try {
    for (const cmd of ['npm', 'supabase', 'docker']) {
      writeFileSync(join(cwd, cmd), '#!/bin/sh\necho "' + cmd + ' $*" >> log\n', { mode: 0o755 })
    }
    writeFileSync(stub, 'globalThis.fetch = async () => Response.json([{user_id:"admin"}])')
    const run = () => spawnSync(process.execPath, ['--import', stub, resolve('scripts/setup-local.mjs')], {
      cwd, env: { NODE_ENV: 'test', PATH: cwd }, encoding: 'utf8',
    })
    const local = 'NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321\nSUPABASE_SERVICE_ROLE_KEY=dummy\n'
    writeFileSync(envPath, local)
    const result = run()
    expect(result.status, result.stderr).toBe(0)
    expect(readFileSync(envPath,'utf8')).toBe(local)
    const commands = readFileSync(log,'utf8')
    expect(commands).toContain('migration up --local')
    expect(commands).not.toMatch(/reset|bootstrap|env:local/)
    writeFileSync(log, '')
    writeFileSync(envPath, local.replace('http://127.0.0.1:54321', 'https://example.org'))
    expect(run().status).not.toBe(0)
    expect(readFileSync(log,'utf8')).not.toMatch(/npm|migration/)
  } finally { rmSync(cwd, { recursive: true, force: true }) }
})
