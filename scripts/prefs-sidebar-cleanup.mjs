#!/usr/bin/env node
// scripts/prefs-sidebar-cleanup.mjs — 계정 설정(account_preferences)에 저장된 사이드바 "펼침"(sidebarCollapsed: false)을 지운다. 1회용 정리.
//
// 왜: 2026-12-17 까지는 사이드바를 한 번도 고른 적 없는 계정도 첫 화면에서 "펼침"이 서버에 저장됐다(PrefsSync 백필 버그 — 반응형 다지기에서 고침).
//     그 계정은 창을 1280 아래로 줄여도 사이드바가 접히지 않는다. 버그로 저장된 값과 사용자가 고른 값을 가를 수 없어, "펼침"을 모두 지워
//     "화면 폭이 정함"으로 되돌린다(사용자 결정 2026-12-17). 직접 고른 "펼침"도 함께 사라진다 — 1280 이상에서는 그래도 펼쳐 보인다. "접힘"(true)은 남긴다.
// 순서: 브라우저가 지운 값을 되살리지 않게 고친 코드(PrefsSync 가 "고른 값"만 백필 — sidebarState 의 SIDEBAR_CHOSEN_KEY)가 운영에 나간 뒤 돌린다.
//       그 전에 돌리면 옛 코드가 브라우저에 남은 '0' 을 다시 서버로 보낸다.
// 사용:
//   PROD_REF=<ref> node scripts/prefs-sidebar-cleanup.mjs --target prod            # 세기만(기본) — 아무것도 바꾸지 않는다
//   PROD_REF=<ref> node scripts/prefs-sidebar-cleanup.mjs --target prod --apply    # 대상 id 를 백업 파일로 남긴 뒤 지운다(ref 를 다시 입력해야 한다)
//   node scripts/prefs-sidebar-cleanup.mjs --target local [--apply]                 # 로컬 Supabase(docker psql)로 같은 일을 한다 — 연습용
// 되돌리기: 백업 파일의 user_id 들에 prefs || '{"sidebarCollapsed": false}' — 파일 머리 주석의 SQL 을 쓴다.
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { resolveTarget } from './lib/targets.mjs'

const args = process.argv.slice(2)
const ti = args.indexOf('--target')
const target = ti !== -1 ? args[ti + 1] : undefined
const apply = args.includes('--apply')
const fail = (m) => { console.error(`✗ ${m}`); process.exit(1) }
if (!target) fail('사용법: node scripts/prefs-sidebar-cleanup.mjs --target local|prod [--apply]')

const COUNT_SQL = `select
  count(*) filter (where prefs -> 'sidebarCollapsed' = 'false'::jsonb) as expanded,
  count(*) filter (where prefs -> 'sidebarCollapsed' = 'true'::jsonb) as collapsed,
  count(*) as rows
from public.account_preferences`
const IDS_SQL = `select user_id from public.account_preferences where prefs -> 'sidebarCollapsed' = 'false'::jsonb order by user_id`
// 고른 id 중 아직 "펼침"인 것만 지운다 — 세고 나서 사용자가 바꾼 행은 건드리지 않는다
const deleteSql = (ids) => `update public.account_preferences set prefs = prefs - 'sidebarCollapsed', updated_at = now()
where user_id = any (array[${ids.map((id) => `'${id}'::uuid`).join(',')}]) and prefs -> 'sidebarCollapsed' = 'false'::jsonb
returning user_id`

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** 질의 하나를 돌려 행 배열을 받는다 — 로컬은 docker 의 psql, 원격은 Management API(db-apply.mjs 와 같은 길) */
let run
let label
if (target === 'local') {
  const container = execFileSync('docker', ['ps', '--format', '{{.Names}}'], { encoding: 'utf8' }).split('\n').find((n) => /^supabase_db_/.test(n))
  if (!container) fail('로컬 Supabase 가 떠 있지 않다 — npm run db:start')
  label = `로컬 (${container})`
  run = async (sql) => {
    // with 로 감싼다 — update … returning 은 from 절의 하위 질의로 쓸 수 없다. json_agg 는 원소마다 줄을 바꾸므로 출력 전체를 읽는다
    const out = execFileSync('docker', ['exec', container, 'psql', '-U', 'postgres', '-At', '-v', 'ON_ERROR_STOP=1', '-c', `with t as (${sql}) select coalesce(json_agg(t), '[]') from t`], { encoding: 'utf8' })
    return JSON.parse(out)
  }
} else {
  let ref
  try { ref = resolveTarget(target).ref } catch (e) { fail(e.message) }
  const fromEnv = process.env.SUPABASE_ACCESS_TOKEN?.trim()
  let token = fromEnv
  if (!token) {
    try {
      const raw = execFileSync('security', ['find-generic-password', '-s', 'Supabase CLI', '-a', 'supabase', '-w'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
      token = raw.startsWith('go-keyring-base64:') ? Buffer.from(raw.slice('go-keyring-base64:'.length), 'base64').toString() : raw
    } catch { fail('Supabase Management API 토큰이 없다 — npx supabase login 또는 SUPABASE_ACCESS_TOKEN') }
  }
  const api = async (path, init) => {
    const res = await fetch(`https://api.supabase.com/v1${path}`, { ...init, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } })
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}: ${await res.text()}`)
    return res.json()
  }
  const proj = await api(`/projects/${ref}`, { method: 'GET' })
  label = `${proj.name} (${ref})`
  run = async (sql) => api(`/projects/${ref}/database/query`, { method: 'POST', body: JSON.stringify({ query: sql }) })
  run.ref = ref
}

console.log(`대상: ${label}`)
const [c] = await run(COUNT_SQL)
console.log(`계정 설정 행 ${c.rows}개 — "펼침" 저장 ${c.expanded}개 · "접힘" 저장 ${c.collapsed}개`)
if (!apply) { console.log('세기만 했다 — 지우려면 --apply'); process.exit(0) }
if (Number(c.expanded) === 0) { console.log('지울 것이 없다'); process.exit(0) }

const ids = (await run(IDS_SQL)).map((r) => r.user_id)
if (!ids.every((id) => UUID_RE.test(id))) fail('user_id 가 uuid 모양이 아니다 — 중단')
if (run.ref) {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  const a = await rl.question(`운영 계정 ${ids.length}개의 사이드바 "펼침" 저장값을 지웁니다. 계속하려면 "${run.ref}" 입력: `)
  rl.close()
  if (a.trim() !== run.ref) fail('중단')
}
// 백업 — 저장소 밖(공개 저장소에 계정 id 를 남기지 않는다)
const dir = join(homedir(), 'D-Flow-backup', `${new Date().toISOString().slice(0, 10)}-sidebar-pref-cleanup`)
mkdirSync(dir, { recursive: true })
const file = join(dir, `${target}-${Date.now()}.json`)
writeFileSync(file, JSON.stringify({
  note: '되돌리기: update public.account_preferences set prefs = prefs || \'{"sidebarCollapsed": false}\'::jsonb where user_id = any(<ids>)',
  target: label, at: new Date().toISOString(), ids,
}, null, 2))
console.log(`백업: ${file}`)
const done = await run(deleteSql(ids))
console.log(`✓ ${done.length}개 지움`)
const [after] = await run(COUNT_SQL)
console.log(`지금 — "펼침" 저장 ${after.expanded}개 · "접힘" 저장 ${after.collapsed}개`)
