// npm run test:pcs -- [--docker] 2,1,3
import { spawnSync } from 'node:child_process'
const args = process.argv.slice(2)
const counts = args.filter(a => a !== '--docker')
if (counts.length > 1 || counts.some(v => !/^[1-9]\d*(,[1-9]\d*)*$/.test(v))) {
  console.error('담당자별 PC 수를 입력하세요. 예) npm run test:pcs -- --docker 2,1,3')
  process.exit(1)
}
const result = spawnSync(process.execPath, ['node_modules/vitest/vitest.mjs', 'run', 'tests/agent/pc-lab.test.ts', '--reporter=verbose'], {
  stdio: 'inherit',
  env: { ...process.env, DFLOW_TEST_COUNTS: counts[0] ?? '2,1,3', DFLOW_TEST_MODE: args.includes('--docker') ? 'docker' : 'local' },
})
if (result.error) console.error(result.error.message)
process.exitCode = result.status ?? 1
