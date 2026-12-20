// 충돌 RPC 가 실제 PostgREST 를 거쳐 곧바로 P0001 + 사유 토큰으로 돌아오는지 실측한다(*_rpc_conflict_sqlstate — 0066).
// 0066 전에는 이 충돌들이 40001(serialization_failure)이었다 — PostgREST(hasql-transaction)는 40001 을 재시도 대상으로 보고 같은 호출을
// 상한 없이 되풀이해, 호출이 게이트웨이 시간 초과(약 60초, 504)까지 응답하지 않았다(2026-12-20 로컬 실측, PostgREST v14.3).
// SQL 로 함수를 직접 부르는 테스트(project-form-file-copy 등)는 SQLSTATE 만 본다 — 재시도는 PostgREST 에서만 일어나므로 여기서 잰다.
// 실측 항목:
//   ① service_role 워커 경로 — finish_wiki_project_rebuild_step·finish_wiki_processing_job 의 lease 상실
//   ② 세션 경로(사용자 화면) — save_wiki_document 의 편집 충돌(낡은 p_expected_updated_at)
// 대상 API: 환경변수 RPC_CONFLICT_API_URL·RPC_CONFLICT_ANON_KEY·RPC_CONFLICT_SERVICE_KEY 가 있으면 그것, 없으면 이 체크아웃의 .env.local.
// 로컬(127.0.0.1·localhost)만, 그리고 메인 스택 포트 54321 은 거부한다 — 사용자 데이터가 든 스택에 임시 계정·워크스페이스를 만들지 않는다.
// API 가 닿지 않거나 대상이 거부되면 건너뛴다(사유를 찍는다). 만든 계정·워크스페이스는 afterAll 이 지운다.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { assertNotForbidden, parseEnvFile } from '../../scripts/lib/targets.mjs'

type Target = { url: string; anon: string; service: string }
const ENV_LOCAL = fileURLToPath(new URL('../../.env.local', import.meta.url))
/** 40001 이면 이 안에 돌아오지 않는다(게이트웨이 60초). 정상 응답은 수십 ms 다. */
const FAST_MS = 10_000

function resolveApi(): Target | string {
  let url = process.env.RPC_CONFLICT_API_URL
  let anon = process.env.RPC_CONFLICT_ANON_KEY
  let service = process.env.RPC_CONFLICT_SERVICE_KEY
  if (!url) {
    let text: string
    try { text = readFileSync(ENV_LOCAL, 'utf8') } catch { return '.env.local 이 없다' }
    const env = parseEnvFile(text).values as Record<string, string | undefined>
    url = env.NEXT_PUBLIC_SUPABASE_URL; anon = env.NEXT_PUBLIC_SUPABASE_ANON_KEY; service = env.SUPABASE_SERVICE_ROLE_KEY
  }
  if (!url || !anon || !service) return 'API 좌표(URL·anon·service 키)가 비었다'
  assertNotForbidden(url)
  let u: URL
  try { u = new URL(url) } catch { return `URL 형식이 아니다(${url})` }
  if (!['127.0.0.1', 'localhost'].includes(u.hostname)) return `로컬 API 가 아니다(${u.hostname})`
  if (u.port === '54321') return '메인 스택(54321)은 쓰지 않는다 — 전용 스택의 URL 을 RPC_CONFLICT_API_URL 로 준다'
  return { url: url.replace(/\/$/, ''), anon, service }
}

async function reachable(t: Target): Promise<boolean> {
  try {
    const r = await fetch(`${t.url}/auth/v1/health`, { headers: { apikey: t.anon }, signal: AbortSignal.timeout(2_000) })
    return r.ok
  } catch { return false }
}

const resolved = resolveApi()
const target = typeof resolved === 'string' ? null : resolved
const up = target ? await reachable(target) : false
if (!target) console.warn(`[rpc-conflict-sqlstate api] 건너뜀: ${resolved}`)
else if (!up) console.warn(`[rpc-conflict-sqlstate api] 건너뜀: ${target.url} 에 닿지 않는다`)

const RUN = Math.random().toString(16).slice(2, 10)
const PASSWORD = `rc-${RUN}-${crypto.randomUUID()}`
const uuid = () => crypto.randomUUID()
const PROJECT_NAME = `충돌 코드 실측 ${RUN}`

describe.skipIf(!target || !up)('충돌 RPC — 실제 PostgREST 에서 곧바로 P0001', () => {
  let svc: SupabaseClient
  let session: SupabaseClient
  let userId = ''
  const wsId = uuid()
  const projectId = uuid()
  const topicId = uuid()

  beforeAll(async () => {
    svc = createClient(target!.url, target!.service, { auth: { persistSession: false, autoRefreshToken: false } })
    const email = `rc-${RUN}@example.com`
    const { data, error } = await svc.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
    if (error || !data.user) throw new Error(`계정 생성 실패: ${error?.message}`)
    userId = data.user.id
    const ws = await svc.from('workspaces').insert({ id: wsId, slug: `rc-${RUN}`, name: `충돌 코드 실측 ${RUN}` })
    if (ws.error) throw ws.error
    // 워크스페이스 관리자 = 그 워크스페이스 모든 프로젝트의 관리자(구성원 판정 통과)
    const wm = await svc.from('workspace_members').insert({ workspace_id: wsId, user_id: userId, role: 'admin' })
    if (wm.error) throw wm.error
    const pr = await svc.from('projects').insert({ id: projectId, workspace_id: wsId, name: PROJECT_NAME })
    if (pr.error) throw pr.error
    const tp = await svc.from('wiki_topics').insert({ id: topicId, project_id: projectId, title: '실측 문서', normalized_title: `실측 문서 ${RUN}` })
    if (tp.error) throw tp.error
    session = createClient(target!.url, target!.anon, { auth: { persistSession: false, autoRefreshToken: false } })
    const signIn = await session.auth.signInWithPassword({ email, password: PASSWORD })
    if (signIn.error) throw new Error(`로그인 실패: ${signIn.error.message}`)
  })

  afterAll(async () => {
    if (!svc) return
    // projects → workspaces 는 CASCADE 가 아니고, 위키 이력 행은 직접 지울 수 없다(WIKI_REVISION_IMMUTABLE) — 프로젝트를 앱과 같은
    // delete_project 한 길로 먼저 지운다(행위자 = 이 워크스페이스의 관리자). 정리 실패는 숨기지 않는다.
    const pr = userId
      ? await svc.rpc('delete_project', { p_actor: userId, p_project_id: projectId, p_expected_name: PROJECT_NAME })
      : { error: null }
    const ws = await svc.from('workspaces').delete().eq('id', wsId)
    if (userId) await svc.auth.admin.deleteUser(userId)
    if (pr.error || ws.error) throw new Error(`임시 자료 정리 실패: ${pr.error?.message ?? ''} ${ws.error?.message ?? ''}`)
  })

  it('① 워커 경로의 lease 상실 — finish_wiki_project_rebuild_step 은 곧바로 P0001 WIKI_PROJECT_REBUILD_LEASE_LOST', async () => {
    const started = Date.now()
    const { error } = await svc.rpc('finish_wiki_project_rebuild_step', {
      p_project_id: uuid(), p_locked_by: `rc-${RUN}`, p_last_error: null, p_retry_at: new Date().toISOString(),
    }).abortSignal(AbortSignal.timeout(FAST_MS))
    expect(error).toMatchObject({ code: 'P0001', message: 'WIKI_PROJECT_REBUILD_LEASE_LOST' })
    expect(Date.now() - started).toBeLessThan(FAST_MS)
  })

  it('① 워커 경로의 lease 상실 — finish_wiki_processing_job 은 곧바로 P0001 WIKI_JOB_LEASE_LOST', async () => {
    const started = Date.now()
    const { error } = await svc.rpc('finish_wiki_processing_job', {
      p_job_id: -1, p_locked_by: `rc-${RUN}`, p_succeeded: false, p_payload: {}, p_last_error: 'x', p_retry_at: new Date().toISOString(),
    }).abortSignal(AbortSignal.timeout(FAST_MS))
    expect(error).toMatchObject({ code: 'P0001', message: 'WIKI_JOB_LEASE_LOST' })
    expect(Date.now() - started).toBeLessThan(FAST_MS)
  })

  it('② 세션의 위키 문서 편집 충돌 — save_wiki_document 는 곧바로 P0001 WIKI_DOCUMENT_EDIT_CONFLICT 이고 문서는 그대로다', async () => {
    const started = Date.now()
    const { error } = await session.rpc('save_wiki_document', {
      p_topic_id: topicId, p_title: '덮어쓰기', p_body_md: '다른 내용', p_document_kind: 'overview',
      p_expected_updated_at: '2000-01-01T00:00:00Z',
    }).abortSignal(AbortSignal.timeout(FAST_MS))
    expect(error).toMatchObject({ code: 'P0001', message: 'WIKI_DOCUMENT_EDIT_CONFLICT' })
    expect(Date.now() - started).toBeLessThan(FAST_MS)
    const { data, error: readError } = await svc.from('wiki_topics').select('title, body_updated_at').eq('id', topicId).single()
    expect(readError).toBeNull()
    expect(data).toEqual({ title: '실측 문서', body_updated_at: null })
  })

  it('② 같은 문서를 맞는 토큰으로 저장하면 성공한다(충돌 판정이 토큰만 본다는 대조)', async () => {
    const { data, error } = await session.rpc('save_wiki_document', {
      p_topic_id: topicId, p_title: '실측 문서', p_body_md: '본문', p_document_kind: 'overview', p_expected_updated_at: null,
    }).abortSignal(AbortSignal.timeout(FAST_MS))
    expect(error).toBeNull()
    expect(Array.isArray(data) ? data[0] : data).toMatchObject({ topic_id: topicId, version_no: 1 })
  })
})
