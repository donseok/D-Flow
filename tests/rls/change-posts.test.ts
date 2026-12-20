// 변화관리 글·첨부(*_change_posts_project_scope — 0067, 기반 0065).
// change_posts·change_post_files — 프로젝트 단위 게시판. 읽기는 프로젝트 열람 권한(RLS can_read_project),
// 쓰기는 service_role 전용 DEFINER RPC 셋(create_change_post·update_change_post·delete_change_post)뿐이고
// RPC 가 행위자 등급(actor_is_project_member)을 다시 본다. 수정·삭제는 작성자 본인(created_by = p_actor)만 허용한다(관리자 우회 없음).
// ① 등록: 프로젝트 멤버 이상 등록·요청 키 멱등(replayed)·재사용 거부·자동 기록·프로젝트별 요청 키 유일·첨부 크기는 저장소 메타데이터에서.
// ② 거부: 등급(조회 전용·타 워크스페이스 관리자/멤버·없는 프로젝트·보관된 워크스페이스)·제목·내용 규칙·인자 모양.
// ③ 첨부: 업로드 안 됨·경로(다른 워크스페이스/프로젝트/글·예전 '_' 경로·파일 id 접두)·크기·개수·중복.
// ④ 수정·삭제: 작성자 본인만(다른 프로젝트/워크스페이스/플랫폼 관리자 및 created_by null 거부)·버전 검사(P0001)·재전송(replayed)·무변경(unchanged)·첨부 빼기/삭제(removed_keys)·순서 재부여·다른 프로젝트 글은 「없음」.
// ⑤ RLS 읽기·저장소 정책: 프로젝트 열람자만 읽고, 행이 없는 객체는 아무도 못 읽고, 업로드는 프로젝트 멤버 이상만 p/<pid>/ 경로에.
// ⑥ 격리·수명: 교차 프로젝트/워크스페이스 FK·계정 삭제(SET NULL)·프로젝트 삭제 요약/캐스케이드/referenced·실행권.
// ⑦ 0067 롤백 왕복(글·객체가 있으면 멈춤, 비우면 0065 로 되돌아가고 다시 적용하면 0067 로 복귀).
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Pool, PoolClient } from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { F, asService, asUser, loadFixture, openPool, pgError } from './harness'

const bySuffix = (dir: string, suffix: string) => {
  const hits = readdirSync(dir).filter((f) => f.endsWith(suffix))
  if (hits.length !== 1) throw new Error(`${dir} 에서 *${suffix} 가 ${hits.length}개다`)
  return readFileSync(join(dir, hits[0]), 'utf8').replace(/^begin;[ \t]*$/gm, '').replace(/^commit;[ \t]*$/gm, '')
}
const MIGRATION = bySuffix('supabase/migrations', '_change_posts_project_scope.sql')
const ROLLBACK = bySuffix('supabase/rollbacks', '_change_posts_project_scope_rollback.sql')

let pool: Pool
beforeAll(async () => { pool = openPool(); await loadFixture(pool) })
afterAll(async () => { await pool?.end() })

const U = F.users
const WS: string = F.ws
const WSB: string = F.wsB
const PA: string = F.projects.a
const PB: string = F.projects.b
const P_PRIV: string = F.projects.aPrivate
const P_WSB: string = F.projects.bWs
const ID = (nn: string) => `00000000-0000-4000-8000-0000000067${nn}`
/** fixture-ws.sql 의 A 프로젝트 글·첨부(객체는 없다 — 전수 교차 탐침용 행) */
const FX_POST = '00000000-0000-0000-7e57-00000000f901'
const FX_FILE = '00000000-0000-0000-7e57-00000000f902'
const FX_KEY = `ws/${WS}/p/${PA}/change-files/${FX_POST}/${FX_FILE}-rls.png`
const MAX = 52428800

const CREATE = 'select public.create_change_post($1, $2, $3, $4, $5, $6, $7::jsonb) as r'
const UPDATE = 'select public.update_change_post($1, $2, $3, $4, $5, $6, $7::uuid[], $8::jsonb) as r'
const DELETE = 'select public.delete_change_post($1, $2, $3) as r'
const SIG_C = 'public.create_change_post(uuid, uuid, uuid, uuid, text, text, jsonb)'
const SIG_U = 'public.update_change_post(uuid, uuid, uuid, integer, text, text, uuid[], jsonb)'
const SIG_D = 'public.delete_change_post(uuid, uuid, uuid)'
const SIG_M = 'public.actor_is_project_member(uuid, uuid)'

type Res = { status: string; id: string; version: number; removed_keys?: string[] }
type FileIn = { id: string; object_key: string; original_name: string; mime: string }
const keyOf = (ws: string, proj: string, post: string, file: string, name = 'a.png') => `ws/${ws}/p/${proj}/change-files/${post}/${file}-${name}`
const fileIn = (post: string, file: string, name = 'a.png', mime = 'image/png', proj = PA, ws = WS): FileIn =>
  ({ id: file, object_key: keyOf(ws, proj, post, file, name), original_name: name, mime })
const putObject = (c: PoolClient, key: string, size: number | null = 10, mime = 'image/png') =>
  c.query(`insert into storage.objects (bucket_id, name, owner, metadata)
           values ('change-files', $1, $2, case when $3::bigint is null then jsonb_build_object('mimetype', $4::text)
                                                else jsonb_build_object('size', $3::bigint, 'mimetype', $4::text) end)`,
  [key, U.member, size, mime])
const put = async (c: PoolClient, files: FileIn[], size = 10) => { for (const f of files) await putObject(c, f.object_key, size) }

type CArgs = { actor?: string; proj?: string; post: string; req: string; title?: string | null; body?: string | null; files?: unknown }
const cArgs = (a: CArgs) => [a.actor ?? U.member, a.proj ?? PA, a.post, a.req,
  a.title === undefined ? '표준용어 변경' : a.title, a.body === undefined ? '고객 → 거래처' : a.body,
  a.files === null ? null : JSON.stringify(a.files ?? [])]
const create = async (c: PoolClient, a: CArgs) => (await c.query<{ r: Res }>(CREATE, cArgs(a))).rows[0].r
const createErr = (c: PoolClient, a: CArgs) => pgError(c, CREATE, cArgs(a))

type UArgs = { actor?: string; proj?: string; post: string; expected: number; title?: string; body?: string; keep?: string[]; add?: unknown }
const uArgs = (a: UArgs) => [a.actor ?? U.member, a.proj ?? PA, a.post, a.expected,
  a.title ?? '표준용어 변경', a.body ?? '고객 → 거래처', a.keep ?? [], JSON.stringify(a.add ?? [])]
const update = async (c: PoolClient, a: UArgs) => (await c.query<{ r: Res }>(UPDATE, uArgs(a))).rows[0].r
const updateErr = (c: PoolClient, a: UArgs) => pgError(c, UPDATE, uArgs(a))

type DArgs = { actor?: string; proj?: string; post: string }
const dArgs = (a: DArgs) => [a.actor ?? U.member, a.proj ?? PA, a.post]
const del = async (c: PoolClient, a: DArgs) => (await c.query<{ r: { status: string; id: string; removed_keys: string[] } }>(DELETE, dArgs(a))).rows[0].r
const delErr = (c: PoolClient, a: DArgs) => pgError(c, DELETE, dArgs(a))

const tally = async (c: PoolClient) => (await c.query<{ p: number; f: number }>(
  'select (select count(*)::int from public.change_posts) as p, (select count(*)::int from public.change_post_files) as f')).rows[0]
const postRow = async (c: PoolClient, id: string) => (await c.query<{
  workspace_id: string; project_id: string; title: string; body: string; created_at: string; created_by: string | null; updated_at: string | null; updated_by: string | null; version: number
}>(`select workspace_id, project_id, title, body, created_at::text, created_by, updated_at::text, updated_by, version from public.change_posts where id = $1`, [id])).rows[0]
const filesOf = async (c: PoolClient, post: string) => (await c.query<{ id: string; object_key: string; byte_size: number; position: number; uploaded_by: string | null }>(
  'select id, object_key, byte_size::int8::float8 as byte_size, position, uploaded_by from public.change_post_files where post_id = $1 order by position', [post])).rows
const become = async (c: PoolClient, uid: string) => {
  await c.query('set local role authenticated')
  await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: uid, role: 'authenticated' })])
}
const count = async (c: PoolClient, sql: string, params: unknown[] = []) => Number((await c.query<{ n: unknown }>(sql, params)).rows[0].n)

describe('① 등록', () => {
  it('프로젝트 관리자가 첨부 2개로 등록 — workspace_id 자동 유도, 작성자·작성일시 자동, 수정 칸 비움', async () => {
    await asService(pool, async (c) => {
      const P = ID('01')
      const files = [fileIn(P, ID('f1'), '화면.png'), fileIn(P, ID('f2'), '규칙.pdf', 'application/pdf')]
      await putObject(c, files[0].object_key, 1234)
      await putObject(c, files[1].object_key, 5678, 'application/pdf')
      const before = await tally(c)
      const r = await create(c, { post: P, req: ID('a1'), files })
      expect(r).toEqual({ status: 'created', id: P, version: 1 })
      const row = await postRow(c, P)
      expect(row).toMatchObject({ workspace_id: WS, project_id: PA, title: '표준용어 변경', body: '고객 → 거래처', created_by: U.member, updated_at: null, updated_by: null, version: 1 })
      expect(row.created_at).not.toBeNull()
      expect(await filesOf(c, P)).toEqual([
        { id: ID('f1'), object_key: files[0].object_key, byte_size: 1234, position: 0, uploaded_by: U.member },
        { id: ID('f2'), object_key: files[1].object_key, byte_size: 5678, position: 1, uploaded_by: U.member },
      ])
      const { rows: [meta] } = await c.query('select original_name, mime, workspace_id, project_id from public.change_post_files where id = $1', [ID('f2')])
      expect(meta).toEqual({ original_name: '규칙.pdf', mime: 'application/pdf', workspace_id: WS, project_id: PA })
      expect(await tally(c)).toEqual({ p: before.p + 1, f: before.f + 2 })

      // 재전송·재사용
      expect(await create(c, { post: P, req: ID('a1'), files })).toEqual({ status: 'replayed', id: P, version: 1 })
      expect(await createErr(c, { post: P, req: ID('a1'), title: '다른 제목', files })).toMatchObject({ code: '23505', message: 'CHANGE_REQUEST_REUSED' })
      expect(await createErr(c, { post: ID('02'), req: ID('a1'), files: [] })).toMatchObject({ code: '23505', message: 'CHANGE_REQUEST_REUSED' })
      expect(await createErr(c, { post: P, req: ID('a2'), files: [] })).toMatchObject({ code: '23505', message: 'CHANGE_REQUEST_REUSED' })
      expect(await tally(c)).toEqual({ p: before.p + 1, f: before.f + 2 })

      // 프로젝트 멤버(dana)·워크스페이스 관리자(승계)·플랫폼 관리자도 등록한다
      expect(await create(c, { actor: U.dual, post: ID('08'), req: ID('a8') })).toEqual({ status: 'created', id: ID('08'), version: 1 })
      expect(await create(c, { actor: U.wsAdmin, post: ID('03'), req: ID('a3') })).toEqual({ status: 'created', id: ID('03'), version: 1 })
      expect(await create(c, { actor: U.platform, post: ID('04'), req: ID('a4') })).toEqual({ status: 'created', id: ID('04'), version: 1 })
    })
  })

  it('같은 요청 키라도 다른 프로젝트면 별개다(요청 키는 프로젝트 안에서만 유일)', async () => {
    await asService(pool, async (c) => {
      expect(await create(c, { proj: PA, post: ID('05'), req: ID('a5') })).toMatchObject({ status: 'created' })
      expect(await create(c, { actor: U.wsAdmin, proj: PB, post: ID('06'), req: ID('a5') })).toMatchObject({ status: 'created' })
      expect(await create(c, { actor: U.bAdmin, proj: P_WSB, post: ID('07'), req: ID('a5') })).toMatchObject({ status: 'created' })
    })
  })
})

describe('② 거부 — 등급·텍스트·인자', () => {
  it('조회 전용·타 워크스페이스 관리자/멤버·없는 프로젝트는 42501 CHANGE_ACTOR_FORBIDDEN', async () => {
    await asService(pool, async (c) => {
      const before = await tally(c)
      for (const actor of [U.aLoose, U.bAdmin, U.bMember]) {
        expect(await createErr(c, { actor, post: ID('10'), req: ID('b0') }), actor).toMatchObject({ code: '42501', message: 'CHANGE_ACTOR_FORBIDDEN' })
      }
      expect(await createErr(c, { actor: U.platform, proj: ID('ee'), post: ID('10'), req: ID('b0') }))
        .toMatchObject({ code: '42501', message: 'CHANGE_ACTOR_FORBIDDEN' })
      expect(await tally(c)).toEqual(before)
    })
  })

  it('보관된 워크스페이스는 작성자·멤버·관리자·플랫폼 관리자도 등록·수정·삭제 모두 42501', async () => {
    await asService(pool, async (c) => {
      await c.query('update public.workspaces set archived_at = now() where id = $1', [WS])
      for (const actor of [U.dual, U.member, U.wsAdmin, U.platform]) {
        expect(await createErr(c, { actor, post: ID('11'), req: ID('b1') })).toMatchObject({ code: '42501', message: 'CHANGE_ACTOR_FORBIDDEN' })
        expect(await updateErr(c, { actor, post: FX_POST, expected: 1, keep: [FX_FILE] })).toMatchObject({ code: '42501', message: 'CHANGE_ACTOR_FORBIDDEN' })
        expect(await delErr(c, { actor, post: FX_POST })).toMatchObject({ code: '42501', message: 'CHANGE_ACTOR_FORBIDDEN' })
      }
    })
  })

  it('제목·내용 규칙·인자 모양 검증', async () => {
    await asService(pool, async (c) => {
      for (const title of ['', '   ', 'a\nb', 'a\rb', '가'.repeat(121)]) {
        expect(await createErr(c, { post: ID('12'), req: ID('b2'), title })).toMatchObject({ code: '22023', message: 'CHANGE_TITLE_INVALID' })
      }
      for (const body of ['', ' \n\t\r ', '가'.repeat(3001)]) {
        expect(await createErr(c, { post: ID('12'), req: ID('b2'), body })).toMatchObject({ code: '22023', message: 'CHANGE_BODY_INVALID' })
      }
      expect(await pgError(c, CREATE, [U.member, null, ID('12'), ID('b2'), 't', 'b', '[]'])).toMatchObject({ code: '22023', message: 'CHANGE_INPUT_INVALID' })
      expect(await pgError(c, UPDATE, [U.member, PA, FX_POST, null, 't', 'b', [FX_FILE], '[]'])).toMatchObject({ code: '22023', message: 'CHANGE_INPUT_INVALID' })
      expect(await pgError(c, DELETE, [U.member, PA, null])).toMatchObject({ code: '22023', message: 'CHANGE_INPUT_INVALID' })
    })
  })
})

describe('③ 첨부 검사', () => {
  it('업로드 안 됨·경로(타 워크스페이스·타 프로젝트·예전 _·타 글·접두 불일치)·크기·개수·중복', async () => {
    await asService(pool, async (c) => {
      const P = ID('20')
      const before = await tally(c)
      const reject = async (files: unknown, code: string, message: string) =>
        expect(await createErr(c, { post: P, req: ID('c0'), files }), message).toMatchObject({ code, message })

      await reject([fileIn(P, ID('f0'))], 'P0002', 'CHANGE_FILE_NOT_UPLOADED')
      const noSize = fileIn(P, ID('f9'))
      await putObject(c, noSize.object_key, null)
      await reject([noSize], 'P0002', 'CHANGE_FILE_NOT_UPLOADED')
      const otherWs = fileIn(P, ID('f1'), 'a.png', 'image/png', P_WSB, WSB)
      await putObject(c, otherWs.object_key)
      await reject([otherWs], '22023', 'CHANGE_FILE_PATH_INVALID')
      const otherProj = fileIn(P, ID('f2'), 'a.png', 'image/png', PB, WS)
      await putObject(c, otherProj.object_key)
      await reject([otherProj], '22023', 'CHANGE_FILE_PATH_INVALID')
      const legacyRoot = { ...fileIn(P, ID('f3')), object_key: `ws/${WS}/p/_/change-files/${P}/${ID('f3')}-a.png` }
      await putObject(c, legacyRoot.object_key)
      await reject([legacyRoot], '22023', 'CHANGE_FILE_PATH_INVALID')
      const otherPost = fileIn(ID('21'), ID('f4'))
      await putObject(c, otherPost.object_key)
      await reject([otherPost], '22023', 'CHANGE_FILE_PATH_INVALID')
      const wrongId = { ...fileIn(P, ID('f5')), id: ID('f6') }
      await putObject(c, wrongId.object_key)
      await reject([wrongId], '22023', 'CHANGE_FILE_PATH_INVALID')
      const big = fileIn(P, ID('f7'))
      await putObject(c, big.object_key, MAX + 1)
      await reject([big], '22023', 'CHANGE_FILE_TOO_LARGE')
      await reject(Array.from({ length: 11 }, (_, i) => fileIn(P, ID(`a${i.toString(16)}`))), '22023', 'CHANGE_FILES_TOO_MANY')
      await reject([{ id: ID('fa'), object_key: FX_KEY, original_name: 'rls.png', mime: 'image/png' }], '23505', 'CHANGE_FILE_DUPLICATE')
      expect(await tally(c)).toEqual(before)
    })
  })
})

describe('④ 수정·삭제 (작성자 본인 전용)', () => {
  it('작성자만 수정·삭제 가능 — 다른 프로젝트/워크스페이스/플랫폼 관리자는 42501, 버전 충돌(P0001)·첨부 빼기·삭제 캐스케이드', async () => {
    await asService(pool, async (c) => {
      const P = ID('30')
      const files = [fileIn(P, ID('31')), fileIn(P, ID('32'), 'b.pdf', 'application/pdf')]
      await put(c, files)
      await create(c, { actor: U.dual, post: P, req: ID('d0'), files })
      const created = await postRow(c, P)

      // 작성자가 아닌 관리자(프로젝트·워크스페이스·플랫폼)도 수정·삭제 불가
      for (const other of [U.member, U.wsAdmin, U.platform]) {
        expect(await updateErr(c, { actor: other, post: P, expected: 1, title: '남이 수정', keep: [ID('31'), ID('32')] }), other)
          .toMatchObject({ code: '42501', message: 'CHANGE_ACTOR_FORBIDDEN' })
        expect(await delErr(c, { actor: other, post: P }), other)
          .toMatchObject({ code: '42501', message: 'CHANGE_ACTOR_FORBIDDEN' })
      }

      // 작성자 본인은 수정·재전송·충돌·무변경·첨부 빼기 가능
      const call: UArgs = { actor: U.dual, post: P, expected: 1, title: '수정', keep: [ID('31'), ID('32')] }
      expect(await update(c, call)).toEqual({ status: 'updated', id: P, version: 2, removed_keys: [] })
      const v2 = await postRow(c, P)
      expect(v2).toMatchObject({ title: '수정', version: 2, updated_by: U.dual, created_at: created.created_at, created_by: U.dual })
      expect(await update(c, call)).toEqual({ status: 'replayed', id: P, version: 2, removed_keys: [] })
      expect(await updateErr(c, { ...call, title: '다른 내용' })).toMatchObject({ code: 'P0001', message: 'CHANGE_POST_VERSION_CONFLICT' })
      expect(await update(c, { ...call, expected: 2 })).toEqual({ status: 'unchanged', id: P, version: 2, removed_keys: [] })

      expect(await update(c, { actor: U.dual, post: P, expected: 2, title: '수정', keep: [ID('32')] }))
        .toEqual({ status: 'updated', id: P, version: 3, removed_keys: [files[0].object_key] })
      expect((await filesOf(c, P)).map((f) => [f.id, f.position])).toEqual([[ID('32'), 0]])

      const BP = ID('3a')
      await create(c, { actor: U.wsAdmin, proj: PB, post: BP, req: ID('d3') })
      expect(await updateErr(c, { actor: U.wsAdmin, proj: PA, post: BP, expected: 1 })).toMatchObject({ code: 'P0002', message: 'CHANGE_POST_NOT_FOUND' })
      expect(await delErr(c, { actor: U.wsAdmin, proj: PA, post: BP })).toMatchObject({ code: 'P0002', message: 'CHANGE_POST_NOT_FOUND' })
      expect(await updateErr(c, { actor: U.dual, proj: PA, post: P, expected: 3, keep: [ID('32'), FX_FILE] })).toMatchObject({ code: 'P0002', message: 'CHANGE_FILE_NOT_FOUND' })

      // 작성자 본인 삭제 — 남은 첨부 키를 돌려주고 행·첨부 캐스케이드
      expect(await del(c, { actor: U.dual, post: P })).toEqual({ status: 'deleted', id: P, removed_keys: [files[1].object_key] })
      expect(await postRow(c, P)).toBeUndefined()
      expect(await filesOf(c, P)).toEqual([])
      expect(await delErr(c, { actor: U.dual, post: P })).toMatchObject({ code: 'P0002', message: 'CHANGE_POST_NOT_FOUND' })

      // 작성자 계정이 삭제된 글(created_by null)은 관리자도 수정·삭제 불가
      const ORPHAN = ID('3b')
      await create(c, { actor: U.member, post: ORPHAN, req: ID('d4') })
      await c.query('update public.change_posts set created_by = null where id = $1', [ORPHAN])
      for (const actor of [U.member, U.wsAdmin, U.platform]) {
        expect(await updateErr(c, { actor, post: ORPHAN, expected: 1, title: 'x' }), actor).toMatchObject({ code: '42501', message: 'CHANGE_ACTOR_FORBIDDEN' })
        expect(await delErr(c, { actor, post: ORPHAN }), actor).toMatchObject({ code: '42501', message: 'CHANGE_ACTOR_FORBIDDEN' })
      }
    })
  })
})

describe('⑤ RLS 읽기·저장소 정책', () => {
  it('프로젝트 열람자만 읽고, 비공개 프로젝트는 명단 밖이 못 읽고, 연결 안 된 객체는 아무도 못 읽는다', async () => {
    await asService(pool, async (c) => {
      const P = ID('40')
      const linked = fileIn(P, ID('41'))
      const loose = fileIn(P, ID('42'))
      await put(c, [linked, loose])
      await create(c, { post: P, req: ID('e0'), files: [linked] })
      const sees = async (postId = P, lk = linked.object_key, ls = loose.object_key) => ({
        posts: await count(c, 'select count(*) as n from public.change_posts where id = $1', [postId]),
        files: await count(c, 'select count(*) as n from public.change_post_files where post_id = $1', [postId]),
        linked: await count(c, `select count(*) as n from storage.objects where bucket_id = 'change-files' and name = $1`, [lk]),
        loose: await count(c, `select count(*) as n from storage.objects where bucket_id = 'change-files' and name = $1`, [ls]),
      })
      await become(c, U.aLoose)
      expect(await sees()).toEqual({ posts: 1, files: 1, linked: 1, loose: 0 })
      await become(c, U.member)
      expect(await sees()).toEqual({ posts: 1, files: 1, linked: 1, loose: 0 })
      await become(c, U.platform)
      expect(await sees()).toEqual({ posts: 1, files: 1, linked: 1, loose: 0 })
      for (const uid of [U.bMember, U.bAdmin]) {
        await become(c, uid)
        expect(await sees(), uid).toEqual({ posts: 0, files: 0, linked: 0, loose: 0 })
      }
      // 보관 시 0행
      await c.query('reset role')
      await c.query('update public.workspaces set archived_at = now() where id = $1', [WS])
      await become(c, U.member)
      expect(await sees()).toEqual({ posts: 0, files: 0, linked: 0, loose: 0 })
    })
  })

  it('세션은 두 표에 insert·update·delete 불가(42501)', async () => {
    for (const uid of [U.member, U.wsAdmin, U.platform]) {
      await asUser(pool, uid, async (c) => {
        for (const sql of [
          `insert into public.change_posts (workspace_id, project_id, title, body, request_id) values ('${WS}', '${PA}', 't', 'b', '${ID('e1')}')`,
          `update public.change_posts set title = 'x' where id = '${FX_POST}'`,
          `delete from public.change_posts where id = '${FX_POST}'`,
          `insert into public.change_post_files (id, workspace_id, project_id, post_id, original_name, object_key, mime, byte_size, position)
             values ('${ID('e2')}', '${WS}', '${PA}', '${FX_POST}', 'a', 'k-${ID('e2')}', 'image/png', 1, 1)`,
          `update public.change_post_files set original_name = 'x' where id = '${FX_FILE}'`,
          `delete from public.change_post_files where id = '${FX_FILE}'`,
        ]) expect(await pgError(c, sql), sql).toMatchObject({ code: '42501', message: expect.stringContaining('permission denied') })
      })
    }
  })

  it('업로드는 해당 프로젝트 멤버 이상(프로젝트/워크스페이스/플랫폼 관리자 포함)만 p/<pid>/ 경로에 — 예전 _ 경로·조회 전용은 거부', async () => {
    const P = ID('43')
    const ins = 'insert into storage.objects (bucket_id, name, owner) values ($1, $2, $3)'
    for (const uid of [U.dual, U.member, U.wsAdmin, U.platform]) {
      await asUser(pool, uid, async (c) => {
        expect(await pgError(c, ins, ['change-files', keyOf(WS, PA, P, ID('44')), uid]), uid).toBeNull()
        // 예전 '_' 경로 거부
        expect(await pgError(c, ins, ['change-files', `ws/${WS}/p/_/change-files/${P}/${ID('45')}-a.png`, uid])).toMatchObject({ code: '42501' })
        // 다른 워크스페이스 id 로 위조한 경로 거부
        expect(await pgError(c, ins, ['change-files', keyOf(WSB, PA, P, ID('46')), uid])).toMatchObject({ code: '42501' })
      })
    }
    for (const uid of [U.aLoose, U.bAdmin, U.bMember]) {
      await asUser(pool, uid, async (c) => {
        expect(await pgError(c, ins, ['change-files', keyOf(WS, PA, P, ID('47')), uid]), uid).toMatchObject({ code: '42501' })
      })
    }
    for (const uid of [U.bMember, U.bAdmin]) {
      await asUser(pool, uid, async (c) => {
        expect(await pgError(c, ins, ['change-files', keyOf(WSB, P_WSB, P, ID('48')), uid]), uid).toBeNull()
      })
    }
  })
})

describe('⑥ 격리·수명·실행권', () => {
  it('다른 프로젝트·워크스페이스 조합은 복합 FK 23503', async () => {
    await asService(pool, async (c) => {
      expect(await pgError(c,
        `insert into public.change_posts (workspace_id, project_id, title, body, request_id)
         values ($1, $2, 't', 'b', $3)`, [WS, P_WSB, ID('50')])).toMatchObject({ code: '23503' })
      expect(await pgError(c,
        `insert into public.change_post_files (id, workspace_id, project_id, post_id, original_name, object_key, mime, byte_size, position)
         values ($1, $2, $3, $4, 'a.png', $5, 'image/png', 1, 0)`, [ID('51'), WS, PB, FX_POST, keyOf(WS, PB, FX_POST, ID('51'))]))
        .toMatchObject({ code: '23503' })
    })
  })

  it('project_delete_summary 는 change_posts 를 세고, 세 RPC 는 service_role 전용, 내부 판정 함수는 anon/authenticated 거부', async () => {
    await asService(pool, async (c) => {
      const { rows: [{ r }] } = await c.query<{ r: { removed: Record<string, number> } }>(
        'select public.project_delete_summary($1) as r', [PA])
      expect(r.removed.change_posts).toBeGreaterThanOrEqual(1)
    })
    for (const sig of [SIG_C, SIG_U, SIG_D]) {
      const { rows } = await pool.query(
        `select has_function_privilege('anon', $1, 'EXECUTE') as anon, has_function_privilege('authenticated', $1, 'EXECUTE') as auth,
                has_function_privilege('service_role', $1, 'EXECUTE') as svc`, [sig])
      expect(rows, sig).toEqual([{ anon: false, auth: false, svc: true }])
    }
    const { rows: helperPriv } = await pool.query(
      `select has_function_privilege('anon', $1, 'EXECUTE') as anon, has_function_privilege('authenticated', $1, 'EXECUTE') as auth`, [SIG_M])
    expect(helperPriv).toEqual([{ anon: false, auth: false }])
    // private 프로젝트 id 참조 확인용
    expect(P_PRIV).toBeTruthy()
  })
})

describe('⑦ 0067 롤백 왕복', () => {
  it('글·객체가 있으면 멈추고, 비우면 0065 로 되돌아간다 → 다시 적용하면 0067 로 복귀한다', async () => {
    await asService(pool, async (c) => {
      const hasCol = async () => (await c.query<{ ok: boolean }>(
        `select exists (select 1 from pg_attribute where attrelid = 'public.change_posts'::regclass and attname = 'project_id' and not attisdropped) as ok`)).rows[0].ok
      const hasDel = async () => (await c.query<{ ok: boolean }>(`select to_regprocedure('${SIG_D}') is not null as ok`)).rows[0].ok
      expect(await hasCol()).toBe(true)
      expect(await hasDel()).toBe(true)
      expect(await pgError(c, ROLLBACK)).toMatchObject({ message: 'CHANGE_POSTS_ROLLBACK_NOT_EMPTY' })
      await c.query('delete from public.change_posts')
      await putObject(c, keyOf(WS, PA, ID('60'), ID('61')))
      expect(await pgError(c, ROLLBACK)).toMatchObject({ message: 'CHANGE_POSTS_ROLLBACK_NOT_EMPTY' })
      await c.query(`set local storage.allow_delete_query = 'true'`)
      await c.query(`delete from storage.objects where bucket_id = 'change-files'`)
      await c.query('reset storage.allow_delete_query')
      await c.query(ROLLBACK)
      expect(await hasCol()).toBe(false)
      expect(await hasDel()).toBe(false)
      await c.query(MIGRATION)
      expect(await hasCol()).toBe(true)
      expect(await hasDel()).toBe(true)
      const P = ID('62')
      const files = [fileIn(P, ID('63'))]
      await put(c, files)
      expect(await create(c, { post: P, req: ID('f3'), files })).toMatchObject({ status: 'created', version: 1 })
    })
  })
})
