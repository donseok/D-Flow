import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { isPcReport, ownsPcClaim, type PcReport } from '@/lib/domain/agentPc'
import { parsePcCounts, runPcLab } from '@/lib/domain/pcLab'

it('단일 PC, 한 사람의 여러 PC, 서로 다른 구성의 팀이 같은 규칙으로 동작한다', () => {
  for (const counts of [[1],[7],[1,1,1],[3,1,5,2,1],[1000]]) {
    const rows = runPcLab(counts)
    expect(rows).toHaveLength(counts.reduce((a,b) => a+b))
    expect(rows.every(r => r.ok)).toBe(true)
  }
  expect(parsePcCounts('2, 1, 3')).toEqual([2,1,3])
  for (const invalid of ['1,0','1,','-1','2.3','1001','1e3','']) expect(parsePcCounts(invalid)).toBeNull()
  expect(ownsPcClaim({ claimed_by_user_id: 'u' }, 'u', 'old')).toBe(true)
  expect(ownsPcClaim({ claimed_by_user_id: 'u', claimed_by_credential_id: 'a' }, 'u', 'b')).toBe(false)
})

function boot(docker: boolean) {
  const image = process.env.DFLOW_PC_IMAGE || 'node:22-alpine'
  const args = docker ? ['run','--rm','-i','--network','none','--entrypoint','node',image] : []
  const program = readFileSync('scripts/pc-worker.mjs', 'utf8') + '\nawait worker(' + JSON.stringify(readFileSync('kit/agent.mjs','utf8')) + ')'
  return new Promise<PcReport>((resolve, reject) => {
    const proc = spawn(docker ? 'docker' : process.execPath, [...args, '--input-type=module', '-'], {
      timeout: 120_000, env: docker ? process.env : { PATH: process.env.PATH, NODE_ENV: 'test' },
    })
    let output = '', errors = ''
    proc.stdout.on('data', s => { output += s })
    proc.stderr.on('data', s => { errors += s })
    proc.once('error', reject)
    proc.once('close', code => {
      if (code !== 0) return reject(new Error('PC 실행 실패 ' + errors.slice(0, 600)))
      try {
        const data: unknown = JSON.parse(output)
        if (!isPcReport(data)) throw Error('PC 진단 형식 오류')
        resolve(data)
      } catch (e) { reject(e) }
    })
    proc.stdin.on('error', reject)
    proc.stdin.end(program)
  })
}

const mode = process.env.DFLOW_TEST_MODE
const counts = parsePcCounts(process.env.DFLOW_TEST_COUNTS ?? '1')
it('임시 PC별 실행기 진단 및 키 재발급, 프로젝트 격리', async () => {
  if (!counts) throw Error('테스트할 PC 수는 한 번에 총 1~1,000대입니다.')
  const rows = runPcLab(counts)
  const devices = new Set<string>()
  for (let i = 0; i < rows.length; i += 6) {
    const batch = rows.slice(i, i+6)
    const packets = await Promise.all(batch.map(() => boot(mode === 'docker')))
    packets.forEach((packet, n) => {
      expect(packet.checks).toMatchObject({ repo: true, kit: true, codex: true, git: true })
      devices.add(packet.installation_id)
      expect(batch[n].ok).toBe(true)
    })
  }
  expect(devices.size).toBe(rows.length)
  if (mode) console.log(mode, '· 담당자', counts.length, '명 · 독립 PC', devices.size, '대 · 진단 / 재발급 / 프로젝트 분리 / 작업 규칙 통과')
}, 600_000)
