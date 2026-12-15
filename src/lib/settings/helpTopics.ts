/**
 * 설정 도움말의 주제 목록(스펙 2026-12-16-settings-help-design §3·§4) — 주제 하나가 '사용자가 한 번에 정하는 것' 하나다.
 * 주제 → 이름·설명의 사전 키, 이어진 설정 키, 매뉴얼의 절. 설정을 새로 만들면 여기에도 이어야 한다(tests/settings/help-topics.test.ts).
 * 같은 설정이 두 범위에 있으면(달력·회의록 첨부) 주제도 따로다 — 바꿨을 때 달라지는 것이 다르기 때문이다.
 */
import type { DictKey } from '@/lib/i18n/dict'
import type { settingsHelpKo } from '@/lib/i18n/dict/settingsHelp'
import { headingSlug } from '@/lib/manual/parse'
import type { SettingKey } from './registry'

export type HelpChapter = 'project-admin' | 'workspace-admin'
export interface HelpTopic {
  titleKey: DictKey
  bodyKey: DictKey
  keys: readonly SettingKey[]
  /** section = 매뉴얼의 절 제목 그대로 */
  manual: { chapter: HelpChapter; section: string }
}

type IdOf<K> = K extends `settings.help.${infer Id}` ? Id : never
/** 주제 id = 도움말 사전의 키에서 접두를 뺀 것 — 사전 전체(DictKey)에서 뽑지 않는다(키가 수천이라 타입 검사가 무거워진다) */
export type HelpTopicId = Extract<IdOf<keyof typeof settingsHelpKo>, `${'project' | 'workspace'}.${string}`>

const topic = (id: HelpTopicId, titleKey: DictKey, keys: readonly SettingKey[], chapter: HelpChapter, section: string): HelpTopic =>
  ({ titleKey, bodyKey: `settings.help.${id}` as DictKey, keys, manual: { chapter, section } })

export const HELP_TOPICS: Readonly<Record<HelpTopicId, HelpTopic>> = {
  'project.core-info': topic('project.core-info', 'settings.coreInfoTitle', [], 'project-admin', '이름·설명·기간 바꾸기'),
  'project.milestone': topic('project.milestone', 'settings.core.milestone_keywords.label', ['core.milestone_keywords'], 'project-admin', '마일스톤 키워드 정하기'),
  'project.levels': topic('project.levels', 'pages.projSettings.levelsTitle', ['core.level_labels'], 'project-admin', 'WBS 단계 이름 정하기'),
  'project.extra-axis': topic('project.extra-axis', 'settings.core.extra_axis_label.label', ['core.extra_axis_label'], 'project-admin', '추가 축 이름 바꾸기'),
  'project.thresholds': topic('project.thresholds', 'settings.dashboard.thresholds.title', ['dashboard.due_soon_days', 'dashboard.delayed_red_count'], 'project-admin', '대시보드 판정 기준 바꾸기'),
  'project.privacy': topic('project.privacy', 'settings.privacyTitle', [], 'project-admin', '공개 범위 바꾸기'),
  'project.import-export': topic('project.import-export', 'settings.importExportTitle', ['wbs.excel_profile'], 'project-admin', 'WBS를 엑셀로 가져오기'),
  'project.assistant-index': topic('project.assistant-index', 'settings.assistantTitle', [], 'project-admin', 'AI 어시스턴트 색인 관리'),
  'project.modules': topic('project.modules', 'pages.projSettings.nav.modules', ['modules.enabled'], 'project-admin', '기능 켜고 끄기'),
  'project.views-default': topic('project.views-default', 'settings.views.default.label', ['views.default'], 'project-admin', '작업 계획 기본 보기'),
  'project.teams': topic('project.teams', 'pages.projSettings.teamsTitle', [], 'project-admin', '팀 관리'),
  'project.weekly-areas': topic('project.weekly-areas', 'pages.projSettings.areasTitle', [], 'project-admin', '업무영역 관리'),
  'project.issue-areas': topic('project.issue-areas', 'settings.issueAreas.title', [], 'project-admin', '이슈 영역'),
  'project.issue-code': topic('project.issue-code', 'settings.issues.policy.title', ['issues.id_policy', 'issues.analysis'], 'project-admin', '이슈 코드·분석 규칙'),
  'project.attachments': topic('project.attachments', 'settings.minutes.attachments.label', ['minutes.attachments'], 'project-admin', '회의록 첨부 정책'),
  'project.auto-file': topic('project.auto-file', 'settings.minutes.auto_file_by_path.label', ['minutes.auto_file_by_path'], 'project-admin', '외부 업로드 폴더 자동 정리'),
  'project.attendance-types': topic('project.attendance-types', 'settings.attendance.types.label', ['attendance.types'], 'project-admin', '용어와 분류 고치기'),
  'project.meeting-categories': topic('project.meeting-categories', 'settings.meetings.categories.label', ['meetings.categories'], 'project-admin', '용어와 분류 고치기'),
  'project.issue-severities': topic('project.issue-severities', 'settings.issues.severities.label', ['issues.severities'], 'project-admin', '용어와 분류 고치기'),
  'project.issue-sources': topic('project.issue-sources', 'settings.issues.sources.label', ['issues.sources'], 'project-admin', '용어와 분류 고치기'),
  'project.issue-causes': topic('project.issue-causes', 'settings.issues.cause_categories.label', ['issues.cause_categories'], 'project-admin', '용어와 분류 고치기'),
  'project.forms': topic('project.forms', 'pages.projSettings.formsTitle', ['forms.weekly_report_pptx', 'forms.weekly_report_xlsx', 'forms.issue_analysis_pptx', 'forms.wbs_export_xlsx'], 'project-admin', '보고서 양식 올리기'),
  'project.weekly-columns': topic('project.weekly-columns', 'settings.weekly.columns.label', ['weekly.columns'], 'project-admin', '주간보고 작성 항목 정하기'),
  'project.custom-fields': topic('project.custom-fields', 'pages.projSettings.nav.fields', ['fields.wbs_item', 'fields.issue', 'fields.weekly_row'], 'project-admin', '추가 필드 만들기'),
  'project.issue-statuses': topic('project.issue-statuses', 'settings.workflow.issue_statuses.label', ['workflow.issue_statuses'], 'project-admin', '이슈 상태'),
  'project.stage-labels': topic('project.stage-labels', 'settings.workflow.wbs_stage_labels.label', ['workflow.wbs_stage_labels'], 'project-admin', '단계 이름 고치기'),
  'project.approval-steps': topic('project.approval-steps', 'settings.workflow.approval_steps.label', ['workflow.approval_steps', 'workflow.approval_distinct_approvers'], 'project-admin', '승인 단계와 승인자 정하기'),
  'project.predecessor-gate': topic('project.predecessor-gate', 'settings.workflow.predecessor_gate.label', ['workflow.predecessor_gate'], 'project-admin', '승인 단계와 승인자 정하기'),
  'project.stage-credits': topic('project.stage-credits', 'settings.creditsTitle', ['workflow.stage_credits', 'workflow.credit_policy'], 'project-admin', '에이전트 크레딧'),
  'project.week-start': topic('project.week-start', 'settings.weekStart.label', ['calendar.week_start'], 'project-admin', '주 시작·근무 요일·시간대'),
  'project.working-days': topic('project.working-days', 'settings.calendar.working_days.label', ['calendar.working_days'], 'project-admin', '주 시작·근무 요일·시간대'),
  'project.timezone': topic('project.timezone', 'settings.calendar.timezone.label', ['calendar.timezone'], 'project-admin', '주 시작·근무 요일·시간대'),
  'project.base-date': topic('project.base-date', 'settings.baseDateHeading', [], 'project-admin', '공정율 기준일'),
  'project.date-exceptions': topic('project.date-exceptions', 'settings.holidaysHeading', [], 'project-admin', '날짜 예외(휴무와 근무)'),
  'workspace.name': topic('workspace.name', 'platform.ws.nameField.label', [], 'workspace-admin', '워크스페이스 이름 바꾸기'),
  'workspace.product-name': topic('workspace.product-name', 'pages.wsSettings.field.productName.label', ['branding.product_name'], 'workspace-admin', '제품 이름과 메일 발신 이름'),
  'workspace.mail-from-name': topic('workspace.mail-from-name', 'pages.wsSettings.field.mailFromName.label', ['branding.mail_from_name'], 'workspace-admin', '제품 이름과 메일 발신 이름'),
  'workspace.logo': topic('workspace.logo', 'settings.branding.logo.label', ['branding.logo'], 'workspace-admin', '로고 올리기'),
  'workspace.accent': topic('workspace.accent', 'settings.branding.accent.label', ['branding.accent'], 'workspace-admin', '강조색 정하기'),
  'workspace.ai-enabled': topic('workspace.ai-enabled', 'pages.wsSettings.field.aiEnabled.label', ['ai.enabled'], 'workspace-admin', 'AI 기능 켜고 끄기'),
  'workspace.modules-allowed': topic('workspace.modules-allowed', 'settings.modules.allowed.label', ['modules.allowed'], 'workspace-admin', '쓸 수 있는 기능의 범위'),
  'workspace.mail': topic('workspace.mail', 'pages.wsSettings.mailTitle', [], 'workspace-admin', '메일 발송 설정'),
  'workspace.invite-domains': topic('workspace.invite-domains', 'pages.wsSettings.field.inviteDomains.label', ['invites.allowed_domains'], 'workspace-admin', '초대 허용 도메인'),
  'workspace.week-start': topic('workspace.week-start', 'settings.weekStart.label', ['calendar.week_start'], 'workspace-admin', '시간대와 근무 요일과 주 시작'),
  'workspace.working-days': topic('workspace.working-days', 'settings.calendar.working_days.label', ['calendar.working_days'], 'workspace-admin', '시간대와 근무 요일과 주 시작'),
  'workspace.timezone': topic('workspace.timezone', 'settings.calendar.timezone.label', ['calendar.timezone'], 'workspace-admin', '시간대와 근무 요일과 주 시작'),
  'workspace.attachments': topic('workspace.attachments', 'settings.minutes.attachments.label', ['minutes.attachments'], 'workspace-admin', '회의록 첨부 정책'),
  'workspace.root-folders': topic('workspace.root-folders', 'settings.minutes.root_folders.label', ['minutes.root_folders'], 'workspace-admin', '회의록 폴더 방식'),
  'workspace.menu': topic('workspace.menu', 'pages.wsSettings.menuTitle', ['navigation.menu'], 'workspace-admin', '메뉴 이름과 순서 바꾸기'),
  'workspace.portal-widgets': topic('workspace.portal-widgets', 'settings.portal.widgets.label', ['portal.widgets'], 'workspace-admin', '홈 위젯 정하기'),
  'workspace.notify': topic('workspace.notify', 'settings.notify.policy.label', ['notify.policy'], 'workspace-admin', '알림 정책'),
  'workspace.local-drafts': topic('workspace.local-drafts', 'settings.security.local_drafts.label', ['security.local_drafts'], 'workspace-admin', '보안과 로컬 초안'),
}

/** 매뉴얼의 그 절로 가는 주소 — 앵커는 매뉴얼 화면과 같은 함수로 만든다 */
export function helpHref(id: HelpTopicId): string {
  const { chapter, section } = HELP_TOPICS[id].manual
  return `/help/${chapter}#${encodeURIComponent(headingSlug(section))}`
}

/** 설명 글 요소의 id — 그 설정의 입력·묶음이 aria-describedby 로 가리킨다 */
export function helpBodyId(id: HelpTopicId): string {
  return `help-${id.replace('.', '-')}`
}
