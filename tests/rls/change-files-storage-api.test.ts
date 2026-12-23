// 변화관리 첨부 버킷(change-files, *_change_posts — 0065)을 실제 Storage API 로 실측한다 — change-posts.test.ts 는 SQL 로 정책을 태우지만,
// storage-api 가 업로드를 INSERT … RETURNING·upsert 로 처리하면 SELECT 정책(연결 행 요구)이 새 행에도 걸려 SQL 실측과 결과가 갈린다.
// 실측 항목:
//   ① 세션 클라이언트 upload(upsert: false) ② 세션이 만든 서명 업로드 URL + uploadToSignedUrl ③ service_role 이 만든 서명 업로드 URL + 익명 업로드
//   ④ 조회 전용(프로젝트 명단 없음)·다른 워크스페이스 관리자는 ①·② 실패, 프로젝트 멤버는 성공 ⑤ 연결 안 된 객체는 멤버도 올린 관리자도 못 읽고, 연결되면 구성원만 읽고, 세션은 지우지 못한다.
//      프로젝트는 "워크스페이스 공개"로 만든다 — memberA(명단 없는 워크스페이스 멤버)가 조회 전용 열람자인 경우다. 비공개로 돌리면 memberA 는
//      연결된 객체도 읽지 못한다(*_project_read_scope — 명단 = 읽기 범위. ⑤가 그 전환을 실측한다).
//   ⑥ PostgREST 경유 버전 충돌이 곧바로 돌아온다(재시도 코드가 아니다) ⑦ info 의 크기·Content-Type 과 크기 안의 Range.
//   ⑧ 액션이 붙이는 download=(withChangeDownload)로 받은 Content-Disposition 의 filename* 가 원래 한글 이름으로 풀린다(이중 인코딩 회귀).
// 대상 API: 환경변수 CHANGE_STORAGE_API_URL·CHANGE_STORAGE_ANON_KEY·CHANGE_STORAGE_SERVICE_KEY 가 있으면 그것, 없으면 이 체크아웃의 .env.local.
// 로컬(127.0.0.1·localhost)만, 그리고 메인 스택 포트 54321 은 거부한다 — 사용자 데이터가 든 스택에 임시 계정·워크스페이스를 만들지 않는다.
// API 가 닿지 않거나 대상이 거부되면 건너뛴다(사유를 찍는다). 만든 계정·워크스페이스·객체는 afterAll 이 지운다.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { assertNotForbidden, parseEnvFile } from '../../scripts/lib/targets.mjs'
import { withChangeDownload } from '@/lib/domain/changePosts'

type Target = { url: string; anon: string; service: string }
const ENV_LOCAL = fileURLToPath(new URL('../../.env.local', import.meta.url))

function resolveApi(): Target | string {
  let url = process.env.CHANGE_STORAGE_API_URL
  let anon = process.env.CHANGE_STORAGE_ANON_KEY
  let service = process.env.CHANGE_STORAGE_SERVICE_KEY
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
  if (u.port === '54321') return '메인 스택(54321)은 쓰지 않는다 — 전용 스택의 URL 을 CHANGE_STORAGE_API_URL 로 준다'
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
if (!target) console.warn(`[change-files storage-api] 건너뜀: ${resolved}`)
else if (!up) console.warn(`[change-files storage-api] 건너뜀: ${target.url} 에 닿지 않는다`)

const BUCKET = 'change-files'
const RUN = Math.random().toString(16).slice(2, 10)
const PASSWORD = `cf-${RUN}-${crypto.randomUUID()}`
const uuid = () => crypto.randomUUID()
const keyOf = (ws: string, proj: string, post: string, file: string) => `ws/${ws}/p/${proj}/change-files/${post}/${file}-a.txt`
const blob = (text: string) => new Blob([text], { type: 'text/plain' })

describe.skipIf(!target || !up)('change-files — 실제 Storage API', () => {
  let svc: SupabaseClient
  const users: Record<'adminA' | 'projMemberA' | 'memberA' | 'adminB', { id: string; client: SupabaseClient }> = {} as never
  const wsA = uuid()
  const wsB = uuid()
  const projA = uuid()
  const postA = uuid()
  const madeUsers: string[] = []
  const madeWs: string[] = []
  const made = new Set<string>()

  const signIn = async (email: string) => {
    const c = createClient(target!.url, target!.anon, { auth: { persistSession: false, autoRefreshToken: false } })
    const { error } = await c.auth.signInWithPassword({ email, password: PASSWORD })
    if (error) throw new Error(`로그인 실패 ${email}: ${error.message}`)
    return c
  }
  /** 서비스 경로로 객체가 있는지 — 세션의 읽기 정책과 무관하게 */
  const exists = async (key: string) => {
    const dir = key.slice(0, key.lastIndexOf('/'))
    const { data, error } = await svc.storage.from(BUCKET).list(dir, { limit: 100 })
    if (error) throw error
    return (data ?? []).some((o) => `${dir}/${o.name}` === key)
  }
  /** 연결 행(글 + 첨부) — RPC 대신 서비스 경로로 직접 넣는다(RPC 는 change-posts.test.ts 가 덮는다) */
  const link = async (key: string, fileId: string) => {
    const { error } = await svc.from('change_post_files').insert({
      id: fileId, workspace_id: wsA, project_id: projA, post_id: postA, original_name: 'a.txt', object_key: key, mime: 'text/plain', byte_size: 2, position: 0,
    })
    if (error) throw error
  }

  beforeAll(async () => {
    svc = createClient(target!.url, target!.service, { auth: { persistSession: false, autoRefreshToken: false } })
    for (const role of ['adminA', 'projMemberA', 'memberA', 'adminB'] as const) {
      const email = `cf-${RUN}-${role.toLowerCase()}@example.com`
      const { data, error } = await svc.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
      if (error || !data.user) throw new Error(`계정 생성 실패: ${error?.message}`)
      madeUsers.push(data.user.id)
      users[role] = { id: data.user.id, client: null as never }
    }
    for (const [id, slug] of [[wsA, `cf-${RUN}-a`], [wsB, `cf-${RUN}-b`]] as const) {
      const { error } = await svc.from('workspaces').insert({ id, slug, name: `변화관리 실측 ${slug}` })
      if (error) throw error
      madeWs.push(id)
    }
    const { error: mErr } = await svc.from('workspace_members').insert([
      { workspace_id: wsA, user_id: users.adminA.id, role: 'admin' },
      { workspace_id: wsA, user_id: users.projMemberA.id, role: 'member' },
      { workspace_id: wsA, user_id: users.memberA.id, role: 'member' },
      { workspace_id: wsB, user_id: users.adminB.id, role: 'admin' },
    ])
    if (mErr) throw mErr
    const { error: prErr } = await svc.from('projects').insert({ id: projA, workspace_id: wsA, name: '변화관리 실측 P', is_private: false })
    if (prErr) throw prErr
    const personId = uuid()
    const { error: peErr } = await svc.from('people').insert({
      id: personId, workspace_id: wsA, display_name: '프로젝트 멤버', email: `cf-${RUN}-projmembera@example.com`, user_id: users.projMemberA.id,
    })
    if (peErr) throw peErr
    const { error: pmErr } = await svc.from('project_members').insert({
      id: uuid(), project_id: projA, person_id: personId, access_role: 'member',
    })
    if (pmErr) throw pmErr
    const { error: pErr } = await svc.from('change_posts').insert({
      id: postA, workspace_id: wsA, project_id: projA, title: '실측', body: '실측', created_by: users.adminA.id, request_id: uuid(),
    })
    if (pErr) throw pErr
    for (const role of ['adminA', 'projMemberA', 'memberA', 'adminB'] as const) users[role].client = await signIn(`cf-${RUN}-${role.toLowerCase()}@example.com`)
  })

  afterAll(async () => {
    if (!svc) return
    if (made.size) await svc.storage.from(BUCKET).remove([...made])
    for (const id of madeWs) await svc.from('workspaces').delete().eq('id', id)
    for (const id of madeUsers) await svc.auth.admin.deleteUser(id)
  })

  it('① 관리자·프로젝트 멤버 세션 upload(upsert: false) — 성공하고 객체가 생긴다', async () => {
    for (const role of ['adminA', 'projMemberA'] as const) {
      const key = keyOf(wsA, projA, postA, uuid())
      const { error } = await users[role].client.storage.from(BUCKET).upload(key, blob('①'), { upsert: false, contentType: 'text/plain' })
      if (!error) made.add(key)
      expect(error?.message ?? null, role).toBeNull()
      expect(await exists(key), role).toBe(true)
    }
  })

  it('② 관리자·프로젝트 멤버 세션이 만든 서명 업로드 URL + uploadToSignedUrl — 성공한다', async () => {
    for (const role of ['adminA', 'projMemberA'] as const) {
      const key = keyOf(wsA, projA, postA, uuid())
      const signed = await users[role].client.storage.from(BUCKET).createSignedUploadUrl(key)
      expect(signed.error?.message ?? null, role).toBeNull()
      const { error } = await users[role].client.storage.from(BUCKET).uploadToSignedUrl(key, signed.data!.token, blob('②'), { contentType: 'text/plain' })
      if (!error) made.add(key)
      expect(error?.message ?? null, role).toBeNull()
      expect(await exists(key), role).toBe(true)
    }
  })

  it('③ service_role 이 만든 서명 업로드 URL + 익명·세션 업로드 — 성공한다', async () => {
    for (const via of ['anon', 'memberA'] as const) {
      const key = keyOf(wsA, projA, postA, uuid())
      const signed = await svc.storage.from(BUCKET).createSignedUploadUrl(key)
      expect(signed.error?.message ?? null).toBeNull()
      const client = via === 'anon'
        ? createClient(target!.url, target!.anon, { auth: { persistSession: false, autoRefreshToken: false } })
        : users.memberA.client
      const { error } = await client.storage.from(BUCKET).uploadToSignedUrl(key, signed.data!.token, blob('③'), { contentType: 'text/plain' })
      if (!error) made.add(key)
      expect(error?.message ?? null, via).toBeNull()
      expect(await exists(key), via).toBe(true)
    }
  })

  it('④ 조회 전용(프로젝트 명단 없음)·다른 워크스페이스 관리자는 ①·② 어느 길로도 A 경로에 올리지 못한다', async () => {
    for (const role of ['memberA', 'adminB'] as const) {
      const c = users[role].client.storage.from(BUCKET)
      const k1 = keyOf(wsA, projA, postA, uuid())
      const r1 = await c.upload(k1, blob('④'), { upsert: false, contentType: 'text/plain' })
      expect(r1.error, `${role} upload`).not.toBeNull()
      expect(await exists(k1), `${role} upload`).toBe(false)
      const k2 = keyOf(wsA, projA, postA, uuid())
      const signed = await c.createSignedUploadUrl(k2)
      if (!signed.error) {
        const r2 = await c.uploadToSignedUrl(k2, signed.data!.token, blob('④'), { contentType: 'text/plain' })
        expect(r2.error, `${role} signed upload`).not.toBeNull()
      }
      expect(await exists(k2), `${role} signed`).toBe(false)
    }
    // 관리자라도 예전 공통 경로(_)·다른 프로젝트·다른 엔터티는 거부
    const pKey = `ws/${wsA}/p/_/change-files/${postA}/${uuid()}-a.txt`
    const rp = await users.adminA.client.storage.from(BUCKET).upload(pKey, blob('p'), { upsert: false, contentType: 'text/plain' })
    expect(rp.error).not.toBeNull()
    expect(await exists(pKey)).toBe(false)
  })

  it('⑤ 연결 안 된 객체는 멤버도 올린 관리자도 못 읽는다 → 연결하면 A 구성원만 읽고, 세션은 연결된 객체를 지우지 못한다', async () => {
    const fileId = uuid()
    const key = keyOf(wsA, projA, postA, fileId)
    const { error } = await users.adminA.client.storage.from(BUCKET).upload(key, blob('⑤'), { upsert: false, contentType: 'text/plain' })
    expect(error?.message ?? null).toBeNull()
    made.add(key)
    const canRead = async (role: keyof typeof users) => {
      const d = await users[role].client.storage.from(BUCKET).download(key)
      const s = await users[role].client.storage.from(BUCKET).createSignedUrl(key, 60)
      return { download: !d.error, signedUrl: !s.error }
    }
    for (const role of ['memberA', 'adminA', 'adminB'] as const) {
      expect(await canRead(role), `연결 전 ${role}`).toEqual({ download: false, signedUrl: false })
    }

    await link(key, fileId)
    expect(await canRead('memberA'), '연결 뒤 memberA').toEqual({ download: true, signedUrl: true })
    expect(await canRead('adminA'), '연결 뒤 adminA').toEqual({ download: true, signedUrl: true })
    expect(await canRead('adminB'), '연결 뒤 adminB').toEqual({ download: false, signedUrl: false })

    // 비공개로 돌리면 명단 없는 워크스페이스 멤버는 연결된 객체도 읽지 못한다 — 명단 멤버와 워크스페이스 관리자는 그대로 읽는다
    const setPrivate = async (v: boolean) => {
      const { error: e } = await svc.from('projects').update({ is_private: v }).eq('id', projA)
      if (e) throw e
    }
    await setPrivate(true)
    try {
      expect(await canRead('memberA'), '비공개 뒤 memberA').toEqual({ download: false, signedUrl: false })
      expect(await canRead('projMemberA'), '비공개 뒤 projMemberA').toEqual({ download: true, signedUrl: true })
      expect(await canRead('adminA'), '비공개 뒤 adminA').toEqual({ download: true, signedUrl: true })
    } finally {
      await setPrivate(false)
    }
    expect(await canRead('memberA'), '다시 공개한 뒤 memberA').toEqual({ download: true, signedUrl: true })

    // 세션 삭제(삭제 정책 없음) — 관리자·멤버 모두 객체가 남는다(remove 는 오류 없이 0건을 돌려줄 수 있어 존재로 판정한다)
    for (const role of ['memberA', 'adminA'] as const) {
      await users[role].client.storage.from(BUCKET).remove([key])
      expect(await exists(key), `${role} 삭제 시도 뒤`).toBe(true)
    }
    // 덮어쓰기(upsert)도 세션은 못 한다 — UPDATE 정책이 없다
    const over = await users.adminA.client.storage.from(BUCKET).upload(key, blob('덮어쓰기'), { upsert: true, contentType: 'text/plain' })
    expect(over.error).not.toBeNull()
    const { data } = await svc.storage.from(BUCKET).download(key)
    expect(await data!.text()).toBe('⑤')
  })

  it('⑥ PostgREST 경유 수정 RPC 의 버전 충돌은 곧바로 사유 코드로 돌아온다(40001 이면 PostgREST 가 재시도해 게이트웨이 시간 초과까지 멈췄다)', async () => {
    const started = Date.now()
    const { error } = await svc.rpc('update_change_post', {
      p_actor: users.adminA.id, p_project_id: projA, p_post_id: postA, p_expected_version: 99, p_title: '실측', p_body: '다른 내용',
      p_keep_file_ids: [], p_new_files: [],
    }).abortSignal(AbortSignal.timeout(10_000))
    expect(error).toMatchObject({ code: 'P0001', message: 'CHANGE_POST_VERSION_CONFLICT' })
    expect(Date.now() - started).toBeLessThan(10_000)
  })

  it('⑦ 객체 정보(info)는 저장된 Content-Type·크기를 준다 — 쓰기 액션이 Range 끝을 크기 안으로 자르는 근거(storage-api 는 크기를 넘는 끝에 응답하지 않는다)', async () => {
    const key = keyOf(wsA, projA, postA, uuid())
    const signed = await svc.storage.from(BUCKET).createSignedUploadUrl(key)
    const bytes = new Blob([new Uint8Array(10)], { type: 'application/octet-stream' })
    const up = await users.adminA.client.storage.from(BUCKET).uploadToSignedUrl(key, signed.data!.token, bytes, { upsert: false })
    expect(up.error?.message ?? null).toBeNull()
    made.add(key)
    const { data, error } = await svc.storage.from(BUCKET).info(key)
    expect(error).toBeNull()
    expect(data).toMatchObject({ size: 10, contentType: 'application/octet-stream' })
    const url = (await svc.storage.from(BUCKET).createSignedUrl(key, 60)).data!.signedUrl
    const res = await fetch(url, { headers: { Range: 'bytes=0-9' }, signal: AbortSignal.timeout(10_000) })
    expect(res.status).toBe(206)
    expect((await res.arrayBuffer()).byteLength).toBe(10)
  })

  it('⑧ 내려받기 이름 — 액션의 download= 로 받은 filename* 가 원래 한글 이름(공백·괄호 포함)으로 풀리고, 빈 download= 는 이름 없는 첨부다', async () => {
    const key = keyOf(wsA, projA, postA, uuid())
    const signed = await svc.storage.from(BUCKET).createSignedUploadUrl(key)
    const up = await users.adminA.client.storage.from(BUCKET).uploadToSignedUrl(key, signed.data!.token, blob('⑧'), { upsert: false })
    expect(up.error?.message ?? null).toBeNull()
    made.add(key)
    await link(key, uuid())
    // 액션과 같은 길 — 구성원 세션이 옵션 없이 서명하고 이름을 직접 붙인다
    const plain = await users.memberA.client.storage.from(BUCKET).createSignedUrl(key, 60)
    expect(plain.error?.message ?? null).toBeNull()
    for (const name of ['표준 용어(개정).pdf', '변화관리 공지 #3 & 안내.hwp']) {
      const res = await fetch(withChangeDownload(plain.data!.signedUrl, name), { signal: AbortSignal.timeout(10_000) })
      expect(res.status).toBe(200)
      await res.arrayBuffer()
      const cd = res.headers.get('content-disposition') ?? ''
      expect(cd, name).toMatch(/^attachment;/)
      expect(cd, name).not.toContain('%25')
      const star = /filename\*=UTF-8''([^;]+)/.exec(cd)
      expect(star, cd).not.toBeNull()
      expect(decodeURIComponent(star![1])).toBe(name)
    }
    const empty = await fetch(withChangeDownload(plain.data!.signedUrl, ''), { signal: AbortSignal.timeout(10_000) })
    await empty.arrayBuffer()
    expect(empty.headers.get('content-disposition')?.trim()).toBe('attachment;')
  })
})
