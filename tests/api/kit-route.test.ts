// @vitest-environment node
// GET /api/kit/[file] — 에이전트 킷 내려받기(무인증). 허용 이름 넷만 디스크에서 그대로 준다.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { GET } from '@/app/api/kit/[file]/route'

let dist: string
let saved: string | undefined

beforeAll(() => {
  dist = mkdtempSync(join(tmpdir(), 'dflow-kit-route-'))
  saved = process.env.DFLOW_KIT_DIST
  process.env.DFLOW_KIT_DIST = dist
  writeFileSync(join(dist, 'agent.mjs'), 'export function main() {}')
  writeFileSync(join(dist, 'connect.sh'), '#!/bin/sh\necho hi\n')
  writeFileSync(join(dist, 'dflow-kit.tgz'), Buffer.from([0x1f, 0x8b, 0x08, 0x00, 0xff, 0x00, 0x80, 0x7f]))
  writeFileSync(join(dist, 'VERSION'), 'source: d-flow test\n')
  // 허용 목록 밖 파일 — 이름으로 열리면 안 된다
  writeFileSync(join(dist, 'install.sh'), 'echo secret\n')
  writeFileSync(join(dist, 'VERSION.bak'), 'x\n')
})
afterAll(() => {
  if (saved === undefined) delete process.env.DFLOW_KIT_DIST
  else process.env.DFLOW_KIT_DIST = saved
  rmSync(dist, { recursive: true, force: true })
})

const call = (file: string) => GET(new Request(`https://x.test/api/kit/${file}`), { params: Promise.resolve({ file }) })

describe('GET /api/kit/[file]', () => {
  it.each([
    ['agent.mjs', 'text/javascript; charset=utf-8'],
    ['connect.sh', 'text/x-shellscript; charset=utf-8'],
    ['dflow-kit.tgz', 'application/gzip'],
    ['VERSION', 'text/plain; charset=utf-8'],
  ])('%s 를 세션 없이 내려 준다', async (file, type) => {
    const res = await call(file)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe(type)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(Buffer.from(await res.arrayBuffer())).toEqual(readFileSync(join(dist, file)))
  })

  it.each(['install.sh', '..%2Fpackage.json', '../package.json', 'VERSION.bak', 'VERSION/', '__proto__', 'constructor', ''])(
    '허용하지 않은 이름 %j 는 404',
    async (file) => {
      const res = await call(file)
      expect(res.status).toBe(404)
      expect(await res.json()).toEqual({ error: 'Not Found' })
    },
  )

  it('파일이 없으면 빈 응답이 아니라 404 와 사유를 주고 로그를 남긴다', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    rmSync(join(dist, 'dflow-kit.tgz'))
    const res = await call('dflow-kit.tgz')
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: '이 서버에는 킷이 없습니다.', code: 'kit_unavailable' })
    expect(err).toHaveBeenCalledTimes(1)
    expect(String(err.mock.calls[0].join(' '))).toContain('dflow-kit.tgz')
    expect(String(err.mock.calls[0].join(' '))).toContain(dist)
    err.mockRestore()
  })

  it('없음 말고 다른 읽기 오류(디렉터리 등)는 "없음" 으로 가리지 않고 500 으로 알린다', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    mkdirSync(join(dist, 'dflow-kit.tgz')) // 읽으려는 이름이 디렉터리 → EISDIR
    const res = await call('dflow-kit.tgz')
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: '킷 파일을 읽지 못했습니다.', code: 'kit_read_failed' })
    expect(err).toHaveBeenCalled()
    err.mockRestore()
  })
})
