import { NextRequest, NextResponse } from 'next/server'
import { createServerClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { requireProjectAdmin } from '@/lib/authz'
import { denyStatus, ERR_DENIED, ERR_MISSING, guardCodeOf, type GuardCode, type GuardFailure } from '@/lib/authz/errors'
import { validateProfile, type ExcelProfile } from '@/lib/excel/profile'
import { parseWithProfile, linkByDepth, resolveLegacyLevelLabels } from '@/lib/excel/parseWithProfile'
import { skippedHolidaysOf } from '@/lib/domain/holidayImport'
import { splitLeafOwners, type ImportError } from '@/lib/excel/validate'
import { checkCustomRows, withSuggestedCustomColumns } from '@/lib/excel/customColumns'
import type { FieldDef } from '@/lib/domain/customFields'
import { fetchAllByKeyset } from '@/lib/data/paging'
import { recordProgressSnapshot } from '@/lib/data/snapshots'
import { ingestProject } from '@/lib/ai/ingest'
import { enqueueProjectIndexChange } from '@/lib/ai/index/enqueueChange'
import { isUuidLike } from '@/lib/domain/agentWork'
import { cancelOrdersOfDeletedItems } from '@/lib/agent/itemDeletion'
import { compareProfiles } from '@/lib/domain/importWizard'
import { reservedTeamNames, validateNewTeamCodes, type Team } from '@/lib/domain/teams'
import { firstNewCodeClash, resolveOwnerTeams, resolveTeamRef, teamCodeClashError } from '@/lib/domain/teamName'
import { detectWorkbook } from '@/lib/excel/detect'
import { isXlsxBuffer } from '@/lib/excel/sheetRows'
import { repackXlsx } from '@/lib/excel/xlsxPackage'
import { failWith, rpcFailure, type OwnTokenTable } from '@/lib/errors/dbFail'
import {
  CONFIG_MESSAGES, configText, ConfigKeyError, ConfigUnavailableError, ERR_COMMAND_REUSED, ERR_CONFIG_UNAVAILABLE, configStatus, type ConfigCode,
  type DbErrorLike,
} from '@/lib/settings/errors'
import { valueOf } from '@/lib/settings/registry'
import { getProjectConfig, type ProjectConfig } from '@/lib/settings/projectConfig'
import { validateProjectConfig } from '@/lib/settings/validateConfig'
import { writeProjectSettingsInternal } from '@/lib/settings/write'
import { convertConsentToken } from '@/lib/teams/convertConsent'
import { ensureProjectTeams } from '@/lib/teams/register'
import { referencedCommonTeamCodes } from '@/lib/teams/referencedCommon'
import { TEAM_DIRECT_MARK } from '@/lib/excel/headerWords'
import { TeamsUnavailableError, projectOwnTeams, projectTeams } from '@/lib/teams/source'
import { serverTranslator } from '@/lib/i18n/server'
import type { ServerTranslate } from '@/lib/i18n/serverDict'
import { fill } from '@/lib/i18n/translate'

/** replace 모드가 백업하지 않는 부수 효과를 명시 경고한다(B2 리뷰 이월).
 *  change_logs 는 wbs_items 의 on delete cascade 로 함께 지워지고(Q1 결정 — 백업은 트리뿐),
 *  holidays 는 replace_wbs 가 delete 하지 않고 upsert 만 한다(갱신되되 잔존 항목이 남을 수 있음).
 *  wbs_item_links(회의록 원문 연결, 0061)도 wbs_items 의 on delete cascade 로 함께 지워진다(설계 2026-10-21-minutes-to-wbs §5.6). */
const REPLACE_WARNINGS = [   // 사전 키 — 응답에 실을 때 푼다
  'srv.api.importExecute.changeHistory',
  'srv.api.importExecute.holidaysNotDeletedOnlyUpdated',
  'srv.api.importExecute.minuteLinks',
] as const
/** 같은 명령 id 의 재전송이 이미 적용된 replace 를 만났다 — 이번 응답에는 백업이 없다(SP4 §4.4 #9·D50·K9) */
const DUPLICATE_REPLACE_WARNING =
  'srv.api.importExecute.runHadAlreadyApplied'

type ImportMode = 'append' | 'replace'

// 고정 문구 — DB 원문은 응답에 싣지 않는다(SP4 §4.7 — 원문은 failWith 가 로그로만)
const ERR_INPUT_MISSING = 'srv.api.importExecute.fileProjectProfileMissing'
const ERR_MODE = 'srv.api.importExecute.modeMustAppendReplace'
const ERR_PROJECT_ID = 'err.projectIdentifierFormatNotValid'
const ERR_COMMAND_ID = 'srv.api.importExecute.requestId'
const ERR_PROFILE_JSON = 'srv.api.importExecute.profileJsonFormatNotValid'
const ERR_PROJECT_CONFIG = 'err.couldNotVerifyProjectSettings'
const ERR_PROFILE_MISMATCH = 'srv.api.importExecute.profileMismatch'
const errProfileUnverifiable = (tr: ServerTranslate, detail: string) =>
  fill(tr('srv.api.importExecute.fileStructureCouldNotDetected'), { detail: detail })
const ERR_LINK = 'srv.api.importExecute.fileSHierarchyErrors'
const ERR_RECEIPT = 'srv.api.importExecute.couldNotVerifyPreviousRun'
const ERR_TEAMS = 'srv.api.importExecute.couldNotVerifyTeamList'
const ERR_NEEDS_TEAMS = 'srv.api.importExecute.someTeamsNotRegistered'
const ERR_TEAM_CODE = 'srv.api.importExecute.someOwningTeamsCannotUsed'
const ERR_TEAM_CONVERT = 'srv.api.importExecute.couldNotConvertSharedTeams'
const ERR_TEAM_REGISTER = 'srv.api.importExecute.couldNotRegisterTeamsImport'
/** replace 백업을 읽지 못함 — 잘림·읽는 사이의 변경(count 불일치)·조회 오류 모두(SP4 D18·Q5) */
const ERR_BACKUP_FAILED = 'srv.api.importExecute.couldNotCreatePreReplace'
const ERR_IMPORT = 'srv.api.importExecute.couldNotProcessImport'
/** 엑셀(.xlsx)이 아닌 파일 — ZIP 시그니처가 없다(BUG-04) */
const ERR_NOT_XLSX = 'srv.api.importExecute.notXlsxFile'
/** 읽을 항목이 0건 — 반영할 것이 없는 실행은 성공이 아니다(BUG-04) */
const ERR_NO_ROWS = 'srv.api.importExecute.noRowsFound'
/** 파일의 값을 DB 제약(CHECK·NOT NULL)이 거부함 — 사전 검증을 지난 값이 저장 규칙에 걸렸다. 다시 시도해도 같으므로 422(BUG-01) */
const ERR_VALUE_REJECTED = 'srv.api.importExecute.valueRejected'
/** 감지가 구조를 확정하지 못한 양식을 고치지 않고 저장하려 함 — 저장하지 않는다(BUG-04) */
const ERR_PROFILE_UNCERTAIN = 'srv.api.importExecute.profileUncertainNotSaved'
/** 파일의 사용자 정의 필드 값을 행 트리거(enforce_custom_fields)가 거부함 — CUSTOM_FIELD_<종류>[:키…](0040). 다시 시도해도 같으므로 422 */
const ERR_CUSTOM_FIELD = 'srv.api.importExecute.customFieldValuesNotValid'
/** 파일의 사용자 정의 필드 값이 TS 사전 검사에서 걸림 — 행 번호는 응답의 errors 에 싣는다(LINK_ERRORS 와 같은 표) */
const ERR_CUSTOM_ROWS = 'srv.api.importExecute.customFieldValuesErrors'

/** RPC 둘(import_wbs_cmd·convert_inherited_teams)의 자기 토큰(SP4 §4.4 #6·#8 — D45·T6). 그 밖은 rpcFailure 가 55P03(잠금 대기 상한)
 *  503 재시도·mapDbError(40P01 503)로 판정하고, 셋 다 아니면 로그 + 500 고정 문구다. 입력 토큰(IMPORT_INVALID_INPUT·
 *  TEAM_CONVERT_INVALID_INPUT·COMMAND_ID_REQUIRED — 22023)과 격리(*_ISOLATION — 25001)는 넣지 않는다: 라우트가 #1~#4 에서 먼저
 *  400 으로 거르므로 정상 경로에서 나지 않는다 */
const RPC_TOKENS: OwnTokenTable = {
  PROJECT_NOT_FOUND: { status: 404, code: 'ERR_MISSING', message: ERR_MISSING },
  IMPORT_FORBIDDEN: { status: 403, code: 'ERR_DENIED', message: ERR_DENIED },
  TEAM_CONVERT_FORBIDDEN: { status: 403, code: 'ERR_DENIED', message: ERR_DENIED },
  COMMAND_REUSED: { status: 422, code: 'COMMAND_REUSED', message: ERR_COMMAND_REUSED },
}

/** 실패 응답 하나의 꼴(SP4 §4.4 — { ok: false, code, error, retryable? }, 503 은 retryable). extra 는 그 실패의 자료(needsTeams·errors 등) */
function fail(status: number, code: string, message: string, extra: Record<string, unknown> = {}): NextResponse {
  return NextResponse.json({ ok: false, code, error: message, ...(status === 503 ? { retryable: true } : {}), ...extra }, { status })
}

/** 가드 거부 사유 → 응답 코드(상태는 denyStatus — 그 밖(권한 조회 실패)은 500) */
const RESPONSE_CODE: Readonly<Partial<Record<GuardCode, string>>> = { anon: 'ERR_ANON', denied: 'ERR_DENIED', missing: 'ERR_MISSING' }
function guardCode(g: GuardFailure): string {
  const code = guardCodeOf(g)
  return (code && RESPONSE_CODE[code]) ?? 'ERR_LOOKUP'
}

/** RPC 오류 → 자기 표·55P03·mapDbError 의 판정(rpcFailure — 계획 P4). 셋 다 아니면 로그 + 500 고정 문구(원문은 failWith 가 로그로만) */
function rpcFail(tr: ServerTranslate, tag: string, err: DbErrorLike, fallbackCode: string, fallback: string, valueRejected?: string): NextResponse {
  const f = rpcFailure(err, { ...RPC_TOKENS, COMMAND_REUSED: { ...RPC_TOKENS.COMMAND_REUSED, message: configText(tr, ERR_COMMAND_REUSED) } }, tr)
  if (f) {
    if (f.status >= 500) console.error(`[${tag}] ${f.token} → ${f.status}`)
    return fail(f.status, f.code, f.message)
  }
  // 값을 DB 제약이 거부함(23514 CHECK·23502 NOT NULL·22xxx 값 형식 — 22023 은 RPC 의 입력 토큰이라 뺀다) — 사전 검증(linkByDepth)을 지난
  // 값이 저장 규칙에 걸렸다. 서버 사정이 아니라 파일의 값이라 500 '잠시 후 다시' 가 아니다(BUG-01 — 실적% 150 이 이 길로 500 이었다).
  // 다시 보내도 같으므로 422(확정 실패 — 마법사가 새 명령 id 로 다시 시작한다). 어느 제약인지는 로그로만 남긴다
  if (valueRejected && typeof err.code === 'string' && (err.code === '23514' || err.code === '23502' || /^22(?!023)/.test(err.code))) {
    console.error(`[${tag}] 값 거부 ${err.code}: ${err.message} → 422`)
    return fail(422, 'VALUE_REJECTED', valueRejected)
  }
  return fail(500, fallbackCode, failWith(tag, err, fallback))
}

/** import_wbs_cmd 의 결과 — {status:'applied', mode, count, command_id} | 저장 결과 || {status:'duplicate'}(SP4 §3.3). 모양이 다르면 null */
function importOutcome(data: unknown): { kind: 'applied' | 'duplicate'; mode: ImportMode; count: number } | null {
  const r = (typeof data === 'object' && data !== null ? data : {}) as { status?: unknown; mode?: unknown; count?: unknown }
  const kind = r.status === 'applied' || r.status === 'duplicate' ? r.status : null
  const mode = r.mode === 'append' || r.mode === 'replace' ? r.mode : null
  if (kind === null || mode === null || typeof r.count !== 'number') return null
  return { kind, mode, count: r.count }
}

/** 상속 중인 활성 공용 팀 — 409 확인 문구의 목록(SP4 §4.4 #6). 상속 프로젝트의 projectTeams 가 곧 그 워크스페이스의 공용 팀이다 */
function activeCommon(teams: readonly Team[]): { code: string; name: string }[] {
  return teams.filter((t) => t.active && t.projectId === null).map((t) => ({ code: t.code, name: t.name }))
}

/**
 * 임포트 마법사 2단계 — 실제 쓰기(SP4 §4.4). 같은 명령 id 를 두 번 보내도 한 벌만 적용된다 — import_wbs_cmd 가 항목·담당·휴일·영수증을
 * 한 트랜잭션에 쓰고 같은 명령의 재전송에는 저장된 결과를 돌려준다(D17). 미등록 팀은 늘 이 프로젝트의 전용 팀으로 등록하고, 공용 팀을
 * 상속하던 프로젝트는 먼저 전환한다(D4·D54). 판정 대상 프로젝트가 본문에 있어 폼을 먼저 읽는다 — 파싱·DB 접근은 가드 통과 후에만 한다.
 */
export async function POST(req: NextRequest) {
  const tr = await serverTranslator()
  try {
    return await runImport(req, tr)
  } catch (e) {
    // 예상하지 못한 예외(BUG-01) — 프레임워크의 맨몸 500(본문 없음)으로 흘리지 않는다: 화면이 읽을 수 있는 같은 꼴({ ok: false, code, error })로
    // 답하고, 원인은 로그에만 남긴다(failWith — DB 원문·스택을 응답에 싣지 않는다). 적용 여부를 모르므로 500 이다(같은 명령 id 로 재시도)
    return fail(500, 'IMPORT_FAILED', failWith('import/execute 처리 중 예외', e, tr(ERR_IMPORT)))
  }
}

async function runImport(req: NextRequest, tr: ServerTranslate): Promise<NextResponse> {
  // #1 폼·입력 검증 — 가드보다 먼저(agent-loop 교훈: 비 UUID 를 그대로 흘리면 가드·쿼리가 엉뚱한 에러로 새어나간다)
  const form = await req.formData()
  const file = form.get('file') as File | null
  const projectId = String(form.get('projectId') ?? '')
  const profileRaw = String(form.get('profile') ?? '')
  const mode = String(form.get('mode') ?? '')
  const commandId = String(form.get('commandId') ?? '')
  const saveProfile = form.get('saveProfile') === 'true'
  const registerTeams = form.get('registerTeams') === 'true'

  if (!file || !projectId || !profileRaw) return fail(400, 'INVALID_INPUT', tr(ERR_INPUT_MISSING))
  if (mode !== 'append' && mode !== 'replace') return fail(400, 'INVALID_INPUT', tr(ERR_MODE))
  if (!isUuidLike(projectId)) return fail(400, 'INVALID_INPUT', tr(ERR_PROJECT_ID))
  // 명령 id 는 마법사가 실행 의도마다 뽑는다 — 없으면 재전송을 한 벌로 묶을 수 없다
  if (!isUuidLike(commandId)) return fail(400, 'COMMAND_ID_REQUIRED', tr(ERR_COMMAND_ID))

  // #2 가드 — 401·403·404(타 워크스페이스·미존재 — 존재 은닉), 그 밖(권한 조회 실패)은 서버 사정이라 500
  const g = await requireProjectAdmin(projectId)
  if (!g.ok) return fail(denyStatus(g), guardCode(g), g.error)

  // #3 프로파일·설정·저장 양식 대조
  let profileJson: unknown
  try {
    profileJson = JSON.parse(profileRaw)
  } catch {
    return fail(400, 'INVALID_INPUT', tr(ERR_PROFILE_JSON))
  }
  const validated = validateProfile(profileJson)
  if (!validated.ok) return fail(400, 'INVALID_INPUT', validated.error)
  // 팀 열 이름은 등록과 같은 정규화(trim — normalizeNewTeamCode)로 맞춘다(A2-1 리뷰 보안 P3). 마크 방식의 담당 code 는 이 이름이라, 원문 ' X' 로
  // 두면 대조·참조 판정(Z4)은 ' X' 로 보고 등록은 'X' 로 만들어 같은 code 분열이 생기고, 가져오기 RPC 는 ' X' 담당을 조용히 뺀다.
  // 감지기가 만든 프로파일은 이미 trim 돼 있다 — 손으로 고친 요청·저장 양식만 달라진다
  const profile: ExcelProfile = {
    ...validated.profile,
    teamColumns: validated.profile.teamColumns.map(([col, name]) => [col, name.trim()] as [number, string]),
  }
  const uploaded = await file.arrayBuffer()
  // 엑셀이 아닌 파일은 대조·파싱 앞에서 끝낸다(BUG-04) — SheetJS 가 평문을 CSV 로 읽어 주므로 읽기 실패로는 걸러지지 않는다
  if (!isXlsxBuffer(uploaded)) return fail(400, 'NOT_XLSX', tr(ERR_NOT_XLSX))
  // 깨졌거나 크게 풀리는 파일도 여기서 끝낸다(inspect 와 같은 검사)
  const pkg = repackXlsx(uploaded)
  if (!pkg.ok) return fail(400, 'NOT_XLSX', tr(pkg.reason === 'too-large' ? 'err.excelFileTooLarge' : 'err.excelFileBroken'))
  const buf = pkg.buf

  // 감지 선택지 — inspect 와 같아야 같은 감지 양식이 나온다: 추가 축 이름(그 열의 머리 별칭)·단계 이름(계층 열 후보, BUG-07)
  const detectOpts = (c: ProjectConfig) => {
    const extraAxisState = c.keys['core.extra_axis_label']
    const levelState = c.keys['core.level_labels']
    return {
      extraAxisLabel: extraAxisState.status === 'set' ? extraAxisState.value : null,
      levelLabels: levelState.status === 'set' || levelState.status === 'default' ? levelState.value : [],
    }
  }
  /** 감지 양식 — inspect 와 같은 것(필드 열 제안 포함, §3.6.7). 파일 구조를 감지하지 못하면 그 오류 */
  const detectLikeInspect = (c: ProjectConfig) => {
    const detected = detectWorkbook(buf, detectOpts(c))
    if (!detected.ok) return detected
    const fieldState = c.keys['fields.wbs_item']
    const detectedProfile = fieldState.status === 'set' || fieldState.status === 'default'
      ? withSuggestedCustomColumns(detected.result.profile, detected.result.preview.headers, fieldState.value)
      : detected.result.profile
    return { ok: true as const, profile: detectedProfile, uncertain: detected.result.uncertain === true }
  }

  // 저장 양식 대조(Task 1b) — 서버가 최종 관문이다(fail-closed). 저장 양식으로 읽는데(명시 플래그, 또는 좌표가 저장 양식과
  // 같은 프로파일) 파일 구조가 다르면 열이 밀려 오류 없이 틀린 값이 쓰인다. 마법사가 불일치를 보여 주고 사용자가 저장 양식을
  // 직접 고른 확인 플래그가 없으면 409 로 거부한다. 조회 실패는 대조 불가라 중단한다(에러 3원칙 ②).
  // 여기서 읽은 설정 팀이 #10 양식 저장 교차 검증의 기준 한쪽이다(SP4 §4.3 — Q36).
  let cfg: ProjectConfig
  try {
    cfg = await getProjectConfig(projectId)
  } catch (e) {
    if (e instanceof ConfigUnavailableError) return fail(503, 'CONFIG_UNAVAILABLE', failWith('import/execute 설정 조회', e, tr(ERR_PROJECT_CONFIG)))
    throw e
  }
  // 손상된(invalid) 저장 양식은 inspect 가 null 로 돌려줘 클라이언트가 쓸 수 없다 — 대조 대상이 아니다(손상 경고는 inspect 가 싣는다).
  const profileState = cfg.keys['wbs.excel_profile']
  const saved = profileState.status === 'set' && profileState.value !== null ? profileState.value : null
  if (saved !== null) {
    const usingSaved = form.get('useSavedProfile') === 'true' || compareProfiles(saved, profile) === null
    const confirmed = form.get('confirmProfileMismatch') === 'true'
    if (usingSaved && !confirmed) {
      // inspect 와 같은 선택지로 본다(추가 축 이름·단계 이름·필드 열 제안) — 다르면 그 이름으로 낸 파일이 늘 불일치다
      const detected = detectLikeInspect(cfg)
      if (!detected.ok) return fail(409, 'PROFILE_MISMATCH', errProfileUnverifiable(tr, detected.error), { profileMismatch: null })
      const profileMismatch = compareProfiles(saved, detected.profile)
      if (profileMismatch) return fail(409, 'PROFILE_MISMATCH', tr(ERR_PROFILE_MISMATCH), { profileMismatch })
    }
  }

  // #4 파싱·링크 — 팀 등록보다 먼저 통과시킨다: 검증에 실패하는 요청은 아무 부수효과도 남기지 않아야 한다(리뷰 Minor)
  const parsed = parseWithProfile(buf, profile)
  if (!parsed.ok) return fail(400, 'INVALID_INPUT', parsed.error)
  // 사용자 정의 필드 열(개정 §3.6.7) — 셀 값을 필드 유형의 값으로 바꾸고 TS 판정(validateCustomValue)으로 미리 검사해 행 단위 오류 표에
  // 싣는다. 관문은 그대로 DB 트리거다(#8 의 CUSTOM_FIELD_ — 정의가 그새 바뀐 경우 등). 정의 키가 손상이면 그 키의 오류로 멈춘다(정의 없음으로
  // 풀면 값이 전부 '모르는 필드'가 된다)
  let rows = parsed.rows
  let customErrors: ImportError[] = []
  if (parsed.rows.some((r) => r.custom)) {
    let fieldDefs: readonly FieldDef[]
    try {
      fieldDefs = valueOf(cfg, 'fields.wbs_item')
    } catch (e) {
      if (e instanceof ConfigKeyError) return fail(configStatus(e.code), e.code, e.message)
      throw e
    }
    const checked = checkCustomRows(parsed.rows, fieldDefs)
    rows = checked.rows
    customErrors = checked.errors
  }
  const linked = linkByDepth(rows, { legacyLevelLabels: resolveLegacyLevelLabels(profile) })
  // 행 오류는 한 표로 모은다 — 파서의 행 오류(이름 없는 행, BUG-33) + 링크·값 규칙(날짜·실적% 범위·음수 가중치, BUG-01·09) + 사용자 정의 필드
  const rowErrors = [...parsed.rowErrors, ...(linked.ok ? [] : linked.errors)]
  if (rowErrors.length > 0 || !linked.ok) {
    return fail(400, 'LINK_ERRORS', tr(ERR_LINK), { errors: [...rowErrors, ...customErrors].sort((a, b) => a.excelRow - b.excelRow) })
  }
  if (customErrors.length > 0) return fail(400, 'CUSTOM_FIELD_ERRORS', tr(ERR_CUSTOM_ROWS), { errors: [...customErrors] })
  // 읽을 항목이 없다(BUG-04) — 0건을 '가져오기 완료'로 답하지 않는다. replace 라면 트리만 지우고 끝났을 요청이다. 아무것도 쓰지 않는다
  // (팀 등록·백업·RPC·양식 저장 전부 이 뒤다)
  if (linked.items.length === 0) return fail(400, 'NO_ROWS', tr(ERR_NO_ROWS), { skippedRows: parsed.skippedRows })
  // 휴일 충돌(SP5 D7·개정 §4.2.3) — RPC 는 그대로 받는다(갱신절이 work 행을 덮지 않는다 — 반환 형태 불변). 결과 화면이 그 날짜를 '건너뜀'으로
  // 보인다. 원천은 이미 읽은 해석기의 날짜 예외(cfg.holidays — 로더가 끝까지 읽었다)
  const skippedHolidays = skippedHolidaysOf(parsed.holidays, cfg.holidays)

  // #5 영수증 선확인 — 관문이 아니라 최적화다. 같은 명령이 이미 적용됐으면(RLS 본인 행) 팀 등록·백업을 건너뛰고 RPC 의 판정을 받는다.
  // 거짓 양성(다른 내용으로 쓴 같은 id)은 RPC 가 COMMAND_REUSED, 거짓 음성(동시 재전송)은 RPC 가 duplicate 로 판정한다.
  const sb = await createServerClient()
  const receipt = await sb.from('command_receipts').select('command_id')
    .eq('actor', g.actor.userId).eq('command_id', commandId).eq('kind', 'wbs_import').maybeSingle()
  if (receipt.error) return fail(503, 'RECEIPT_UNAVAILABLE', failWith('import/execute 영수증 확인', receipt.error, tr(ERR_RECEIPT)))
  const replayed = receipt.data !== null

  // 담당 팀 글자 → 이 프로젝트 팀의 code(BUG-10) — 프로젝트가 쓰는 팀(전용, 없으면 상속 공용)의 code·이름과 낱말이 같으면(앞뒤 공백·
  // 대소문자 무시) 그 팀이다. 못 찾은 글자만 새 팀 후보로 남는다. 같은 명령의 재전송도 같은 대조를 해야 한다 — RPC 의 요약(digest)은
  // 항목의 담당까지 들어가므로, 대조를 건너뛰면 처음과 다른 본문이 되어 COMMAND_REUSED 가 된다. 팀을 모르면 멈춘다(3원칙 ②)
  let teamSets: [Team[], Team[]]
  try {
    teamSets = await Promise.all([projectTeams(projectId), projectOwnTeams(projectId)])
  } catch (e) {
    if (e instanceof TeamsUnavailableError) return fail(503, 'TEAMS_UNAVAILABLE', failWith('import/execute 팀 조회', e, tr(ERR_TEAMS)))
    throw e
  }
  const [teams, ownTeams] = teamSets
  const items = linked.items.map((it) => ({ ...it, owners: resolveOwnerTeams(it.owners, teams) }))

  const admin = createAdminClient()
  /** #6 이 등록을 확인한 팀(새로 만든 것 + 이미 있던 것) — #10 교차 검증 기준의 다른 한쪽 */
  const registered: string[] = []
  // #6 팀 대조·등록(D4·D54) — 트랜잭션 밖: 전환은 그 RPC 한 트랜잭션, 팀 행은 각자 커밋(실패해도 만든 팀은 남는다 — 지금과 같은 성질).
  // 같은 명령의 재시도·동시 재전송은 전환이 already, 등록이 "이미 있음 = 성공"이라 500 이 아니고 #8 에서 duplicate 를 받는다.
  if (!replayed) {
    // 등록 = 그 프로젝트가 쓰는 팀(비활성 포함) — 비활성 팀의 담당도 대조를 통과한다(지금과 같다)
    const known = new Set(teams.map((t) => t.code))
    // 파일이 가리키는 팀 = 행의 담당 팀 + (양식을 저장하는 요청이면) 프로파일의 팀 열. 표시가 하나도 없는 새 팀 열도 양식 저장의 교차 검증
    // (#10 — 양식의 팀 열 ⊆ 프로젝트 팀)에는 걸리므로, 그 팀을 등록 대상에 넣어야 등록하면 저장이 통과한다(A1-5 R5). 저장하지 않는 요청은
    // 교차 검증이 없어 표시된 팀만 본다. 팀명 직접 방식의 표지 '*'(detect.ts — 담당 열 하나에 팀명이 든 양식)는 팀이 아니다 — 교차 검증
    // (validateConfig.ts)도 건너뛰고, 그 열의 팀은 행의 담당으로 이미 들어온다
    // 양식의 팀 열 이름도 같은 대조를 거친다(팀 이름을 머리로 쓴 열이 새 팀으로 등록되지 않게)
    const fileTeams = [...new Set([
      ...rows.flatMap((r) => resolveOwnerTeams(r.owners, teams).map((o) => o.team)),
      ...(saveProfile
        ? profile.teamColumns.map(([, name]) => name).filter((name) => name !== TEAM_DIRECT_MARK).map((name) => resolveTeamRef(name, teams) ?? name)
        : []),
    ])]
    let unknownTeams = fileTeams.filter((t) => !known.has(t))
    // 전용 팀이 있는(비상속) 프로젝트가 이미 참조 중인 공용 팀 code 는 등록하지 않는다(A1 최종 리뷰 보안 P3 — Z4). 혼합 상태(전환 없이 첫 전용 팀을
    // 만든 프로젝트 — D54 의 한계)에서 그 code 를 전용 팀으로 만들면 기존 공용 참조와 같은 code·다른 id(D4 분열)가 된다. 등록하지 않은 code 는
    // 가져오기 RPC 가 그 워크스페이스 공용 팀으로 잇는다(지금의 참조와 같은 팀). 조회 실패는 등록 전 선행 조회 실패라 중단한다(3원칙 ②)
    const wsOfProject = g.actor.projectWorkspace.get(projectId)
    if (ownTeams.length > 0 && unknownTeams.length > 0 && wsOfProject) {
      let referenced: Map<string, string>
      try {
        referenced = await referencedCommonTeamCodes({ projectId, workspaceId: wsOfProject }, unknownTeams)
      } catch (e) {
        return fail(503, 'TEAMS_UNAVAILABLE', failWith('import/execute 공용 팀 참조 조회', e, tr(ERR_TEAMS)))
      }
      // 참조 중인 공용 팀과 대소문자·전각·개명 이름만 다른 code 는 겹침(A2-2 리뷰 보안 P3) — 전용 팀으로 만들면 같은 낱말의 두 팀으로 갈라진다
      for (const t of unknownTeams) {
        const common = referenced.get(t)
        if (common && common !== t) return fail(400, 'INVALID_TEAM_CODE', teamCodeClashError(t, common), { team: t, clash: common })
      }
      unknownTeams = unknownTeams.filter((t) => referenced.get(t) !== t)
    }
    if (unknownTeams.length > 0) {
      // 예약어 = 엑셀 머리 낱말 ∪ 이 프로젝트의 단계 이름·추가 축 이름(SP4 D38) — 위에서 읽은 같은 설정으로. 손상된 키는 그 키의 오류
      // (예약어를 모르는 채 이름을 통과시키지 않는다 — 아래 전환·등록을 하지 않는다)
      let reserved: string[]
      try {
        reserved = reservedTeamNames({ levelLabels: valueOf(cfg, 'core.level_labels'), extraAxisLabel: valueOf(cfg, 'core.extra_axis_label') })
      } catch (e) {
        if (e instanceof ConfigKeyError) return fail(configStatus(e.code), e.code, e.message)
        throw e
      }
      // 이름 검사는 409 판정·전환 앞이다(A1-5 R1) — 쓸 수 없는 이름이 든 요청은 registerTeams 와 무관하게 400 이고 부수효과가 없다.
      // 되돌릴 수 없는 공용 팀 전환이 거절된 요청 뒤에 남지 않고, 409 확인 창에는 등록할 수 있는 이름만 오른다
      const named = validateNewTeamCodes(unknownTeams, reserved)
      if (!named.ok) return fail(400, 'INVALID_TEAM_CODE', tr(ERR_TEAM_CODE), { team: named.team })
      // 이 프로젝트 팀(상속이면 전환이 복사할 공용 팀)의 code·이름(개명 포함)과 대소문자·전각만 다른 새 code 도 같은 자리에서 거부한다
      // (개명 규칙의 대칭 — A2-1 리뷰 정확성 P3). 전환 앞이라 거절이 전환을 남기지 않는다
      // 한 파일 안의 새 code 끼리(ab·AB)도 같은 규칙으로 본다(A2-2 리뷰 보안 P3). 응답은 겹친 팀을 싣는다 — 'ops' 가 왜 안 되는지 보이게
      const clashing = firstNewCodeClash(named.codes, teams)
      if (clashing) return fail(400, 'INVALID_TEAM_CODE', teamCodeClashError(clashing.code, clashing.clash), { team: clashing.code, clash: clashing.clash })
      const inheritsCommon = ownTeams.length === 0
      // 전환 동의 토큰(A1-5 R3) — 상속 프로젝트의 확인은 "등록해도 되나" 한 비트가 아니라 409 가 보여 준 전환 대상(공용 팀 전부 + 등록할 팀)에
      // 묶인다. 확인 사이에 대상이 바뀌었으면(토큰이 다르거나 없으면) 전환하지 않고 지금 대상으로 다시 409 를 낸다
      const consent = inheritsCommon ? convertConsentToken(teams, unknownTeams) : null
      const consented = !inheritsCommon || String(form.get('convertToken') ?? '') === consent
      if (!registerTeams || !consented) {
        return fail(409, 'NEEDS_TEAMS', tr(ERR_NEEDS_TEAMS), {
          needsTeams: unknownTeams, inheritsCommon, commonTeams: inheritsCommon ? activeCommon(teams) : [], convertToken: consent,
        })
      }
      // 워크스페이스는 폼 값이 아니라 가드 결과다. 슈퍼유저는 미존재 pid 도 가드를 통과하므로 없으면 404
      const workspaceId = g.actor.projectWorkspace.get(projectId)
      if (!workspaceId) return fail(404, 'ERR_MISSING', ERR_MISSING)
      // 전환이 실제로 복사하는 공용 팀 code(아래 ensureProjectTeams 의 copiedCodes) — 상속 프로젝트에서만 채운다
      let copiedCodes: string[] = []
      if (inheritsCommon) {
        // 전환 뒤에는 파일의 팀 전부를 전용 팀으로 맞추므로(아래 R2) 그 이름도 전환 앞에서 검사한다 — 검사 실패가 전환을 남기지 않는다
        const all = validateNewTeamCodes(fileTeams, reserved)
        if (!all.ok) return fail(400, 'INVALID_TEAM_CODE', tr(ERR_TEAM_CODE), { team: all.team })
        // 전환(convert_inherited_teams)은 활성 공용 팀과 이 프로젝트가 참조 중인 비활성 공용 팀만 복사한다. 파일이 가리키는 비활성 공용 팀은
        // 참조 여부를 읽어(정확히 같은 팀이 참조될 때만 복사) 복사되지 않는 code — 전환 뒤 새로 만드는 code — 를 가른다(A2-3 리뷰 보안·정확성
        // P3 — X4). 그 code 는 복사될 팀과의 키 겹침을 전환 앞에서 본다(겹침 판정이 전환 뒤 400 이 되어 되돌릴 수 없는 전환만 남지 않게).
        // 참조 조회 실패는 무엇이 복사될지 모르는 채 전환하지 않는다(3원칙 ②)
        const inactiveKnown = fileTeams.filter((t) => teams.some((x) => x.code === t && !x.active))
        let referencedInactive = new Set<string>()
        if (inactiveKnown.length > 0) {
          try {
            const refs = await referencedCommonTeamCodes({ projectId, workspaceId }, inactiveKnown)
            referencedInactive = new Set(inactiveKnown.filter((t) => refs.get(t) === t))
          } catch (e) {
            return fail(503, 'TEAMS_UNAVAILABLE', failWith('import/execute 비활성 공용 팀 참조 조회', e, tr(ERR_TEAMS)))
          }
        }
        copiedCodes = fileTeams.filter((t) => teams.some((x) => x.code === t && x.active) || referencedInactive.has(t))
        const recreated = fileTeams.filter((t) => known.has(t) && !copiedCodes.includes(t))
        const recreatedClash = firstNewCodeClash(recreated, teams.filter((x) => !recreated.includes(x.code)))
        if (recreatedClash) {
          return fail(400, 'INVALID_TEAM_CODE', teamCodeClashError(recreatedClash.code, recreatedClash.clash), { team: recreatedClash.code, clash: recreatedClash.clash })
        }
        // 첫 전용 팀이 생기면 상속하던 공용 팀이 그 프로젝트 화면에서 사라진다 — 먼저 같은 code·이름·색의 전용 팀으로 바꾸고
        // 그 프로젝트 안의 참조(담당·명단 팀·영역 팀·수락 전 초대)를 옮긴다(D54). converted·already 모두 성공이다
        const conv = await admin.rpc('convert_inherited_teams', { p_actor: g.actor.userId, p_project_id: projectId })
        if (conv.error) return rpcFail(tr, 'import/execute 팀 전환', conv.error, 'TEAM_CONVERT_FAILED', tr(ERR_TEAM_CONVERT))
        const status = (conv.data as { status?: unknown } | null)?.status
        if (status !== 'converted' && status !== 'already') {
          return fail(500, 'TEAM_CONVERT_FAILED', failWith('import/execute 팀 전환 결과', conv.data, tr(ERR_TEAM_CONVERT)))
        }
      }
      // R2 — 전환을 부른 요청은 대조를 전환 뒤 상태로 다시 한다: 파일의 팀 code 전부를 전용 팀으로 맞춘다(이미 있는 전용 팀은 existing).
      // 전환은 활성 공용 팀과 이 프로젝트가 참조 중인 비활성 팀만 복사하므로, 파일이 가리키는 "비활성·미참조 공용 팀"은 전용 팀으로 새로
      // 만들어야 import_wbs_cmd 가 그 담당을 공용 팀 id 로 넣지 않는다(전용·공용 혼재 = D4 분열 — DB 가 같은 code 의 공용 참조만 막는다)
      // 상속 프로젝트는 전환이 실제로 복사한 공용 팀 code 를 복사(copiedCodes)로 넘긴다 — 등록의 겹침 검사가 그 code 끼리(워크스페이스에 이미
      // 따로 있던 팀)로 전환 뒤 400 을 내지 않게(A1-5 R1, A2-2 리뷰 보안 P3). 복사되지 않고 새로 만드는 code(비활성·미참조)와 새 code 의
      // 겹침은 위에서 전환 앞에 봤다(X4)
      const ensured = inheritsCommon
        ? await ensureProjectTeams({ projectId, workspaceId }, fileTeams, reserved, { copiedCodes })
        : await ensureProjectTeams({ projectId, workspaceId }, unknownTeams, reserved)
      if (!ensured.ok) {
        if (ensured.code === 'INVALID_TEAM_CODE') return fail(400, 'INVALID_TEAM_CODE', tr(ERR_TEAM_CODE), { team: ensured.team })
        return fail(500, 'TEAM_REGISTER_FAILED', tr(ERR_TEAM_REGISTER))
      }
      registered.push(...ensured.created, ...ensured.existing)
    }
  }

  // #7 replace 백업 — 끝까지 읽는다(D18·Q5 — 이 백업이 replace 가 지울 원본의 마지막 사본이다). 재전송(영수증 있음)은 이미 교체된
  // 트리라 읽지 않는다. 잘림·읽는 사이의 변경(count 불일치)·조회 오류는 RPC 를 부르지 않고 멈춘다
  let backup: { rows: unknown[]; generatedAt: string } | undefined
  if (mode === 'replace' && !replayed) {
    try {
      // 키셋(id 다음부터, K2) — offset 은 쪽 사이의 삽입(+삭제)에서 한 행을 두 번, 다른 한 행을 0번 읽고 행 수가 같아 통과한다
      const rows = await fetchAllByKeyset<Record<string, unknown>>('wbs_items 백업', (r) => String(r.id), (after, limit) => {
        const q = sb.from('wbs_items').select('*', { count: 'exact' }).eq('project_id', projectId)
        return (after ? q.gt('id', String(after.id)) : q).order('id').limit(limit)
      })
      backup = { rows, generatedAt: new Date().toISOString() }
    } catch (e) {
      return fail(500, 'BACKUP_FAILED', failWith('import/execute replace 백업', e, tr(ERR_BACKUP_FAILED)))
    }
  }

  // #8 가져오기 — 항목·담당·휴일·영수증이 한 트랜잭션(D17). p_actor 는 가드 결과(D51), RPC 가 행위자 등급을 다시 판정한다
  const { data, error } = await admin.rpc('import_wbs_cmd', {
    p_actor: g.actor.userId, p_project_id: projectId, p_mode: mode, p_items: splitLeafOwners(items),
    p_holidays: parsed.holidays, p_command_id: commandId,
  })
  if (error) {
    // 토큰에 필드 키·사유가 붙어 자기 토큰 표(정확히 일치)로는 못 받는다. 원문은 로그로만 남긴다
    if (typeof error.message === 'string' && error.message.startsWith('CUSTOM_FIELD_')) {
      console.error(`[import/execute 가져오기] ${error.message} → 422`)
      return fail(422, 'CUSTOM_FIELD_INVALID', tr(ERR_CUSTOM_FIELD))
    }
    return rpcFail(tr, 'import/execute 가져오기', error, 'IMPORT_FAILED', tr(ERR_IMPORT), tr(ERR_VALUE_REJECTED))
  }
  const outcome = importOutcome(data)
  if (!outcome) return fail(500, 'IMPORT_FAILED', failWith('import/execute 가져오기 결과', data, tr(ERR_IMPORT)))
  // 가져온 트리를 다시 색인한다(같은 명령의 재전송은 이미 넣었다). 교체로 사라진 항목의 색인은 정합성 검사가 지운다
  if (outcome.kind !== 'duplicate') await enqueueProjectIndexChange(projectId, 'wbs')

  // #9 결과 종류 — duplicate 는 저장된 결과(건수·모드)다. 백업은 싣지 않는다(이번에 읽었어도 이미 교체된 트리다 — D50·K9)
  const duplicate = outcome.kind === 'duplicate'
  const customDeletedWarnings: string[] = []
  if (outcome.mode === 'replace' && backup && Array.isArray(backup.rows)) {
    const customCount = (backup.rows as Record<string, unknown>[]).filter(
      (r) => r.custom && typeof r.custom === 'object' && Object.keys(r.custom as object).length > 0,
    ).length
    if (customCount > 0) {
      customDeletedWarnings.push(fill(tr('err.customValuesDeleted'), { customCount }))
    }
  }
  if (duplicate) backup = undefined
  const warnings = outcome.mode === 'replace' ? (duplicate ? [tr(DUPLICATE_REPLACE_WARNING)] : [...REPLACE_WARNINGS.map(key => tr(key)), ...customDeletedWarnings]) : []
  // 교체는 작업을 모두 지우고 새로 만든다 — 에이전트 주문은 지워지지 않고 주인 없이 남으므로(항목 칸만 빈다) 작업 하나를 지울 때처럼 취소한다
  // (2026-12-23 점검 4.2-③). 가져오기는 이미 끝났으므로 실패해도 성공으로 답하되 경고로 알린다 — 말이 없으면 "취소할 것이 없었다" 로 읽힌다.
  // 재전송에서도 돈다 — 첫 실행이 커밋 뒤·정리 전에 끊겼을 수 있고 멱등이다.
  if (outcome.mode === 'replace') {
    const swept = await cancelOrdersOfDeletedItems(admin, projectId)
    if (!swept.ok) warnings.push(failWith('import/execute 지워진 작업의 에이전트 주문 취소', swept.error, tr('srv.api.importExecute.agentOrdersNotCancelled')))
    else if (swept.count > 0) warnings.push(fill(tr('srv.api.importExecute.agentOrdersCancelled'), { count: swept.count }))
  }

  // #10 양식 저장(W5, 설정의 별도 명령) — 중복이어도 요청이면 다시 돈다(같은 값이면 changed: 0). 실패해도 가져오기는 성공이고 사유를
  // 응답의 profileSave 경고로 싣는다(로그만 남기고 삼키지 않는다 — 3원칙 ①). 저장 전 교차 검증(양식의 팀 열 ⊆ 프로젝트 팀 —
  // SP4 §4.3)의 기준은 #3 의 설정 팀(활성) ∪ #6 의 등록 결과다 — 설정을 다시 읽으면 요청 범위 캐시가 방금 등록한 팀을 빼
  // 미등록 팀이 든 첫 가져오기의 양식 저장이 늘 실패한다(Q36).
  let profileSaved = false
  let profileSave: { ok: false; code: string; error: string } | undefined
  // 감지가 구조를 확정하지 못한 파일(머리 행·계층 열·이름 열을 못 찾음)의 감지 양식을 **고치지 않고** 저장하려는 요청은 저장하지 않는다
  // (BUG-04 — 잘못 잡힌 양식이 프로젝트 기본 양식이 되면 그 뒤의 모든 파일이 불일치 경고를 낸다). 사용자가 2단계에서 열을 고친 양식은
  // 감지 양식과 달라지므로 저장한다 — 감지가 못 읽는 양식이야말로 저장해 둘 값이다
  const uncertainUnedited = (() => {
    if (!saveProfile) return false
    const detected = detectLikeInspect(cfg)
    return !detected.ok || (detected.uncertain && compareProfiles(detected.profile, profile) === null)
  })()
  if (saveProfile && uncertainUnedited) {
    profileSave = { ok: false, code: 'PROFILE_UNCERTAIN', error: tr(ERR_PROFILE_UNCERTAIN) }
  } else if (saveProfile) {
    const teamCodes = [...new Set([...cfg.teams.filter((t) => t.active).map((t) => t.code), ...registered])]
    const checked = validateProjectConfig({ 'wbs.excel_profile': profile }, { treeMaxDepth: null, teamCodes, allowed: [], prevEnabled: null })
    if (!checked.ok) {
      console.error('[import/execute] 양식 저장 교차 검증 실패:', checked.fieldErrors)
      profileSave = { ok: false, code: 'CONFIG_INVALID', error: configText(tr, CONFIG_MESSAGES.CONFIG_INVALID) }
    } else {
      // 표에 없는 DB 오류는 throw 한다 — 가져오기는 이미 끝났으므로 500 으로 바꾸지 않고 같은 경고로 싣는다(원문은 failWith 가 로그로)
      const w = await writeProjectSettingsInternal(admin, projectId, { set: { 'wbs.excel_profile': profile } }, g.actor.userId)
        .catch((e: unknown) => ({ ok: false as const, code: 'CONFIG_UNAVAILABLE' as const, error: failWith('import/execute 양식 저장', e, configText(tr, ERR_CONFIG_UNAVAILABLE)) }))
      if (w.ok) profileSaved = true
      else {
        console.error('[import/execute] 프로파일 저장 실패:', w.code, w.error)
        profileSave = { ok: false, code: w.code, error: configText(tr, Object.hasOwn(CONFIG_MESSAGES, w.code) ? CONFIG_MESSAGES[w.code as ConfigCode] : ERR_CONFIG_UNAVAILABLE) }
      }
    }
  }

  // #11 진척 스냅샷(같은 날 upsert)·색인 — 결과 종류와 무관하게 늘 돈다(Q40: 둘 다 멱등이고, 첫 응답이 커밋 뒤·색인 전에 끊긴
  // 재전송에서도 색인이 빠지지 않는다). 색인은 베스트에포트(임베딩 키 없으면 자동 skip).
  await recordProgressSnapshot(projectId)
  let reindexed = 0
  try {
    reindexed = (await ingestProject(projectId)).count
  } catch (e) {
    console.error('[assistant] 임포트 후 색인 실패(무시):', e)
  }

  return NextResponse.json({
    ok: true,
    kind: outcome.kind,
    commandId,
    count: outcome.count,
    mode: outcome.mode,
    reindexed,
    ...(backup ? { backup } : {}),
    profileSaved,
    ...(profileSave ? { profileSave } : {}),
    ...(skippedHolidays.length > 0 ? { skippedHolidays } : {}),
    ...(parsed.skippedRows > 0 ? { skippedRows: parsed.skippedRows } : {}),
    ...(warnings.length > 0 ? { warnings } : {}),
  })
}
