#!/usr/bin/env node
// scripts/seed-layout-stress.mjs — 반응형 점검용 "긴 이름·많은 줄" 시험 데이터 프로젝트 하나를 만든다. 로컬 전용.
//
// 왜: 비어 있는 로컬 DB 에서는 화면이 늘 짧은 글 몇 줄이라, 좁은 화면에서 깨지는 곳(긴 프로젝트 이름이 머리를 밀어내는 곳, 긴 작업명·
//     끊을 곳 없는 파일 이름·주소가 칸을 넘는 곳, 열이 많은 표, 한 날에 몰린 회의)이 드러나지 않는다. scripts/responsive-audit.mjs 가
//     이 프로젝트를 재야 의미가 있다.
// 쓰기 길: perf-baseline.mjs 의 seed 와 같다 — 프로젝트는 생성 RPC(create_project_with_settings), 나머지 행은 로컬 service_role 이
//     결정적 id 로 upsert 한다. 그래서 다시 돌려도 같은 행을 덮을 뿐이다(멱등). 설정 표와 흐름 열(stage 등)은 건드리지 않는다.
// 사용: npm run db:start 뒤, 로컬 계정이 있을 때
//   AUDIT_EMAIL=<로컬 계정 — 만든 사람·프로젝트 관리자로 기록> node scripts/seed-layout-stress.mjs [--workspace default]
// 끝에 만든 것의 id 와 개수를 JSON 한 줄로 낸다. shareToken·inviteToken 은 점검 도구의 AUDIT_SHARE_TOKEN·AUDIT_INVITE_TOKEN 으로 넘긴다.
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createClient } from '@supabase/supabase-js'
import { localAdminEnv } from './lib/targets.mjs'
import { PROJECT_TOGGLE_IDS, SCRIPT_SCHEMA_VERSION } from './lib/settings-consts.mjs'

const fail = (m) => { console.error(`✗ ${m}`); process.exit(1) }

export const PROJECT_NAME = '차세대 통합 생산관리시스템(MES) 재구축 및 전사 데이터 표준화 2단계 고도화 프로젝트'
export const LEVEL_LABELS = ['단계', '세부단계', '작업', '활동', '세부활동']

/** 결정적 uuid(v4 모양) — 같은 씨앗은 늘 같은 id 다 */
export function did(seed) {
  const h = createHash('sha256').update(`layout-stress:${seed}`).digest('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${(8 + (parseInt(h[16], 16) % 4)).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`
}

/** 'YYYY-MM-DD' + n 일 */
export function plusDays(iso, n) {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

// ─────────────── 글감 — 일부러 길고, 끊을 곳 없는 글자열을 섞는다 ───────────────
export const TEAMS = [
  ['PLN', '생산계획·공정관리 통합 구축팀', '#2456e6'], ['QMS', '품질관리시스템(QMS) 고도화팀', '#0f766e'], ['MDM', '기준정보·마스터데이터 표준화 TF', '#7c3aed'],
  ['EAI', '인터페이스·연계(EAI/ESB) 개발팀', '#a65b00'], ['INF', '인프라·클라우드 전환 운영팀', '#0276a8'], ['UX', '사용자경험(UX) 설계팀', '#be185d'],
  ['QA', '통합테스트·품질보증팀', '#15803d'], ['PMO', 'PMO', '#475467'], ['DEV1', '개발1팀', '#4f46e5'],
]
export const PEOPLE = [
  ['김민수', '수석', 'PL'], ['이지은', '책임', '설계'], ['박서준', '선임', '개발'], ['최영희', '책임', '품질'], ['정우성', '선임', '개발'],
  ['Alexander Konstantinopoulos', 'Senior Consultant', '외부 자문'], ['남궁민수', '수석', 'PMO'], ['황보세진', '선임', '인프라'],
  ['제갈공명', '책임', '아키텍트'], ['김 미네르바 (외부 협력사 · (주)대한정보통신 파견)', '선임', '외부 인력'], ['오세훈', '사원', '개발'],
  ['한가인', '선임', '디자인'], ['윤도현', '책임', '연계'], ['서지혜', '선임', '테스트'], ['장동건', '수석', '운영'], ['고아라', '사원', '개발'],
  ['송중기', '책임', '데이터'], ['임윤아', '선임', '품질'], ['배수지', '사원', '설계'], ['Jean-Baptiste Emmanuel Zorg', 'Architect', '외부 자문'],
  ['강하늘', '선임', '개발'], ['전지현', '책임', 'UX'], ['조인성', '수석', '인프라'], ['문채원', '선임', '연계'], ['이민호', '사원', '테스트'],
  ['차은우', '선임', '개발'], ['신세경', '책임', 'PMO'], ['유재석', '수석', '고객 대응'],
]
const LONG_FILE = '2026년도_차세대MES_통합테스트_결과보고서_최종_수정본_v12_검토의견반영_고객사회신포함.xlsx'
const LONG_URL = 'https://wiki.example-manufacturing.co.kr/display/MES/Phase2/Interface/ERP-SAP-S4HANA-to-MES-Production-Order-Download-Specification-v3.2.1?tab=attachments&version=27'
const LONG_CODE = 'MES-IF-SAP-PP-ORDER-DOWNLOAD-DAILY-BATCH-0001-RETRY-POLICY-EXPONENTIAL-BACKOFF'
const PHASES = ['착수 및 현황 분석', '요구사항 정의 및 To-Be 프로세스 설계', '시스템 설계·개발', '통합테스트 및 데이터 이관', '안정화·운영 전환']
const L2 = ['생산계획(APS) 연계 및 작업지시 자동화', '품질검사(IQC·PQC·OQC) 프로세스 전산화', '설비 가동정보 실시간 수집(OPC-UA·MQTT)']
const L3 = ['현행 업무 인터뷰 및 Pain Point 도출', '화면·보고서 목록 확정과 권한 매트릭스 정의', '인터페이스 명세서 작성 및 고객사 검토 회신 반영']
const L4 = ['상세 설계서 작성', '개발 및 단위테스트', '코드 리뷰·보안 점검(시큐어 코딩 체크리스트 47개 항목 전수 확인)']
const L5 = ['초안 작성', '검토 의견 반영 및 최종본 승인 요청']

/** 작업 계획 — 5단 나무. 단계 5 × 세부단계 3 × 작업 3 × 활동 3, 그 가운데 첫 활동마다 세부활동 2 */
export function wbsPlan(projectId, memberIds) {
  const rows = []
  const start = '2026-09-01'
  let leafNo = 0
  const add = (code, parentCode, sort, name, s, e, leaf) => {
    const row = {
      id: did(`wbs:${projectId}:${code}`), project_id: projectId, parent_id: parentCode ? did(`wbs:${projectId}:${parentCode}`) : null,
      code, sort_order: sort, name, planned_start: s, planned_end: e, weight: 1, milestone: false,
    }
    if (leaf) {
      leafNo++
      row.actual_pct = [100, 100, 80, 60, 30, 0, 0, 45, 100, 10][leafNo % 10]
      row.assignee_member_id = memberIds[leafNo % memberIds.length]
      row.deliverable = leafNo % 7 === 0 ? LONG_FILE : leafNo % 3 === 0 ? `${name} 산출물 — 설계서·테스트 결과서` : null
      row.biz = ['공통', '생산', '품질', '설비', '물류'][leafNo % 5]
      if (leafNo % 23 === 0) row.milestone = true
    }
    rows.push(row)
  }
  PHASES.forEach((p, i1) => {
    const c1 = `${i1 + 1}`
    const s1 = plusDays(start, i1 * 48), e1 = plusDays(s1, 47)
    add(c1, null, i1 + 1, `${p}${i1 === 2 ? ' — 생산·품질·설비 3개 영역 동시 진행(고객사 공장 3곳 순차 적용)' : ''}`, s1, e1, false)
    L2.forEach((n2, i2) => {
      const c2 = `${c1}.${i2 + 1}`
      const s2 = plusDays(s1, i2 * 16), e2 = plusDays(s2, 15)
      add(c2, c1, i2 + 1, n2, s2, e2, false)
      L3.forEach((n3, i3) => {
        const c3 = `${c2}.${i3 + 1}`
        const s3 = plusDays(s2, i3 * 5), e3 = plusDays(s3, 4)
        add(c3, c2, i3 + 1, n3, s3, e3, false)
        L4.forEach((n4, i4) => {
          const c4 = `${c3}.${i4 + 1}`
          const s4 = plusDays(s3, i4), e4 = plusDays(s4, 2)
          const hasKids = i4 === 0
          add(c4, c3, i4 + 1, i4 === 2 && i3 === 1 ? `${n4} — ${LONG_CODE}` : n4, s4, e4, !hasKids)
          if (hasKids) L5.forEach((n5, i5) => add(`${c4}.${i5 + 1}`, c4, i5 + 1, n5, plusDays(s4, i5), plusDays(s4, i5 + 1), true))
        })
      })
    })
  })
  return rows
}

const ISSUE_TITLES = [
  '작업지시 다운로드 배치가 새벽 3시 SAP 점검 시간과 겹쳐 하루 두 번씩 실패하고 재처리 큐에 3천 건 이상 쌓이는 문제',
  'PQC 검사 결과 입력 화면에서 바코드 스캐너 입력 시 한글 IME 가 켜져 있으면 로트번호가 깨져 저장되는 현상',
  `인터페이스 ${LONG_CODE} 재시도 정책 미정`,
  '설비 가동률 대시보드 수치가 MES 집계와 2.3% 차이',
  '권한 매트릭스 검토 지연',
  `고객사 회신 문서(${LONG_FILE}) 반영 여부 확인 필요`,
  '테스트 서버 디스크 사용률 92% — 로그 보존 정책 결정 필요',
  '협력사 파견 인력 VPN 계정 발급이 2주째 보류되어 원격 개발 환경 접속 불가',
]
const ANNOUNCEMENT_TITLES = [
  '[필독] 12월 4주차 통합테스트 일정 변경 안내 — 3공장 라인 정지 일정과 겹쳐 2차 테스트를 1월 첫째 주로 연기합니다',
  '연말 휴가 기간(12/24~1/2) 운영 대응 당번표',
  `인터페이스 명세 최신본 위치: ${LONG_URL}`,
  '보안 점검 결과 회신',
  '프로젝트 룸 이전(본관 7층 → 신관 3층 대회의실 옆 프로젝트 전용 공간) 및 출입 카드 재발급 신청 안내',
]
const MEETING_TITLES = [
  '주간 진척 점검 회의 (PMO 주관 · 전 팀장 참석 · 고객사 생산기술팀 동석)',
  'SAP 연계 배치 장애 원인 분석 및 재발 방지 대책 수립 긴급 회의',
  '품질검사 화면 UX 검토',
  '데이터 이관 리허설 결과 공유와 2차 리허설 범위 확정',
  '설비 데이터 수집 PoC 결과 보고',
  '권한 매트릭스 최종 확정 회의',
  '일일 스탠드업',
]

/** 회의록 본문 — 열 많은 표, 긴 줄의 코드, 긴 주소, 중첩 목록, 인용, 머메이드 */
export function minuteBody(n) {
  const cols = ['No', '구분', '요청 부서', '요청 내용', '현행(As-Is)', '개선(To-Be)', '담당', '기한', '상태', '비고']
  const row = (i) => `| ${i} | ${['생산', '품질', '설비'][i % 3]} | 생산기술팀 | 작업지시 자동 생성 조건(품목군·라인·교대) 정의 | 엑셀 수기 관리 후 SAP 업로드 | APS 확정 계획 기준 자동 생성 | ${PEOPLE[i % PEOPLE.length][0]} | 2026-12-${String(10 + i).padStart(2, '0')} | ${['진행', '완료', '보류'][i % 3]} | ${i === 2 ? LONG_FILE : '-'} |`
  return [
    `# ${n}차 회의 결과`,
    '',
    '## 1. 결정 사항',
    '',
    `- 작업지시 다운로드 배치 시각을 03:00 → 04:30 으로 옮긴다. 근거 문서: ${LONG_URL}`,
    '- 재시도 정책은 지수 백오프(최대 5회)로 하고, 실패 건은 다음 영업일 09:00 에 담당자에게 알린다.',
    '  - 알림 대상: PL, 연계 담당, 고객사 생산기술팀 담당자',
    '    - 고객사 담당자 메일: production.engineering.team.leader@example-manufacturing.co.kr',
    '',
    '## 2. 요구사항 목록',
    '',
    `| ${cols.join(' | ')} |`,
    `| ${cols.map(() => '---').join(' | ')} |`,
    ...[1, 2, 3, 4, 5, 6].map(row),
    '',
    '## 3. 배치 설정(검토용)',
    '',
    '```yaml',
    `job: ${LONG_CODE}`,
    'schedule: "30 4 * * 1-6"   # 월~토 04:30 — 일요일은 설비 정기 점검으로 건너뛴다. SAP 점검 시간(03:00~04:00)과 겹치지 않게 옮겼다.',
    'retry: { max: 5, backoff: exponential, initialDelaySeconds: 30, maxDelaySeconds: 1800, notifyOnFinalFailure: [pl, interface-owner, customer-pe-team] }',
    '```',
    '',
    '> 고객사 의견: 배치 시각 변경은 동의하나, 3공장은 04:00 교대라 04:30 직후 작업지시가 늦게 내려가면 첫 작업이 지연될 수 있으니 3공장만 04:10 으로 해 달라는 요청이 있었다.',
    '',
    '```mermaid',
    'flowchart LR',
    '  SAP[SAP S/4HANA 생산오더] --> EAI[EAI 배치] --> MES[MES 작업지시] --> LINE[라인 단말]',
    '```',
    '',
    '## 4. 다음 할 일',
    '',
    '1. 배치 시각 변경 적용(연계팀, 12/18)',
    '2. 3공장 예외 시각 검토(생산기술팀, 12/19)',
    '3. 재시도 알림 메일 문구 확정(PMO, 12/20)',
  ].join('\n')
}

// ───────────────────────── 실행 ─────────────────────────
async function main() {
  const args = process.argv.slice(2)
  const wsSlug = (args[args.indexOf('--workspace') + 1] && args.includes('--workspace') ? args[args.indexOf('--workspace') + 1] : 'default').trim()
  const email = (process.env.AUDIT_EMAIL || process.env.BOOTSTRAP_EMAIL || '').trim().toLowerCase()
  if (!email) fail('AUDIT_EMAIL(또는 BOOTSTRAP_EMAIL) 이 필요하다 — 만든 사람·프로젝트 관리자로 기록할 로컬 계정')
  let target
  try { target = localAdminEnv(readFileSync('.env.local', 'utf8')) } catch (e) { fail(`${e.message} — 이 시드는 로컬 전용이다`) }
  const db = createClient(target.url, target.serviceRoleKey, { auth: { persistSession: false } })
  const must = (label, { data, error }) => { if (error) fail(`${label}: ${error.message}`); return data }

  const ws = must('워크스페이스 조회', await db.from('workspaces').select('id').eq('slug', wsSlug).maybeSingle())
  if (!ws) fail(`워크스페이스 '${wsSlug}' 가 없다 — npm run dev:bootstrap 을 먼저 돌린다`)
  const actor = must('계정 조회', await db.from('profiles').select('user_id, display_name').eq('email', email).maybeSingle())
  if (!actor) fail(`계정 ${email} 이 없다`)
  const actorPerson = must('계정의 사람 행 조회', await db.from('people').select('id').eq('workspace_id', ws.id).eq('user_id', actor.user_id).maybeSingle())
  if (!actorPerson) fail(`계정 ${email} 이 워크스페이스 '${wsSlug}' 에 없다`)

  // 프로젝트 — 이름으로 찾고 없으면 생성 RPC
  let project = must('프로젝트 조회', await db.from('projects').select('id').eq('workspace_id', ws.id).eq('name', PROJECT_NAME).maybeSingle())
  if (!project) {
    const created = must('프로젝트 생성', await db.rpc('create_project_with_settings', {
      p_workspace_id: ws.id, p_name: PROJECT_NAME, p_start_date: '2026-09-01', p_end_date: '2027-04-30',
      p_description: '생산·품질·설비 영역의 MES 를 재구축하고 전사 기준정보를 표준화한다. 고객사 공장 3곳(구미·평택·광주)에 순차 적용하며, SAP S/4HANA 와 EAI 로 연계한다.',
      p_values: { 'core.level_labels': LEVEL_LABELS, 'modules.enabled': [...PROJECT_TOGGLE_IDS] },
      p_copy_from: null, p_actor: actor.user_id, p_command_id: randomUUID(), p_schema_version: SCRIPT_SCHEMA_VERSION,
    }))
    project = { id: created.project_id }
  }
  const pid = project.id
  const upsert = async (table, rows, onConflict = 'id') => {
    for (let i = 0; i < rows.length; i += 200) must(`${table} 쓰기`, await db.from(table).upsert(rows.slice(i, i + 200), { onConflict }))
    return rows.length
  }
  const counts = {}

  // 팀 · 사람 · 명단
  const teams = TEAMS.map(([code, name, color], i) => ({ id: did(`team:${pid}:${code}`), workspace_id: ws.id, project_id: pid, code, name, color, sort_order: i + 1, active: true, progress_visible: true }))
  counts.teams = await upsert('teams', teams)
  const people = PEOPLE.map(([name], i) => ({ id: did(`person:${ws.id}:${i}`), workspace_id: ws.id, display_name: name, email: `stress.member${String(i + 1).padStart(2, '0')}.${i % 4 === 0 ? 'external.contractor.from.partner.company' : 'mes'}@layout-stress.local.test`, active: true }))   // kind 는 생성 열(계정 유무에서 나온다)
  counts.people = await upsert('people', people)
  const members = people.map((p, i) => ({ id: did(`member:${pid}:${i}`), project_id: pid, person_id: p.id, title: PEOPLE[i][1], role_label: PEOPLE[i][2], access_role: null, active: i !== 27, sort_order: i + 2 }))
  members.unshift({ id: did(`member:${pid}:actor`), project_id: pid, person_id: actorPerson.id, title: '책임', role_label: 'PM', access_role: 'admin', active: true, sort_order: 1 })
  counts.members = await upsert('project_members', members)
  const memberTeams = members.flatMap((m, i) => {
    const primary = teams[i % teams.length].id
    const extra = i % 5 === 0 ? [{ member_id: m.id, team_id: teams[(i + 3) % teams.length].id, is_primary: false }] : []
    return [{ member_id: m.id, team_id: primary, is_primary: true }, ...extra]
  })
  counts.memberTeams = await upsert('project_member_teams', memberTeams, 'member_id,team_id')
  const memberIds = members.filter((m) => m.active).map((m) => m.id)

  // 작업 계획 — 부모가 먼저 들어가야 한다(부모 참조). 깊이 순으로 나눠 쓴다
  const wbs = wbsPlan(pid, memberIds)
  const depth = (code) => code.split('.').length
  counts.wbs = 0
  for (let d = 1; d <= LEVEL_LABELS.length; d++) counts.wbs += await upsert('wbs_items', wbs.filter((r) => depth(r.code) === d))

  // 이슈 — 새 이슈는 트리거가 열림으로 시작한다. 상태는 뒤에 따로 바꾼다(perf-baseline 과 같은 두 단계)
  const issues = Array.from({ length: 45 }, (_, i) => ({
    id: did(`issue:${pid}:${i}`), project_id: pid,
    title: i < ISSUE_TITLES.length ? ISSUE_TITLES[i] : `${ISSUE_TITLES[i % ISSUE_TITLES.length].slice(0, 20 + (i % 30))} (${i + 1})`,
    body: i % 3 === 0 ? `${minuteBody(i).slice(0, 900)}` : '재현 절차와 영향 범위를 정리해 다음 회의에서 공유한다.',
    severity: ['high', 'medium', 'low'][i % 3],
    due_date: plusDays('2026-12-17', (i % 9) * 4 - 12), start_date: plusDays('2026-12-17', (i % 9) * 4 - 20),
    assignee_member_id: i % 6 === 5 ? null : memberIds[i % memberIds.length],
    owner_department: i % 4 === 0 ? '고객사 생산기술팀(구미·평택·광주 3개 공장 공통)' : '연계팀',
    sub_process: i % 2 ? '작업지시' : '품질검사',
  }))
  counts.issues = await upsert('issues', issues)
  for (const code of ['in_progress', 'resolved', 'on_hold']) {
    const ids = issues.filter((_, i) => ['open', 'in_progress', 'resolved', 'on_hold'][i % 4] === code).map((r) => r.id)
    must(`이슈 상태(${code})`, await db.from('issues').update({ status_code: code }).in('id', ids).neq('status_code', code))
  }

  // 공지
  const announcements = Array.from({ length: 12 }, (_, i) => ({
    id: did(`ann:${pid}:${i}`), project_id: pid, title: ANNOUNCEMENT_TITLES[i % ANNOUNCEMENT_TITLES.length] + (i >= ANNOUNCEMENT_TITLES.length ? ` (${i + 1})` : ''),
    body: `${ANNOUNCEMENT_TITLES[i % ANNOUNCEMENT_TITLES.length]}\n\n자세한 내용은 첨부 문서(${LONG_FILE})를 확인하고, 문의는 PMO(pmo.office.next-generation-mes@example-manufacturing.co.kr)로 한다.`,
    category: ['important', 'general', 'event'][i % 3], is_pinned: i < 2, created_by: actor.user_id,
  }))
  counts.announcements = await upsert('announcements', announcements)

  // 회의 — 12월에 고르게, 12/17 에는 다섯 개를 몰아 둔다
  const days = ['2026-12-01', '2026-12-03', '2026-12-08', '2026-12-10', '2026-12-15', '2026-12-17', '2026-12-17', '2026-12-17', '2026-12-17', '2026-12-17', '2026-12-22', '2026-12-24', '2026-12-29', '2027-01-05', '2026-11-26', '2026-12-18']
  const meetings = days.map((d, i) => ({
    id: did(`meeting:${pid}:${i}`), project_id: pid, title: MEETING_TITLES[i % MEETING_TITLES.length], meeting_date: d,
    start_time: `${String(9 + (i % 8)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`, end_time: `${String(10 + (i % 8)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`,
    location: i % 3 === 0 ? '신관 3층 대회의실(화상: https://meet.example.com/mes-weekly-sync-room-0001)' : '프로젝트 룸', category: ['routine', 'general'][i % 2],
    body: '안건: 진척 점검, 이슈 검토, 다음 주 일정', recurrence: 'none', created_by: actor.user_id, created_by_name: actor.display_name,
  }))
  counts.meetings = await upsert('meetings', meetings)
  const attendees = meetings.flatMap((m, i) => memberIds.slice(i % 5, (i % 5) + 6).map((mid) => ({ meeting_id: m.id, member_id: mid, project_id: pid })))
  counts.attendees = await upsert('meeting_attendees', attendees, 'meeting_id,member_id')

  // 회의록 — 프로젝트에 묶인 것
  const minutes = Array.from({ length: 7 }, (_, i) => {
    const body = minuteBody(i + 1)
    return {
      id: did(`minute:${pid}:${i}`), workspace_id: ws.id, project_id: pid, team_code: '', minute_date: plusDays('2026-12-17', -i * 3),
      title: i === 0 ? 'SAP S/4HANA 생산오더 다운로드 배치 장애 원인 분석 및 재발 방지 대책 수립 회의(고객사 생산기술팀·연계팀·PMO 합동)' : `${MEETING_TITLES[i % MEETING_TITLES.length]} — ${i + 1}차`,
      body_md: body, created_by: actor.user_id, created_by_name: actor.display_name,   // body_preview 는 생성 열
      // 첫 회의록만 공유를 켠다 — 점검 도구의 share-minute 대상(/share/minutes/{shareToken}). 결정적 토큰이라 로컬 전용이다.
      // 한 번에 upsert 하는 행은 열이 같아야 한다(빠진 열은 null 로 간다 — share_enabled 는 not null)
      share_token: i === 0 ? did(`share:${pid}`) : null, share_enabled: i === 0,
    }
  })
  counts.minutes = await upsert('minutes', minutes)

  // 초대 — 점검 도구의 invite 대상(/invite/{inviteToken}). 행에는 토큰의 sha256 만 둔다(앱과 같다). 다시 돌리면 만료를 30일 뒤로 밀고
  // 수락·회수 표시를 지워 늘 "유효한 초대" 화면이 나오게 한다. 긴 직함·여러 팀은 카드의 줄바꿈을 보려는 것이다
  const inviteToken = did(`invite-token:${pid}`)
  counts.invites = await upsert('project_invites', [{
    id: did(`invite:${pid}`), project_id: pid, workspace_id: ws.id, email: 'layout-stress-invitee@example.com', created_by: actor.user_id,
    expires_at: new Date(Date.now() + 30 * 86400_000).toISOString(), revoked_at: null, redeemed_by: null, redeemed_at: null,
    access_role: 'member', role_label: '외부 협력사 파견 인력 — 인터페이스(EAI/ESB) 연계 개발 및 통합테스트 지원', team_ids: teams.slice(0, 3).map((t) => t.id),
    token_hash: createHash('sha256').update(inviteToken, 'utf8').digest('hex'),
  }])

  // 주간보고 — 영역 7개, 최근 세 주(프로젝트 주 시작이 일요일 — 제품 기본값)
  const areaNames = ['생산계획(APS) 연계', '품질검사(IQC·PQC·OQC) 전산화 및 검사 기준정보 이관', '설비 가동정보 실시간 수집', '기준정보 표준화', '인프라·클라우드 전환', '통합테스트·데이터 이관 리허설', 'PMO·고객 대응']
  const areas = areaNames.map((name, i) => ({ id: did(`area:${pid}:${i}`), project_id: pid, kind: 'weekly_section', code: `W${i + 1}`, name, sort_order: i + 1, active: true }))
  counts.weeklyAreas = await upsert('project_areas', areas)
  const weeks = ['2026-12-13', '2026-12-06', '2026-11-29']
  const reports = weeks.map((w) => ({ id: did(`weekly:${pid}:${w}`), project_id: pid, week_start: w }))
  counts.weeklyReports = await upsert('weekly_reports', reports)
  const weeklyRows = reports.flatMap((r, wi) => areas.map((a, ai) => ({
    id: did(`weekly-row:${pid}:${r.week_start}:${a.code}`), report_id: r.id, project_id: pid, area_id: a.id, area_kind: 'weekly_section',
    this_content: `- 작업지시 자동 생성 조건 정의 완료(${ai + 1}건)\n- ${ai % 2 ? LONG_FILE : '고객사 검토 회신 반영'}\n- 단위테스트 진행률 ${60 + ai * 5 - wi * 10}%`,
    this_issue: ai % 3 === 0 ? `인터페이스 ${LONG_CODE} 재시도 정책 미정 — 고객사 회신 대기` : '',
    next_content: '- 통합테스트 2차 범위 확정\n- 데이터 이관 리허설 준비(대상 테이블 214개)',
    next_issue: ai % 4 === 1 ? '3공장 라인 정지 일정과 겹침 — 일정 조정 필요' : '',
  })))
  counts.weeklyRows = await upsert('weekly_report_rows', weeklyRows)

  // 근태 — 2026-12-01~17 의 평일, 활성 명단 12명. 날짜는 적어 둔다 — 요일 계산은 calendar.ts 한 곳에서만 한다(주 계산 단일 출처 D9, tests/domain/week-single-source)
  const workdays = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17']
  const attendance = memberIds.slice(0, 12).flatMap((mid, mi) => workdays.map((d, di) => ({
    id: did(`att:${pid}:${mi}:${d}`), project_id: pid, member_id: mid, date: d,
    type: (mi + di) % 11 === 0 ? 'annual' : (mi + di) % 13 === 0 ? 'trip' : (mi + di) % 17 === 0 ? 'half' : 'work',
    note: (mi + di) % 11 === 0 ? '개인 사유(가족 행사) — 긴급 연락은 PL 에게' : null,
  })))
  counts.attendance = await upsert('attendance_records', attendance, 'member_id,date')

  // 위키 — 표와 코드가 든 문서 셋
  const topics = [['MES 인터페이스 목록과 재시도 정책', 'interface'], ['작업지시 자동 생성 규칙', 'process'], ['용어 사전 — 생산·품질·설비', 'glossary']].map(([title, type], i) => ({
    id: did(`wiki:${pid}:${i}`), project_id: pid, title, normalized_title: title.toLowerCase().replace(/\s+/g, ' ').trim(), type,
    document_kind: ['reference', 'how_to', 'glossary'][i], origin: 'manual', body_md: minuteBody(10 + i), body_updated_by: actor.user_id, sort: i + 1,
  }))
  counts.wiki = await upsert('wiki_topics', topics)

  const minuteId = minutes[0].id
  console.log(JSON.stringify({ workspace: wsSlug, projectId: pid, projectName: PROJECT_NAME, minuteId, wikiTopicId: topics[0].id, shareToken: minutes[0].share_token, inviteToken, counts }))
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  main().catch((e) => fail(e.message || String(e)))
}
