// 부모가 표준입력으로 전달한 실행기만 사용한다. 실제 저장소·키·서버 없이 진단과 재연결을 확인한다.
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

export async function worker(source) {
  const root = mkdtempSync(join(tmpdir(), 'dflow-lab-'))
  const previous = process.cwd()
  try {
    process.chdir(root)
    process.env.HOME = root
    const path = join(root, 'agent.mjs')
    writeFileSync(path, source)
    const agent = await import(pathToFileURL(path).href)
    mkdirSync('repo/.claude/skills/dflow-work/scripts', { recursive: true })
    process.chdir('repo')
    writeFileSync('.claude/skills/dflow-work/scripts/dflow.sh', '')
    // 툴 설치 여부는 고정 픽스처. 실행기가 실제로 자식 프로세스를 실행하고 점검 요청을 만들어야 한다.
    mkdirSync('bin')
    for (const tool of ['git','curl','jq','tar','codex']) writeFileSync('bin/' + tool, '#!/bin/sh\nexit 0\n', { mode: 0o700 })
    process.env.PATH = process.cwd() + '/bin:/usr/bin:/bin'
    const origin = 'https://lab.invalid'
    const packets = []
    let key
    globalThis.fetch = async (url, options) => {
      assert.equal(url, origin + '/api/v1/agent/diagnostics')
      assert.equal(options.method, 'POST')
      assert.ok(options.headers.Authorization === 'Bearer ' + key.token)
      assert.ok(!options.body.includes(key.token))
      packets.push(JSON.parse(options.body))
      return Response.json({ ok: true, can_claim: true })
    }
    console.log = () => {}
    for (const project of ['11111111-1111-4111-8111-111111111111','11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222']) {
      key = agent.connection(origin, project, '1'.repeat(32))
      writeFileSync('.env', 'DFLOW_API_BASE=' + origin + '\nDFLOW_PROJECT_ID=' + project + '\nDFLOW_PATS=' + key.token, { mode: 0o600 })
      await agent.main(['--diagnose'])
    }
    assert.equal(packets.length, 3)
    assert.equal(packets[0].installation_id, packets[1].installation_id)
    assert.notEqual(packets[0].installation_id, packets[2].installation_id)
    process.stdout.write(JSON.stringify(packets[0]))
  } finally {
    process.chdir(previous)
    rmSync(root, { recursive: true, force: true })
  }
}
