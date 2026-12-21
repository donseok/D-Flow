import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import JSZip from 'jszip'
import { it, expect } from 'vitest'
import { installerArchive } from '@/lib/domain/pcInstaller'

const project = '11111111-1111-4111-8111-111111111111'
const nonce = 'a'.repeat(32)
const origin = 'https://dflow.example'
const launcher = new TextEncoder().encode('console.log(JSON.stringify([process.cwd(),...process.argv.slice(2)]))')

it('설치 스크립트에 임의의 명령이나 원격 HTTP를 넣을 수 없다', async () => {
  await expect(installerArchive('windows', origin + ' $(x)', project, nonce, launcher)).rejects.toThrow()
  await expect(installerArchive('macos', 'http://example.org', project, nonce, launcher)).rejects.toThrow()
  await expect(installerArchive('macos', origin, project, nonce + "'foo", launcher)).rejects.toThrow()
})

it.each(['macos','windows'] as const)('%s 설치 ZIP을 풀고 공백이 든 경로에서 실행한다', async os => {
  const dir = mkdtempSync(join(tmpdir(), 'pc installer '))
  try {
    const bytes = await installerArchive(os, origin, project, nonce, launcher)
    const archive = await JSZip.loadAsync(bytes)
    for (const file of Object.values(archive.files)) {
      const data = await file.async('nodebuffer')
      writeFileSync(join(dir,file.name), data, { mode: Number(file.unixPermissions) & 0o777 })
      expect(data.toString()).not.toContain('dflow_pat_')
    }
    const script = os === 'macos' ? 'D-Flow.command' : 'D-Flow.sh'
    expect(Number(archive.file(script)?.unixPermissions) & 0o100).toBeTruthy()
    if (os === 'windows') {
      expect(readFileSync(join(dir,'D-Flow.cmd'), 'utf8')).toContain('wsl.exe --cd "%~dp0." --exec bash ./D-Flow.sh\r\n')
    }
    if (process.platform === 'win32') {
      if (os === 'windows') {
        // PATH에 WSL이 없는 PC에서도 실패 이유와 복구 방법을 표시한다.
        const result = spawnSync('cmd.exe', ['/d','/c','D-Flow.cmd'], { cwd: dir, encoding: 'utf8',
          input: '\n', timeout: 5000, env: { ...process.env, PATH: dir } })
        expect(result.stdout).toContain('wsl --install')
        expect(result.status).toBe(1)
      }
      return
    }
    const repo = join(dir, 'work (한글)')
    mkdirSync(repo)
    expect(spawnSync('git',['init','-q',repo]).status).toBe(0)
    writeFileSync(join(dir, 'osascript'), '#!/bin/sh\necho "$TEST_FOLDER"\n', { mode: 0o700 })
    const r = spawnSync('bash', [join(dir, script)], { cwd: dir, input: (os === 'windows' ? `"${repo}"\r\n` : repo + '\n'), encoding: 'utf8',
      env: { ...process.env, PATH: dir + ':' + process.env.PATH, HOME: dir, TEST_FOLDER: repo } })
    expect(r.status, r.stderr).toBe(0)
    const [path,...args] = JSON.parse(r.stdout)
    expect(path.normalize()).toContain('work (한글)')
    expect(args).toEqual([origin,project,nonce])
    expect(readFileSync(join(dir,'.dflow','agent.mjs'))).toEqual(Buffer.from(launcher))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
