// 변화관리 글·첨부(*_change_posts — 0065).
// change_posts·change_post_files — 워크스페이스 공통 게시판. 읽기는 그 워크스페이스 구성원(RLS), 쓰기는 service_role 전용 DEFINER RPC 둘
// (create_change_post·update_change_post)뿐이고 RPC 가 행위자 등급(actor_is_workspace_admin)을 다시 본다.
// ① 등록: 요청 키 멱등(replayed)·재사용 거부·자동 기록(작성자·작성일시, 수정 칸은 비움)·첨부 크기는 저장소 메타데이터에서.
// ② 거부: 등급(멤버·다른 워크스페이스 관리자·없는·보관된 워크스페이스)·제목·내용 규칙·인자 모양.
// ③ 첨부: 업로드 안 됨·경로(다른 워크스페이스·다른 글·파일 id 접두·프로젝트 경로)·크기·개수·중복. 거부된 호출은 아무것도 남기지 않는다.
// ④ 수정: 버전 검사·재전송(replayed)·무변경(unchanged)·첨부 빼기(removed_keys)·순서 재부여·다른 글/워크스페이스 id 는 「없음」.
// ⑤ RLS 읽기·저장소 정책: 구성원만 읽고, 행이 없는(연결 안 된) 객체는 아무도 못 읽고, 업로드는 관리자만 '_' 경로에.
// ⑥ 격리·수명: 교차 워크스페이스 파일 행(FK)·계정 삭제(SET NULL)·빈 워크스페이스 삭제 검사·실행권.
// ⑦ 롤백 왕복.
// 케이스는 begin…rollback 이라 픽스처 밖에는 아무것도 남기지 않는다. 마이그레이션은 번호가 아니라 접미로 찾는다(CLAUDE.md 데이터 규칙).
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Pool, PoolClient } from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { F, asService, asUser, loadFixture, openPool, pgError } from './harness'

/** 자체 begin;/commit; 을 걷어 이 연결의 트랜잭션 안에서 돈다(minute-wbs-links.test.ts 와 같은 방식) */
const bySuffix = (dir: string, suffix: string) => {
  const hits = readdirSync(dir).filter((f) => f.endsWith(suffix))
  if (hits.length !== 1) throw new Error(`${dir} 에서 *${suffix} 가 ${hits.length}개다`)
  return readFileSync(join(dir, hits[0]), 'utf8').replace(/^begin;[ \t]*$/gm, '').replace(/^commit;[ \t]*$/gm, '')
}
const MIGRATION = bySuffix('supabase/migrations', '_change_posts.sql')
const ROLLBACK = bySuffix('supabase/rollbacks', '_change_posts_rollback.sql')

let pool: Pool
beforeAll(async () => { pool = openPool(); await loadFixture(pool) })
afterAll(async () => { await pool?.end() })

const U = F.users
const WS: string = F.ws
const WSB: string = F.wsB
const ID = (nn: string) => `00000000-0000-4000-8000-0000000065${nn}`
/** fixture-ws.sql 의 A 글·첨부(객체는 없다 — 전수 교차 탐침용 행) */
const FX_POST = '00000000-0000-0000-7e57-00000000f901'
const FX_FILE = '00000000-0000-0000-7e57-00000000f902'
const FX_KEY = `ws/${WS}/p/_/change-files/${FX_POST}/${FX_FILE}-rls.png`
const MAX = 52428800

const CREATE = 'select public.create_change_post($1, $2, $3, $4, $5, $6, $7::jsonb) as r'
const UPDATE = 'select public.update_change_post($1, $2, $3, $4, $5, $6, $7::uuid[], $8::jsonb) as r'
const SIG_C = 'public.create_change_post(uuid, uuid, uuid, uuid, text, text, jsonb)'
const SIG_U = 'public.update_change_post(uuid, uuid, uuid, integer, text, text, uuid[], jsonb)'

type Res = { status: string; id: string; version: number; removed_keys?: string[] }
type FileIn = { id: string; object_key: string; original_name: string; mime: string }
const keyOf = (ws: string, post: string, file: string, name = 'a.png') => `ws/${ws}/p/_/change-files/${post}/${file}-${name}`
const fileIn = (post: string, file: string, name = 'a.png', mime = 'image/png', ws = WS): FileIn =>
  ({ id: file, object_key: keyOf(ws, post, file, name), original_name: name, mime })
/** 업로드된 객체 하나 — 크기는 저장소가 metadata.size 에 적는 값(RPC 는 이것만 믿는다) */
const putObject = (c: PoolClient, key: string, size: number | null = 10, mime = 'image/png') =>
  c.query(`insert into storage.objects (bucket_id, name, owner, metadata)
           values ('change-files', $1, $2, case when $3::bigint is null then jsonb_build_object('mimetype', $4::text)
                                                else jsonb_build_object('size', $3::bigint, 'mimetype', $4::text) end)`,
  [key, U.wsAdmin, size, mime])
const put = async (c: PoolClient, files: FileIn[], size = 10) => { for (const f of files) await putObject(c, f.object_key, size) }

type CArgs = { actor?: string; ws?: string; post: string; req: string; title?: string | null; body?: string | null; files?: unknown }
const cArgs = (a: CArgs) => [a.actor ?? U.wsAdmin, a.ws ?? WS, a.post, a.req,
  a.title === undefined ? '표준용어 변경' : a.title, a.body === undefined ? '고객 → 거래처' : a.body,
  a.files === null ? null : JSON.stringify(a.files ?? [])]
const create = async (c: PoolClient, a: CArgs) => (await c.query<{ r: Res }>(CREATE, cArgs(a))).rows[0].r
const createErr = (c: PoolClient, a: CArgs) => pgError(c, CREATE, cArgs(a))

type UArgs = { actor?: string; ws?: string; post: string; expected: number; title?: string; body?: string; keep?: string[]; add?: unknown }
const uArgs = (a: UArgs) => [a.actor ?? U.wsAdmin, a.ws ?? WS, a.post, a.expected,
  a.title ?? '표준용어 변경', a.body ?? '고객 → 거래처', a.keep ?? [], JSON.stringify(a.add ?? [])]
const update = async (c: PoolClient, a: UArgs) => (await c.query<{ r: Res }>(UPDATE, uArgs(a))).rows[0].r
const updateErr = (c: PoolClient, a: UArgs) => pgError(c, UPDATE, uArgs(a))

const tally = async (c: PoolClient) => (await c.query<{ p: number; f: number }>(
  'select (select count(*)::int from public.change_posts) as p, (select count(*)::int from public.change_post_files) as f')).rows[0]
const postRow = async (c: PoolClient, id: string) => (await c.query<{
  title: string; body: string; created_at: string; created_by: string | null; updated_at: string | null; updated_by: string | null; version: number
}>(`select title, body, created_at::text, created_by, updated_at::text, updated_by, version from public.change_posts where id = $1`, [id])).rows[0]
const filesOf = async (c: PoolClient, post: string) => (await c.query<{ id: string; object_key: string; byte_size: number; position: number; uploaded_by: string | null }>(
  'select id, object_key, byte_size::int8::float8 as byte_size, position, uploaded_by from public.change_post_files where post_id = $1 order by position', [post])).rows
/** 같은 트랜잭션 안에서 세션 흉내(authenticated + JWT sub) — 서비스 경로로 넣은 행을 그대로 두고 읽기 판정을 본다 */
const become = async (c: PoolClient, uid: string) => {
  await c.query('set local role authenticated')
  await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: uid, role: 'authenticated' })])
}
const count = async (c: PoolClient, sql: string, params: unknown[] = []) => Number((await c.query<{ n: unknown }>(sql, params)).rows[0].n)

describe('① 등록', () => {
  it('관리자가 첨부 2개로 등록 — 작성자·작성일시 자동, 수정 칸 비움, 크기는 저장소 메타데이터, 순서는 배열 순서', async () => {
    await asService(pool, async (c) => {
      const P = ID('01')
      const files = [fileIn(P, ID('f1'), '화면.png'), fileIn(P, ID('f2'), '규칙.pdf', 'application/pdf')]
      await putObject(c, files[0].object_key, 1234)
      await putObject(c, files[1].object_key, 5678, 'application/pdf')
      const before = await tally(c)
      const r = await create(c, { post: P, req: ID('a1'), files })
      expect(r).toEqual({ status: 'created', id: P, version: 1 })
      const row = await postRow(c, P)
      expect(row).toMatchObject({ title: '표준용어 변경', body: '고객 → 거래처', created_by: U.wsAdmin, updated_at: null, updated_by: null, version: 1 })
      expect(row.created_at).not.toBeNull()
      expect(await filesOf(c, P)).toEqual([
        { id: ID('f1'), object_key: files[0].object_key, byte_size: 1234, position: 0, uploaded_by: U.wsAdmin },
        { id: ID('f2'), object_key: files[1].object_key, byte_size: 5678, position: 1, uploaded_by: U.wsAdmin },
      ])
      const { rows: [meta] } = await c.query('select original_name, mime, workspace_id from public.change_post_files where id = $1', [ID('f2')])
      expect(meta).toEqual({ original_name: '규칙.pdf', mime: 'application/pdf', workspace_id: WS })
      expect(await tally(c)).toEqual({ p: before.p + 1, f: before.f + 2 })

      // 같은 요청 재전송 — 같은 글, 행 수 그대로
      expect(await create(c, { post: P, req: ID('a1'), files })).toEqual({ status: 'replayed', id: P, version: 1 })
      expect(await tally(c)).toEqual({ p: before.p + 1, f: before.f + 2 })
      // 같은 요청 키·다른 내용 / 다른 글 id → 재사용 거부. 이미 있는 글 id 를 새 요청 키로 → 재사용 거부
      expect(await createErr(c, { post: P, req: ID('a1'), title: '다른 제목', files })).toMatchObject({ code: '23505', message: 'CHANGE_REQUEST_REUSED' })
      expect(await createErr(c, { post: ID('02'), req: ID('a1'), files: [] })).toMatchObject({ code: '23505', message: 'CHANGE_REQUEST_REUSED' })
      expect(await createErr(c, { post: P, req: ID('a2'), files: [] })).toMatchObject({ code: '23505', message: 'CHANGE_REQUEST_REUSED' })
      expect(await tally(c)).toEqual({ p: before.p + 1, f: before.f + 2 })

      // 플랫폼 관리자(워크스페이스 소속 없음)도 등록한다 — 첨부 없이
      expect(await create(c, { actor: U.platform, post: ID('03'), req: ID('a3') })).toEqual({ status: 'created', id: ID('03'), version: 1 })
      expect((await postRow(c, ID('03'))).created_by).toBe(U.platform)
    })
  })

  it('같은 요청 키라도 다른 워크스페이스면 별개다(요청 키는 워크스페이스 안에서만 유일)', async () => {
    await asService(pool, async (c) => {
      expect(await create(c, { post: ID('04'), req: ID('a4') })).toMatchObject({ status: 'created' })
      expect(await create(c, { actor: U.bAdmin, ws: WSB, post: ID('05'), req: ID('a4') })).toMatchObject({ status: 'created' })
    })
  })
})

describe('② 거부 — 등급·텍스트·인자', () => {
  it('멤버·다른 워크스페이스 관리자·없는 워크스페이스는 42501 CHANGE_ACTOR_FORBIDDEN', async () => {
    await asService(pool, async (c) => {
      const before = await tally(c)
      for (const actor of [U.aLoose, U.bAdmin, U.bMember, U.member]) {
        // alice(U.member)는 A 의 프로젝트 관리자지만 워크스페이스 관리자는 아니다
        expect(await createErr(c, { actor, post: ID('10'), req: ID('b0') }), actor).toMatchObject({ code: '42501', message: 'CHANGE_ACTOR_FORBIDDEN' })
      }
      expect(await createErr(c, { actor: U.platform, ws: ID('ee'), post: ID('10'), req: ID('b0') }))
        .toMatchObject({ code: '42501', message: 'CHANGE_ACTOR_FORBIDDEN' })
      expect(await tally(c)).toEqual(before)
    })
  })

  it('보관된 워크스페이스는 관리자·플랫폼 관리자도 42501', async () => {
    await asService(pool, async (c) => {
      await c.query('update public.workspaces set archived_at = now() where id = $1', [WS])
      for (const actor of [U.wsAdmin, U.platform]) {
        expect(await createErr(c, { actor, post: ID('11'), req: ID('b1') })).toMatchObject({ code: '42501', message: 'CHANGE_ACTOR_FORBIDDEN' })
        expect(await updateErr(c, { actor, post: FX_POST, expected: 1, keep: [FX_FILE] })).toMatchObject({ code: '42501', message: 'CHANGE_ACTOR_FORBIDDEN' })
      }
    })
  })

  it('제목·내용 규칙 — 공백만·줄바꿈·길이 초과는 거부, 경계값(120·3,000자)은 통과', async () => {
    await asService(pool, async (c) => {
      const before = await tally(c)
      for (const title of ['', '   ', '　 ', 'a\nb', 'a\rb', '가'.repeat(121)]) {
        expect(await createErr(c, { post: ID('12'), req: ID('b2'), title }), JSON.stringify(title)).toMatchObject({ code: '22023', message: 'CHANGE_TITLE_INVALID' })
      }
      for (const body of ['', ' \n\t\r ', '　', '가'.repeat(3001)]) {
        expect(await createErr(c, { post: ID('12'), req: ID('b2'), body }), JSON.stringify(body).slice(0, 20)).toMatchObject({ code: '22023', message: 'CHANGE_BODY_INVALID' })
      }
      expect(await tally(c)).toEqual(before)
      expect(await create(c, { post: ID('12'), req: ID('b2'), title: '가'.repeat(120), body: `첫 줄\n${'나'.repeat(2996)}` }))
        .toMatchObject({ status: 'created' })
      expect(await updateErr(c, { post: ID('12'), expected: 1, title: 'a\nb' })).toMatchObject({ code: '22023', message: 'CHANGE_TITLE_INVALID' })
      expect(await updateErr(c, { post: ID('12'), expected: 1, body: ' ' })).toMatchObject({ code: '22023', message: 'CHANGE_BODY_INVALID' })
    })
  })

  it('null 인자·jsonb 모양이 틀리면 22023 CHANGE_INPUT_INVALID', async () => {
    await asService(pool, async (c) => {
      const P = ID('13')
      const ok = fileIn(P, ID('f3'))
      const bad: Array<[string, CArgs]> = [
        ['title null', { post: P, req: ID('b3'), title: null }],
        ['body null', { post: P, req: ID('b3'), body: null }],
        ['files null', { post: P, req: ID('b3'), files: null }],
        ['files 객체', { post: P, req: ID('b3'), files: {} }],
        ['원소가 문자열', { post: P, req: ID('b3'), files: ['x'] }],
        ['mime 없음', { post: P, req: ID('b3'), files: [{ id: ok.id, object_key: ok.object_key, original_name: 'a.png' }] }],
        ['id 가 uuid 아님', { post: P, req: ID('b3'), files: [{ ...ok, id: 'zz' }] }],
        ['이름 빈칸', { post: P, req: ID('b3'), files: [{ ...ok, original_name: '' }] }],
        ['이름 제어 문자', { post: P, req: ID('b3'), files: [{ ...ok, original_name: 'a\u0007.png' }] }],
        ['이름 256자', { post: P, req: ID('b3'), files: [{ ...ok, original_name: 'a'.repeat(256) }] }],
      ]
      for (const [why, a] of bad) expect(await createErr(c, a), why).toMatchObject({ code: '22023', message: 'CHANGE_INPUT_INVALID' })
      for (const [why, args] of [
        ['actor null', [null, WS, P, ID('b3'), 't', 'b', '[]']],
        ['workspace null', [U.wsAdmin, null, P, ID('b3'), 't', 'b', '[]']],
        ['post null', [U.wsAdmin, WS, null, ID('b3'), 't', 'b', '[]']],
        ['request null', [U.wsAdmin, WS, P, null, 't', 'b', '[]']],
      ] as const) expect(await pgError(c, CREATE, [...args]), why).toMatchObject({ code: '22023', message: 'CHANGE_INPUT_INVALID' })
      for (const [why, args] of [
        ['expected null', [U.wsAdmin, WS, FX_POST, null, 't', 'b', [FX_FILE], '[]']],
        ['keep null', [U.wsAdmin, WS, FX_POST, 1, 't', 'b', null, '[]']],
        ['keep 에 null', [U.wsAdmin, WS, FX_POST, 1, 't', 'b', [null], '[]']],
        ['keep 중복', [U.wsAdmin, WS, FX_POST, 1, 't', 'b', [FX_FILE, FX_FILE], '[]']],
        ['new null', [U.wsAdmin, WS, FX_POST, 1, 't', 'b', [FX_FILE], null]],
      ] as const) expect(await pgError(c, UPDATE, [...args]), why).toMatchObject({ code: '22023', message: 'CHANGE_INPUT_INVALID' })
    })
  })
})

describe('③ 첨부 검사', () => {
  it('업로드 안 됨·경로·크기·개수·중복 — 거부된 호출은 두 표에 아무것도 남기지 않는다', async () => {
    await asService(pool, async (c) => {
      const P = ID('20')
      const before = await tally(c)
      const reject = async (files: unknown, code: string, message: string) =>
        expect(await createErr(c, { post: P, req: ID('c0'), files }), message).toMatchObject({ code, message })

      // 객체 없음
      await reject([fileIn(P, ID('f0'))], 'P0002', 'CHANGE_FILE_NOT_UPLOADED')
      // 크기를 못 읽는 객체(metadata.size 없음)
      const noSize = fileIn(P, ID('f9'))
      await putObject(c, noSize.object_key, null)
      await reject([noSize], 'P0002', 'CHANGE_FILE_NOT_UPLOADED')
      // 다른 워크스페이스 경로(객체는 있다)
      const otherWs = fileIn(P, ID('f1'), 'a.png', 'image/png', WSB)
      await putObject(c, otherWs.object_key)
      await reject([otherWs], '22023', 'CHANGE_FILE_PATH_INVALID')
      // 다른 글 id 경로
      const otherPost = fileIn(ID('21'), ID('f2'))
      await putObject(c, otherPost.object_key)
      await reject([otherPost], '22023', 'CHANGE_FILE_PATH_INVALID')
      // 파일 id 접두가 다르다
      const wrongId = { ...fileIn(P, ID('f3')), id: ID('f4') }
      await putObject(c, wrongId.object_key)
      await reject([wrongId], '22023', 'CHANGE_FILE_PATH_INVALID')
      // 프로젝트 경로(p/<pid>) — 변화관리는 워크스페이스 공통('_')만
      const projectPath = { ...fileIn(P, ID('f5')), object_key: `ws/${WS}/p/${F.projects.a}/change-files/${P}/${ID('f5')}-a.png` }
      await putObject(c, projectPath.object_key)
      await reject([projectPath], '22023', 'CHANGE_FILE_PATH_INVALID')
      // 엔터티가 다르다(이슈 첨부 꼴)
      const otherEntity = { ...fileIn(P, ID('f6')), object_key: `ws/${WS}/p/_/issue-attachments/${P}/${ID('f6')}-a.png` }
      await reject([otherEntity], '22023', 'CHANGE_FILE_PATH_INVALID')
      // 크기 초과(52,428,801)
      const big = fileIn(P, ID('f7'))
      await putObject(c, big.object_key, MAX + 1)
      await reject([big], '22023', 'CHANGE_FILE_TOO_LARGE')
      // 11개
      await reject(Array.from({ length: 11 }, (_, i) => fileIn(P, ID(`a${i.toString(16)}`))), '22023', 'CHANGE_FILES_TOO_MANY')
      // 같은 파일 두 번
      const ok = fileIn(P, ID('f8'))
      await putObject(c, ok.object_key)
      await reject([ok, ok], '23505', 'CHANGE_FILE_DUPLICATE')
      // 다른 글이 쓰는 키(픽스처 글의 첨부)
      await reject([{ id: ID('fa'), object_key: FX_KEY, original_name: 'rls.png', mime: 'image/png' }], '23505', 'CHANGE_FILE_DUPLICATE')
      // 다른 글이 쓰는 파일 id
      await reject([{ ...fileIn(P, FX_FILE) }], '23505', 'CHANGE_FILE_DUPLICATE')
      expect(await tally(c)).toEqual(before)

      // 경계값 — 정확히 52,428,800바이트·0바이트·10개는 통과
      const edge = fileIn(P, ID('fb'))
      const empty = fileIn(P, ID('fc'), 'empty.txt', 'text/plain')
      await putObject(c, edge.object_key, MAX)
      await putObject(c, empty.object_key, 0)
      const eight = Array.from({ length: 8 }, (_, i) => fileIn(P, ID(`b${i.toString(16)}`)))
      await put(c, eight)
      expect(await create(c, { post: P, req: ID('c0'), files: [edge, empty, ...eight] })).toMatchObject({ status: 'created' })
      expect((await filesOf(c, P)).map((f) => [f.byte_size, f.position]).slice(0, 2)).toEqual([[MAX, 0], [0, 1]])
      expect(await tally(c)).toEqual({ p: before.p + 1, f: before.f + 10 })
    })
  })
})

describe('④ 수정', () => {
  it('제목만 바꿈 → updated(버전 2, 수정자 기록, 작성 정보 불변) · 재전송 → replayed · 낡은 버전 → 충돌 · 무변경 → unchanged', async () => {
    await asService(pool, async (c) => {
      const P = ID('30')
      const files = [fileIn(P, ID('31')), fileIn(P, ID('32'), 'b.pdf', 'application/pdf')]
      await put(c, files)
      await create(c, { post: P, req: ID('d0'), files })
      const created = await postRow(c, P)

      const call: UArgs = { actor: U.platform, post: P, expected: 1, title: '표준용어 변경(수정)', keep: [ID('31'), ID('32')] }
      expect(await update(c, call)).toEqual({ status: 'updated', id: P, version: 2, removed_keys: [] })
      const v2 = await postRow(c, P)
      expect(v2).toMatchObject({ title: '표준용어 변경(수정)', version: 2, updated_by: U.platform,
        created_at: created.created_at, created_by: U.wsAdmin })
      expect(v2.updated_at).not.toBeNull()

      // 같은 호출 재전송 — 아무것도 바꾸지 않고 replayed
      expect(await update(c, call)).toEqual({ status: 'replayed', id: P, version: 2, removed_keys: [] })
      expect(await postRow(c, P)).toEqual(v2)
      // 다른 사람이 같은 내용을 낡은 버전으로 — 재전송이 아니다(수정자가 다르다) → 충돌
      expect(await updateErr(c, { ...call, actor: U.wsAdmin })).toMatchObject({ code: '40001', message: 'CHANGE_POST_VERSION_CONFLICT' })
      // 낡은 버전·다른 내용 → 충돌
      expect(await updateErr(c, { ...call, body: '다른 내용' })).toMatchObject({ code: '40001', message: 'CHANGE_POST_VERSION_CONFLICT' })
      // 앞선 버전(3)도 충돌
      expect(await updateErr(c, { ...call, expected: 3 })).toMatchObject({ code: '40001', message: 'CHANGE_POST_VERSION_CONFLICT' })
      // 무변경 — 버전·수정 칸 그대로
      expect(await update(c, { ...call, actor: U.wsAdmin, expected: 2 })).toEqual({ status: 'unchanged', id: P, version: 2, removed_keys: [] })
      expect(await postRow(c, P)).toEqual(v2)
      expect(await filesOf(c, P)).toHaveLength(2)
    })
  })

  it('첨부 하나 빼기 → removed_keys·남은 첨부 순서 0, 새 첨부는 기존 뒤에 붙는다', async () => {
    await asService(pool, async (c) => {
      const P = ID('33')
      const files = [fileIn(P, ID('34')), fileIn(P, ID('35'))]
      await put(c, files)
      await create(c, { post: P, req: ID('d1'), files })

      expect(await update(c, { post: P, expected: 1, keep: [ID('35')] }))
        .toEqual({ status: 'updated', id: P, version: 2, removed_keys: [files[0].object_key] })
      expect((await filesOf(c, P)).map((f) => [f.id, f.position])).toEqual([[ID('35'), 0]])
      expect(await postRow(c, P)).toMatchObject({ version: 2, updated_by: U.wsAdmin })
      // 뺀 객체는 RPC 가 지우지 않는다(지우기는 액션이 성공 뒤에) — 저장소에 그대로
      expect(await count(c, `select count(*) as n from storage.objects where bucket_id = 'change-files' and name = $1`, [files[0].object_key])).toBe(1)

      const add = [fileIn(P, ID('36'), 'c.txt', 'text/plain'), fileIn(P, ID('37'))]
      await putObject(c, add[0].object_key, 77)
      await putObject(c, add[1].object_key, 88)
      expect(await update(c, { post: P, expected: 2, keep: [ID('35')], add })).toEqual({ status: 'updated', id: P, version: 3, removed_keys: [] })
      expect((await filesOf(c, P)).map((f) => [f.id, f.position, f.byte_size])).toEqual([[ID('35'), 0, 10], [ID('36'), 1, 77], [ID('37'), 2, 88]])
      // 같은 호출 재전송 — 새 첨부가 이미 붙어 있어도 replayed(중복 거부가 아니다)
      expect(await update(c, { post: P, expected: 2, keep: [ID('35')], add })).toEqual({ status: 'replayed', id: P, version: 3, removed_keys: [] })
      // 가운데 것을 빼면 순서가 0..n-1 로 다시 매겨진다
      expect(await update(c, { post: P, expected: 3, keep: [ID('35'), ID('37')] }))
        .toEqual({ status: 'updated', id: P, version: 4, removed_keys: [add[0].object_key] })
      expect((await filesOf(c, P)).map((f) => [f.id, f.position])).toEqual([[ID('35'), 0], [ID('37'), 1]])
    })
  })

  it('남의 첨부·다른 워크스페이스 글은 「없음」, 등급·개수·중복 검사', async () => {
    await asService(pool, async (c) => {
      const P = ID('38')
      const files = [fileIn(P, ID('39'))]
      await put(c, files)
      await create(c, { post: P, req: ID('d2'), files })
      const BP = ID('3a')
      await create(c, { actor: U.bAdmin, ws: WSB, post: BP, req: ID('d3') })
      const before = await tally(c)

      // keep 에 다른 글의 첨부 id
      expect(await updateErr(c, { post: P, expected: 1, keep: [ID('39'), FX_FILE] })).toMatchObject({ code: 'P0002', message: 'CHANGE_FILE_NOT_FOUND' })
      expect(await updateErr(c, { post: P, expected: 1, keep: [ID('ff')] })).toMatchObject({ code: 'P0002', message: 'CHANGE_FILE_NOT_FOUND' })
      // B 의 글 id + A 워크스페이스 인자 → 없음(존재를 알려 주지 않는다). 없는 글 id 도 같다
      expect(await updateErr(c, { post: BP, expected: 1 })).toMatchObject({ code: 'P0002', message: 'CHANGE_POST_NOT_FOUND' })
      expect(await updateErr(c, { post: ID('3b'), expected: 1 })).toMatchObject({ code: 'P0002', message: 'CHANGE_POST_NOT_FOUND' })
      // B 워크스페이스 인자 — A 관리자는 등급에서 거부
      expect(await updateErr(c, { ws: WSB, post: BP, expected: 1 })).toMatchObject({ code: '42501', message: 'CHANGE_ACTOR_FORBIDDEN' })
      // 멤버는 수정 못 한다
      expect(await updateErr(c, { actor: U.aLoose, post: P, expected: 1, keep: [ID('39')], title: 'x' })).toMatchObject({ code: '42501', message: 'CHANGE_ACTOR_FORBIDDEN' })
      // keep 1 + 새 10 = 11
      expect(await updateErr(c, { post: P, expected: 1, keep: [ID('39')], add: Array.from({ length: 10 }, (_, i) => fileIn(P, ID(`c${i.toString(16)}`))) }))
        .toMatchObject({ code: '22023', message: 'CHANGE_FILES_TOO_MANY' })
      // 새 첨부가 이미 붙은 첨부의 id·키를 쓴다
      expect(await updateErr(c, { post: P, expected: 1, keep: [ID('39')], add: files })).toMatchObject({ code: '23505', message: 'CHANGE_FILE_DUPLICATE' })
      // 새 첨부 경로가 다른 글
      const stray = fileIn(BP, ID('3c'))
      await putObject(c, stray.object_key)
      expect(await updateErr(c, { post: P, expected: 1, keep: [ID('39')], add: [stray] })).toMatchObject({ code: '22023', message: 'CHANGE_FILE_PATH_INVALID' })
      expect(await tally(c)).toEqual(before)
      expect(await postRow(c, P)).toMatchObject({ version: 1, updated_by: null, updated_at: null })
    })
  })
})

describe('⑤ RLS 읽기·저장소 정책', () => {
  it('A 멤버는 A 글·첨부·연결된 객체를 읽고 B 멤버는 0행 — 행이 없는(연결 안 된) 객체는 아무도 못 읽는다(unreferencedObjectUnreadable)', async () => {
    await asService(pool, async (c) => {
      const P = ID('40')
      const linked = fileIn(P, ID('41'))
      const loose = fileIn(P, ID('42'))
      await put(c, [linked, loose])
      await create(c, { post: P, req: ID('e0'), files: [linked] })
      const sees = async () => ({
        posts: await count(c, 'select count(*) as n from public.change_posts where id = $1', [P]),
        files: await count(c, 'select count(*) as n from public.change_post_files where post_id = $1', [P]),
        linked: await count(c, `select count(*) as n from storage.objects where bucket_id = 'change-files' and name = $1`, [linked.object_key]),
        loose: await count(c, `select count(*) as n from storage.objects where bucket_id = 'change-files' and name = $1`, [loose.object_key]),
      })
      await become(c, U.aLoose)
      expect(await sees()).toEqual({ posts: 1, files: 1, linked: 1, loose: 0 })
      await become(c, U.wsAdmin)
      expect(await sees()).toEqual({ posts: 1, files: 1, linked: 1, loose: 0 })
      await become(c, U.platform)
      expect(await sees()).toEqual({ posts: 1, files: 1, linked: 1, loose: 0 })
      for (const uid of [U.bMember, U.bAdmin]) {
        await become(c, uid)
        expect(await sees(), uid).toEqual({ posts: 0, files: 0, linked: 0, loose: 0 })
      }
      // 보관되면 A 멤버도 0행
      await c.query('reset role')
      await c.query('update public.workspaces set archived_at = now() where id = $1', [WS])
      await become(c, U.aLoose)
      expect(await sees()).toEqual({ posts: 0, files: 0, linked: 0, loose: 0 })
    })
  })

  it('세션(관리자 포함)은 두 표에 insert·update·delete 할 수 없다(권한 42501)', async () => {
    for (const uid of [U.wsAdmin, U.platform]) {
      await asUser(pool, uid, async (c) => {
        for (const sql of [
          `insert into public.change_posts (workspace_id, title, body, request_id) values ('${WS}', 't', 'b', '${ID('e1')}')`,
          `update public.change_posts set title = 'x' where id = '${FX_POST}'`,
          `delete from public.change_posts where id = '${FX_POST}'`,
          `insert into public.change_post_files (id, workspace_id, post_id, original_name, object_key, mime, byte_size, position)
             values ('${ID('e2')}', '${WS}', '${FX_POST}', 'a', 'k-${ID('e2')}', 'image/png', 1, 1)`,
          `update public.change_post_files set original_name = 'x' where id = '${FX_FILE}'`,
          `delete from public.change_post_files where id = '${FX_FILE}'`,
        ]) expect(await pgError(c, sql), sql).toMatchObject({ code: '42501', message: expect.stringContaining('permission denied') })
      })
    }
  })

  it('업로드는 A 관리자·플랫폼 관리자만, 워크스페이스 공통(_) 경로에만', async () => {
    const P = ID('43')
    const ins = 'insert into storage.objects (bucket_id, name, owner) values ($1, $2, $3)'
    for (const uid of [U.wsAdmin, U.platform]) {
      await asUser(pool, uid, async (c) => {
        expect(await pgError(c, ins, ['change-files', keyOf(WS, P, ID('44')), uid])).toBeNull()
        // 프로젝트 경로는 관리자도 거부
        expect(await pgError(c, ins, ['change-files', `ws/${WS}/p/${F.projects.a}/change-files/${P}/${ID('45')}-a.png`, uid]))
          .toMatchObject({ code: '42501' })
        // 다른 엔터티 이름
        expect(await pgError(c, ins, ['change-files', `ws/${WS}/p/_/issue-attachments/${P}/${ID('46')}-a.png`, uid])).toMatchObject({ code: '42501' })
      })
    }
    for (const uid of [U.aLoose, U.member, U.bAdmin]) {
      await asUser(pool, uid, async (c) => {
        expect(await pgError(c, ins, ['change-files', keyOf(WS, P, ID('47')), uid]), uid).toMatchObject({ code: '42501' })
      })
    }
    // B 관리자는 B 경로에는 올린다(양성 대조)
    await asUser(pool, U.bAdmin, async (c) => {
      expect(await pgError(c, ins, ['change-files', keyOf(WSB, P, ID('48')), U.bAdmin])).toBeNull()
    })
  })

  // 세션의 실제 삭제·덮어쓰기 시도는 SQL 이 아니라 Storage API 로 실측한다(change-files-storage-api.test.ts ⑤) — 여기서는 정책 모양만 고정한다
  it('버킷은 비공개·50MiB 상한, change-files 저장소 정책은 업로드(INSERT)·읽기(SELECT) 둘뿐 — 삭제·수정 정책이 없다', async () => {
    const { rows } = await pool.query(`select public, file_size_limit::int8::float8 as max from storage.buckets where id = 'change-files'`)
    expect(rows).toEqual([{ public: false, max: MAX }])
    const { rows: pols } = await pool.query(
      `select policyname, cmd from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'change-files%' order by 1`)
    expect(pols).toEqual([{ policyname: 'change-files insert', cmd: 'INSERT' }, { policyname: 'change-files read', cmd: 'SELECT' }])
  })
})

describe('⑥ 격리·수명·실행권', () => {
  it('다른 워크스페이스 id 로 A 글에 첨부 행을 달 수 없다(복합 FK 23503)', async () => {
    await asService(pool, async (c) => {
      expect(await pgError(c,
        `insert into public.change_post_files (id, workspace_id, post_id, original_name, object_key, mime, byte_size, position)
         values ($1, $2, $3, 'a.png', $4, 'image/png', 1, 0)`, [ID('50'), WSB, FX_POST, keyOf(WSB, FX_POST, ID('50'))]))
        .toMatchObject({ code: '23503' })
    })
  })

  it('계정 삭제 — 글·첨부는 남고 작성자·수정자·업로더만 비운다', async () => {
    await asService(pool, async (c) => {
      const G = '00000000-0000-0000-7e57-000000006501'
      await c.query(`insert into auth.users (id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role,
        instance_id, created_at, updated_at) values ($1, 'rls-0065-g@example.com', '', now(), '{}', '{}', 'authenticated', 'authenticated',
        '00000000-0000-0000-0000-000000000000', now(), now())`, [G])
      await c.query(`insert into public.workspace_members (workspace_id, user_id, role) values ($1, $2, 'admin')`, [WS, G])
      const P = ID('51')
      const files = [fileIn(P, ID('52'))]
      await put(c, files)
      await create(c, { actor: G, post: P, req: ID('f0'), files })
      await update(c, { actor: G, post: P, expected: 1, title: '고침', keep: [ID('52')] })
      const before = await postRow(c, P)
      expect(await pgError(c, 'delete from auth.users where id = $1', [G])).toBeNull()
      expect(await postRow(c, P)).toEqual({ ...before, created_by: null, updated_by: null })
      expect((await filesOf(c, P)).map((f) => f.uploaded_by)).toEqual([null])
    })
  })

  it('빈 워크스페이스 삭제는 글이 있으면 막힌다(remaining.change_posts) — 첨부 표는 워크스페이스를 직접 가리키지 않는다', async () => {
    await asService(pool, async (c) => {
      const { rows: [{ r: made }] } = await c.query<{ r: { workspace_id: string } }>(
        'select public.create_workspace_with_admin($1, $2, $3, $4, $5::jsonb, $6, $7) as r',
        [U.platform, 'rls-0065-empty', '빈 조직', U.platform, JSON.stringify({ 'modules.allowed': [] }), ID('53'), 1])
      const W = made.workspace_id
      await create(c, { actor: U.platform, ws: W, post: ID('54'), req: ID('f1') })
      const del = async () => (await c.query<{ r: { status: string; remaining?: Record<string, number> } }>(
        'select public.delete_empty_workspace($1, $2, $3) as r', [U.platform, W, 'rls-0065-empty'])).rows[0].r
      const r = await del()
      expect(r.status).toBe('blocked')
      expect(r.remaining).toEqual({ change_posts: 1 })
      await c.query('delete from public.change_posts where workspace_id = $1', [W])
      expect(await del()).toMatchObject({ status: 'deleted' })
      // 픽스처 A 워크스페이스도 글을 남은 자료로 센다
      const { rows: [{ r: a }] } = await c.query<{ r: { status: string; remaining: Record<string, number> } }>(
        'select public.delete_empty_workspace($1, $2, (select slug from public.workspaces where id = $2)) as r', [U.platform, WS])
      expect(a.status).toBe('blocked')
      expect(a.remaining).toHaveProperty('change_posts')
      expect(a.remaining).not.toHaveProperty('change_post_files')
    })
  })

  it('두 RPC 는 service_role 전용 DEFINER(빈 search_path) — anon·authenticated 는 실행 42501', async () => {
    for (const sig of [SIG_C, SIG_U]) {
      const { rows } = await pool.query(
        `select has_function_privilege('anon', $1, 'EXECUTE') as anon, has_function_privilege('authenticated', $1, 'EXECUTE') as auth,
                has_function_privilege('service_role', $1, 'EXECUTE') as svc,
                (select p.prosecdef and coalesce(p.proconfig, '{}') @> array['search_path=""'] from pg_proc p where p.oid = $1::regprocedure) as definer`, [sig])
      expect(rows, sig).toEqual([{ anon: false, auth: false, svc: true, definer: true }])
    }
    await asUser(pool, U.wsAdmin, async (c) => {
      expect(await pgError(c, CREATE, cArgs({ post: ID('55'), req: ID('f2') })))
        .toMatchObject({ code: '42501', message: expect.stringContaining('permission denied for function create_change_post') })
      expect(await pgError(c, UPDATE, uArgs({ post: FX_POST, expected: 1, keep: [FX_FILE] })))
        .toMatchObject({ code: '42501', message: expect.stringContaining('permission denied for function update_change_post') })
    })
    const anon = await pool.connect()
    try {
      await anon.query('begin')
      await anon.query('set local role anon')
      expect(await pgError(anon, CREATE, cArgs({ post: ID('55'), req: ID('f2') }))).toMatchObject({ code: '42501' })
      expect(await pgError(anon, UPDATE, uArgs({ post: FX_POST, expected: 1 }))).toMatchObject({ code: '42501' })
    } finally {
      await anon.query('rollback')
      anon.release()
    }
  })

  it('storage_ws 는 change-files 경로를 받고 옛 네 엔터티도 그대로, 모르는 엔터티는 null', async () => {
    const post = ID('56')
    const { rows: [r] } = await pool.query(
      `select public.storage_ws($1) as change, public.storage_ws($2) as minutes, public.storage_ws($3) as files,
              public.storage_ws($4) as deliv, public.storage_ws($5) as issue, public.storage_ws($6) as other`,
      [keyOf(WS, post, ID('57')), `ws/${WS}/p/_/minutes/${post}/a.md`, `ws/${WS}/p/_/minute-files/${post}/a`,
        `ws/${WS}/p/${F.projects.a}/deliverables/${post}/a`, `ws/${WS}/p/${F.projects.a}/issue-attachments/${post}/a`, `ws/${WS}/p/_/other/${post}/a`])
    expect(r).toEqual({ change: WS, minutes: WS, files: WS, deliv: WS, issue: WS, other: null })
  })
})

describe('⑦ 롤백 왕복', () => {
  it('글·객체가 있으면 멈추고, 비우면 표·RPC·버킷·정책이 사라지고 storage_ws 가 옛 판정으로 돌아온다 → 다시 적용하면 그대로 돈다', async () => {
    await asService(pool, async (c) => {
      const state = async () => (await c.query(
        `select to_regclass('public.change_posts') is not null as posts, to_regclass('public.change_post_files') is not null as files,
                to_regprocedure($1) is not null as rpc_c, to_regprocedure($2) is not null as rpc_u,
                exists (select 1 from storage.buckets where id = 'change-files') as bucket,
                (select count(*)::int from pg_policies where schemaname = 'storage' and policyname like 'change-files%') as policies,
                public.storage_ws($3) is not null as change_path, public.storage_ws($4) is not null as issue_path`,
        [SIG_C, SIG_U, keyOf(WS, ID('60'), ID('61')), `ws/${WS}/p/${F.projects.a}/issue-attachments/${ID('60')}/a.pdf`])).rows[0]
      const on = { posts: true, files: true, rpc_c: true, rpc_u: true, bucket: true, policies: 2, change_path: true, issue_path: true }

      // 픽스처의 A 글이 있다 → 멈춤
      expect(await pgError(c, ROLLBACK)).toMatchObject({ message: 'CHANGE_POSTS_ROLLBACK_NOT_EMPTY' })
      await c.query('delete from public.change_posts')
      expect(await tally(c)).toEqual({ p: 0, f: 0 })
      // 글은 없어도 연결 안 된 객체가 있으면 멈춤
      await putObject(c, keyOf(WS, ID('60'), ID('62')))
      expect(await pgError(c, ROLLBACK)).toMatchObject({ message: 'CHANGE_POSTS_ROLLBACK_NOT_EMPTY' })
      await c.query(`set local storage.allow_delete_query = 'true'`)
      await c.query(`delete from storage.objects where bucket_id = 'change-files'`)
      await c.query('reset storage.allow_delete_query')
      expect(await state()).toEqual(on)

      await c.query(ROLLBACK)
      expect(await state()).toEqual({ posts: false, files: false, rpc_c: false, rpc_u: false, bucket: false, policies: 0, change_path: false, issue_path: true })

      await c.query(MIGRATION)
      expect(await state()).toEqual(on)
      const P = ID('63')
      const files = [fileIn(P, ID('64'))]
      await put(c, files)
      expect(await create(c, { post: P, req: ID('f3'), files })).toMatchObject({ status: 'created', version: 1 })
    })
  })
})
