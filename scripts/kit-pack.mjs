// scripts/kit-pack.mjs — 에이전트 킷을 서버가 내려 줄 묶음으로 만든다(`npm run build` 의 prebuild · `npm run dev` 의 predev).
// 사용법: node scripts/kit-pack.mjs [--soft]
// 출력 폴더: DFLOW_KIT_DIST (없으면 <저장소>/kit-dist) — dflow-kit.tgz · connect.sh · agent.mjs · VERSION.
//   dflow-kit.tgz 는 풀면 최상위에 install.sh · skills/ · hooks/ · VERSION 이 바로 나온다(감싸는 폴더 없음).
// 실패하면 종료 코드 1(빌드가 멈춘다 — 킷 없는 서버가 조용히 나가지 않게). --soft 면 경고만 찍고 0(로컬 dev 용).
// DFLOW_KIT_SKIP=1 이면 아무것도 하지 않고 0. VERCEL_GIT_COMMIT_SHA 가 있으면 앞 8자가 VERSION 의 출처가 된다.
// 반쯤 쓴 출력을 남기지 않는다: 임시 폴더에서 다 만든 뒤에만 출력 폴더에 옮기고, 임시 폴더는 항상 지운다.
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const soft = process.argv.includes('--soft')

if (process.env.DFLOW_KIT_SKIP === '1') {
  console.log('[kit-pack] DFLOW_KIT_SKIP=1 — 킷 묶기를 건너뛴다.')
  process.exit(0)
}

/** 외부 명령 하나를 돌리고, 못 돌렸거나 0 이 아니면 이유를 담아 던진다 */
function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', ...opts })
  if (r.error) throw new Error(`${cmd} 를 실행하지 못했다: ${r.error.message}`)
  if (r.status !== 0) throw new Error(`${cmd} 가 실패했다(종료 코드 ${r.status}): ${(r.stderr || r.stdout || '').trim()}`)
}

function pack(dist) {
  const work = mkdtempSync(join(tmpdir(), 'dflow-kit-pack-'))
  try {
    const stage = join(work, 'stage')
    const env = { ...process.env }
    const sha = process.env.VERCEL_GIT_COMMIT_SHA
    if (!env.DFLOW_KIT_SOURCE && sha) env.DFLOW_KIT_SOURCE = sha.slice(0, 8)
    run('sh', [join(ROOT, 'scripts/kit-build.sh'), stage], { env })
    // 화면의 연결 명령(curl …/api/kit/connect.sh | sh)이 부르는 파일 — 없으면 연결 명령이 404 인 서버가 나가므로 실패시킨다.
    for (const name of ['connect.sh', 'VERSION']) {
      if (!existsSync(join(stage, name))) throw new Error(`조립한 킷에 ${name} 가 없다`)
    }

    // macOS tar 가 ._ 파일(확장 속성)을 끼우지 않게 한다
    // 묶음·폴더는 상대 이름으로 준다 — Windows 의 GNU tar(Git Bash)는 `C:\…` 의 `C:` 를 원격 호스트로 읽는다.
    run('tar', ['czf', 'dflow-kit.tgz', '-C', 'stage', '.'], { cwd: work, env: { ...process.env, COPYFILE_DISABLE: '1' } })

    // 여기까지 다 됐을 때만 출력 폴더를 건드린다. 파일마다 같은 폴더의 임시 이름으로 복사한 뒤 rename — 읽는 쪽이 반쯤 쓴 파일을 보지 않는다.
    mkdirSync(dist, { recursive: true })
    const put = (from, name) => {
      const tmpName = join(dist, `.${name}.tmp`)
      copyFileSync(from, tmpName)
      renameSync(tmpName, join(dist, name))
    }
    put(join(work, 'dflow-kit.tgz'), 'dflow-kit.tgz')
    put(join(stage, 'VERSION'), 'VERSION')
    put(join(ROOT, 'kit/agent.mjs'), 'agent.mjs')
    put(join(stage, 'connect.sh'), 'connect.sh')
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

const dist = resolve(process.env.DFLOW_KIT_DIST || join(ROOT, 'kit-dist'))
try {
  pack(dist)
  console.log(`[kit-pack] 킷을 묶었다: ${dist}`)
} catch (e) {
  const msg = e instanceof Error ? e.message : String(e)
  if (soft) {
    console.error(`[kit-pack] 경고: 킷을 묶지 못했다 — 이 서버는 /api/kit 을 내려 주지 못한다(--soft 라 계속한다). ${msg}`)
    process.exit(0)
  }
  console.error(`[kit-pack] 킷을 묶지 못했다 — 빌드를 멈춘다. ${msg}`)
  console.error('[kit-pack] 킷 없이 빌드해야 하면 DFLOW_KIT_SKIP=1 을 준다.')
  process.exit(1)
}
