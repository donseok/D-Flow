// 재실행 가능한 최초 설정. 기존 .env.local과 로컬 데이터를 보존한다.
import { existsSync, readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { localAdminEnv } from './lib/targets.mjs'

const checksOnly = process.argv.includes('--check')
const run = (cmd, ...args) => {
  const result = spawnSync(cmd, args, { stdio: 'inherit' })
  if (result.status !== 0) throw new Error(`${cmd} ${args.join(' ')} 실패. 원인을 해결한 뒤 npm run setup을 다시 실행하세요.`)
}

async function setup() {
  const errors = []
  const [major, minor] = process.versions.node.split('.').map(Number)
  if (!(major >= 24 || (major === 22 && minor >= 13))) errors.push('Node.js 22.13 이상(22.x) 또는 24 이상을 사용하세요.')
  if (spawnSync('docker', ['info'], { stdio: 'ignore' }).status !== 0) errors.push('Docker Desktop을 실행하거나 colima start를 실행하세요.')
  if (spawnSync('supabase', ['--version'], { stdio: 'ignore' }).status !== 0) errors.push('Supabase CLI를 설치하세요. macOS에서는 brew install supabase/tap/supabase를 사용하세요.')
  const existing = existsSync('.env.local')
  if (existing) {
    try { localAdminEnv(readFileSync('.env.local', 'utf8')) }
    catch { errors.push('기존 .env.local이 유효한 로컬 설정이 아닙니다. 파일을 보존했습니다. 로컬 설정을 확인하세요.') }
  }
  if (errors.length) throw new Error(errors.join('\n'))
  console.log('✓ 필수 도구와 로컬 설정 확인')
  if (checksOnly) return
  if (!existsSync('node_modules/.bin/next')) run('npm', 'ci')
  run('npm', 'run', 'db:start')
  run('supabase', 'migration', 'up', '--local')
  if (!existing) run('npm', 'run', 'env:local')
  const { url, serviceRoleKey } = localAdminEnv(readFileSync('.env.local', 'utf8'))
  const { createClient } = await import('@supabase/supabase-js')
  const db = createClient(url, serviceRoleKey, { auth: { persistSession: false } })
  const { data, error } = await db.from('platform_admins').select('user_id').limit(1)
  if (error || !data) throw new Error('로컬 관리자 확인 실패. Supabase 실행 상태와 .env.local을 확인하세요.')
  if (!data.length) {
    if (!process.stdin.isTTY && !(process.env.BOOTSTRAP_EMAIL && process.env.BOOTSTRAP_PASSWORD)) {
      throw new Error('첫 계정이 필요합니다. 내 터미널에서 npm run dev:bootstrap으로 계정을 만든 뒤 npm run dev를 실행하세요.')
    }
    run('npm', 'run', 'dev:bootstrap')
  }
  console.log('✓ 준비 완료. npm run dev를 실행하고 http://localhost:3000 을 여세요.')
}

setup().catch(e => { console.error('✗', e.message); process.exitCode = 1 })
