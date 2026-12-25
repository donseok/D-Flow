// 열거 게이트 매니페스트(스펙 §4.3, 정본 §6.5.3, 판정 P14·P17·P19) — 'use server' 액션과 src/app/api 라우트의 함수 핸들러 전부.
// 새 액션·핸들러를 만들면 여기 항목이 있어야 CI 가 통과한다(D38 — 뒤 SP 가 만드는 액션도).
// guard 는 기록용 분류다 — 판정은 코드가 하고, deny 테스트는 모듈 항목과 guard 가 네 가드 등급(superuser·workspaceAdmin·projectAdmin·projectMember)인
// null 항목에서 모든 가드를 한꺼번에 거부시켜 본다(스펙 §4.3 deny 첫 줄 — 전 항목).
// module: 단일·목록(전부 유효해야 통과 — D18)·null(core·공용 — requireModule 을 부르면 실패).
// deny: 모듈 거부 때의 반환값(결과 유니온이 아닌 액션·셸 항목 — P17). 없으면 { ok:false, error: ERR_MODULE_DISABLED } 를 포함해야 한다.
// sample: 액션 호출 인자 — 관문은 가드 바로 뒤·입력 검증 앞이라(P17) 가드 앞 검증만 통과하면 된다(uuid·빈 객체). null 항목도 가드 앞 검증이
// 표본을 거부하면(가드에 닿지 않으면) sample 을 둔다(실측 18개 — 워크스페이스 id·항목 uuid·값 범위를 가드 앞에서 본다: accounts 셋·createProject·teams 둘·
// settings 둘·updateActual·wbsAssign 다섯·wbsSpec 셋). session null 항목도 세션 없음 실행(deny.test)이 로그인 판정까지 가게 넷에
// 둔다(revokeAgentToken 의 uuid, settings 조회 둘의 범위 객체). 행 헬퍼 안의 관문(checkOwner 등)은 입력 검증 뒤라 그 검증을 통과하는 표본이 필요하다.
// adminBeforeGuard 는 null 항목에도 둔다 — 등급 거부 모드(세션은 있고 등급 가드만 거부)에서 인증 뒤·등급 가드 앞에 행을 service_role 로 읽는 것(updateTeam).
// delegatedTo: 라우트의 실행 확인을 맡은 전용 테스트(P15). delegatedStatic: 위임 파일이 메서드를 import 하지 않고 경로 문자열로 정적 확인하는
// 라우트의 사유(닫힌 목록 — 지금은 v1 에이전트 11). adminBeforeGuard: 가드 앞에서 대상 행을 service_role 로 읽는 액션의 사유.
// target: 모듈 판정의 대상(deny 하네스가 그 범위에서만 모듈을 끈다 — 틀린 범위의 관문은 통과해 FAIL). 기본은 sample 에서 파생한다 — 프로젝트 id(P)가
// 있으면 project, 행 id(U)만 있으면 row(행의 프로젝트·워크스페이스), 둘 다 없으면 session(세션 유일 워크스페이스). 행 id 를 받지만 판정은 세션인
// 항목만 적는다. workspace 는 워크스페이스 인자(W)를 받는 액션 — 프로젝트 층 모듈도 W 에서 끈다(계획 V10 — 회의록 목록·폴더·일괄 지정, D26).
// ownerBranch: '관리자 또는 작성자·주최자' 헬퍼를 지나는 모듈 액션의 작성자 판정 — deny 하네스가 관리자 거부(멤버 행위자, ROW.created_by 가 그
// userId) 상태로 모듈을 꺼서 작성자 분기도 관문을 지나는지 본다(B5 F1-14·F1-15). note 의 '관리자 또는 작성자|주최자' 와 짝이다.
import type { ModuleId } from '@/lib/modules/defaults'
import { ERR_MODULE_DISABLED } from '@/lib/authz/errors'

export type Guard = 'superuser' | 'workspaceAdmin' | 'projectAdmin' | 'projectMember' | 'agentPrincipal' | 'cronSecret' | 'public' | 'session' | 'minutesSecret'
export interface GateEntry {
  guard: Guard
  module: ModuleId | readonly ModuleId[] | null
  note?: string
  deny?: unknown
  sample?: readonly unknown[]
  delegatedTo?: string
  delegatedStatic?: string
  adminBeforeGuard?: string
  target?: 'project' | 'row' | 'session' | 'workspace'
  ownerBranch?: string
}
export const NOTE_REQUIRED: ReadonlySet<Guard> = new Set<Guard>(['session', 'public', 'cronSecret', 'minutesSecret'])

// 표본 id — tests/gates/_harness.ts 의 U·P 와 같은 값(가드 mock 이 P 를 자기 프로젝트로 본다)
const U = '00000000-0000-0000-7e57-000000001431'
const P = '00000000-0000-0000-7e57-000000001432'
const W = 'ws-1'   // tests/gates/_harness.ts 의 W(fixtures/actor WS)와 같은 값
const A = (f: string) => `src/app/actions/${f}.ts`
const R = (p: string) => `src/app/api/${p}/route.ts`
const nul = (guard: Guard, note?: string): GateEntry => ({ guard, module: null, ...(note ? { note } : {}) })
const CHANGES_WRITE = '프로젝트 멤버 이상 — 인자 프로젝트(가드 → 모듈 관문 → 입력 검증 뒤 service_role 의 서명 업로드 URL·DEFINER RPC, 수정·삭제는 작성자 본인만)'
const SESSION_SELF = '로그인만 — 자기 행(user_id)만 읽고 쓴다'

export const ACTION_GATES: Readonly<Record<string, GateEntry>> = {
  // ── accounts(D) — 플랫폼·워크스페이스 관리
  [`${A('accounts')}#createAccount`]: { ...nul('workspaceAdmin'), sample: [{ workspaceId: U }] },   // 빈 workspaceId 는 가드 앞(isWorkspaceIdInput)에서 막힌다
  [`${A('accounts')}#bulkCreateAccounts`]: { ...nul('workspaceAdmin'), sample: [U, '', null] },   // typeof workspaceId 가 가드 앞
  [`${A('accounts')}#resetPassword`]: { ...nul('workspaceAdmin'), sample: [U, U, 'password1'] },   // 빈 workspaceId 는 가드 앞
  [`${A('accounts')}#previewWorkspaceMemberRemoval`]: { ...nul('workspaceAdmin'), sample: [U, U] },
  [`${A('accounts')}#removeWorkspaceMember`]: { ...nul('workspaceAdmin'), sample: [U, U] },
  [`${A('accounts')}#setPlatformAdmin`]: nul('superuser'),
  [`${A('accounts')}#setWorkspaceRole`]: { ...nul('workspaceAdmin'), sample: [U, U, 'member'] },
  [`${A('accounts')}#listAccounts`]: { ...nul('workspaceAdmin'), sample: [{ workspaceId: U }] },   // 빈 workspaceId 는 가드 앞(isWorkspaceIdInput)에서 막힌다
  // ── authzEvents — 권한 변경 이력 읽기(SP3a Phase D) — 워크스페이스 관리자, 플랫폼 행은 플랫폼 관리자에게만
  [`${A('authzEvents')}#listAuthzEvents`]: { ...nul('workspaceAdmin'), sample: [U] },
  // ── agentHub — 허브(agents)
  [`${A('agentHub')}#getAgentPcChecks`]: { guard: 'projectAdmin', module: 'agents', sample: [P] },
  [`${A('agentHub')}#refreshAgentHub`]: { guard: 'projectMember', module: 'agents', sample: [P] },
  [`${A('agentHub')}#applyHubDelegations`]: { guard: 'projectMember', module: 'agents', sample: [P, [{ itemId: U, delegated: true }]] },   // 길이 0 은 가드 앞 검증에서 막힌다
  [`${A('agentHub')}#runHubProcessOp`]: { guard: 'projectMember', module: 'agents', sample: [P, { kind: 'stop', orderId: U }] },   // isProcessOp 가 가드 앞에서 본다. 내부 관문이 없는 갈래(stop)로 외곽 관문을 문다 — unapprove 는 loadOrderForReview 의 내부 관문이 대신 거부해 외곽 관문을 증명하지 못한다(B5 T17-I1)
  // ── agentSeatmap — 좌석표(projectId 가 없으면 인자 워크스페이스 — D26)
  [`${A('agentSeatmap')}#getOfficeWeek`]: { guard: 'projectMember', module: 'agents', sample: [P, '2026-12-14', 'all'] },
  [`${A('agentSeatmap')}#getOfficeJournal`]: { guard: 'projectMember', module: 'agents', sample: [P, U] },
  [`${A('agentSeatmap')}#getOfficeHandoffs`]: { guard: 'projectMember', module: 'agents', sample: [P, U] },
  [`${A('agentSeatmap')}#refreshSeatmap`]: { guard: 'session', module: 'agents', note: 'getActorForView + canViewAgents(인자 워크스페이스) — 층은 getSeatmap 이 그 워크스페이스로 거른다', sample: ['all', undefined, W], target: 'workspace' },
  // ── agentTokens — 계정 단위 PAT(P19)
  [`${A('agentTokens')}#createAgentToken`]: { guard: 'session', module: 'agents', note: '실제 소속 워크스페이스에 한정된 PAT 발급', target: 'session', sample: [{ name: 'gate-token', projectIds: null, scopes: ['work:read'], expiresDays: 30 }] },
  [`${A('agentTokens')}#pairAgentPc`]: { guard: 'session', module: 'agents', note: 'PC용 단일 프로젝트 연결', target: 'session', sample: [{ name: 'gate-pc', projectId: P, prefix: '123456789abc', hash: 'a'.repeat(64) }] },
  [`${A('agentTokens')}#revokeAgentToken`]: { ...nul('session', '계정 단위 PAT 회수'), sample: [U] },   // isUuidLike 가 세션 앞
  [`${A('agentTokens')}#listMyAgentTokens`]: nul('session', '계정 단위 PAT 목록'),
  // ── agentWork — 옛 토글 둘은 모듈을 켜는 문(P8), 승인 계열은 agents
  [`${A('agentWork')}#approveAgentCompletion`]: { guard: 'projectAdmin', module: 'agents', sample: [U, null], adminBeforeGuard: 'loadOrderForAdmin 이 주문 행에서 프로젝트를 읽고, SP5b 부터 대기 단계(승인자)를 읽어 가드를 고른다(service_role)' },
  [`${A('agentWork')}#rejectAgentCompletion`]: { guard: 'projectAdmin', module: 'agents', sample: [U, '사유', null], adminBeforeGuard: 'loadOrderForReview 가 주문 행에서 프로젝트를 읽는다' },
  [`${A('agentWork')}#unapproveAgentCompletion`]: { guard: 'projectAdmin', module: 'agents', sample: [U], adminBeforeGuard: 'loadOrderForReview' },
  [`${A('agentWork')}#requestAgentRework`]: { guard: 'projectAdmin', module: 'agents', sample: [U, '사유'], adminBeforeGuard: 'loadOrderForReview' },
  [`${A('agentWork')}#getAgentOrderForItem`]: { guard: 'projectMember', module: 'agents', sample: [U], deny: { ok: true, order: null, priorOrders: [], projectId: P } },
  // ── announcements
  [`${A('announcements')}#createAnnouncement`]: { guard: 'projectAdmin', module: 'announcements', sample: [P, {}] },
  [`${A('announcements')}#updateAnnouncement`]: { guard: 'projectAdmin', module: 'announcements', sample: [U, {}] },
  [`${A('announcements')}#deleteAnnouncement`]: { guard: 'projectAdmin', module: 'announcements', sample: [U] },
  [`${A('announcements')}#markAnnouncementsSeen`]: { guard: 'session', module: 'announcements', note: '로그인만 — 자기 읽음 시각', sample: [P, '2026-09-01T00:00:00Z'] },
  [`${A('announcements')}#createAnnouncementFromMeeting`]: { guard: 'projectAdmin', module: ['announcements', 'meetings'], sample: [U, '2026-09-01'] },
  // ── attachments — WBS 산출물(core)
  [`${A('attachments')}#listAttachments`]: nul('session', '로그인 + 세션 RLS(wbs 산출물)'),
  [`${A('attachments')}#getAttachmentUrl`]: nul('session', '로그인 + 항목·첨부 id 짝 + can_attach(Storage 읽기 정책과 같은 판정) — 60초 서명'),
  [`${A('attachments')}#recordAttachment`]: nul('projectMember'),
  [`${A('attachments')}#removeAttachment`]: nul('projectMember'),
  // ── attendance
  [`${A('attendance')}#upsertAttendance`]: { guard: 'projectMember', module: 'attendance', sample: [P, { memberId: U, date: '2026-09-01', type: 'annual' }] },
  [`${A('attendance')}#removeAttendance`]: { guard: 'projectMember', module: 'attendance', sample: [U] },
  // ── brief — 대시보드(core) 카드의 AI. AI 판정은 aiAvailable(모듈 없음 — P19)
  [`${A('brief')}#ensureProjectBriefAction`]: nul('projectAdmin'),
  [`${A('brief')}#getProjectBriefAction`]: nul('session', '로그인 + 세션 RLS — 저장된 브리핑 읽기'),
  // ── branding — core 설정
  [`${A('branding')}#uploadBrandLogo`]: { ...nul('workspaceAdmin', '비공개 브랜딩 버킷 — 관리자만 업로드'), sample: [U, 'mark', {}] },
  // ── changes — 변화관리(프로젝트 층). 읽기는 세션 — 소속·숨김 확인 → 모듈 관문 → 입력 검증
  [`${A('changes')}#fetchChangePosts`]: { guard: 'session', module: 'changes', note: '로그인 — 인자 프로젝트(소속·숨김 확인), 행은 RLS 와 project_id 필터', sample: [P, '', null], target: 'project' },
  [`${A('changes')}#getChangePreviewUrls`]: { guard: 'session', module: 'changes', note: '로그인 — 인자 프로젝트(소속·숨김 확인), 행은 RLS 와 project_id 필터', sample: [P, []], target: 'project' },
  [`${A('changes')}#getChangeFileUrl`]: { guard: 'session', module: 'changes', note: '로그인 — 인자 프로젝트(소속·숨김 확인), 행은 RLS 와 project_id 필터', sample: [P, U, 'download'], target: 'project' },
  [`${A('changes')}#prepareChangeUpload`]: { guard: 'projectMember', module: 'changes', note: CHANGES_WRITE, sample: [P, { postId: null, existingCount: 0, files: [] }], target: 'project' },
  [`${A('changes')}#createChangePost`]: { guard: 'projectMember', module: 'changes', note: CHANGES_WRITE, sample: [P, {}], target: 'project' },
  [`${A('changes')}#updateChangePost`]: { guard: 'projectMember', module: 'changes', note: CHANGES_WRITE, sample: [P, U, {}], target: 'project' },
  [`${A('changes')}#deleteChangePost`]: { guard: 'projectMember', module: 'changes', note: CHANGES_WRITE, sample: [P, U], target: 'project' },
  // ── changeNotify — 변화관리 안내 메일(글 행의 프로젝트·워크스페이스 → 멤버 가드 → 모듈 관문 → 입력 검증 → 작성자 또는 프로젝트 관리자)
  [`${A('changeNotify')}#notifyChangePostSaved`]: { guard: 'projectMember', module: 'changes', note: '작성자(멤버 이상) 또는 프로젝트 관리자 — 작성자 비교는 관문 뒤 글 조회에서', sample: [U, 'created', [], []] },
  // ── chat
  [`${A('chat')}#reindexProjectAction`]: { guard: 'projectAdmin', module: 'chatbot', sample: [P] },
  // ── importBackup·importReceipts — 가져오기 읽기(SP4 §4.4, core). 가드 앞에서 uuid 를 본다 — 표본이 그 검사를 통과한다
  [`${A('importBackup')}#getWbsBackup`]: { ...nul('projectAdmin'), sample: [P] },
  [`${A('importReceipts')}#getImportReceipt`]: { ...nul('projectAdmin'), sample: [P, U] },
  // ── inbox — 셸 알림함
  [`${A('inbox')}#getInboxFeed`]: nul('session', SESSION_SELF),
  [`${A('inbox')}#markInboxSeen`]: nul('session', SESSION_SELF),
  [`${A('inbox')}#markAllInboxRead`]: nul('session', SESSION_SELF),
  [`${A('inbox')}#markInboxItemRead`]: nul('session', SESSION_SELF),
  // ── inviteRedeem — 로그인 전
  [`${A('inviteRedeem')}#getInvitePreview`]: nul('public', '초대 토큰 — 로그인 전·워크스페이스 미확정'),
  [`${A('inviteRedeem')}#getInviteSessionState`]: nul('public', '초대 토큰'),
  [`${A('inviteRedeem')}#redeemInvite`]: nul('public', '초대 토큰 + 로그인 세션'),
  [`${A('inviteRedeem')}#redeemInviteWithSignup`]: nul('public', '초대 토큰 — 가입'),
  // ── integrations — 워크스페이스 연동 자격증명 관리 (SP7)
  [`${A('integrations')}#createMinutesApiCredential`]: {
    guard: 'workspaceAdmin',
    module: 'minutes_integration',
    note: '인자 워크스페이스(소속 확인)',
    sample: [{ workspaceId: W, name: '토큰', expiresDays: 30 }],
    target: 'workspace',
    deny: { ok: false, error: '이 워크스페이스에서 회의록 연동이 꺼져 있습니다.' },
  },
  [`${A('integrations')}#revokeIntegrationCredential`]: { ...nul('workspaceAdmin'), sample: [U, W] },
  [`${A('integrations')}#listWorkspaceCredentials`]: { ...nul('workspaceAdmin'), sample: [W] },
  // ── issueAnalysis
  [`${A('issueAnalysis')}#ensureIssueAnalysisAction`]: { guard: 'projectMember', module: 'issue_analysis', sample: [P, 'all'] },
  // ── issueAttachments
  [`${A('issueAttachments')}#listIssueAttachments`]: { guard: 'session', module: 'issues', note: '로그인 + 이슈 행의 프로젝트', sample: [U] },
  [`${A('issueAttachments')}#getIssueAttachmentUrl`]: { guard: 'session', module: 'issues', note: '로그인 + 이슈 행의 프로젝트, 이슈·첨부 id 짝 — 60초 서명(세션 Storage 정책)', sample: [U, U] },
  [`${A('issueAttachments')}#recordIssueAttachment`]: { guard: 'projectAdmin', module: 'issues', note: '관리자 또는 작성자(requireIssueEditable)', sample: [U, { fileName: 'a.txt', filePath: 'x/a.txt', size: 1, mime: 'text/plain' }], ownerBranch: 'requireIssueEditable — issues.created_by' },
  [`${A('issueAttachments')}#removeIssueAttachment`]: { guard: 'projectAdmin', module: 'issues', note: '관리자 또는 작성자', sample: [U], ownerBranch: 'requireIssueEditable(첨부 행의 이슈) — issues.created_by' },
  // ── issueUpdates
  [`${A('issueUpdates')}#listIssueUpdates`]: { guard: 'session', module: 'issues', note: '로그인 + 이슈 행의 프로젝트', sample: [U] },
  [`${A('issueUpdates')}#addIssueUpdate`]: { guard: 'projectMember', module: 'issues', sample: [U, { body: 'b', category: null, mentionedMemberIds: [] }] },
  [`${A('issueUpdates')}#archiveIssueUpdate`]: { guard: 'projectMember', module: 'issues', sample: [U, U] },
  [`${A('issueUpdates')}#unarchiveIssueUpdate`]: { guard: 'projectMember', module: 'issues', sample: [U, U] },
  [`${A('issueUpdates')}#purgeIssueUpdate`]: { guard: 'projectMember', module: 'issues', sample: [U, U] },
  // ── issues
  [`${A('issues')}#fetchIssueEntryContext`]: { guard: 'projectMember', module: 'issues', sample: [P] },
  [`${A('issues')}#fetchIssueMajorProcesses`]: { guard: 'session', module: 'issue_analysis', note: '로그인 + 인자 프로젝트', sample: [P] },
  [`${A('issues')}#fetchIssueProjectMembers`]: { guard: 'session', module: 'issues', note: '로그인 + 인자 프로젝트', sample: [P] },
  [`${A('issues')}#createIssue`]: { guard: 'projectMember', module: 'issues', note: '분석 묶음이 있는 경우 checkEntry에서 issue_analysis 조건부 관문', sample: [P, {}] },
  [`${A('issues')}#createIssueFromRisk`]: { guard: 'projectMember', module: 'issues', note: '분석 묶음이 있는 경우 checkEntry에서 issue_analysis 조건부 관문', sample: [P, {}, {}] },
  [`${A('issues')}#prepareMinuteIssueDraft`]: { guard: 'projectMember', module: ['issues', 'minutes'], sample: [P, {}] },
  [`${A('issues')}#createIssueFromMinuteBlock`]: { guard: 'projectMember', module: ['issues', 'minutes'], sample: [P, {}, {}] },
  [`${A('issues')}#updateIssue`]: { guard: 'projectAdmin', module: 'issues', note: '관리자 또는 작성자(adminOrOwnerGate); 분석 묶음은 checkEntry에서 issue_analysis 조건부 관문', sample: [U, {}], ownerBranch: 'adminOrOwnerGate — 작성자 비교는 호출부' },
  [`${A('issues')}#updateIssueProgress`]: { guard: 'projectMember', module: 'issues', sample: [U, {}] },
  [`${A('issues')}#deleteIssue`]: { guard: 'projectAdmin', module: 'issues', note: '관리자 또는 작성자', sample: [U], ownerBranch: 'adminOrOwnerGate — 작성자 비교는 호출부' },
  // ── passwordReset — 비밀번호 분실(로그인 전 화면)
  [`${A('passwordReset')}#requestPasswordReset`]: nul('public', '로그인 전 — 재설정 메일 요청. 계정 존재 여부와 무관하게 같은 응답이고 표를 읽지 않는다(인증 서버 호출만)'),
  // ── platformAdmins — 플랫폼(플랫폼 관리자 목록·이메일로 계정 찾기. 지정·해제는 accounts#setPlatformAdmin)
  [`${A('platformAdmins')}#listPlatformAdmins`]: nul('superuser'),
  [`${A('platformAdmins')}#findAccountByEmail`]: nul('superuser'),
  // ── platformWorkspaces — 플랫폼(워크스페이스 목록·생성·삭제, 개정 §5.3.2) + 이름 변경(그 워크스페이스의 관리자)
  [`${A('platformWorkspaces')}#listPlatformWorkspaces`]: nul('superuser'),
  [`${A('platformWorkspaces')}#createPlatformWorkspace`]: nul('superuser'),
  [`${A('platformWorkspaces')}#renameWorkspace`]: { ...nul('workspaceAdmin'), sample: [U, 'T'] },   // typeof workspaceId 가 가드 앞
  [`${A('platformWorkspaces')}#deletePlatformWorkspace`]: nul('superuser'),
  [`${A('platformWorkspaces')}#archivePlatformWorkspace`]: nul('superuser'),
  [`${A('platformWorkspaces')}#restorePlatformWorkspace`]: nul('superuser'),
  // ── llmConfig — 플랫폼
  [`${A('llmConfig')}#maskToken`]: nul('public', '순수 문자열 가림 — 서버 액션으로 노출된 순수 함수(데이터 없음)'),
  [`${A('llmConfig')}#listLlmProfiles`]: nul('superuser'),
  [`${A('llmConfig')}#createLlmProfile`]: nul('superuser'),
  [`${A('llmConfig')}#updateLlmProfile`]: nul('superuser'),
  [`${A('llmConfig')}#deleteLlmProfile`]: nul('superuser'),
  [`${A('llmConfig')}#getLlmConfig`]: nul('superuser'),
  [`${A('llmConfig')}#saveLlmConfig`]: nul('superuser'),
  [`${A('llmConfig')}#testLlmConnection`]: nul('superuser'),
  // ── mailSettings — 워크스페이스 발송 메일 설정(설계 2026-10-15 §3, core). 가드 앞은 SAFE_ID_RE 뿐 — W('ws-1')가 가드에 닿는다.
  //    둘째 인자 {} 는 가드 뒤 normalizeMailSettingsInput 에서 실패한다 — 가드 통과 실행에서도 SMTP 연결을 시도하지 않는다. 클라이언트는 adminFor(감사표 행 없음)
  [`${A('mailSettings')}#getWorkspaceMailSettings`]: { ...nul('workspaceAdmin'), sample: [W] },
  [`${A('mailSettings')}#saveWorkspaceMailSettings`]: { ...nul('workspaceAdmin'), sample: [W, {}] },
  [`${A('mailSettings')}#deleteWorkspaceMailSettings`]: { ...nul('workspaceAdmin'), sample: [W] },
  [`${A('mailSettings')}#sendWorkspaceTestMail`]: { ...nul('workspaceAdmin'), sample: [W, {}] },
  // ── meetingNotify
  [`${A('meetingNotify')}#notifyMeetingSaved`]: { guard: 'projectAdmin', module: 'meetings', note: '관리자 또는 주최자', sample: [U, 'created', []], ownerBranch: '관리자 가드 거부 뒤 getActor 로 합류 — 주최자 비교는 관문 뒤' },
  // ── meetings
  [`${A('meetings')}#createMeeting`]: { guard: 'projectMember', module: 'meetings', sample: [P, {}] },
  [`${A('meetings')}#updateMeeting`]: { guard: 'projectAdmin', module: 'meetings', note: '관리자 또는 주최자(adminOrOwnerGate)', sample: [U, {}], ownerBranch: 'adminOrOwnerGate — 주최자 비교는 호출부' },
  [`${A('meetings')}#deleteMeeting`]: { guard: 'projectAdmin', module: 'meetings', note: '관리자 또는 주최자', sample: [U], ownerBranch: 'adminOrOwnerGate — 주최자 비교는 호출부' },
  [`${A('meetings')}#cancelOccurrence`]: { guard: 'projectAdmin', module: 'meetings', note: '관리자 또는 주최자', sample: [U, '2026-09-01'], ownerBranch: 'occurrenceGate → adminOrOwnerGate' },
  [`${A('meetings')}#fetchMyMeetings`]: { guard: 'session', module: 'meetings', note: '내 회의 — 인자 워크스페이스(소속 확인), 행은 getMyMeetings 가 그 워크스페이스로 거른다', sample: [W, '2026-09-01', '2026-09-30'], deny: { ok: true, meetings: [], exceptions: [], categories: {} }, target: 'workspace' },
  [`${A('meetings')}#fetchMeetingDetail`]: { guard: 'session', module: 'meetings', note: '로그인 + 회의 행의 프로젝트', sample: [U], deny: { ok: true, detail: null } },   // 결과형(SP5 B2 — D39): 없음·거부·꺼진 모듈은 detail null, 조회 실패만 ok:false
  // ── minutes — 워크스페이스 모듈(행의 워크스페이스 / 새 회의록은 대상 / 행 없는 목록·폴더는 세션 유일 워크스페이스)
  [`${A('minutes')}#createMinute`]: { guard: 'session', module: 'minutes', note: 'requireActor — 프로젝트면 그 프로젝트, 아니면 인자 워크스페이스(소속 확인 — D26)', sample: [{ date: '2026-09-01', teamCode: 'PMO', title: 'Acme', bodyMd: '# b', projectId: null }, null, undefined, W], target: 'workspace' },
  [`${A('minutes')}#updateMinuteMeta`]: { guard: 'session', module: 'minutes', note: 'requireActor + checkOwner(행의 워크스페이스) — 관문이 입력 검증 뒤라 유효한 표본', sample: [U, { minuteDate: '2026-09-01', teamCode: 'PMO', title: 'Acme', meetingId: null }] },
  [`${A('minutes')}#assignMinutesProject`]: { guard: 'session', module: 'minutes', note: 'requireActor — 인자 워크스페이스(소속 확인), 행의 워크스페이스가 다르면 그 행 실패', sample: [W, [U], null], target: 'workspace' },
  [`${A('minutes')}#resetMinuteExternalId`]: { guard: 'session', module: 'minutes', note: 'requireActor + 행', sample: [U] },
  [`${A('minutes')}#fetchMinuteFoldersLite`]: { guard: 'session', module: 'minutes', note: '로그인 — 목록형: RLS 가 보여 준 폴더 행의 워크스페이스마다 관문, 꺼진 곳의 행을 뺀다(P13 둘째 문장, Ruling B5 fix 우려 ②). 행이 있는 곳이 모두 꺼지면 null, 보이는 행이 없으면 인자 워크스페이스로 판정(소속 확인 — 꺼짐 null·켜짐 [], 인자 없으면 null). /minutes/[id] 메타 모달·업로드 모달·챗 패널도 불러 P28 폴더 조작과 다르다', sample: [W], deny: null, target: 'workspace' },
  [`${A('minutes')}#replaceMinuteBody`]: { guard: 'session', module: 'minutes', note: 'requireActor + 행', sample: [U, '# b', { fileName: 'a.md', filePath: 'x/a.md', size: 1, mime: 'text/markdown' }] },
  [`${A('minutes')}#recordMinuteFile`]: { guard: 'session', module: 'minutes', note: 'requireActor + 행', sample: [U, { role: 'attachment', fileName: 'a.txt', filePath: 'x/a.txt', size: 1, mime: 'text/plain' }] },
  [`${A('minutes')}#removeMinuteFile`]: { guard: 'session', module: 'minutes', note: 'requireActor + 파일 행의 회의록', sample: [U] },
  [`${A('minutes')}#deleteMinute`]: { guard: 'session', module: 'minutes', note: 'requireActor + 행', sample: [U] },
  [`${A('minutes')}#fetchMinuteDetail`]: { guard: 'session', module: 'minutes', note: '로그인 + 행', sample: [U], deny: null },
  [`${A('minutes')}#getMinuteFileUrl`]: { guard: 'session', module: 'minutes', note: '로그인 + 파일 행의 회의록(행의 워크스페이스 — /minutes/[id] 와 같은 판정)', sample: [U] },
  [`${A('minutes')}#getMinuteFilePreviewUrl`]: { guard: 'session', module: 'minutes', note: '로그인 + 파일 행의 회의록(행의 워크스페이스) — 범위 정책·객체 MIME 의 안전 형식만 inline 서명', sample: [U] },
  [`${A('minutes')}#fetchAttachmentPolicyForScope`]: { guard: 'session', module: 'minutes', note: '로그인 — 인자 범위(소속·프로젝트의 워크스페이스 확인, 새 회의록 모달)', sample: [{ workspaceId: W, projectId: null }], target: 'workspace' },
  [`${A('minutes')}#fetchMinuteAttachmentPolicy`]: { guard: 'session', module: 'minutes', note: 'requireActor + requireMinuteMember(행의 범위) — 행의 범위 정책만, 클라이언트 범위 불신', sample: [U] },
  [`${A('minutes')}#getMinuteVersionFileUrl`]: { guard: 'session', module: 'minutes', note: '로그인 + 행', sample: [U, U] },
  [`${A('minutes')}#fetchProjectMeetingsLite`]: { guard: 'session', module: ['minutes', 'meetings'], note: '로그인 + 인자 프로젝트(회의록 폼의 회의 선택)', sample: [P], deny: { ok: true, meetings: [] } },
  [`${A('minutes')}#fetchMeetingMinutesLite`]: { guard: 'session', module: ['minutes', 'meetings'], note: '로그인 + 회의 행의 프로젝트', sample: [U], deny: [] },
  [`${A('minutes')}#fetchMinutesRange`]: { guard: 'session', module: 'minutes', note: '로그인 — 인자 워크스페이스(소속 확인)', sample: [{ workspaceId: W, projectId: null }, '2026-09-01', '2026-09-30', null], deny: { ok: true, rows: [] }, target: 'workspace' },
  [`${A('minutes')}#fetchMinutesSearch`]: { guard: 'session', module: 'minutes', note: '로그인 — 인자 워크스페이스(소속 확인)', sample: [{ workspaceId: W, projectId: null }, 'acme', null], deny: { ok: true, rows: [] }, target: 'workspace' },
  [`${A('minutes')}#fetchMinutesExplorer`]: { guard: 'session', module: 'minutes', note: '로그인 — 인자 워크스페이스(소속 확인)', sample: [{ workspaceId: W, projectId: null }], deny: null, target: 'workspace' },
  [`${A('minutes')}#createMinuteFolder`]: { guard: 'session', module: 'minutes', note: 'requireActor — 인자 워크스페이스(소속 확인)', sample: [W, '폴더', null], target: 'workspace' },
  [`${A('minutes')}#renameMinuteFolder`]: { guard: 'session', module: 'minutes', note: 'requireActor — 인자 워크스페이스, 폴더 행의 워크스페이스가 다르면 ERR_MISSING', sample: [W, U, '폴더'], target: 'workspace' },
  [`${A('minutes')}#deleteMinuteFolder`]: { guard: 'session', module: 'minutes', note: 'requireActor — 인자 워크스페이스, 폴더 행 대조', sample: [W, U], target: 'workspace' },
  [`${A('minutes')}#moveMinuteFolder`]: { guard: 'session', module: 'minutes', note: '로그인 — 인자 워크스페이스, 폴더 행 대조', sample: [W, U, null], target: 'workspace' },
  [`${A('minutes')}#moveMinuteToFolder`]: { guard: 'session', module: 'minutes', note: 'requireActor + 행', sample: [U, null] },
  [`${A('minutes')}#fetchMinuteFavorites`]: { guard: 'session', module: 'minutes', note: '로그인 — 인자 워크스페이스(소속 확인)', sample: [W], deny: null, target: 'workspace' },
  [`${A('minutes')}#toggleMinuteFavorite`]: { guard: 'session', module: 'minutes', note: '로그인 + 행', sample: [U, true], deny: false },
  [`${A('minutes')}#toggleMinuteHighlight`]: { guard: 'session', module: 'minutes', note: 'requireActor + 행', sample: [U, 0, 'h'] },
  [`${A('minutes')}#ensureMinuteInsightsAction`]: { guard: 'session', module: 'minutes', note: '행의 범위 멤버(requireMinuteMember)', sample: [U], deny: { status: 'unavailable', error: ERR_MODULE_DISABLED } },
  [`${A('minutes')}#getMinuteShare`]: { guard: 'session', module: 'minutes', note: 'requireActor + 행', sample: [U] },
  [`${A('minutes')}#setMinuteShare`]: { guard: 'session', module: 'minutes', note: 'requireActor + 행', sample: [U, 'enable'] },
  // ── minuteWbs — 회의록 → WBS 등록(WBS 는 core 라 관문은 회의록 하나). 준비·등록은 프로젝트 관리자, 작업 상세의 원문 연결은 그 항목을 읽을 수 있는 로그인 사용자
  [`${A('minuteWbs')}#prepareMinuteWbsDrafts`]: { guard: 'projectAdmin', module: 'minutes', sample: [P, []] },
  [`${A('minuteWbs')}#createWbsItemsFromMinute`]: { guard: 'projectAdmin', module: 'minutes', sample: [P, []] },
  [`${A('minuteWbs')}#getWbsItemMinuteSources`]: { guard: 'session', module: 'minutes', note: '로그인 + 세션 RLS(wbs 원문 연결 — listAttachments 와 같다. 그 프로젝트를 읽을 수 있으면 조회 전용도 읽는다) + 항목 프로젝트의 회의록 관문', sample: [U] },   // isUuidLike 가 가드 앞
  // ── minuteMockup — 회의록 → 프로그램 설계서 추출·와이어프레임 목업(저장 없음). 프로젝트 멤버 이상 + 회의록 관문
  [`${A('minuteMockup')}#prepareMinuteDesignSpec`]: { guard: 'projectMember', module: 'minutes', sample: [P, {}] },
  [`${A('minuteMockup')}#prepareMinuteMockup`]: { guard: 'projectMember', module: 'minutes', sample: [P, {}] },
  // ── notifications·preferences — 셸
  [`${A('notifications')}#getNotifications`]: nul('session', '셸 파생 알림 — 로그인 + RLS'),
  [`${A('notifications')}#markAllNotificationsRead`]: nul('session', SESSION_SELF),
  [`${A('preferences')}#getAccountPrefs`]: nul('session', SESSION_SELF),
  [`${A('preferences')}#getWorkspacePrefs`]: nul('session', SESSION_SELF),
  [`${A('preferences')}#saveUiPrefs`]: nul('session', SESSION_SELF),
  [`${A('preferences')}#getWbsCollapse`]: nul('session', SESSION_SELF),
  [`${A('preferences')}#saveWbsCollapse`]: nul('session', SESSION_SELF),
  [`${A('preferences')}#saveNotifPrefs`]: nul('session', SESSION_SELF),
  // ── globalSearch — ⌘K 검색 (SPU2)
  [`${A('globalSearch')}#searchTitles`]: {
    ...nul('session', '로그인 + 범위 재판정(워크스페이스 소속·프로젝트의 워크스페이스·비공개 숨김) + 세션 RLS(제목 검색)'),
    sample: [{ workspaceId: W, query: 'test', scope: 'workspace' }],
  },
  // ── project(A) — 설정·프로젝트 관리(core)
  [`${A('project')}#listProjects`]: nul('session', '로그인 + RLS — 셸 프로젝트 목록'),
  [`${A('project')}#listProjectsWithState`]: nul('session', '로그인 + RLS'),
  [`${A('project')}#createProject`]: { ...nul('workspaceAdmin'), sample: [{ workspaceId: U }] },   // isWorkspaceIdInput 이 가드 앞
  [`${A('project')}#getProjectCopySource`]: { ...nul('workspaceAdmin'), sample: [U, P] },
  [`${A('project')}#forceCompleteProject`]: nul('projectAdmin'),
  [`${A('project')}#updateProject`]: nul('projectAdmin'),
  [`${A('project')}#setProjectPrivacy`]: nul('projectAdmin'),
  [`${A('project')}#setBaseDate`]: nul('projectAdmin'),
  [`${A('project')}#addHoliday`]: nul('projectAdmin'),
  [`${A('project')}#removeHoliday`]: nul('projectAdmin'),
  [`${A('projectAreas')}#upsertArea`]: nul('projectAdmin'),
  [`${A('projectInvites')}#listProjectInvites`]: nul('projectAdmin'),
  [`${A('projectInvites')}#createProjectInvite`]: nul('projectAdmin'),
  [`${A('projectInvites')}#revokeProjectInvite`]: nul('projectAdmin'),
  // ── projectDelete — 프로젝트 삭제(0058 delete_project). 워크스페이스 관리자 — 프로젝트의 워크스페이스는 resolveScope('projects', id) 로 읽는다
  [`${A('projectDelete')}#getProjectDeleteSummary`]: { ...nul('workspaceAdmin'), sample: [P] },   // isUuidLike 가 가드 앞
  [`${A('projectDelete')}#deleteProject`]: { ...nul('workspaceAdmin'), sample: [P, 'T'] },
  [`${A('projectTeams')}#addProjectTeam`]: nul('projectAdmin'),
  [`${A('projectTeams')}#updateProjectTeam`]: nul('projectAdmin'),
  [`${A('projectTeams')}#copyGlobalTeams`]: nul('projectAdmin'),
  [`${A('projectTeams')}#changeProjectTeamCode`]: nul('projectAdmin'),
  [`${A('projectTeams')}#previewProjectTeamMerge`]: nul('projectAdmin'),
  [`${A('projectTeams')}#mergeProjectTeams`]: nul('projectAdmin'),
  // ── roster(D) — members(core)
  [`${A('roster')}#upsertRosterMember`]: nul('projectAdmin'),
  [`${A('roster')}#removeRosterMember`]: nul('projectAdmin'),
  [`${A('roster')}#listRoster`]: nul('projectMember'),
  // ── settings(A) — core
  [`${A('settings')}#updateProjectSettings`]: { ...nul('projectAdmin'), sample: [P, {}] },   // isUuidLike 가 가드 앞
  [`${A('settings')}#updateWorkspaceSettings`]: { ...nul('workspaceAdmin'), sample: [U, {}] },   // isUuidLike 가 가드 앞
  [`${A('settings')}#getSettingsCommandOutcome`]: { ...nul('session', '범위 분기 — 프로젝트 관리자·워크스페이스 관리자(내부 가드)'), sample: [{ projectId: P }, U] },   // 범위 객체가 가드 인자
  [`${A('settings')}#listSettingsHistory`]: { ...nul('session', '범위 분기 — 프로젝트 관리자·워크스페이스 관리자(내부 가드)'), sample: [{ projectId: P }] },
  [`${A('customFieldValues')}#saveCustomFieldValues`]: { guard: 'projectMember', module: 'issues', sample: [P, 'issue', U, {}, {}] },
  // SP5c: entity selects wbs/issues/weekly; dedicated tests deny each owner before any access.
  [`${A('customFields')}#getCustomFieldUsage`]: { guard: 'projectAdmin', module: 'issues', sample: [P, 'issue'] },
  [`${A('customFields')}#backfillCustomField`]: { guard: 'projectAdmin', module: 'issues', sample: [P, 'issue', {}] },
  [`${A('customFields')}#purgeCustomField`]: { guard: 'projectAdmin', module: 'issues', sample: [P, 'issue', {}] },
  // SP6 S2 — 표본 행의 form_kind 는 weekly_report_pptx(deny 하네스 TABLE_ROWS). 다른 종류는 그 모듈을 묻는다.
  [`${A('formTemplates')}#prepareFormTemplateUpload`]: { guard: 'projectAdmin', module: 'weekly', sample: [P, 'weekly_report_pptx', 'weekly.pptx', 1024] },
  [`${A('formTemplates')}#activateFormTemplate`]: { guard: 'projectAdmin', module: 'weekly', sample: [P, U, {}] },
  [`${A('formTemplates')}#deactivateFormTemplate`]: { guard: 'projectAdmin', module: 'weekly', sample: [P, U, {}] },
  [`${A('formTemplates')}#registerFormTemplate`]: { guard: 'projectAdmin', module: 'weekly', sample: [P, 'weekly_report_pptx', 'incoming', 'weekly.pptx'] },
  // ── vocab(SP5 B4) — 어휘 code 이관. 모듈은 키마다(근태·회의·이슈·분석) — 표본은 근태 유형
  [`${A('vocab')}#migrateVocabCode`]: { guard: 'projectAdmin', module: 'attendance', sample: [P, 'attendance.types', 'annual', 'work'] },
  [`${A('settingsPreview')}#previewSettingsImpact`]: { ...nul('workspaceAdmin', '설정 미리보기 — 모듈을 켜는 관리 화면이어서 모듈 관문 밖'), sample: [U, ['agents']] },
  [`${A('settingsPreview')}#previewProjectSettingsImpact`]: { ...nul('projectAdmin', '설정 미리보기 — 모듈을 켜는 관리 화면이어서 모듈 관문 밖'), sample: [P, ['agents']] },
  [`${A('settingsPreview')}#previewWeekStartChange`]: { ...nul('projectAdmin', '설정 미리보기 — 주 시작 변경 검토(D38). 설정 화면이라 모듈 관문 밖'), sample: [P, 'sunday'] },
  // ── teams — 워크스페이스 관리
  [`${A('teams')}#addTeam`]: { ...nul('workspaceAdmin'), sample: [U, 'T'] },   // typeof workspaceId 가 가드 앞
  [`${A('teams')}#updateTeam`]: { ...nul('workspaceAdmin'), adminBeforeGuard: '인증 뒤 teams 행에서 대상 워크스페이스를 읽는다(service_role) — 등급 가드는 그 뒤' },
  [`${A('teams')}#listTeamsAdmin`]: { ...nul('workspaceAdmin'), sample: [U] },
  // 코드 변경·병합(팀 유연화 2단계) — typeof workspaceId 가 가드 앞이라 표본을 둔다
  [`${A('teams')}#changeTeamCode`]: { ...nul('workspaceAdmin'), sample: [U, U, 'T'] },
  [`${A('teams')}#previewTeamMerge`]: { ...nul('workspaceAdmin'), sample: [U, U, P] },
  [`${A('teams')}#mergeTeams`]: { ...nul('workspaceAdmin'), sample: [U, U, P] },
  // ── wbs·wbsAssign·wbsMarkdown·wbsSpec — WBS(core). 위임·프롬프트 둘만 agents
  [`${A('wbs')}#getChangeLogs`]: nul('session', '로그인 + RLS(WBS 변경 이력)'),
  [`${A('wbs')}#updateActual`]: { ...nul('projectMember'), sample: [U, 50] },   // 0~100 검사가 가드 앞
  [`${A('wbs')}#updateWeight`]: nul('projectMember'),
  [`${A('wbs')}#getWbsCellSnapshot`]: nul('projectMember'),   // 셀 값 재조회(SPU1 — 저장 응답 유실 때 반영 여부 확인)
  [`${A('wbs')}#addWbsItem`]: nul('projectMember'),
  [`${A('wbs')}#addSubAct`]: nul('projectMember'),
  [`${A('wbs')}#updateWbsFields`]: nul('projectMember'),
  [`${A('wbs')}#addTaskDependency`]: nul('projectMember'),
  [`${A('wbs')}#removeTaskDependency`]: nul('projectMember'),
  [`${A('wbs')}#updateDeliverable`]: nul('projectMember'),
  // 주문 표(agent_work_orders — agents 소유)도 만진다: lib/agent/itemDeletion 이 지울 작업의 주문을 읽고 삭제 뒤 취소한다. 표 판정은 도우미 안을 보지 않아 여기 적는다
  [`${A('wbs')}#deleteWbsItem`]: nul('projectAdmin', '삭제는 작업의 수명이라 모듈이 꺼져 있어도 그 작업의 에이전트 주문이 주인 없이 남으면 안 된다 — 관문 대신 moduleState 로 쥔 주문의 거부만 가른다'),
  [`${A('wbs')}#moveWbsItem`]: nul('projectMember'),
  [`${A('wbsAssign')}#setWbsAssignee`]: { ...nul('projectAdmin'), sample: [U, null] },   // resolveItemProjectId 의 isUuidLike 가 가드 앞
  [`${A('wbsAssign')}#setWbsAssigneeCascade`]: { ...nul('projectAdmin'), sample: [U, U] },
  [`${A('wbsAssign')}#setWbsStage`]: { ...nul('projectAdmin'), sample: [U, null] },
  // SP5b(D19·스펙 §3.5): 주문 없는 단계 승인 — wbs 는 core 라 모듈 관문 없음. 대기 단계의 승인자에 따라 completionApprover(관리자 또는 서브트리 관리자,
  // 자기 담당 제외)로 갈린다. 순서 = resolveProjectId → requireProjectMember → 대기 단계 판독 → 승인자 가드
  [`${A('wbsAssign')}#approveWbsStep`]: { ...nul('projectAdmin', '대기 단계 승인자에 따라 completionApprover'), sample: [U, 'review'],
    adminBeforeGuard: '멤버 가드 뒤 대기 단계(승인자)를 service_role 로 읽어 승인자 가드를 고른다' },
  [`${A('wbsAssign')}#setWbsDevWorkflow`]: { ...nul('projectAdmin', 'WBS 필드(core) — 주문 발행은 ensureOrder 의 두 원천 AND 가 막는다(P19)'), sample: [U, false, false] },
  [`${A('wbsAssign')}#getWbsAssigneeStage`]: { ...nul('projectMember'), sample: [U] },
  [`${A('wbsMarkdown')}#previewWbsUpload`]: nul('projectAdmin'),
  [`${A('wbsMarkdown')}#applyWbsUpload`]: nul('projectAdmin'),
  [`${A('wbsSpec')}#getWbsSpec`]: { ...nul('projectMember'), sample: [U] },   // loadItemProject 의 isUuidLike 가 가드 앞
  [`${A('wbsSpec')}#updateWbsSpec`]: { ...nul('projectAdmin'), sample: [U, 's'] },
  [`${A('wbsSpec')}#updateWbsSpecFields`]: { ...nul('projectAdmin'), sample: [U, { priority: null }] },   // 빈 fields 는 가드 앞에서 막힌다(fields.priority TypeError)
  [`${A('wbsSpec')}#updateAgentPrompt`]: { guard: 'projectAdmin', module: 'agents', note: '위임권(requireDelegationRight)', sample: [U, '프롬프트'] },
  [`${A('wbsSpec')}#setAgentDelegation`]: { guard: 'projectAdmin', module: 'agents', note: '위임권(requireDelegationRight)', sample: [U, true] },
  [`${A('wbsBulk')}#createWbsBulkSnapshot`]: { ...nul('projectMember'), sample: [P, [U]] },
  [`${A('wbsBulk')}#bulkPasteWbsItems`]: { ...nul('projectMember'), sample: [P, []] },
  // ── wbsBulk — WBS 대량 변경 (UX-08, D6-§8-bulk, Q06)
  [`${A('wbsBulk')}#bulkUpdateWbsItems`]: { ...nul('projectMember'), sample: [P, [U], {}] },
  // ── weekly
  [`${A('weekly')}#createWeeklyReport`]: { guard: 'projectAdmin', module: 'weekly', sample: [P, '2026-09-07', false] },
  [`${A('weekly')}#saveWeeklyTitle`]: { guard: 'projectMember', module: 'weekly', sample: [P, U, '제목'] },
  [`${A('weekly')}#prepareWeeklyCellRewrite`]: { guard: 'projectMember', module: 'weekly', sample: [P, []] },
  [`${A('weekly')}#saveWeeklyCell`]: { guard: 'projectMember', module: 'weekly', sample: [P, U, 'this_content', '내용'] },
  [`${A('weekly')}#saveWeeklyCells`]: { guard: 'projectMember', module: 'weekly', sample: [P, []] },
  // ── wiki
  [`${A('wiki')}#createWikiDocument`]: { guard: 'projectMember', module: 'wiki', sample: [{ projectId: P, title: 't', bodyMd: 'b', documentKind: 'note' }] },
  [`${A('wiki')}#updateWikiDocument`]: { guard: 'projectMember', module: 'wiki', sample: [{ projectId: P, topicId: U, title: 't', bodyMd: 'b', documentKind: 'note' }] },
  [`${A('wiki')}#verifyWikiDocument`]: { guard: 'projectMember', module: 'wiki', sample: [{ projectId: P, topicId: U }] },
  [`${A('wiki')}#restoreWikiDocumentRevision`]: { guard: 'projectMember', module: 'wiki', sample: [{ projectId: P, topicId: U, revisionId: U }] },
  [`${A('wiki')}#createWikiQuestion`]: { guard: 'projectMember', module: 'wiki', sample: [{ projectId: P, question: 'q' }] },
  [`${A('wiki')}#answerWikiQuestion`]: { guard: 'projectMember', module: 'wiki', sample: [{ projectId: P, questionId: U, answerMd: 'a' }] },
  [`${A('wiki')}#reviewWikiItem`]: { guard: 'projectAdmin', module: 'wiki', sample: [{ projectId: P, topicId: U, itemId: U, reviewState: 'accepted' }] },
  [`${A('wiki')}#submitWikiFeedback`]: { guard: 'projectMember', module: 'wiki', sample: [{ projectId: P, topicId: U, kind: 'helpful' }] },
  [`${A('wiki')}#curateWikiItem`]: { guard: 'projectAdmin', module: 'wiki', sample: [{ projectId: P, topicId: U, itemId: U, action: 'hide' }] },
  [`${A('wiki')}#mergeWikiTopics`]: { guard: 'projectAdmin', module: 'wiki', sample: [{ projectId: P, sourceTopicId: U, targetTopicId: U }] },
}

// 모듈 라우트의 실행 확인(P15)은 그 라우트의 기존 테스트 파일이 맡는다 — 과제 14·18·20·21 이 모듈 거부 케이스를 더한다
const sess = (module: ModuleId, delegatedTo: string, note = '로그인 세션 — 프로젝트면 그 프로젝트(함께 실은 workspaceId 는 그 프로젝트의 것이어야), 아니면 요청의 workspaceId(소속 확인 — 플랫폼 관리자는 실재 확인), 둘 다 없으면 400(D26, 과제 34)'): GateEntry => ({ guard: 'session', module, note, delegatedTo })
const agent = (): GateEntry => ({
  guard: 'agentPrincipal', module: 'agents', delegatedTo: 'tests/modules/agents-gate.test.ts',
  delegatedStatic: '두 원천 AND — agents-gate 가 경로 문자열로 핸들러의 판정 호출을 보고, 실행은 tests/agent/{wbs-structure,me-route,watch-route} 가 본다(과제 18)',
})
const mapi = (delegatedTo: string): GateEntry => ({ guard: 'minutesSecret', module: 'minutes_integration', note: '연동 자격증명(integration_credentials minutes_api 행 — 옛 배포 비밀은 SP7 에서 삭제) + user_email — 409 module_disabled', delegatedTo })
const LEGACY_CHAT = 'tests/api/chat-legacy-scope.test.ts'
const MINUTES_EXT = 'tests/minutes/external-api.test.ts'

export const ROUTE_GATES: Readonly<Record<string, GateEntry>> = {
  [`${R('brand/[workspaceId]/[slot]')}#GET`]: nul('session', '로그인·워크스페이스 소속 확인 뒤 현재 로고만 RLS 읽기'),
  [`${R('chat/agent/portal')}#POST`]: sess('chatbot', 'tests/api/chat-portal-route.test.ts', '로그인 — 프로젝트 또는 요청의 workspaceId 로 chatbot 관문 뒤 포털 도메인별 모듈·RLS 읽기'),
  [`${R('chat/agent/step')}#POST`]: sess('chatbot', 'tests/api/chat-agent-route.test.ts', '로그인 — 프로젝트 또는 요청의 workspaceId 로 chatbot 관문(D26, 과제 34)'),
  [`${R('chat/command')}#POST`]: sess('chatbot', 'tests/api/chat-command-gate.test.ts', '로그인 — 프로젝트 화면 전용(프로젝트 없으면 안내문). 함께 실은 workspaceId 는 그 프로젝트의 것이어야(과제 34)'),
  [`${R('chat/context')}#GET`]: sess('chatbot', LEGACY_CHAT, '로그인 — 프로젝트면 그 프로젝트(함께 실은 workspaceId 는 그 프로젝트의 것이어야), 아니면 요청의 workspaceId(소속 확인 — 플랫폼 관리자는 실재 확인), 둘 다 없으면 400(D26, 과제 34). ?probe=1 은 관문만(P12)'),
  [`${R('chat/feedback')}#POST`]: sess('chatbot', 'tests/api/chat-feedback-route.test.ts', '로그인 — 프로젝트 또는 요청의 workspaceId 로 chatbot 관문 뒤 본인 행 RLS 저장'),
  [`${R('chat/sandbox')}#GET`]: nul('public', '고정된 격리 실행 문서만 반환하며 사용자 데이터와 DB에 접근하지 않는다'),
  [`${R('chat/health')}#GET`]: nul('superuser'),
  [`${R('chat/reindex')}#POST`]: { guard: 'projectAdmin', module: 'chatbot', delegatedTo: 'tests/api/chat-reindex.test.ts' },
  [`${R('chat')}#POST`]: sess('chatbot', LEGACY_CHAT),
  [`${R('chat/stream')}#POST`]: sess('chatbot', LEGACY_CHAT),
  [`${R('chat/v2/stream')}#POST`]: sess('chatbot', 'tests/ai/chat-v2-route.test.ts', '로그인 — 요청의 프로젝트 힌트(pageContext·projectId), 없으면 요청의 workspaceId(pageContext 우선, 소속 확인), 둘 다 없으면 400(D26, 과제 34). env 501 은 관문 앞, 강등 501 은 관문 뒤'),
  [`${R('cron/ai-index')}#GET`]: nul('cronSecret', 'CRON_SECRET(잡 ai-index) — 잡마다 moduleState(과제 22)'),
  [`${R('cron/ai-index')}#POST`]: nul('cronSecret', 'CRON_SECRET(잡 ai-index 수동 모드 — 옛 chat/index/worker) — 잡마다 moduleState(과제 22)'),
  [`${R('cron/form-templates-gc')}#GET`]: nul('cronSecret', 'CRON_SECRET(잡 form-templates-gc) — 양식 업로드 고아 incoming 정리(core 잡, 수량만 돌려준다)'),
  [`${R('cron/minutes-attachments-gc')}#GET`]: nul('cronSecret', 'CRON_SECRET(잡 minutes-attachments-gc) — 회의록 첨부 청소(고아 객체·미정리 톰스톤. core 잡, 수량만 돌려준다)'),
  [`${R('cron/progress-snapshots')}#GET`]: nul('cronSecret', 'CRON_SECRET(잡 progress-snapshots) — 근무일마다 프로젝트의 진척 기록 한 줄(core 잡, 수량만 돌려준다)'),
  [`${R('cron/change-files-gc')}#GET`]: nul('cronSecret', 'CRON_SECRET(잡 change-files-gc) — 변화관리 첨부의 미연결 객체 정리(24시간 유예. core 잡, 수량만 돌려준다)'),
  [`${R('cron/inbox-retention')}#GET`]: nul('cronSecret', 'CRON_SECRET(잡 inbox-retention) — 알림함 보존(셸)'),
  [`${R('export')}#GET`]: { guard: 'projectMember', module: null, note: '정본 §4.8 — requireProjectMember. wbs 는 core 라 모듈 관문은 없다. form=1 은 양식, 그 밖은 프로파일 라운드트립' },
  [`${R('csp-report')}#POST`]: nul('public', 'CSP 위반 보고 수집 — 무인증(브라우저가 직접 보낸다). 표·RPC 를 읽지 않고 저장하지 않는다: 지시어와 차단된 주소(쿼리 제거)만 서버 로그에 남긴다. 콘텐츠 타입·본문 상한·IP 별 요청 제한'),
  [`${R('kit/pairing')}#POST`]: nul('public', '신규 PC의 승인 대기 확인. 10분 이내 발급 키의 접두사와 확인값을 대조해 승인 여부만 응답하고 실제 인증은 /me 가 맡는다.'),
  [`${R('kit/[file]')}#GET`]: nul('public', '에이전트 킷 내려받기 — 무인증(연결 명령이 로그인 없이 받는다). 허용 이름 넷만, 빌드 때 묶은 정적 파일을 그대로 준다. 표·RPC 를 읽지 않는다'),
  [`${R('health')}#GET`]: nul('public', '헬스체크 — 무인증 생존 신호({ ok: true })만. ?deep=1 의 DB 한 줄 조회는 CRON_SECRET Bearer 가 맞을 때만(없으면 얕은 응답). 행·오류 문구를 돌려주지 않는다'),
  // 전체 교체는 작업을 모두 지운다 — 남는 에이전트 주문(agent_work_orders)의 취소를 lib/agent/itemDeletion 이 한다(표 판정은 도우미 안을 보지 않아 여기 적는다)
  [`${R('import/execute')}#POST`]: nul('projectAdmin', '전체 교체로 지워진 작업의 에이전트 주문 취소 — 모듈이 꺼져 있어도 주인 없는 주문이 남으면 안 된다'),
  [`${R('import/inspect')}#POST`]: nul('projectAdmin'),
  [`${R('import/template')}#GET`]: nul('session', '로그인 — 정적 양식(core)'),
  [`${R('issue-analysis')}#GET`]: { guard: 'projectMember', module: 'issue_analysis', delegatedTo: 'tests/api/issue-analysis-gate.test.ts' },
  [`${R('minutes/chat')}#POST`]: sess('minutes', 'tests/api/minutes-chat-route.test.ts', '로그인 — 문서 모드는 회의록 행의 워크스페이스, 보관함 모드는 요청의 workspaceId(소속 확인, 없으면 400 — D26, 과제 34). 검색도 그 워크스페이스로, 명단 밖 비공개 프로젝트 회의록·폴더는 뺀다(FA1, CC1)'),
  [`${R('minutes/export')}#GET`]: sess('minutes', 'tests/minutes/export-route.test.ts', '로그인 — ?workspaceId=(소속 확인, 없으면 400 — D26, 과제 34). 그 워크스페이스 회의록 ZIP, 명단 밖 비공개 프로젝트 회의록은 뺀다(판정 실패 503 — FA1, CC1)'),
  [`${R('prefs')}#POST`]: nul('session', '셸 개인 설정 — 안의 액션이 세션을 본다'),
  [`${R('report')}#GET`]: sess('weekly', 'tests/api/report-route.test.ts', '정본 §4.8 — requireProjectMember 뒤 weekly 관문. source 분기는 없다'),
  [`${R('shell')}#GET`]: nul('session', '셸 — 범위(ws 소속·볼 수 있는 프로젝트)를 먼저 거르고 안의 액션이 각자 관문을 지나 그 항목만 비운다(§4.2), 결재 배지는 projectsWithModule'),
  [`${R('nav/switch-target')}#GET`]: nul('session', '로그인 — 대상 프로젝트 숨김 판정 후 effectiveModules 로 전환 대상만 계산(읽기 전용, D41)'),
  [`${R('nav/module-off')}#GET`]: nul('session', '로그인 — 404 화면이 자기 주소가 꺼진 모듈 화면인지 묻는다. 보이는 프로젝트·소속 워크스페이스에만 답하고 effectiveModules 만 읽는다(읽기 전용, 모듈 데이터 없음)'),
  [`${R('track')}#POST`]: sess('usage', 'tests/actions/usage-track-gate.test.ts', '로그인 claims — 경로의 프로젝트, 없으면 본문 workspaceId(소속 확인), 둘 다 없으면 400(D26, 과제 34). 꺼지면 200 skipped(P19)'),
  [`${R('v1/agent/diagnostics')}#POST`]: agent(),
  [`${R('v1/agent/me')}#GET`]: agent(),
  [`${R('v1/agent/watch')}#POST`]: agent(),
  [`${R('v1/agent/lead/lease')}#POST`]: agent(),
  [`${R('v1/agent/work/[id]/claim')}#POST`]: agent(),
  [`${R('v1/agent/work/[id]/heartbeat')}#POST`]: agent(),
  [`${R('v1/agent/work/[id]/release')}#POST`]: agent(),
  [`${R('v1/agent/work/[id]/report')}#POST`]: agent(),
  [`${R('v1/agent/work/[id]')}#GET`]: agent(),
  [`${R('v1/agent/work/mine')}#GET`]: agent(),
  [`${R('v1/agent/work')}#GET`]: agent(),
  [`${R('v1/minutes/folder')}#POST`]: mapi('tests/minutes/folder-batch.test.ts'),
  [`${R('v1/minutes/link')}#POST`]: mapi(MINUTES_EXT),
  [`${R('v1/minutes/meta')}#GET`]: mapi('tests/api/minutes-meta-modules.test.ts'),
  [`${R('v1/minutes')}#POST`]: mapi(MINUTES_EXT),
  [`${R('v1/minutes')}#GET`]: mapi(MINUTES_EXT),
  [`${R('v1/wbs/import')}#POST`]: agent(),
  [`${R('v1/wbs/structure')}#GET`]: agent(),
  [`${R('wiki/ask')}#POST`]: sess('wiki', 'tests/actions/wiki-ask-route.test.ts'),
  [`${R('wiki/reindex')}#POST`]: nul('superuser'),
  [`${R('wiki/search')}#GET`]: sess('wiki', 'tests/actions/wiki-search-route.test.ts'),
  [`${R('wiki/search')}#POST`]: sess('wiki', 'tests/actions/wiki-search-route.test.ts'),
  [`${R('wiki/summarize')}#POST`]: sess('wiki', 'tests/actions/wiki-summarize-route.test.ts'),
  [`${R('wiki/worker')}#POST`]: nul('cronSecret', 'CRON_SECRET(잡 wiki-worker 수동 모드) — 잡마다 moduleState(과제 22)'),
  [`${R('wiki/worker')}#GET`]: nul('cronSecret', 'CRON_SECRET(잡 wiki-worker) — 잡마다 moduleState(과제 22)'),
}

/** 접두는 모듈을 가리키지만 라우트 단 관문이 맞지 않는 경로 — 모듈 판정을 null 로 덮는다(닫힌 목록, 사유 필수) */
export const ROUTE_MODULE_OVERRIDES: Readonly<Record<string, string>> = {
  '/api/chat/sandbox': '격리 프레임의 정적 HTML 문서',
  '/api/chat/health': '플랫폼 진단(슈퍼유저) — 대상 워크스페이스가 없다',
  '/api/wiki/reindex': '플랫폼 운영(슈퍼유저, 실제로는 챗 색인 잡 현황) — 대상 워크스페이스가 없다',
  '/api/cron/ai-index': '워커 — 잡마다 moduleState 로 판정(D16)',
  '/api/wiki/worker': '워커 — 잡마다 moduleState 로 판정(D16)',
}

/** 어느 모듈의 apiPrefixes 에도 걸리지 않는 셸·크론 경로(스펙 §4.3 닫힌 목록). Phase C 가 /api/brand 를 더한다 */
export const CORE_ROUTE_ALLOW: Readonly<Record<string, string>> = {
  '/api/brand/[workspaceId]/[slot]': '브랜딩 설정의 현재 로고 — 비공개 버킷, 소속 판정',
  '/api/health': '운영 — 헬스체크(무인증 생존 신호, 깊은 점검은 CRON_SECRET)',
  '/api/kit/pairing': '운영 — 신규 PC의 연결 승인 확인(접두사와 확인값 대조)',
  '/api/kit/[file]': '운영 — 에이전트 킷 내려받기(무인증, 정적 파일)',
  '/api/csp-report': '운영 — CSP 위반 보고 수집(무인증, 로그만 — 저장소 없음)',
  '/api/prefs': '셸 — 개인 UI 설정',
  '/api/shell': '셸 — 알림함·파생 알림·범위 배지 셋(검토 대기·결재 대기·공지 안읽음과 최신 1건) 통합 조회. 응답 뒤 끊김 알림 훑기(명단 프로젝트 — agents 판정은 훑기 안에서)',
  '/api/nav/switch-target': '셸 — 프로젝트 전환의 같은 모듈 유지 판정(D41)',
  '/api/nav/module-off': '셸 — 404 화면의 꺼진 모듈 안내 판정(모듈을 여는 문이 아니라 꺼졌음을 알리는 자리)',
  '/api/cron/inbox-retention': '크론 — 알림함 보존 정리',
  '/api/cron/minutes-attachments-gc': '크론 — 회의록 첨부의 고아 객체·미정리 톰스톤 정리(SP5 D26 — 판정은 수동 스크립트와 같은 함수)',
  '/api/cron/form-templates-gc': '크론 — 양식 업로드의 고아 incoming 객체 정리(정본 §3.2.2 core API·§4.7.1)',
  '/api/cron/progress-snapshots': '크론 — 근무일마다 프로젝트의 진척 기록 한 줄(현황판의 전일 비교 기준)',
  '/api/cron/change-files-gc': '크론 — 변화관리 첨부의 미연결 객체 정리(24시간 유예 — 어느 change_post_files 행도 가리키지 않는 객체만)',
}

/** 메타데이터 라우트(icon·opengraph-image·sitemap 등 — 요청마다 서버 코드로 그린다) 닫힌 허용 목록(판정 F12). 모듈 경로 아래의 메타데이터는 모듈 데이터를
 *  그릴 수 있어 관문이 필요하다 — 여기 더하지 말고 먼저 관문 설계를 정한다 */
export const METADATA_ROUTE_ALLOW: Readonly<Record<string, string>> = {
  'src/app/icon.tsx': '앱 아이콘(정적 그림) — 데이터 없음',
  'src/app/apple-icon.tsx': '앱 아이콘(정적 그림) — 데이터 없음',
}
