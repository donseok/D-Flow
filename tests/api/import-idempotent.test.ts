// 가져오기 명령 경로(스펙 §4.4 #5~#11 — D4·D17·D50·D54, Q14·Q16·Q36·Q40). 같은 명령 id 두 번 = 한 벌(영수증 선확인 + RPC 판정),
// 미등록 팀은 전용 팀(상속이면 먼저 전환), 양식 저장의 교차 검증 기준, 실패 순서(앞 단계가 실패하면 뒤 단계를 부르지 않는다)와 응답
// 모양을 본다. 라우트의 배선만 본다 — RPC 의 판정(영수증·요약·등급·전환)은 tests/rls/command-receipts·team-convert 가, 입력·가드·
// 저장 양식 대조는 tests/api/import-execute.test.ts 가, 백업의 끝까지 읽기는 tests/data/paging-consumers.test.ts 가 본다.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  requireProjectAdmin: vi.fn(), parseWithProfile: vi.fn(), linkByDepth: vi.fn(), resolveLegacyLevelLabels: vi.fn(),
  splitLeafOwners: vi.fn(), detectWorkbook: vi.fn(), createServerClient: vi.fn(), createAdminClient: vi.fn(),
  recordProgressSnapshot: vi.fn(), ingestProject: vi.fn(), getProjectConfig: vi.fn(), writeProjectSettingsInternal: vi.fn(),
  ensureProjectTeams: vi.fn(), referencedCommonTeamCodes: vi.fn(),
}))
vi.mock('@/lib/authz', () => ({ requireProjectAdmin: m.requireProjectAdmin }))
vi.mock('@/lib/excel/parseWithProfile', () => ({
  parseWithProfile: m.parseWithProfile, linkByDepth: m.linkByDepth, resolveLegacyLevelLabels: m.resolveLegacyLevelLabels,
}))
vi.mock('@/lib/excel/validate', () => ({ splitLeafOwners: m.splitLeafOwners }))
vi.mock('@/lib/excel/detect', () => ({ detectWorkbook: m.detectWorkbook }))
vi.mock('@/lib/supabase/server', () => ({ createServerClient: m.createServerClient }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: m.createAdminClient }))
vi.mock('@/lib/data/snapshots', () => ({ recordProgressSnapshot: m.recordProgressSnapshot }))
vi.mock('@/lib/ai/ingest', () => ({ ingestProject: m.ingestProject }))
vi.mock('@/lib/settings/projectConfig', () => ({ getProjectConfig: m.getProjectConfig }))
vi.mock('@/lib/settings/write', () => ({ writeProjectSettingsInternal: m.writeProjectSettingsInternal }))
vi.mock('@/lib/teams/register', () => ({ ensureProjectTeams: m.ensureProjectTeams }))
vi.mock('@/lib/teams/referencedCommon', () => ({ referencedCommonTeamCodes: m.referencedCommonTeamCodes }))
vi.mock('@/lib/teams/source', async () => (await import('../helpers/teams-source-mock')).teamsSourceMock())

import { POST } from '@/app/api/import/execute/route'
import { TeamsUnavailableError, projectOwnTeams, projectTeams } from '@/lib/teams/source'
import { ERR_MISSING } from '@/lib/authz/errors'
import { convertConsentToken } from '@/lib/teams/convertConsent'
import { reservedTeamNames, type Team } from '@/lib/domain/teams'
import type { ExcelProfile } from '@/lib/excel/profile'
import type { ConfigTeam } from '@/lib/settings/projectConfig'
import { makeProjectConfig } from '../helpers/projectConfigFixture'
import { makeActor, makeSuperuser, WS } from '../fixtures/actor'
import { tinyXlsxBlob } from '../fixtures/excel/tinyXlsx'

const P = '00000000-0000-0000-7e57-0000000018b1'   // 단위 테스트 픽스처 id(GC — 18b0~18bf 는 이 파일)
const CMD = '00000000-0000-0000-7e57-0000000018b2'
const ACTOR = makeActor({ userId: '00000000-0000-0000-7e57-0000000018b3', projectWorkspace: new Map([[P, WS]]) })
const DUP_WARNING = '이 실행은 이미 적용되어 있었습니다 — 교체 전 백업은 처음 응답에만 실렸습니다. 실행 전에 받은 백업 파일을 쓰세요.'
/** 합성 양식 — 계층 2열 + 팀 열 둘(RES·QA) */
const PROFILE: ExcelProfile = {
  version: 1, sheetName: 'WBS', holidaySheetName: null, headerRow: 0, hierarchy: { kind: 'columns', columns: [0, 1] },
  logical: { extraAxis: null, code: null, name: null, deliverable: null, start: null, end: null, weight: null, actualPct: null },
  teamColumns: [[2, 'RES'], [3, 'QA']], ownerMarks: { '●': 'primary', '△': 'support' },
  customColumns: [],
}
const row = (...teams: string[]) => ({ depth: 0, code: null, name: 'x', extraAxis: null, deliverable: null, plannedStart: null,
  plannedEnd: null, weight: null, actualPct: null, owners: teams.map((team) => ({ team, kind: 'primary' as const })), excelRow: 2 })
const ITEMS = [{ tempId: 't0', parentTempId: null, level: 'activity' as const, code: '1', sortOrder: 0, name: 'x', biz: null,
  deliverable: null, plannedStart: null, plannedEnd: null, weight: null, actualPct: null,
  owners: [{ team: 'RES', kind: 'primary' as const }], isOwnerSplit: false }]
const team = (code: string, over: Partial<Team> = {}): Team => ({ id: `own-${code}`, code, name: code, color: '#6b7280', sortOrder: 0,
  active: true, progressVisible: true, projectId: P, workspaceId: WS, ...over })
const configTeam = ({ id, code, name, color, sortOrder, active, progressVisible, projectId }: Team): ConfigTeam =>
  ({ id, code, name, color, sortOrder, active, progressVisible, projectId })
const OWN_RES = team('RES')
const OWN_QA = team('QA', { id: 'own-QA', sortOrder: 1 })
/** 상속 프로젝트가 쓰는 그 워크스페이스의 공용 팀 — 비활성 하나 포함(409 목록에서 빠진다) */
const COMMON = [
  team('RES', { id: 'common-res', name: '연구팀', projectId: null }),
  team('OPS', { id: 'common-ops', name: '운영팀', sortOrder: 1, projectId: null }),
  team('OLD', { id: 'common-old', sortOrder: 2, active: false, projectId: null }),
]
/** 상속 프로젝트(COMMON)에서 미등록 팀 QA 를 등록하는 요청이 409 에서 받았어야 할 전환 동의 토큰(R3) — 서버가 지금 상태로 다시 계산한 값과 같아야 전환한다 */
const TOKEN = convertConsentToken(COMMON, ['QA'])
/** 상속 프로젝트의 등록 요청 — 409 가 준 토큰을 함께 보낸다 */
const registerReq = (fields: Record<string, string> = {}) => req({ registerTeams: 'true', convertToken: TOKEN, ...fields })
/** 라우트가 같은 설정(단계 이름 '단계'·'작업')으로 파생해 등록에 넘기는 예약어(SP4 D38) */
const RESERVED = reservedTeamNames({ levelLabels: ['단계', '작업'], extraAxisLabel: null })
/** 이 프로젝트가 쓰는 팀(원천 projectTeams)·전용 팀(projectOwnTeams)과, 같은 팀을 든 설정(#3 — 교차 검증 기준의 한쪽) */
function teamsAre(teams: Team[], own: Team[]) {
  vi.mocked(projectTeams).mockResolvedValue(teams)
  vi.mocked(projectOwnTeams).mockResolvedValue(own)
  m.getProjectConfig.mockResolvedValue(
    makeProjectConfig({ 'core.level_labels': ['단계', '작업'] }, { projectId: P, workspaceId: WS, teams: teams.map(configTeam) }))
}

type Resp = { data: unknown; error: unknown }
const BACKUP_ROWS = [{ id: 'w1', project_id: P, name: '기존 항목' }]
/** 세션 클라이언트 — 영수증 선확인(command_receipts: select·eq·maybeSingle)과 replace 백업(wbs_items: 한 쪽, count = 길이) */
function session(opts: { receipt?: Resp; backup?: Resp } = {}) {
  const receiptFilters: Array<[string, unknown]> = []
  const from = vi.fn((table: string) => {
    const q: Record<string, unknown> = {}
    if (table === 'command_receipts') {
      q.select = () => q
      q.eq = (col: string, v: unknown) => { receiptFilters.push([col, v]); return q }
      q.maybeSingle = async () => opts.receipt ?? { data: null, error: null }
      return q
    }
    if (table === 'wbs_items') {
      const r = opts.backup ?? { data: BACKUP_ROWS, error: null }
      for (const k of ['select', 'eq', 'gt', 'order', 'limit', 'range']) q[k] = () => q   // 백업은 id 키셋(gt·limit)으로 읽는다
      q.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
        Promise.resolve({ ...r, count: Array.isArray(r.data) ? r.data.length : null }).then(res, rej)
      return q
    }
    throw new Error(`unexpected table: ${table}`)
  })
  m.createServerClient.mockResolvedValue({ from })
  return { from, receiptFilters }
}
const applied = (mode: 'append' | 'replace', count: number): Resp => ({ data: { status: 'applied', mode, count, command_id: CMD }, error: null })
const duplicate = (mode: 'append' | 'replace', count: number): Resp => ({ data: { status: 'duplicate', mode, count, command_id: CMD }, error: null })
const CONVERTED: Resp = { data: { status: 'converted', teams: 2, moved: { item_owners: 0, project_member_teams: 1, area_teams: 0, invites: 0 } }, error: null }
/** service_role 클라이언트 — RPC 둘(팀 등록은 ensureProjectTeams 목, 양식 저장은 writeProjectSettingsInternal 목). 표는 하나만 만진다 —
 *  교체로 지워진 작업의 에이전트 주문 취소(agent_work_orders update). sweeps 에 그 조건과 값이 남는다 */
function admin(opts: { import?: Resp; convert?: Resp; sweep?: { count: number | null; error: unknown } } = {}) {
  const rpc = vi.fn<(name: string, args: Record<string, unknown>) => Promise<Resp>>(async (name) => {
    if (name === 'import_wbs_cmd') return opts.import ?? applied('append', 1)
    if (name === 'convert_inherited_teams') return opts.convert ?? CONVERTED
    throw new Error(`unexpected rpc: ${name}`)
  })
  const sweeps: Array<{ payload: Record<string, unknown>; filters: unknown[][] }> = []
  const from = vi.fn((table: string) => {
    if (table !== 'agent_work_orders') throw new Error(`unexpected table: ${table}`)
    const rec = { payload: {} as Record<string, unknown>, filters: [] as unknown[][] }
    const q: Record<string, unknown> = {}
    q.update = (payload: Record<string, unknown>) => { rec.payload = payload; sweeps.push(rec); return q }
    for (const op of ['eq', 'in', 'is']) q[op] = (...a: unknown[]) => { rec.filters.push([op, ...a]); return q }
    q.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
      Promise.resolve({ data: null, ...(opts.sweep ?? { count: 0, error: null }) }).then(res, rej)
    return q
  })
  const client = { rpc, from }
  m.createAdminClient.mockReturnValue(client)
  return { rpc, client, sweeps }
}
function req(fields: Record<string, string> = {}): Parameters<typeof POST>[0] {
  const form = new FormData()
  form.append('file', tinyXlsxBlob())
  for (const [k, v] of Object.entries({
    projectId: P, profile: JSON.stringify(PROFILE), mode: 'append', saveProfile: 'false', registerTeams: 'false', commandId: CMD, ...fields,
  })) form.append(k, v)
  return { formData: async () => form } as unknown as Parameters<typeof POST>[0]
}
/** console.error 인자에 원문이 있는가 — failWith 가 원문을 무엇으로 싣든(문자열·Error·객체) 찾는다 */
const logged = (spy: { mock: { calls: unknown[][] } }, text: string) =>
  spy.mock.calls.flat().some((x) => (x instanceof Error ? x.message : typeof x === 'string' ? x : JSON.stringify(x) ?? '').includes(text))

beforeEach(() => {
  vi.clearAllMocks()
  m.requireProjectAdmin.mockResolvedValue({ ok: true, actor: ACTOR })
  m.parseWithProfile.mockReturnValue({ ok: true, rowErrors: [], skippedRows: 0, rows: [row('RES')], holidays: [] })
  m.resolveLegacyLevelLabels.mockReturnValue(false)
  m.linkByDepth.mockReturnValue({ ok: true, items: ITEMS })
  m.detectWorkbook.mockReturnValue({ ok: true, result: { profile: PROFILE, warnings: [], preview: { headers: [], rows: [] }, uncertain: false } })
  m.splitLeafOwners.mockImplementation((items: unknown) => items)
  m.recordProgressSnapshot.mockResolvedValue(undefined)
  m.ingestProject.mockResolvedValue({ count: 2 })
  m.ensureProjectTeams.mockResolvedValue({ ok: true, created: [], existing: [] })
  m.referencedCommonTeamCodes.mockResolvedValue(new Map())
  m.writeProjectSettingsInternal.mockResolvedValue({ ok: true, status: 'applied', revision: 2, commandId: 'settings-cmd' })
  teamsAre([OWN_RES], [OWN_RES])
  session()
  admin()
})
afterEach(() => { vi.restoreAllMocks() })

describe('결과 종류와 응답 모양(#8·#9·#11)', () => {
  it('applied — { ok, kind, commandId, count, mode, reindexed, profileSaved }, RPC 에 가드의 행위자·명령 id, 영수증은 본인·그 명령·가져오기 종류로 확인', async () => {
    const { receiptFilters } = session()
    const { rpc } = admin({ import: applied('append', 1) })
    const res = await POST(req())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, kind: 'applied', commandId: CMD, count: 1, mode: 'append', reindexed: 2, profileSaved: false })
    expect(rpc.mock.calls).toEqual([['import_wbs_cmd', {
      p_actor: ACTOR.userId, p_project_id: P, p_mode: 'append', p_items: ITEMS, p_holidays: [], p_command_id: CMD,
    }]])
    expect(receiptFilters).toEqual([['actor', ACTOR.userId], ['command_id', CMD], ['kind', 'wbs_import']])
  })
  it('replace applied — 끝까지 읽은 백업과 교체 경고 셋(변경 이력·휴일·회의록 원문 연결)', async () => {
    admin({ import: applied('replace', 3) })
    const body = await (await POST(req({ mode: 'replace' }))).json()
    expect(body).toMatchObject({ ok: true, kind: 'applied', count: 3, mode: 'replace' })
    expect(body.backup.rows).toEqual(BACKUP_ROWS)
    expect(typeof body.backup.generatedAt).toBe('string')
    expect(body.warnings).toHaveLength(3)
    expect(body.warnings).toEqual(expect.arrayContaining([expect.stringContaining('휴일은 삭제되지 않고 갱신만 됩니다')]))
    // wbs_items 를 지우면 회의록 원문 연결(wbs_item_links)도 CASCADE 로 함께 사라진다(설계 2026-10-21-minutes-to-wbs §5.6)
    expect(body.warnings).toEqual(expect.arrayContaining(['회의록 원문 연결(wbs_item_links)도 교체 시 함께 삭제되어 복구할 수 없습니다.']))
  })
  it('영수증이 있으면(재전송) 팀 등록·전환·백업을 건너뛰고 RPC 의 duplicate — replace 라도 백업 없이 중복 경고 하나', async () => {
    const { from } = session({ receipt: { data: { command_id: CMD }, error: null } })
    admin({ import: duplicate('replace', 4) })
    m.parseWithProfile.mockReturnValue({ ok: true, rowErrors: [], skippedRows: 0, rows: [row('RES', 'QA')], holidays: [] })   // 미등록 팀이 있어도 등록을 묻지 않는다
    const res = await POST(req({ mode: 'replace' }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      ok: true, kind: 'duplicate', commandId: CMD, count: 4, mode: 'replace', reindexed: 2, profileSaved: false, warnings: [DUP_WARNING],
    })
    // 팀 목록은 읽는다(BUG-10 — 담당 팀 글자를 처음 실행과 같은 code 로 맞춰야 RPC 의 요약이 같다). 등록·전환은 하지 않는다
    expect(projectTeams).toHaveBeenCalledWith(P)
    expect(m.ensureProjectTeams).not.toHaveBeenCalled()
    expect(from.mock.calls.map(([table]) => table)).toEqual(['command_receipts'])
  })
  it('선확인이 놓친 재전송(동시 재전송 — 거짓 음성)도 RPC 의 duplicate — 이번에 읽은 백업은 싣지 않는다(이미 교체된 트리다)', async () => {
    admin({ import: duplicate('replace', 4) })
    const body = await (await POST(req({ mode: 'replace' }))).json()
    expect(body).toMatchObject({ ok: true, kind: 'duplicate', count: 4, warnings: [DUP_WARNING] })
    expect(body.backup).toBeUndefined()
  })
  // 교체는 이 프로젝트의 작업을 모두 지운다 — 에이전트 주문은 지워지지 않고 항목 칸만 비어(SET NULL) 주인 없이 남는다(2026-12-23 점검 4.2-③).
  // 쥐고 있던 PC 는 없는 작업을 계속하고, 위임·승인 화면은 작업을 축으로 그려 그 일이 보이지 않는다. 작업 하나를 지울 때와 같이 정리한다.
  it('replace — 지워진 작업의 살아 있는 에이전트 주문을 취소하고, 몇 건인지 경고로 알린다', async () => {
    const { sweeps } = admin({ import: applied('replace', 3), sweep: { count: 2, error: null } })
    const body = await (await POST(req({ mode: 'replace' }))).json()
    expect(body.warnings).toHaveLength(4)
    // "교체로" 라고 하지 않는다 — 전에 지워진 작업에 남아 있던 주문도 함께 치운다
    expect(body.warnings[3]).toBe('지워진 작업에 걸려 있던 에이전트 주문 2건을 취소했습니다. 그 작업을 하고 있던 PC 는 다음 신호를 보낼 때 멈춥니다.')
    expect(sweeps).toHaveLength(1)
    expect(sweeps[0].payload).toMatchObject({ status: 'cancelled', claimed_by: null, claimed_by_user_id: null, claimed_by_credential_id: null, claimed_at: null })
    // 이 프로젝트의, 살아 있는, 작업이 지워진(항목 칸이 빈) 주문만
    expect(sweeps[0].filters).toEqual(expect.arrayContaining([
      ['eq', 'project_id', P], ['in', 'status', ['ready', 'claimed', 'reported']], ['is', 'wbs_item_id', null],
    ]))
    expect(sweeps[0].filters).toHaveLength(3)
  })
  it('replace 의 재전송(중복)에서도 정리한다 — 첫 실행이 커밋 뒤·정리 전에 끊겼을 수 있다. 취소할 것이 없으면 말하지 않는다', async () => {
    const { sweeps } = admin({ import: duplicate('replace', 4) })
    const body = await (await POST(req({ mode: 'replace' }))).json()
    expect(sweeps).toHaveLength(1)
    expect(body.warnings).toEqual([DUP_WARNING])
  })
  it('append 는 작업을 지우지 않는다 — 주문을 건드리지 않는다', async () => {
    const { sweeps } = admin({ import: applied('append', 1) })
    expect((await POST(req())).status).toBe(200)
    expect(sweeps).toHaveLength(0)
  })
  // 성공했을 때는 몇 건을 취소했는지 말하므로, 아무 말이 없으면 "취소할 것이 없었다" 로 읽힌다 — 실패는 실패라고 말한다(원문은 로그로만)
  it('주문 취소가 실패해도 가져오기는 끝났다 — 성공으로 답하되 취소하지 못했다고 경고하고, 원문은 로그로만', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    admin({ import: applied('replace', 3), sweep: { count: null, error: { message: 'boom' } } })
    const res = await POST(req({ mode: 'replace' }))
    expect(res.status).toBe(200)
    const text = await res.text()
    expect(JSON.parse(text).warnings).toHaveLength(4)
    expect(JSON.parse(text).warnings[3]).toBe('지워진 작업에 걸려 있던 에이전트 주문을 취소하지 못했습니다. 그 작업을 하고 있는 PC 가 있으면 그 PC 에서 직접 멈추세요.')
    expect(text).not.toContain('boom')
    expect(logged(vi.mocked(console.error), 'boom')).toBe(true)
  })
  it('중복이어도 스냅샷·색인과 요청된 양식 저장은 다시 돈다(Q40 — 셋 다 멱등)', async () => {
    session({ receipt: { data: { command_id: CMD }, error: null } })
    admin({ import: duplicate('append', 1) })
    teamsAre([OWN_RES, OWN_QA], [OWN_RES, OWN_QA])
    const body = await (await POST(req({ saveProfile: 'true' }))).json()
    expect(body).toMatchObject({ ok: true, kind: 'duplicate', profileSaved: true })
    expect(m.recordProgressSnapshot).toHaveBeenCalledWith(P)
    expect(m.ingestProject).toHaveBeenCalledWith(P)
    expect(m.writeProjectSettingsInternal).toHaveBeenCalledTimes(1)
  })
  it('RPC 결과의 모양이 기대와 다르면 500 IMPORT_FAILED — 성공으로 위장하지 않는다', async () => {
    admin({ import: { data: 7, error: null } })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await POST(req())
    expect(res.status).toBe(500)
    expect(await res.json()).toMatchObject({ ok: false, code: 'IMPORT_FAILED' })
    expect(m.recordProgressSnapshot).not.toHaveBeenCalled()
  })
})

describe('미등록 팀(#6 — D4·D54·Q36)', () => {
  beforeEach(() => { m.parseWithProfile.mockReturnValue({ ok: true, rowErrors: [], skippedRows: 0, rows: [row('RES', 'QA')], holidays: [] }) })

  it('전용 팀 프로젝트 + registerTeams=false → 409 NEEDS_TEAMS(inheritsCommon:false·공용 목록 없음), 쓰기 없음', async () => {
    const { rpc } = admin()
    const res = await POST(req())
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({
      ok: false, code: 'NEEDS_TEAMS', error: expect.any(String), needsTeams: ['QA'], inheritsCommon: false, commonTeams: [], convertToken: null,
    })
    expect(m.ensureProjectTeams).not.toHaveBeenCalled()
    expect(rpc).not.toHaveBeenCalled()
  })
  it('상속 프로젝트(전용 0개) + registerTeams=false → 409 에 inheritsCommon:true 와 상속 중인 활성 공용 팀(code·이름)', async () => {
    teamsAre(COMMON, [])
    const res = await POST(req())
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({
      code: 'NEEDS_TEAMS', needsTeams: ['QA'], inheritsCommon: true,
      commonTeams: [{ code: 'RES', name: '연구팀' }, { code: 'OPS', name: '운영팀' }],
    })
  })
  it('등록된 팀은 비활성이어도 대조를 통과한다(등록 = 그 프로젝트가 쓰는 팀, 비활성 포함)', async () => {
    const qaOff = team('QA', { id: 'own-QA', active: false })
    teamsAre([OWN_RES, qaOff], [OWN_RES, qaOff])
    expect((await POST(req())).status).toBe(200)
    expect(m.ensureProjectTeams).not.toHaveBeenCalled()
  })
  it('[Z4] 혼합 프로젝트(전용 팀 + 이미 참조 중인 공용 QA)는 QA 를 전용 팀으로 등록하지 않는다 — 409·등록 없이 가져오기 RPC 가 공용 QA 로 잇는다', async () => {
    m.referencedCommonTeamCodes.mockResolvedValue(new Map([['QA', 'QA']]))
    const { rpc } = admin()
    expect((await POST(req())).status).toBe(200)
    expect(m.referencedCommonTeamCodes).toHaveBeenCalledWith({ projectId: P, workspaceId: WS }, ['QA'])
    expect(m.ensureProjectTeams).not.toHaveBeenCalled()
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(['import_wbs_cmd'])
  })
  it('[Z4] 참조 판정 조회가 실패하면 503 — 등록·가져오기 없음(원문은 로그로만)', async () => {
    m.referencedCommonTeamCodes.mockRejectedValue(new Error('relation boom'))
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { rpc } = admin()
    const res = await POST(req({ registerTeams: 'true' }))
    expect(res.status).toBe(503)
    expect(await res.text()).not.toContain('boom')
    expect(m.ensureProjectTeams).not.toHaveBeenCalled()
    expect(rpc).not.toHaveBeenCalled()
    err.mockRestore()
  })
  it('[Q3] 팀 열 이름의 앞뒤 공백(" QA")은 등록과 같은 정규화로 대조한다 — 참조 판정·파서가 모두 "QA" 를 본다(A2-1 리뷰 보안 P3)', async () => {
    m.referencedCommonTeamCodes.mockResolvedValue(new Map([['QA', 'QA']]))
    const spaced: ExcelProfile = { ...PROFILE, teamColumns: [[2, 'RES'], [3, ' QA ']] }
    const { rpc } = admin()
    const res = await POST(req({ profile: JSON.stringify(spaced), saveProfile: 'true' }))
    expect(res.status).toBe(200)
    expect(m.referencedCommonTeamCodes).toHaveBeenCalledWith({ projectId: P, workspaceId: WS }, ['QA'])
    expect(m.ensureProjectTeams).not.toHaveBeenCalled()   // 참조 중인 공용 QA — 전용 'QA' 를 만들지 않는다(분열 없음)
    expect(m.parseWithProfile.mock.calls[0][1].teamColumns).toEqual([[2, 'RES'], [3, 'QA']])
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(['import_wbs_cmd'])
  })
  it('[Q5 → BUG-10] 이 프로젝트 팀의 이름(개명)·code 와 대소문자만 다른 글자는 새 팀이 아니라 그 팀이다 — 409·전환·등록 없이 그 팀의 code 로 가져온다', async () => {
    teamsAre(COMMON, [])
    for (const name of ['연구팀', 'res', ' 연구팀 ']) {
      m.parseWithProfile.mockReturnValue({ ok: true, rowErrors: [], skippedRows: 0, rows: [row(name)], holidays: [] })
      m.linkByDepth.mockReturnValue({ ok: true, items: [{ ...ITEMS[0], owners: [{ team: name, kind: 'primary' as const }] }] })
      const { rpc } = admin()
      const res = await POST(req())
      expect(res.status, name).toBe(200)
      expect(m.ensureProjectTeams).not.toHaveBeenCalled()
      expect(rpc.mock.calls.map(([fn]) => fn)).toEqual(['import_wbs_cmd'])   // 전환(convert_inherited_teams) 없음
      // 담당은 파일의 글자가 아니라 그 팀의 code 로 간다 — RPC 는 code 로 팀을 찾는다
      expect((rpc.mock.calls[0][1] as { p_items: { owners: unknown }[] }).p_items[0].owners).toEqual([{ team: 'RES', kind: 'primary' }])
    }
  })
  it('[U4] 혼합 프로젝트에서 참조 중인 공용 QA 와 대소문자만 다른 qa 는 400(겹침 — 어느 팀과 겹치는지 싣는다), 등록·가져오기 없음', async () => {
    m.parseWithProfile.mockReturnValue({ ok: true, rowErrors: [], skippedRows: 0, rows: [row('RES', 'qa')], holidays: [] })
    m.referencedCommonTeamCodes.mockResolvedValue(new Map([['qa', 'QA']]))
    const { rpc } = admin()
    const res = await POST(req({ registerTeams: 'true' }))
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body).toMatchObject({ code: 'INVALID_TEAM_CODE', team: 'qa', clash: 'QA' })
    expect(body.error).toContain('다른 팀(QA)')
    expect(m.ensureProjectTeams).not.toHaveBeenCalled()
    expect(rpc).not.toHaveBeenCalled()
  })
  it('[U4] 한 파일 안의 새 code 끼리 겹치면(ab·AB) 409·등록 앞에서 400 — 겹친 쌍을 싣는다', async () => {
    m.parseWithProfile.mockReturnValue({ ok: true, rowErrors: [], skippedRows: 0, rows: [row('RES', 'ab'), row('AB')], holidays: [] })
    const { rpc } = admin()
    const res = await POST(req({ registerTeams: 'true' }))
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ code: 'INVALID_TEAM_CODE', team: 'AB', clash: 'ab' })
    expect(m.ensureProjectTeams).not.toHaveBeenCalled()
    expect(rpc).not.toHaveBeenCalled()
  })
  it('[Z4] 상속 프로젝트(전용 팀 0)는 참조 판정을 하지 않는다 — 전환이 공용 팀을 전부 옮긴다', async () => {
    teamsAre(COMMON, [])
    await POST(req())
    expect(m.referencedCommonTeamCodes).not.toHaveBeenCalled()
  })
  it('전용 팀 프로젝트 + registerTeams=true → 전환 없이 ensureProjectTeams(가드의 워크스페이스) 뒤 가져오기', async () => {
    const { rpc } = admin()
    expect((await POST(req({ registerTeams: 'true' }))).status).toBe(200)
    expect(m.ensureProjectTeams).toHaveBeenCalledWith({ projectId: P, workspaceId: WS }, ['QA'], RESERVED)
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(['import_wbs_cmd'])
    expect(m.ensureProjectTeams.mock.invocationCallOrder[0]).toBeLessThan(rpc.mock.invocationCallOrder[0])
  })
  it('상속 프로젝트 + registerTeams=true → 전환 RPC 한 번(가드의 행위자) → 등록 → 가져오기 순', async () => {
    teamsAre(COMMON, [])
    const { rpc } = admin()
    expect((await POST(registerReq())).status).toBe(200)
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(['convert_inherited_teams', 'import_wbs_cmd'])
    expect(rpc.mock.calls[0][1]).toEqual({ p_actor: ACTOR.userId, p_project_id: P })
    const [convertAt, importAt] = rpc.mock.invocationCallOrder
    const ensureAt = m.ensureProjectTeams.mock.invocationCallOrder[0]
    expect(convertAt).toBeLessThan(ensureAt)
    expect(ensureAt).toBeLessThan(importAt)
  })
  it('동시 재전송 — 전환은 already, 등록은 이미 있음, RPC 는 duplicate → 500 이 아니라 200 duplicate', async () => {
    teamsAre(COMMON, [])
    admin({ convert: { data: { status: 'already' }, error: null }, import: duplicate('append', 1) })
    m.ensureProjectTeams.mockResolvedValue({ ok: true, created: [], existing: ['QA'] })
    const res = await POST(registerReq())
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ok: true, kind: 'duplicate', commandId: CMD })
  })
  it('방금 등록한 팀의 열이 든 양식도 저장된다 — 교차 검증 기준 = 처음 읽은 설정 팀 ∪ 등록 결과(설정을 다시 읽지 않는다, Q36)', async () => {
    const { client } = admin()
    m.ensureProjectTeams.mockResolvedValue({ ok: true, created: ['QA'], existing: [] })
    const body = await (await POST(req({ registerTeams: 'true', saveProfile: 'true' }))).json()
    expect(body).toMatchObject({ ok: true, profileSaved: true })
    expect(body.profileSave).toBeUndefined()
    expect(m.writeProjectSettingsInternal).toHaveBeenCalledWith(client, P, { set: { 'wbs.excel_profile': PROFILE } }, ACTOR.userId)
    expect(m.getProjectConfig).toHaveBeenCalledTimes(1)
  })
  it('팀 이름으로 쓸 수 없는 미등록 팀 → 400 INVALID_TEAM_CODE(그 팀), 가져오기 없음', async () => {
    const { rpc } = admin()
    m.ensureProjectTeams.mockResolvedValue({ ok: false, code: 'INVALID_TEAM_CODE', error: '예약어', team: 'QA' })
    const res = await POST(req({ registerTeams: 'true' }))
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ ok: false, code: 'INVALID_TEAM_CODE', team: 'QA' })
    expect(rpc).not.toHaveBeenCalled()
  })
  // ── A1-5 수정 R1 — 쓸 수 없는 이름은 전환 앞에서 400(되돌릴 수 없는 전환을 남기지 않는다) ──────────────────────────────
  it.each([
    ['예약어', '산출물'],
    ['21자', 'a'.repeat(21)],
    ['이 프로젝트의 단계 이름(SP4 D38)', '작업'],
    ['대소문자만 다른 머리 낱말(SP4 D38)', 'START'],
  ])('[R1] 상속 프로젝트 + 쓸 수 없는 미등록 팀(%s) → registerTeams 와 무관하게 400 INVALID_TEAM_CODE(그 팀) — 409·전환·등록·가져오기 없음', async (_n, bad) => {
    teamsAre(COMMON, [])
    m.parseWithProfile.mockReturnValue({ ok: true, rowErrors: [], skippedRows: 0, rows: [row('RES', bad)], holidays: [] })
    const variants: Record<string, string>[] = [{}, { registerTeams: 'true' }, { registerTeams: 'true', convertToken: TOKEN }]
    for (const fields of variants) {
      const { rpc } = admin()
      const res = await POST(req(fields))
      expect(res.status, JSON.stringify(fields)).toBe(400)
      expect(await res.json()).toMatchObject({ ok: false, code: 'INVALID_TEAM_CODE', team: bad })
      expect(rpc).not.toHaveBeenCalled()   // 전환도 가져오기도 없다
      expect(m.ensureProjectTeams).not.toHaveBeenCalled()
    }
  })
  it('[R1] 쓸 수 있는 팀과 섞여도 409 목록은 만들지 않는다 — 전용 팀 프로젝트도 같다(등록 가능한 이름만 확인 창에 오른다)', async () => {
    m.parseWithProfile.mockReturnValue({ ok: true, rowErrors: [], skippedRows: 0, rows: [row('RES', 'QA', '산출물')], holidays: [] })
    const res = await POST(req())
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ code: 'INVALID_TEAM_CODE', team: '산출물' })
  })

  // ── R2 — 전환 뒤 같은 요청의 담당은 전부 이 프로젝트의 전용 팀이다(비활성·미참조 공용 팀의 담당이 공용 id 로 들어가 분열하지 않는다) ──
  it('[R2] 상속 + 등록: 파일의 팀 code 전부를 전환 뒤 ensureProjectTeams 로 맞춘다(비활성 미참조 공용 OLD 도 전용 팀으로)', async () => {
    teamsAre(COMMON, [])
    m.parseWithProfile.mockReturnValue({ ok: true, rowErrors: [], skippedRows: 0, rows: [row('RES', 'OLD', 'QA')], holidays: [] })
    const { rpc } = admin()
    const res = await POST(req({ registerTeams: 'true', convertToken: convertConsentToken(COMMON, ['QA']) }))
    expect(res.status).toBe(200)
    expect(m.ensureProjectTeams).toHaveBeenCalledTimes(1)
    // 전환이 실제로 복사하는 공용 팀 code 만 복사로 넘긴다 — 활성 RES. 비활성·미참조 OLD 는 복사되지 않고 새로 만들어지므로 겹침 검사 대상(X4)
    expect(m.ensureProjectTeams).toHaveBeenCalledWith({ projectId: P, workspaceId: WS }, ['RES', 'OLD', 'QA'], RESERVED, { copiedCodes: ['RES'] })
    expect(m.referencedCommonTeamCodes).toHaveBeenCalledWith({ projectId: P, workspaceId: WS }, ['OLD'])
    const [convertAt, importAt] = rpc.mock.invocationCallOrder
    expect(convertAt).toBeLessThan(m.ensureProjectTeams.mock.invocationCallOrder[0])
    expect(m.ensureProjectTeams.mock.invocationCallOrder[0]).toBeLessThan(importAt)
  })
  it('[X4] 이 프로젝트가 참조 중인 비활성 공용 팀은 전환이 복사한다 — 그 code 는 복사로 넘긴다', async () => {
    teamsAre(COMMON, [])
    m.parseWithProfile.mockReturnValue({ ok: true, rowErrors: [], skippedRows: 0, rows: [row('RES', 'OLD', 'QA')], holidays: [] })
    m.referencedCommonTeamCodes.mockResolvedValue(new Map([['OLD', 'OLD']]))
    admin()
    expect((await POST(req({ registerTeams: 'true', convertToken: convertConsentToken(COMMON, ['QA']) }))).status).toBe(200)
    expect(m.ensureProjectTeams).toHaveBeenCalledWith({ projectId: P, workspaceId: WS }, ['RES', 'OLD', 'QA'], RESERVED, { copiedCodes: ['RES', 'OLD'] })
  })
  it('[X4] 복사되지 않는 비활성·미참조 공용 팀 code 가 복사될 팀과 키가 겹치면 전환 앞에서 400 — 전환을 남기지 않는다', async () => {
    // 옛 데이터: 공용 팀에 키가 같은 쌍(활성 OPS·비활성 ops)이 있다. 파일이 ops 를 가리키면 전환 뒤 ops 를 전용 팀으로 새로 만들어
    // 복사된 OPS 와 같은 낱말의 두 팀이 되던 길(A2-3 리뷰 보안 P3·정확성 P3)
    const commons = [...COMMON, team('ops', { id: 'common-ops-low', sortOrder: 3, active: false, projectId: null })]
    teamsAre(commons, [])
    m.parseWithProfile.mockReturnValue({ ok: true, rowErrors: [], skippedRows: 0, rows: [row('RES', 'ops', 'QA')], holidays: [] })
    const { rpc } = admin()
    const res = await POST(req({ registerTeams: 'true', convertToken: convertConsentToken(commons, ['QA']) }))
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ code: 'INVALID_TEAM_CODE', team: 'ops', clash: 'OPS' })
    expect(rpc).not.toHaveBeenCalled()
    expect(m.ensureProjectTeams).not.toHaveBeenCalled()
  })
  it('[X4] 비활성 공용 팀의 참조 조회가 실패하면 전환 앞에서 503 — 무엇이 복사될지 모르는 채 전환하지 않는다(3원칙 ②)', async () => {
    teamsAre(COMMON, [])
    m.parseWithProfile.mockReturnValue({ ok: true, rowErrors: [], skippedRows: 0, rows: [row('RES', 'OLD', 'QA')], holidays: [] })
    m.referencedCommonTeamCodes.mockRejectedValue(new Error('relation boom'))
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { rpc } = admin()
    const res = await POST(req({ registerTeams: 'true', convertToken: convertConsentToken(COMMON, ['QA']) }))
    expect(res.status).toBe(503)
    const body = await res.json()
    expect(body).toMatchObject({ code: 'TEAMS_UNAVAILABLE' })
    expect(JSON.stringify(body)).not.toContain('relation boom')
    expect(rpc).not.toHaveBeenCalled()
    err.mockRestore()
  })
  it('[X4] 파일에 비활성 공용 팀이 없으면 참조 조회를 하지 않는다', async () => {
    teamsAre(COMMON, [])
    m.parseWithProfile.mockReturnValue({ ok: true, rowErrors: [], skippedRows: 0, rows: [row('RES', 'QA')], holidays: [] })
    admin()
    expect((await POST(req({ registerTeams: 'true', convertToken: convertConsentToken(COMMON, ['QA']) }))).status).toBe(200)
    expect(m.referencedCommonTeamCodes).not.toHaveBeenCalled()
    expect(m.ensureProjectTeams).toHaveBeenCalledWith({ projectId: P, workspaceId: WS }, ['RES', 'QA'], RESERVED, { copiedCodes: ['RES'] })
  })
  it('[R2] 전용 팀 프로젝트의 등록은 그대로 — 미등록 팀만(이미 있는 팀을 다시 만들지 않는다)', async () => {
    admin()
    expect((await POST(req({ registerTeams: 'true' }))).status).toBe(200)
    expect(m.ensureProjectTeams).toHaveBeenCalledWith({ projectId: P, workspaceId: WS }, ['QA'], RESERVED)
  })

  // ── R3 — 전환 동의는 1비트가 아니라 409 가 보여 준 대상에 묶인다 ─────────────────────────────────────────────────────
  it('[R3] 409 가 전환 토큰을 싣는다 — 상속이면 그 대상(공용 팀 전부 + 등록할 팀)의 지문, 전용 팀 프로젝트는 null', async () => {
    teamsAre(COMMON, [])
    const inherit = await (await POST(req())).json()
    expect(inherit).toMatchObject({ code: 'NEEDS_TEAMS', inheritsCommon: true, convertToken: TOKEN })
    teamsAre([OWN_RES], [OWN_RES])
    expect(await (await POST(req())).json()).toMatchObject({ code: 'NEEDS_TEAMS', inheritsCommon: false, convertToken: null })
  })
  it.each([
    ['토큰 없음', {}],
    ['다른 토큰', { convertToken: 'f'.repeat(32) }],
  ])('[R3] 상속 + registerTeams=true 인데 %s → 전환 없이 409 NEEDS_TEAMS 를 다시 낸다(현재 대상의 토큰과 함께)', async (_n, extra) => {
    teamsAre(COMMON, [])
    const { rpc } = admin()
    const res = await POST(req({ registerTeams: 'true', ...extra }))
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ code: 'NEEDS_TEAMS', needsTeams: ['QA'], inheritsCommon: true, convertToken: TOKEN })
    expect(rpc).not.toHaveBeenCalled()
    expect(m.ensureProjectTeams).not.toHaveBeenCalled()
  })
  it('[R3] 409 와 확인 사이에 공용 팀이 늘면(사용자가 보지 못한 팀) 옛 토큰으로는 전환되지 않고 새 토큰을 받는다', async () => {
    const grown = [...COMMON, team('NEW', { id: 'common-new', sortOrder: 3, projectId: null })]
    teamsAre(grown, [])
    const { rpc } = admin()
    const res = await POST(registerReq())   // TOKEN 은 COMMON 기준 — 늘어난 목록과 다르다
    expect(res.status).toBe(409)
    expect((await res.json()).convertToken).toBe(convertConsentToken(grown, ['QA']))
    expect(rpc).not.toHaveBeenCalled()
  })
  it('[R3] 전용 팀 프로젝트의 등록은 토큰이 필요 없다(전환이 없다)', async () => {
    admin()
    expect((await POST(req({ registerTeams: 'true' }))).status).toBe(200)
  })

  // ── R5 — 양식 저장이 요구하는 팀 열(표시 없는 새 팀 열 포함)을 등록 대상에 넣는다 ──────────────────────────────────────
  it('[R5] 양식을 저장하는 요청 — 헤더의 팀 열이 어느 행에도 표시되지 않았어도 미등록이면 needsTeams 에 든다(등록하면 교차 검증을 통과한다)', async () => {
    m.parseWithProfile.mockReturnValue({ ok: true, rowErrors: [], skippedRows: 0, rows: [row('RES')], holidays: [] })   // QA 열은 PROFILE 헤더에 있으나 표시 없음
    const { rpc } = admin()
    const res = await POST(req({ saveProfile: 'true' }))
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ code: 'NEEDS_TEAMS', needsTeams: ['QA'] })
    expect(rpc).not.toHaveBeenCalled()
    m.ensureProjectTeams.mockResolvedValue({ ok: true, created: ['QA'], existing: [] })
    const done = await (await POST(req({ saveProfile: 'true', registerTeams: 'true' }))).json()
    expect(m.ensureProjectTeams).toHaveBeenCalledWith({ projectId: P, workspaceId: WS }, ['QA'], RESERVED)
    expect(done).toMatchObject({ ok: true, profileSaved: true })
    expect(done.profileSave).toBeUndefined()
  })
  it('[R5] 양식을 저장하지 않는 요청은 표시된 팀만 본다(저장 교차 검증이 없으니 빈 팀 열을 등록하라고 하지 않는다)', async () => {
    m.parseWithProfile.mockReturnValue({ ok: true, rowErrors: [], skippedRows: 0, rows: [row('RES')], holidays: [] })
    admin()
    expect((await POST(req({ saveProfile: 'false' }))).status).toBe(200)
  })
  it('[R5] 헤더의 팀 열이 이미 등록(비활성 포함)이면 새로 요구하지 않는다', async () => {
    m.parseWithProfile.mockReturnValue({ ok: true, rowErrors: [], skippedRows: 0, rows: [row('RES')], holidays: [] })
    teamsAre([OWN_RES, OWN_QA], [OWN_RES, OWN_QA])
    admin()
    expect((await POST(req({ saveProfile: 'true' }))).status).toBe(200)
    expect(m.ensureProjectTeams).not.toHaveBeenCalled()
  })
  it('[R5] 팀명 직접 방식의 표지(`*` — 담당 열 하나에 팀명이 든 양식)는 팀이 아니다 — 등록 대상·needsTeams 에 오르지 않는다(교차 검증과 같은 규칙)', async () => {
    m.parseWithProfile.mockReturnValue({ ok: true, rowErrors: [], skippedRows: 0, rows: [row('RES')], holidays: [] })
    teamsAre([OWN_RES], [OWN_RES])
    admin()
    const star: ExcelProfile = { ...PROFILE, teamColumns: [[2, '*']] }
    const res = await POST(req({ saveProfile: 'true', profile: JSON.stringify(star) }))
    expect(res.status).toBe(200)
    expect(m.ensureProjectTeams).not.toHaveBeenCalled()
  })

  it('가드 결과에 그 프로젝트의 워크스페이스가 없으면(슈퍼유저·없는 프로젝트) 404 — 전환·등록·가져오기 없음', async () => {
    m.requireProjectAdmin.mockResolvedValue({ ok: true, actor: makeSuperuser() })
    const { rpc } = admin()
    const res = await POST(req({ registerTeams: 'true' }))
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ ok: false, code: 'ERR_MISSING', error: ERR_MISSING })
    expect(m.ensureProjectTeams).not.toHaveBeenCalled()
    expect(rpc).not.toHaveBeenCalled()
  })
})

describe('실패 순서(#5~#8) — 앞 단계가 실패하면 뒤 단계를 부르지 않는다, 원문은 로그로만', () => {
  beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}) })

  it('영수증 조회 실패(#5) → 503 RECEIPT_UNAVAILABLE 재시도 가능 — 팀·백업·RPC 없음', async () => {
    session({ receipt: { data: null, error: { message: 'boom: permission denied for table command_receipts' } } })
    const { rpc } = admin()
    const res = await POST(req({ mode: 'replace' }))
    expect(res.status).toBe(503)
    const text = await res.text()
    expect(JSON.parse(text)).toMatchObject({ ok: false, code: 'RECEIPT_UNAVAILABLE', retryable: true })
    expect(text).not.toContain('boom')
    expect(projectTeams).not.toHaveBeenCalled()
    expect(rpc).not.toHaveBeenCalled()
    expect(logged(vi.mocked(console.error), 'boom')).toBe(true)
  })
  it('팀 원천 실패(#6) → 503 TEAMS_UNAVAILABLE 재시도 가능 — 전환·등록·RPC 없음', async () => {
    vi.mocked(projectTeams).mockRejectedValue(new TeamsUnavailableError('팀 목록을 불러오지 못했습니다.', { cause: new Error('boom') }))
    m.parseWithProfile.mockReturnValue({ ok: true, rowErrors: [], skippedRows: 0, rows: [row('RES', 'QA')], holidays: [] })
    const { rpc } = admin()
    const res = await POST(req({ registerTeams: 'true' }))
    expect(res.status).toBe(503)
    expect(await res.json()).toMatchObject({ ok: false, code: 'TEAMS_UNAVAILABLE', retryable: true })
    expect(m.ensureProjectTeams).not.toHaveBeenCalled()
    expect(rpc).not.toHaveBeenCalled()
  })
  it.each([
    ['등급 거부', { message: 'TEAM_CONVERT_FORBIDDEN', code: '42501' }, 403, 'ERR_DENIED'],
    ['프로젝트 없음', { message: 'PROJECT_NOT_FOUND', code: 'P0002' }, 404, 'ERR_MISSING'],
    ['잠금 대기 상한', { message: 'canceling statement due to lock timeout', code: '55P03' }, 503, null],
    ['교착', { message: 'deadlock detected', code: '40P01' }, 503, 'CONFIG_BUSY'],
    ['격리 수준(정상 경로 밖)', { message: 'TEAM_CONVERT_ISOLATION', code: '25001' }, 500, 'TEAM_CONVERT_FAILED'],
    ['입력 토큰(정상 경로 밖)', { message: 'TEAM_CONVERT_INVALID_INPUT', code: '22023' }, 500, 'TEAM_CONVERT_FAILED'],
  ] as const)('전환 RPC 실패(#6) — %s → %i, 등록·가져오기 없음', async (_n, err, status, code) => {
    teamsAre(COMMON, [])
    m.parseWithProfile.mockReturnValue({ ok: true, rowErrors: [], skippedRows: 0, rows: [row('RES', 'QA')], holidays: [] })
    const { rpc } = admin({ convert: { data: null, error: err } })
    const res = await POST(registerReq())
    expect(res.status).toBe(status)
    const body = await res.json()
    expect(body.ok).toBe(false)
    if (code !== null) expect(body.code).toBe(code)
    expect(body.retryable === true).toBe(status === 503)
    expect(String(body.error)).not.toContain(err.message)   // 문구는 고정 — 원문(토큰·SQLSTATE 사유)은 로그로만
    expect(m.ensureProjectTeams).not.toHaveBeenCalled()
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(['convert_inherited_teams'])
  })
  it('팀 등록 실패(#6) → 500 TEAM_REGISTER_FAILED — 가져오기 없음', async () => {
    m.parseWithProfile.mockReturnValue({ ok: true, rowErrors: [], skippedRows: 0, rows: [row('RES', 'QA')], holidays: [] })
    m.ensureProjectTeams.mockResolvedValue({ ok: false, code: 'TEAM_REGISTER_FAILED', error: '팀을 등록하지 못했습니다. 잠시 후 다시 시도하세요.', team: 'QA' })
    const { rpc } = admin()
    const res = await POST(req({ registerTeams: 'true' }))
    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body).toMatchObject({ ok: false, code: 'TEAM_REGISTER_FAILED' })
    expect(body.retryable).toBeUndefined()
    expect(rpc).not.toHaveBeenCalled()
  })
  it('백업 실패(#7) → 500 BACKUP_FAILED 고정 문구 — 가져오기 없음', async () => {
    session({ backup: { data: null, error: { message: 'boom' } } })
    const { rpc } = admin()
    const res = await POST(req({ mode: 'replace' }))
    expect(res.status).toBe(500)
    const text = await res.text()
    expect(JSON.parse(text)).toEqual({ ok: false, code: 'BACKUP_FAILED', error: '교체 전 백업을 만들지 못해 가져오기를 멈췄습니다. 잠시 후 다시 시도하세요.' })
    expect(text).not.toContain('boom')
    expect(rpc).not.toHaveBeenCalled()
  })
  it.each([
    ['등급 거부', { message: 'IMPORT_FORBIDDEN', code: '42501' }, 403, 'ERR_DENIED'],
    ['프로젝트 없음', { message: 'PROJECT_NOT_FOUND', code: 'P0002' }, 404, 'ERR_MISSING'],
    ['같은 id·다른 내용', { message: 'COMMAND_REUSED', code: '23505' }, 422, 'COMMAND_REUSED'],
    ['사용자 정의 필드 값 거부(0040)', { message: 'CUSTOM_FIELD_INVALID:note:too_long', code: '23514' }, 422, 'CUSTOM_FIELD_INVALID'],
    ['사용자 정의 필드 모르는 키(0040)', { message: 'CUSTOM_FIELD_UNKNOWN:nope', code: '23514' }, 422, 'CUSTOM_FIELD_INVALID'],
    ['잠금 대기 상한', { message: 'canceling statement due to lock timeout', code: '55P03' }, 503, null],
    ['교착', { message: 'deadlock detected', code: '40P01' }, 503, 'CONFIG_BUSY'],
    ['격리 수준(정상 경로 밖)', { message: 'IMPORT_RECEIPT_ISOLATION', code: '25001' }, 500, 'IMPORT_FAILED'],
    ['입력 토큰(정상 경로 밖)', { message: 'IMPORT_INVALID_INPUT', code: '22023' }, 500, 'IMPORT_FAILED'],
    ['명령 id 없음(정상 경로 밖)', { message: 'COMMAND_ID_REQUIRED', code: '22023' }, 500, 'IMPORT_FAILED'],
  ] as const)('가져오기 RPC 실패(#8) — %s → %i, 양식 저장·스냅샷·색인 없음', async (_n, err, status, code) => {
    teamsAre([OWN_RES, OWN_QA], [OWN_RES, OWN_QA])   // 양식을 저장하는 요청은 팀 열(RES·QA)이 모두 등록돼 있어야 #8 까지 온다(R5)
    admin({ import: { data: null, error: err } })
    const res = await POST(req({ saveProfile: 'true' }))
    expect(res.status).toBe(status)
    const body = await res.json()
    expect(body.ok).toBe(false)
    if (code !== null) expect(body.code).toBe(code)
    expect(body.retryable === true).toBe(status === 503)
    expect(String(body.error)).not.toContain(err.message)   // 문구는 고정 — 원문은 로그로만
    expect(m.writeProjectSettingsInternal).not.toHaveBeenCalled()
    expect(m.recordProgressSnapshot).not.toHaveBeenCalled()
    expect(m.ingestProject).not.toHaveBeenCalled()
  })
})
