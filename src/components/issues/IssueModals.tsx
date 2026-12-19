'use client'
import { CustomFieldDraft } from '@/components/fields/CustomFieldDraft'
import type { CustomValues } from '@/lib/domain/customFields'
import { parseCustomValues, validateCustomValues, validateCustomInsertValues, type FieldRowError } from '@/lib/domain/customFieldValues'
import { CustomFieldValuesEditor } from '@/components/fields/CustomFieldValuesEditor'
// 이슈 모달 3종 — 상세(진행 편집 포함) / 등록·수정 폼 / 삭제 확인.
// 공지 AnnouncementsView 의 3모달 구조를 파일 분리로 복제(스펙 §6).
// 진행 필드(상태·담당자·조치메모)는 멤버 전체, 전체 편집·삭제 버튼은 canEdit(작성자/pmo)만 노출 —
// 서버 액션이 같은 규칙을 재검증한다(UI 노출은 편의일 뿐 보안 경계가 아니다).
import { useEffect, useRef, useState, useTransition } from 'react'
import { dateOrderMessage } from '@/lib/i18n/dateOrder'
import Link from 'next/link'
import { IssueAreaSelect } from './IssueAreaSelect'
import { policyNeedsArea } from '@/lib/issues/idPolicy'
import { useRouter } from 'next/navigation'
import { AlertTriangle, ExternalLink, FileText, Pencil, Trash2 } from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { useModalDirty } from '@/lib/ui/useModalDirty'
import { useLocale } from '@/components/providers/LocaleProvider'
import {
  createIssue, deleteIssue, fetchIssueEntryContext, fetchIssueMajorProcesses, updateIssue, updateIssueProgress,
  type IssueActionResult, type IssueInput,
} from '@/app/actions/issues'
import { isOverdue, type Issue, type IssueSeverity } from '@/lib/domain/issues'
import { allowedTargets } from '@/lib/domain/issueWorkflow'
import { IssueStatusPill } from '@/components/ui/StatusPill'
import {
  ISSUE_MAJOR_NAME_MAX,
  ISSUE_MAJOR_NAME_NUMBERED_RE,
  ISSUE_OWNER_DEPARTMENT_MAX,
  ISSUE_RELATED_SYSTEM_MAX,
  ISSUE_RELATED_SYSTEMS_MAX,
  ISSUE_SOURCE_DETAIL_MAX,
  ISSUE_SUB_PROCESS_MAX,
  formatIssueMajorCode,
  type IssueMajorProcess,
  type IssueSourceType,
} from '@/lib/domain/issueAnalysis'
import { areaLabel, type IssueAreaRef } from '@/lib/domain/issueAreas'
import type { IssueEntryContext } from '@/lib/issues/context'
import { activeVocab, vocabLabel, vocabView, RESERVED_SOURCE, DEFAULT_ISSUE_STATUSES, type IssueStatusDef, type SeverityDef, type SourceDef } from '@/lib/settings/vocab'
import { sortByKoreanName } from '@/lib/domain/nameSort'
import { memberOptionView } from '@/lib/domain/memberPicker'
import { validateIssueDateRange } from '@/lib/domain/issueMinuteSource'
import { minuteSourceHref } from '@/lib/minutes/source'
import { useMinuteLinks } from '@/components/minutes/minuteLinks'
import { uploadIssueAttachments } from '@/lib/issues/uploadIssueAttachments'
import { IssueAssigneePicker } from './IssueAssigneePicker'
import { IssueAttachments } from './IssueAttachments'
import { IssueUpdates } from './IssueUpdates'
import type { ProjectMember } from '@/lib/domain/types'
import type { DictKey } from '@/lib/i18n/dict'

// 등록 설정 조회 실패 — 키로 두고 그리는 자리에서 푼다.
const ENTRY_CONTEXT_FAILED: DictKey = 'issue.entry.contextFailed'

function ErrorBox({ message }: { message: string }) {
  return (
    <div className="flex items-center gap-2 rounded-xl border border-danger/40 bg-danger-weak px-3 py-2.5 text-xs font-medium text-danger">
      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
      {message}
    </div>
  )
}


function SeverityChip({ severity, severities }: { severity: IssueSeverity; severities: readonly SeverityDef[] }) {
  const { t } = useLocale()
  const v = vocabView('issues.severities', severities, severity, t)
  return <span className={`chip ${v.chip}`}>{v.label}</span>
}

/** 새 이슈의 기본 심각도 — 활성 심각도의 가운데(rank 순 — 기본 어휘면 '보통'). 없으면 빈 값(서버가 거부한다) */
export function defaultSeverityOf(severities: readonly SeverityDef[]): string {
  const act = activeVocab(severities)
  return act[Math.floor((act.length - 1) / 2)]?.code ?? ''
}

/** 순서 무시 동등 비교 — 피커가 중복 없는 배열을 보장하므로 정렬 후 비교로 충분하다. */
function sameIds(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false
  const sa = [...a].sort(), sb = [...b].sort()
  return sa.every((v, i) => v === sb[i])
}

/** 모달 외부 생성 훅에서도 서버 액션과 같은 입력 정본을 사용한다. */
export type IssueFormInput = IssueInput

/** 신규 등록 폼의 선택적 초깃값. 지정하지 않은 값은 일반 신규 등록 기본값을 쓴다. */
export type IssueFormDraft = Omit<Partial<IssueFormInput>, 'analysis'> & { analysis?: Partial<NonNullable<IssueFormInput['analysis']>> | null }

/** 회의록 등 이슈가 파생된 원문을 폼에서 읽기 전용으로 확인하기 위한 표시 모델. */
export interface IssueSourcePreview {
  title: string
  date?: string | null
  excerpt: string
  /** 생략하면 공용 "회의록 원문" 번역을 사용한다. */
  label?: string
  /** 원문과 편집 가능한 정리 초안이 분리되어 있음을 안내한다. */
  organizedDraft?: boolean
  /** Mega/Sub Process 추천이 실제 AI 응답에 포함됐을 때만 표시한다. */
  classificationRecommended?: boolean
}

export type IssueCreateHandler = (
  projectId: string,
  input: IssueFormInput,
) => Promise<IssueActionResult>

interface IssueFormSeed {
  title: string
  body: string
  severity: IssueSeverity
  assigneeMemberIds: string[]
  startDate: string
  dueDate: string
  areaId: string | ''
  majorName: string
  subProcess: string
  ownerDepartment: string
  relatedSystems: string[]
  sourceType: IssueSourceType | ''
  sourceDetail: string
}

function sourcePreviewDetail(sourcePreview?: IssueSourcePreview): string {
  if (!sourcePreview) return ''
  return [sourcePreview.title.trim(), sourcePreview.date?.trim()].filter(Boolean).join(' · ')
}

function issueFormSeed(
  initial: Issue | null,
  draft?: IssueFormDraft,
  sourcePreview?: IssueSourcePreview,
): IssueFormSeed {
  if (initial) {
    return {
      title: initial.title,
      body: initial.body,
      severity: initial.severity,
      assigneeMemberIds: [...initial.assigneeMemberIds],
      startDate: initial.startDate ?? '',
      dueDate: initial.dueDate ?? '',
      areaId: initial.areaId ?? '',
      majorName: initial.majorName ?? '',
      subProcess: initial.subProcess,
      ownerDepartment: initial.ownerDepartment,
      relatedSystems: [...initial.relatedSystems],
      sourceType: initial.sourceType ?? (initial.minuteSources.length > 0 ? 'minutes' : ''),
      sourceDetail: initial.sourceDetail || (
        initial.minuteSources[0]
          ? [initial.minuteSources[0].minuteTitle, initial.minuteSources[0].minuteDate].filter(Boolean).join(' · ')
          : ''
      ),
    }
  }
  const minuteSource = sourcePreview !== undefined
  return {
    title: draft?.title ?? '',
    body: draft?.body ?? '',
    severity: draft?.severity ?? 'medium',
    assigneeMemberIds: [...(draft?.assigneeMemberIds ?? [])],
    startDate: draft?.startDate ?? '',
    dueDate: draft?.dueDate ?? '',
    areaId: draft?.areaId ?? '',
    majorName: draft?.analysis?.majorName ?? '',
    subProcess: draft?.analysis?.subProcess ?? '',
    ownerDepartment: draft?.analysis?.ownerDepartment ?? '',
    relatedSystems: [...(draft?.analysis?.relatedSystems ?? [])],
    sourceType: minuteSource
      ? 'minutes'
      : draft?.analysis?.sourceType === 'minutes' ? 'other' : (draft?.analysis?.sourceType ?? 'other'),
    sourceDetail: draft?.analysis?.sourceDetail?.trim() ? draft.analysis!.sourceDetail : sourcePreviewDetail(sourcePreview),
  }
}

/** 쉼표 입력을 API 정본(string[])으로 바꾼다. 공백·빈 토큰 제거 후 최초 순서를 보존해 중복 제거. */
export function normalizeRelatedSystems(raw: string): string[] {
  return [...new Set(raw.split(/[,，]/).map(value => value.trim()).filter(Boolean))]
}

function megaAreaName(id: string, areas: readonly IssueAreaRef[]): string {
  return areaLabel(areas.find(area => area.id === id), id)
}

export function IssueDetailModal({
  issue, members, memberName, canEdit, canWrite, currentUserId, isProjectAdmin, today, timeZone, areas = [], onClose, onEdit, onDelete,
  severities, sources, statuses, analysisVisible = true,
}: {
  issue: Issue | null
  /** 이슈 분석 모듈(issue_analysis)이 이 프로젝트에서 켜져 있는가 — 꺼져 있으면 분석서 칸(Major·Sub Process 등)을 그리지 않는다.
   *  이미 값이 있는 이슈는 그대로 보인다(끄기 전 입력을 숨기지 않는다). 영역은 이슈 코드의 축이라 모듈과 무관하게 보인다 */
  analysisVisible?: boolean
  /** 이 프로젝트의 심각도·출처(설정 어휘) */
  severities: readonly SeverityDef[]
  sources: readonly SourceDef[]
  /** 이 프로젝트의 표시 상태(SP5b — 설정 workflow.issue_statuses). 없으면 제품 기본 4정의 */
  statuses?: readonly IssueStatusDef[]
  areas?: readonly IssueAreaRef[]
  members: ProjectMember[]
  memberName: (id: string | null) => string | null
  /** 이슈 전체 편집·삭제 게이트(작성자 또는 프로젝트 관리자 이상). 이력 등록 권한과는 다른 축이다. */
  canEdit: boolean
  /** 프로젝트 멤버 이상 — 이력 등록 어포던스 기준. canEdit 을 재사용하면 남이 만든 이슈에
   *  일반 멤버가 경과를 못 쓴다(컴파일 에러가 없어 리뷰 전까지 드러나지 않는다). */
  canWrite: boolean
  currentUserId: string | null
  isProjectAdmin: boolean
  today: string
  /** 이력 시각의 시간대(프로젝트 calendar.timezone — 서버가 내려준다) */
  timeZone: string
  onClose: () => void
  onEdit: () => void
  onDelete: () => void
}) {
  const { t } = useLocale()
  const minutesBase = useMinuteLinks().list   // 원문 링크의 기준 경로 — 슬러그 워크스페이스(D38 ①), 범위가 없으면 영구 링크 형식
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [status, setStatus] = useState<string>('open')
  const [assignees, setAssignees] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)

  // 이슈 데이터가 갱신될 때마다 진행 편집 폼을 현재값으로 재베이스라인.
  // 부분 실패 경로(담당자 저장 실패)는 액션이 revalidate 를 하고 에러를 반환하므로,
  // 여기서 error 까지 지우면 새 RSC 커밋의 참조 갱신이 그 고지를 화면에서 소거한다 —
  // 에러 초기화는 아래 이펙트(대상 이슈 '전환' 시점)만 담당한다(리뷰 F2).
  useEffect(() => {
    if (!issue) return
    setStatus(issue.statusCode ?? issue.status)
    setAssignees(issue.assigneeMemberIds)
  }, [issue])
  const issueId = issue?.id
  useEffect(() => { setError(null) }, [issueId])

  // null 이면 닫힘 — 공지 ReadModal 관례(단일 Modal, open={item !== null}).
  const overdue = issue ? isOverdue(issue, today) : false
  const period = issue
    ? issue.startDate && issue.dueDate
      ? `${issue.startDate} → ${issue.dueDate}`
      : issue.startDate
        ? `${issue.startDate} → —`
        : issue.dueDate ?? t('issue.noDue')
    : ''
  // 선택지 = [현재, ...허용 전이](SP5b — 범주 전이표 + 같은 범주 자유 이동, 활성만). 판정은 DB 트리거가 최종으로 한다
  const statusDefs = statuses ?? DEFAULT_ISSUE_STATUSES
  const currentCode = issue ? (issue.statusCode ?? issue.status) : null
  const statusOptions: string[] = issue && currentCode
    ? [currentCode, ...allowedTargets(statusDefs, currentCode, issue.status).map(d => d.code)]
    : []
  const assigneesDirty = issue !== null && !sameIds(assignees, issue.assigneeMemberIds)
  const dirty = issue !== null && (status !== currentCode || assigneesDirty)
  const analysisMegaLabel = issue?.areaId ? megaAreaName(issue.areaId, areas) : '—'
  const analysisMajorLabel = issue?.majorName
    ? issue.areaId && issue.majorSeq
      ? `${formatIssueMajorCode(areas.find(area => area.id === issue.areaId)?.code ?? '?', issue.majorSeq)} · ${issue.majorName}`
      : issue.majorName
    : '—'
  const showAnalysisRows = analysisVisible || !!issue && !!(issue.majorName || issue.subProcess || issue.ownerDepartment || issue.relatedSystems.length || issue.sourceDetail)
  const analysisSourceLabel = issue?.sourceType ? vocabLabel('issues.sources', sources, issue.sourceType, t) : '—'

  // 표시용 담당자 칩 — 가나다순, 회의 상세 참석자 칩과 같은 표기(이름 · 팀코드).
  // 여러 명이 쉼표 나열로 좁은 그리드 칸에 들어가면 화면이 빡빡해져 전체 폭 칩 줄로 편다.
  // 조인 행은 멤버 삭제 시 cascade 로 사라지므로 이름 미해석('—')은 과도기뿐이다.
  // 외부 인력(kind==='external')·비활성 담당자는 배지로 드러낸다(선택기와 같은 표기).
  const memberById = new Map(members.map(m => [m.id, m]))
  const assigneeChips = issue
    ? sortByKoreanName(
      issue.assigneeMemberIds.map(id => {
        const m = memberById.get(id)
        const view = m ? memberOptionView(m) : null
        return { id, label: view?.label ?? (memberName(id) ?? '—'), badge: view?.badge ?? null }
      }),
      a => a.label,
    )
    : []

  function saveProgress() {
    if (!issue || !dirty) return
    const patch = {
      ...(currentCode && status !== currentCode ? { status, expectedStatus: currentCode } : {}),
      ...(assigneesDirty ? { assigneeMemberIds: assignees } : {}),
    }
    startTransition(async () => {
      const res = await updateIssueProgress(issue.id, patch)
      if (res.ok) {
        onClose()
        router.refresh()
      } else {
        setError(res.error ?? t('issue.err.saveFailed'))
        // CAS 충돌은 최신 데이터로 갱신해 재시도 기반을 맞춰준다
        if (res.conflict) router.refresh()
      }
    })
  }

  return (
    <Modal
      open={issue !== null}
      onClose={onClose}
      eyebrow={issue?.code}
      title={issue?.title ?? ''}
      size="lg"
      footer={
        // 좁으면(320px) 진행 저장이 다음 줄로 내려간다 — 한 줄에 두면 세 단추(한 줄 글자)가 모달 폭을 넘어 오른쪽 끝이 잘렸다(2026-12-17 반응형 점검)
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {canEdit && (
              <>
                <button onClick={onEdit} className="btn btn-ghost text-xs">
                  <Pencil className="h-3.5 w-3.5" />{t('issue.edit')}
                </button>
                <button onClick={onDelete} className="btn btn-ghost text-xs text-danger">
                  <Trash2 className="h-3.5 w-3.5" />{t('issue.delete.run')}
                </button>
              </>
            )}
          </div>
          {/* 조회 권한에는 진행 저장을 내지 않는다 — 눌러야 '권한 없음'을 알게 되던 것(2026-10-12 UAT PERM-11). 서버 가드는 그대로다 */}
          {canWrite && (
            <button onClick={saveProgress} disabled={pending || !dirty} className="btn btn-primary text-xs">
              {t('issue.detail.saveProgress')}
            </button>
          )}
        </div>
      }
    >
      {issue && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <IssueStatusPill category={issue.status} code={issue.statusCode} defs={statusDefs} />
            <SeverityChip severity={issue.severity} severities={severities} />
            {overdue && <span className="chip bg-danger-weak text-danger">{t('issue.overdueBadge')}</span>}
          </div>

          {/* 담당자는 그리드 밖 자기 줄 — 여러 명이면 한 칸 폭으로는 줄바꿈이 겹겹이 쌓인다 */}
          <div>
            <div className="text-meta font-semibold text-fg-muted">{t('issue.col.assignee')}</div>
            {assigneeChips.length === 0 ? (
              <div className="mt-0.5 text-sm text-fg">{t('issue.unassigned')}</div>
            ) : (
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {assigneeChips.map(a => (
                  <span key={a.id} className="chip bg-surface-subtle text-fg">
                    {a.label}{a.badge ? ` · ${a.badge}` : ''}
                  </span>
                ))}
              </div>
            )}
          </div>

          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-meta font-semibold text-fg-muted">{t('issue.col.period')}</dt>
              <dd className={`mt-0.5 tabular-nums ${overdue ? 'font-semibold text-danger' : 'text-fg'}`}>{period}</dd>
            </div>
            <div>
              <dt className="text-meta font-semibold text-fg-muted">{t('issue.detail.reporter')}</dt>
              <dd className="mt-0.5 text-fg">{issue.createdByName ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-meta font-semibold text-fg-muted">
                {issue.resolvedAt ? t('issue.detail.resolvedAt') : t('issue.detail.createdAt')}
              </dt>
              <dd className="mt-0.5 tabular-nums text-fg">{(issue.resolvedAt ?? issue.createdAt).slice(0, 10)}</dd>
            </div>
          </dl>

          {issue.body && (
            <div>
              <div className="mb-1 text-meta font-semibold text-fg-muted">{t('issue.detail.body')}</div>
              <p className="whitespace-pre-wrap [overflow-wrap:anywhere] text-sm leading-6 text-fg">{issue.body}</p>
            </div>
          )}

          {(showAnalysisRows || issue.areaId) && <section className="rounded-2xl border border-border bg-surface-subtle p-4">
            {showAnalysisRows && <div className="mb-3 text-meta font-semibold text-fg-muted">
              {t('issue.analysis.fieldsTitle')}
            </div>}
            {/* 자유 입력 칸(담당 부서·Major 이름 등)의 띄어쓰기 없는 긴 값이 열을 밀어 모달 폭을 넘지 않게 어디서든 줄을 바꾼다(2026-12-17 반응형 점검) */}
            <dl className="grid gap-x-4 gap-y-3 text-sm [overflow-wrap:anywhere] sm:grid-cols-2">
              <div>
                <dt className="text-meta font-semibold text-fg-muted">{t('issue.analysis.area')}</dt>
                <dd className="mt-0.5 text-fg">{analysisMegaLabel}</dd>
              </div>
              {showAnalysisRows && <><div>
                <dt className="text-meta font-semibold text-fg-muted">{t('issue.analysis.majorProcess')}</dt>
                <dd className="mt-0.5 text-fg">{analysisMajorLabel}</dd>
              </div>
              <div>
                <dt className="text-meta font-semibold text-fg-muted">{t('issue.analysis.subProcess')}</dt>
                <dd className="mt-0.5 whitespace-pre-wrap [overflow-wrap:anywhere] text-fg">{issue.subProcess || '—'}</dd>
              </div>
              <div>
                <dt className="text-meta font-semibold text-fg-muted">{t('issue.analysis.ownerDepartment')}</dt>
                <dd className="mt-0.5 text-fg">{issue.ownerDepartment || '—'}</dd>
              </div>
              <div>
                <dt className="text-meta font-semibold text-fg-muted">{t('issue.analysis.sourceType')}</dt>
                <dd className="mt-0.5 text-fg">{analysisSourceLabel}</dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-meta font-semibold text-fg-muted">{t('issue.analysis.relatedSystems')}</dt>
                <dd className="mt-1.5">
                  {issue.relatedSystems.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {issue.relatedSystems.map(system => (
                        <span key={system} className="chip bg-surface text-fg">{system}</span>
                      ))}
                    </div>
                  ) : '—'}
                </dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-meta font-semibold text-fg-muted">{t('issue.analysis.sourceDetail')}</dt>
                <dd className="mt-0.5 whitespace-pre-wrap [overflow-wrap:anywhere] text-fg">{issue.sourceDetail || '—'}</dd>
              </div></>}
            </dl>
          </section>}

          <CustomFieldValuesEditor rowId={issue.id} values={issue.custom} canEdit={canWrite} />

          {issue.minuteSources.length > 0 && (
            <section>
              <div className="mb-1.5 text-meta font-semibold text-fg-muted">
                {t('issue.source.minute')}
              </div>
              <div className="space-y-2">
                {issue.minuteSources.map(source => (
                  <div key={source.id} className="rounded-2xl border border-border bg-surface-subtle p-3">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <FileText className="h-3.5 w-3.5 text-action" aria-hidden />
                      {/* 긴 회의록 제목(띄어쓰기 없는 영문·파일명 꼴)이 카드 폭을 밀지 않게 줄을 바꾼다(2026-12-17 반응형 점검) */}
                      <span className="min-w-0 text-sm font-semibold text-fg [overflow-wrap:anywhere]">{source.minuteTitle}</span>
                      <span className="text-xs tabular-nums text-fg-muted">{source.minuteDate}</span>
                      <span className="chip bg-surface text-neutral">
                        {t('issue.source.version').replace('{n}', String(source.minuteVersionNo))}
                      </span>
                      <Link
                        href={minuteSourceHref(source.minuteId, {
                          blockIndex: source.blockIndex,
                          blockHash: source.blockHash,
                          bodyHash: source.bodyHash,
                        }, source.minuteVersionId, minutesBase)}
                        className="ml-auto inline-flex items-center gap-1 text-xs font-medium text-action hover:text-action-hover"
                      >
                        {t('issue.source.open')}<ExternalLink className="h-3.5 w-3.5" aria-hidden />
                      </Link>
                    </div>
                    <p className="mt-2 line-clamp-3 whitespace-pre-wrap [overflow-wrap:anywhere] text-xs leading-5 text-fg-secondary">
                      {source.excerpt}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* 첨부는 읽기 전용이다 — 다운로드는 로그인 사용자 전체에 열려 있고, 추가·삭제는 수정 폼에서 한다.
              진행 편집 블록 안이 아니라 그 앞에 둔다(푸터 '진행 저장' 버튼의 대상이 흐려지지 않게). */}
          <IssueAttachments issueId={issue.id} />

          {/* 이력은 진행 편집 블록 앞에 둔다 — 첨부와 같은 이유로 푸터 '진행 저장'의
              대상이 흐려지지 않게 한다. */}
          <IssueUpdates
            issueId={issue.id}
            canWrite={canWrite}
            currentUserId={currentUserId}
            isProjectAdmin={isProjectAdmin}
            members={members}
            timeZone={timeZone}
            statuses={statusDefs}
          />

          <div className="space-y-3 rounded-2xl border border-border bg-surface-subtle p-4">
            <div className="text-meta font-semibold text-fg-muted">{t('issue.detail.progress')}</div>
            {!canWrite && <p className="text-xs text-fg-muted">{t('issue.detail.readOnly')}</p>}
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1.5 block text-xs font-semibold text-fg-secondary">{t('issue.detail.status')}</span>
                <select className="app-input" value={status} onChange={e => setStatus(e.target.value)} disabled={!canWrite}>
                  {statusOptions.map(s => (
                    <option key={s} value={s}>{vocabLabel('workflow.issue_statuses', statusDefs, s, t)}</option>
                  ))}
                </select>
              </label>
            </div>
            {/* 다중 선택 피커는 셀렉트보다 키가 커서 반 칸에 안 들어간다 — 전체 폭 배치 */}
            <div>
              <span className="mb-1.5 block text-xs font-semibold text-fg-secondary">{t('issue.form.assignee')}</span>
              {canWrite
                ? <IssueAssigneePicker members={members} selected={assignees} onChange={setAssignees} />
                : assigneeChips.length > 0
                  ? <div className="flex flex-wrap gap-1.5">{assigneeChips.map(a => <span key={a.id} className="chip bg-surface text-fg-secondary">{a.label}</span>)}</div>
                  : <span className="text-xs text-fg-muted">—</span>}
            </div>
            {error && <ErrorBox message={error === ENTRY_CONTEXT_FAILED ? t(ENTRY_CONTEXT_FAILED) : error} />}
          </div>
        </div>
      )}
    </Modal>
  )
}

/** 'AI 추천 일치' 안내 문구 — 세 분류 필드(mega/major/sub)가 같은 마크업을 공유한다. */
/** 이슈 폼에서 검증 오류를 붙일 수 있는 칸 */
type IssueField = 'title' | 'dates' | 'area' | 'major' | 'sub' | 'owner' | 'systems' | 'sourceType' | 'sourceDetail'

/** 칸 바로 아래의 검증 오류 한 줄 */
function FieldError({ show, message }: { show: boolean; message: string | null }) {
  if (!show || !message) return null
  return <span role="alert" className="mt-1 block text-xs font-medium text-danger">{message}</span>
}

function AiRecommendedHint({ show, text }: { show: boolean; text: string }) {
  if (!show) return null
  return <p className="mt-1 text-meta leading-4 text-action">{text}</p>
}

export function IssueFormModal({
  open, onClose, projectId, workspaceId, initial, members, draft, sourcePreview, onCreate, onCreated, entryContext, canManage = false, supportsCustomFields = false,
}: {
  entryContext?: IssueEntryContext
  canManage?: boolean
  /** Custom create handlers opt in only when their atomic server write accepts custom values. */
  supportsCustomFields?: boolean
  open: boolean
  onClose: () => void
  projectId: string
  /** 첨부 저장 경로의 워크스페이스(서버 컴포넌트가 actor.projectWorkspace 에서 계산). null 이면 첨부를 올리지 않는다. */
  workspaceId: string | null
  initial: Issue | null
  members: ProjectMember[]
  /** 신규 등록에만 적용된다. 편집 모드에서는 initial 이 항상 우선한다. */
  draft?: IssueFormDraft
  /** 신규 등록에만 표시되는 읽기 전용 출처 카드. */
  sourcePreview?: IssueSourcePreview
  /** 신규 등록 저장을 원문 연결 등과 합성해야 할 때 기본 createIssue 대신 사용한다. */
  onCreate?: IssueCreateHandler
  /** 신규 등록 성공 응답에 id가 있을 때, DB가 확정한 체번 결과와 함께 한 번 호출된다. */
  onCreated?: (id: string, result: IssueActionResult) => void
}) {
  const { t } = useLocale()
  const [loadedContext, setLoadedContext] = useState<IssueEntryContext | null>(null)
  const context = entryContext ?? loadedContext
  const areas = context?.areas ?? []
  const [analysisEnabled, setAnalysisEnabled] = useState(false)
  const includeAnalysis = !!context && context.rules.analysis !== 'off' && analysisEnabled
  const areaRequired = !!context && (policyNeedsArea(context.policy) || includeAnalysis || (!initial && context.rules.analysis === 'required'))
  const showArea = !!context && (areaRequired || !!initial?.areaId || context.rules.analysis !== 'off')
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  // pending 렌더 전에 발생하는 빠른 연속 클릭도 막는다.
  const submittingRef = useRef(false)
  // 첨부 파일은 이 폼이 소유한다 — IssueAttachments 안에 두면 저장 성공 후 업로드를 await 하는
  // 코드(submit)가 값에 닿을 수 없다.
  const [pendingFiles, setPendingFiles] = useState<File[]>([])
  // 첨부 업로드가 부분 실패하면 모달을 닫지 않고 재시도하게 하는데, 그때 저장 버튼을 다시 누르면
  // createIssue 가 또 돌아 **같은 이슈가 두 건 생긴다.** 한 번 만들어진 id 를 여기 걸어 두고,
  // 이후의 저장은 생성을 건너뛰고 남은 첨부만 올린다.
  const createdIdRef = useRef<string | null>(null)
  const customDefs = context?.customFields ?? []
  const customEnabled = !onCreate || !!initial || supportsCustomFields
  const customCanAdmin = context?.canManageCustom ?? canManage
  const customWriteNeeded = customEnabled && (!!initial || createdIdRef.current === null)
  const [customBase,setCustomBase] = useState<CustomValues>({})
  const [customDraft,setCustomDraft] = useState<CustomValues>({})
  const [customReady,setCustomReady] = useState(false)
  const [customUnreadable,setCustomUnreadable] = useState(false)
  const [customStale,setCustomStale] = useState(false)
  const [customErrors,setCustomErrors] = useState<Record<string,FieldRowError>>({})
  const customSeen = useRef<string | null>(null)
  const customRow = useRef<string | null>(null)
  const customSignature = JSON.stringify(initial?.custom)
  const customDirty = JSON.stringify(customBase) !== JSON.stringify(customDraft)
  const adoptCustom = () => {
    const parsed = initial ? parseCustomValues(initial.custom === undefined && !customDefs.length ? {} : initial.custom) : {ok:true as const,value:{}}
    setCustomUnreadable(!parsed.ok)
    if (parsed.ok) {
      const seed = initial ? parsed.value : Object.fromEntries(customDefs.filter(d => d.required && d.active && (d.editable_by !== 'admin' || customCanAdmin) && d.default !== undefined)
        .map(d => [d.key,Array.isArray(d.default) ? [...d.default] : d.default])) as CustomValues
      setCustomBase(initial ? parsed.value : {});setCustomDraft(seed);setCustomErrors({});setCustomStale(false)
    }
    setCustomReady(true)
  }
  useEffect(() => {
    if (!open) {customRow.current=null;customSeen.current=null;setCustomReady(false);return}
    if (!context || !customEnabled) return
    const row=initial?.id ?? 'new'
    if (customRow.current !== row) {customRow.current=row;customSeen.current=customSignature ?? '';adoptCustom();return}
    if (customSeen.current === (customSignature ?? '')) return
    customSeen.current=customSignature ?? ''
    if (customDirty || pending || customStale) setCustomStale(true)
    else adoptCustom()
  // A changed server snapshot cannot erase a dirty draft; definitions are validated again on submit.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[open,context,customEnabled,initial?.id,customSignature,customDirty,pending,customStale])

  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [severity, setSeverity] = useState<IssueSeverity>('medium')
  const [assignees, setAssignees] = useState<string[]>([])
  const [startDate, setStartDate] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [areaId, setAreaId] = useState<string | ''>('')
  const needsAreaSetup = areaRequired && !(initial?.areaId && areaId === initial.areaId) && !areas.some(a => a.active)
  const [majorName, setMajorName] = useState('')
  const [majorOptions, setMajorOptions] = useState<IssueMajorProcess[]>([])
  const [subProcess, setSubProcess] = useState('')
  const [ownerDepartment, setOwnerDepartment] = useState('')
  const [relatedSystemsText, setRelatedSystemsText] = useState('')
  const [sourceType, setSourceType] = useState<IssueSourceType | ''>('')
  const [sourceDetail, setSourceDetail] = useState('')
  const [error, setError] = useState<string | null>(null)
  // 검증 오류가 난 칸(BUG-11) — 오류를 그 칸 바로 아래에 보이고 거기로 스크롤·초점을 옮긴다. 칸을 모르는 오류(서버 응답 등)는 아래 알림 상자로 간다.
  const [errorField, setErrorField] = useState<IssueField | null>(null)
  const [errorTick, setErrorTick] = useState(0)
  const formRef = useRef<HTMLDivElement>(null)
  const fail = (message: string, field: IssueField | null = null) => {
    setError(message); setErrorField(field); setErrorTick(n => n + 1)
  }
  /** 그 칸을 고치면 그 칸의 오류를 지운다 — 고친 뒤에도 옛 오류가 남지 않게(BUG-32 와 같은 관용구) */
  const edited = (field: IssueField) => { if (errorField === field) { setError(null); setErrorField(null) } }
  useEffect(() => {
    if (!errorTick) return
    const root = formRef.current
    const target = errorField
      ? root?.querySelector<HTMLElement>(`[data-issue-field="${errorField}"]`)
      : root?.querySelector<HTMLElement>('[data-issue-error]')
    // 모달 본문은 길다(첨부 영역 아래에 알림이 있었다) — 오류가 난 자리를 화면에 들인다
    target?.scrollIntoView?.({ block: 'center' })
    if (errorField) target?.focus?.({ preventScroll: true })
  }, [errorTick, errorField])
  const isEdit = initial !== null
  const attachScope = workspaceId ? { workspaceId, projectId } : null
  const minuteSourceLocked = (!isEdit && sourcePreview !== undefined)
    || (isEdit && (initial?.sourceType === 'minutes' || Boolean(initial?.minuteSources.length)))
  const megaLocked = isEdit && Boolean(initial?.codeAreaId)
  // 'AI 추천 일치' 판정 — 세 분류 필드가 공통 전제(신규 등록 + 추천 플래그 + Mega 일치)를
  // 각자 복제하다 한 곳만 고쳐져 조건이 어긋나는 것을 막기 위해 한 함수에 모은다.
  // Mega 자체는 '필드값 = areaId' 인 경우로 같은 판정을 지난다(코드에 공백이 없어 trim 은 무해).
  const matchesAiDraft = (draftValue: string | null | undefined, current: string): boolean => Boolean(
    !isEdit
    && sourcePreview?.classificationRecommended
    && draft?.areaId
    && areaId === draft.areaId
    && draftValue?.trim()
    && current.trim() === draftValue.trim(),
  )
  // 출처·심각도 선택지 = 설정의 활성 항목(B4). 회의록 출처는 원문 연결 경로에서만. 수정 중인 값이 비활성이면 그 값을 보존해 보인다(저장 시 서버가 거부)
  const sourceList = context?.vocab.sources ?? []
  const sourceOptions = activeVocab(sourceList).map(e => e.code).filter(type =>
    type !== RESERVED_SOURCE || minuteSourceLocked || initial?.sourceType === RESERVED_SOURCE)
  if (sourceType && !sourceOptions.includes(sourceType)) sourceOptions.push(sourceType)
  const severityList = context?.vocab.severities ?? []
  const severityOptions = activeVocab(severityList).map(e => e.code)
  if (severity && !severityOptions.includes(severity)) severityOptions.push(severity)
  // 호출부가 draft 객체/배열을 인라인으로 만들어도 매 렌더 입력을 덮어쓰지 않고,
  // 실제 초깃값 내용이 바뀌거나 모달이 다시 열릴 때만 폼을 재베이스라인한다.
  const seedKey = JSON.stringify(issueFormSeed(initial, draft, sourcePreview))
  const coreSeedSeen = useRef<string | null>(null)
  const coreRowSeen = useRef<string | null>(null)

  // 버릴 입력의 기준은 제목·내용·첨부다 — 분류 칸은 AI 추천이 열린 뒤에 채우므로 넣으면 손대지 않은 폼도 바뀐 것으로 읽힌다
  const formDirty = useModalDirty(open, { title, body, files: pendingFiles.length }, [initial])

  function closeIfIdle() {
    // 원자 생성 요청이 끝나기 전에 폼이 닫혔다가 다른 블록으로 다시 열리면, 이전
    // 성공 콜백이 새 폼을 닫거나 두 요청이 겹칠 수 있다. 저장 중에는 모든 닫기 경로를 막는다.
    if (submittingRef.current || pending) return
    onClose()
  }

  useEffect(() => {
    if (!open) {
      coreSeedSeen.current=null;coreRowSeen.current=null
      submittingRef.current = false
      // 첨부 state 는 여기(!open)에서만 비운다. 아래 open 분기는 seedKey 가 바뀔 때마다,
      // 즉 **모달이 열려 있는 중에도** 다시 도는데 거기서 비우면 사용자가 고른 파일이
      // 조용히 사라진다. IssuesView 는 이 모달을 항상 마운트해 두므로 명시적 리셋이 필요하다.
      setPendingFiles([])
      createdIdRef.current = null
      return
    }
    if (coreSeedSeen.current === seedKey) return
    coreSeedSeen.current=seedKey
    const sameRow=coreRowSeen.current === initial?.id
    coreRowSeen.current=initial?.id ?? null
    // A conflict refresh may change core props too. Keep the user's core draft with the custom draft.
    if (initial?.id && sameRow && (customDirty || customStale || pending)) return
    const seed = JSON.parse(seedKey) as IssueFormSeed
    setTitle(seed.title)
    setBody(seed.body)
    setSeverity(seed.severity)
    setAssignees(seed.assigneeMemberIds)
    setStartDate(seed.startDate)
    setDueDate(seed.dueDate)
    setAreaId(seed.areaId)
    setMajorName(seed.majorName)
    setSubProcess(seed.subProcess)
    setOwnerDepartment(seed.ownerDepartment)
    setRelatedSystemsText(seed.relatedSystems.join(', '))
    setSourceType(seed.sourceType)
    setSourceDetail(seed.sourceDetail)
    setError(null)
    setErrorField(null)
    submittingRef.current = false
  }, [open, seedKey, initial?.id, customDirty, customStale, pending])

  // Major 자동완성 후보 — 같은 이름 재사용이 기존 체번(02.01…)을 유지하는 핵심이라
  // 열 때마다 프로젝트의 정본 목록을 불러온다. 실패는 입력을 막지 않되 로그로 남긴다.
  useEffect(() => {
    if (!open || !projectId || !includeAnalysis) {
      setMajorOptions([])
      return
    }
    let cancelled = false
    fetchIssueMajorProcesses(projectId)
      .then(res => {
        if (cancelled) return
        if (res.ok && res.majors) {
          setMajorOptions(res.majors)
        } else {
          console.error('[IssueFormModal] Major Process 목록 로드 실패:', res.error ?? 'unknown')
          setMajorOptions([])
        }
      })
      .catch(cause => {
        if (cancelled) return
        console.error('[IssueFormModal] Major Process 목록 로드 실패:', cause)
        setMajorOptions([])
      })
    return () => { cancelled = true }
  }, [open, projectId, includeAnalysis])

  useEffect(() => {
    if (!open || entryContext) return
    let cancelled = false
    setLoadedContext(null)
    fetchIssueEntryContext(projectId).then(result => {
      if (cancelled) return
      if (result.ok) setLoadedContext(result.value)
      else { setError(result.error); setErrorField(null) }
    }).catch(() => { if (!cancelled) { setError(ENTRY_CONTEXT_FAILED); setErrorField(null) } })
    return () => { cancelled = true }
  }, [open, projectId, entryContext])
  // 새 이슈의 기본 심각도·출처가 이 프로젝트에서 비활성이면(기본 'medium'·'other') 문맥이 도착한 때 한 번 활성 값으로 맞춘다
  useEffect(() => {
    if (!open || !context || isEdit) return
    const sev = activeVocab(context.vocab.severities)
    setSeverity(cur => (sev.some(e => e.code === cur) ? cur : defaultSeverityOf(context.vocab.severities)))
    const src = activeVocab(context.vocab.sources).filter(e => e.code !== RESERVED_SOURCE)
    setSourceType(cur => (cur === '' || cur === RESERVED_SOURCE || src.some(e => e.code === cur) ? cur : (src[src.length - 1]?.code ?? '')))
  }, [open, context, isEdit])
  useEffect(() => {
    if (!open || !context) return
    setAnalysisEnabled(Boolean(initial?.majorId || draft?.analysis) || (!isEdit && context.rules.analysis === 'required'))
  }, [open, context, initial?.id, initial?.majorId, isEdit, draft?.analysis])

  function submit() {
    if (submittingRef.current || !context) return
    if (!title.trim()) {
      fail(t('issue.err.titleRequired'), 'title')
      return
    }
    if (!validateIssueDateRange(startDate || null, dueDate || null)) {
      fail(dateOrderMessage(t, { end: 'issue.form.due' }), 'dates')
      return
    }
    if (areaRequired && !areaId) {
      fail(t('issue.err.areaRequired'), 'area')
      return
    }
    const normalizedMajorName = majorName.trim()
    if (includeAnalysis && !normalizedMajorName) {
      fail(t('issue.err.majorRequired'), 'major')
      return
    }
    if (normalizedMajorName.length > ISSUE_MAJOR_NAME_MAX) {
      fail(t('issue.err.majorTooLong').replace('{n}', String(ISSUE_MAJOR_NAME_MAX)), 'major')
      return
    }
    if (ISSUE_MAJOR_NAME_NUMBERED_RE.test(normalizedMajorName)) {
      fail(t('issue.err.majorNumberedName'), 'major')
      return
    }
    const normalizedSubProcess = subProcess.trim()
    if (includeAnalysis && !normalizedSubProcess) {
      fail(t('issue.err.subProcessRequired'), 'sub')
      return
    }
    if (normalizedSubProcess.length > ISSUE_SUB_PROCESS_MAX) {
      fail(t('issue.err.subProcessTooLong').replace('{n}', String(ISSUE_SUB_PROCESS_MAX)), 'sub')
      return
    }
    const normalizedOwnerDepartment = ownerDepartment.trim()
    if (includeAnalysis && !normalizedOwnerDepartment) {
      fail(t('issue.err.ownerDepartmentRequired'), 'owner')
      return
    }
    if (normalizedOwnerDepartment.length > ISSUE_OWNER_DEPARTMENT_MAX) {
      fail(t('issue.err.ownerDepartmentTooLong').replace('{n}', String(ISSUE_OWNER_DEPARTMENT_MAX)), 'owner')
      return
    }
    const relatedSystems = normalizeRelatedSystems(relatedSystemsText)
    if (relatedSystems.length > ISSUE_RELATED_SYSTEMS_MAX) {
      fail(t('issue.err.relatedSystemsTooMany').replace('{n}', String(ISSUE_RELATED_SYSTEMS_MAX)), 'systems')
      return
    }
    if (relatedSystems.some(system => system.length > ISSUE_RELATED_SYSTEM_MAX)) {
      fail(t('issue.err.relatedSystemTooLong').replace('{n}', String(ISSUE_RELATED_SYSTEM_MAX)), 'systems')
      return
    }
    const normalizedSourceType = minuteSourceLocked ? 'minutes' : sourceType
    if (includeAnalysis && !normalizedSourceType) {
      fail(t('issue.err.sourceTypeRequired'), 'sourceType')
      return
    }
    if (normalizedSourceType === 'minutes' && !minuteSourceLocked && !isEdit) {
      fail(t('issue.err.minutesSourceOnly'), 'sourceType')
      return
    }
    const normalizedSourceDetail = sourceDetail.trim()
    if (normalizedSourceDetail.length > ISSUE_SOURCE_DETAIL_MAX) {
      fail(t('issue.err.sourceDetailTooLong').replace('{n}', String(ISSUE_SOURCE_DETAIL_MAX)), 'sourceDetail')
      return
    }
    if (customWriteNeeded && (!customReady || customUnreadable || customStale)) return
    const custom = customWriteNeeded ? (isEdit ? validateCustomValues(customDefs,customDraft,customBase,customCanAdmin)
      : validateCustomInsertValues(customDefs,customDraft,customCanAdmin)) : null
    if (custom && !custom.ok) {setCustomErrors(custom.errors);fail(t('issue.custom.checkValues'));return}
    const input: IssueFormInput = {
      ...(custom?.ok && customDefs.length ? {custom:custom.value,...(isEdit ? {expectedCustom:customBase} : {})} : {}),
      title: title.trim(),
      body,
      severity,
      assigneeMemberIds: assignees,
      startDate: startDate || null,
      dueDate: dueDate || null,
      areaId: areaId || null,
      analysis: includeAnalysis ? { majorName: normalizedMajorName,
      subProcess: normalizedSubProcess,
      ownerDepartment: normalizedOwnerDepartment,
      relatedSystems,
      sourceType: normalizedSourceType as IssueSourceType,
      sourceDetail: normalizedSourceDetail } : null,
    }
    submittingRef.current = true
    startTransition(async () => {
      let res: IssueActionResult
      // 첨부 실패로 남아 있는 재시도라면 이슈는 이미 만들어져 있다. 다시 만들면 같은 내용의
      // 이슈가 두 건 생긴다(회의록 경로는 원문 링크·토스트까지 중복된다).
      const alreadyCreated = !isEdit && createdIdRef.current !== null
      if (alreadyCreated) {
        res = { ok: true, id: createdIdRef.current! }
      } else {
        try {
          // 편집은 커스텀 생성 훅의 영향을 받지 않고 기존 권한 검증 액션을 그대로 사용한다.
          res = isEdit
            ? await updateIssue(initial!.id, input)
            : await (onCreate ?? createIssue)(projectId, input)
        } catch (cause) {
          submittingRef.current = false
          fail(cause instanceof Error && cause.message ? cause.message : t('issue.err.saveFailed'))
          return
        }
      }
      if (res.ok) {
        const createdId = res.id ?? res.issueId
        if (!isEdit && createdId) {
          createdIdRef.current = createdId
          // 생성은 이미 확정됐다. 알림 훅의 UI 오류가 재시도(중복 생성)로 이어지지 않게 분리한다.
          // 재시도 경로에서는 이미 한 번 불렀으므로 다시 부르지 않는다.
          if (!alreadyCreated) {
            try {
              onCreated?.(createdId, res)
            } catch (cause) {
              console.error('[IssueFormModal] onCreated callback failed:', cause)
            }
          }
          // 첨부는 여기서 await 한다 — onCreated 에 걸면 콜백이 반환되자마자 아래 onClose 가
          // 모달을 닫아 파일 state 가 사라진 뒤 업로드가 돈다. 그동안 pending 이 유지되어
          // 닫기 버튼이 막히는데, 업로드 중 창이 닫히지 않는 편이 낫다.
          if (pendingFiles.length > 0) {
            const up = attachScope
              ? await uploadIssueAttachments(attachScope, createdId, pendingFiles)
              : { ok: false as const, doneCount: 0, fileName: pendingFiles[0]!.name, reason: 'upload' as const, error: t('issue.err.attachNoScope') }
            if (!up.ok) {
              // 이슈는 이미 만들어졌다. 되돌리면 사용자가 입력을 통째로 잃으므로 되돌리지 않고,
              // 모달을 닫지 않아 재시도하게 한다. 성공 경로는 이 ref 를 해제하지 않으므로 직접 푼다.
              //
              // 성공분은 목록에서 걷어낸다 — 남은 것만 남겨야 재시도가 중복 업로드로 가지 않고,
              // 인덱스를 들고 다니지 않으므로 사용자가 목록을 편집해도 어긋나지 않는다.
              const rest = pendingFiles.slice(up.doneCount)
              setPendingFiles(rest)
              submittingRef.current = false
              fail(
                up.error
                  ? `${t('issue.err.attachUploadFailed').replace('{name}', up.fileName)} ${up.error}`
                  : t('issue.err.attachPartial').replace('{n}', String(rest.length)),
              )
              router.refresh()
              return
            }
          }
        }
        onClose()
        router.refresh()
      } else {
        submittingRef.current = false
        fail(res.error ?? t('issue.err.saveFailed'))
        if (res.conflict) {setCustomStale(true);router.refresh()}
      }
    })
  }

  return (
    <Modal
      open={open}
      onClose={closeIfIdle}
      dirty={formDirty && !pending}
      title={isEdit ? t('issue.edit') : t('issue.new')}
      size="lg"
      footer={
        <div className="flex w-full items-center justify-end gap-2">
          {!title.trim() && <span className="mr-auto text-xs text-fg-muted">{t('issue.form.saveHintTitle')}</span>}
          <button onClick={closeIfIdle} disabled={pending} className="btn btn-ghost text-xs">{t('issue.form.cancel')}</button>
          <button onClick={submit} data-guide={isEdit ? undefined : 'issues.form.save'} disabled={pending || submittingRef.current || !context || !title.trim() || needsAreaSetup || (customWriteNeeded && (!customReady || customUnreadable || customStale))} className="btn btn-primary text-xs">{t('issue.form.save')}</button>
        </div>
      }
    >
      <div ref={formRef} className="space-y-3">
        {!isEdit && sourcePreview && (
          <section
            aria-label={t('issue.analysis.minuteAutoLinked')}
            className="rounded-2xl border border-border bg-surface-subtle p-4"
          >
            <div className="flex flex-wrap items-center gap-1.5 text-meta font-semibold text-fg-muted">
              <FileText className="h-3.5 w-3.5" aria-hidden="true" />
              {t('issue.analysis.minuteAutoLinked')}
              {sourcePreview.label && <span className="chip bg-surface text-neutral">{sourcePreview.label}</span>}
            </div>
            <div className="mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <p className="text-sm font-semibold text-fg">{sourcePreview.title}</p>
              {sourcePreview.date && <time className="text-xs tabular-nums text-fg-muted">{sourcePreview.date}</time>}
            </div>
            <p className="mt-2 whitespace-pre-wrap break-words text-xs leading-5 text-fg-secondary">
              {sourcePreview.excerpt}
            </p>
            {sourcePreview.organizedDraft && (
              <p className="mt-2 border-t border-border pt-2 text-meta leading-5 text-action">
                {t('issue.analysis.organizedDraft')}
              </p>
            )}
            {sourcePreview.classificationRecommended && (
              <p className="mt-1 text-meta leading-5 text-action">
                {t('issue.analysis.classificationRecommended')}
              </p>
            )}
          </section>
        )}
        <label className="block">
          <span className="mb-1.5 block text-xs font-semibold text-fg-secondary">{t('issue.form.title')} *</span>
          <input className="app-input" data-issue-field="title" data-guide={isEdit ? undefined : 'issues.form.title'} aria-invalid={errorField === 'title' || undefined} value={title} onChange={e => { setTitle(e.target.value); edited('title') }} placeholder={t('issue.form.titlePh')} maxLength={200} />
          <FieldError show={errorField === 'title'} message={error} />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-xs font-semibold text-fg-secondary">{t('issue.form.body')}</span>
          <textarea className="app-textarea min-h-[220px] resize-y" value={body} onChange={e => setBody(e.target.value)} placeholder={t('issue.form.bodyPh')} maxLength={20_000} />
        </label>
        {context && (showArea || context.rules.analysis !== 'off') && <section className="space-y-3 rounded-2xl border border-border bg-surface-subtle p-4">
          <div>
            <h3 className="text-xs font-bold text-fg">{t(context.rules.analysis === 'off' ? 'issue.analysis.area' : 'issue.analysis.fieldsTitle')}</h3>
            {context.rules.analysis !== 'off' && <p className="mt-0.5 text-meta leading-5 text-fg-muted">{t('issue.analysis.fieldsDesc')}</p>}
          </div>
          {showArea && <div data-issue-field="area" tabIndex={-1} className="outline-none">
            <IssueAreaSelect areas={areas} value={areaId} onChange={v => { setAreaId(v); edited('area') }} required={areaRequired} disabled={megaLocked} canManage={canManage} projectId={projectId} />
            <FieldError show={errorField === 'area'} message={error} />
          </div>}
          <AiRecommendedHint show={matchesAiDraft(draft?.areaId, areaId)} text={t('issue.analysis.areaRecommended').replace('{code}', areas.find(a => a.id === draft?.areaId)?.code ?? '')} />
          {/* 누르는 자리는 라벨 전체 — 글줄 높이(16px)만이면 손가락으로 맞히기 어려워 24px 를 지킨다(2026-12-17 반응형 점검) */}
          {(context?.rules.analysis === 'optional' || (context?.rules.analysis === 'required' && isEdit && !initial?.majorId)) && <label className="flex min-h-6 items-center gap-2 text-xs"><input type="checkbox" checked={analysisEnabled} onChange={e => setAnalysisEnabled(e.target.checked)} />{t('issue.analysis.enableFields')}</label>}
          {includeAnalysis && <fieldset className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1.5 block text-xs font-semibold text-fg-secondary">{t('issue.analysis.majorProcess')}</span>
              <input
                className="app-input"
                value={majorName}
                required
                maxLength={ISSUE_MAJOR_NAME_MAX}
                list="issue-major-process-options"
                data-issue-field="major"
                aria-invalid={errorField === 'major' || undefined}
                onChange={e => { setMajorName(e.target.value); edited('major') }}
                placeholder={t('issue.analysis.majorProcessPh')}
              />
              <FieldError show={errorField === 'major'} message={error} />
              {/* 같은 이름 재사용 = 기존 번호 유지가 체번 계약의 핵심이라, 선택된 Mega의
                  정본 목록(02.01 · 이름)을 자동완성으로 보여 준다. Mega 미선택 상태에서
                  타 Mega 후보를 골라 엉뚱한 영역에 신규 체번되는 것을 막기 위해 후보는
                  Mega 선택 후에만 노출한다. */}
              <datalist id="issue-major-process-options">
                {(areaId ? majorOptions.filter(major => major.areaId === areaId) : [])
                  .map(major => (
                    <option key={major.id} value={major.name}>
                      {`${formatIssueMajorCode(areas.find(area => area.id === major.areaId)?.code ?? '?', major.majorSeq)} · ${major.name}`}
                    </option>
                  ))}
              </datalist>
              <span className="mt-1 block text-meta leading-4 text-fg-muted">
                {t('issue.analysis.majorProcessHint')}
              </span>
              <AiRecommendedHint
                show={matchesAiDraft(draft?.analysis?.majorName, majorName)}
                text={t('issue.analysis.majorProcessRecommended')}
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-semibold text-fg-secondary">{t('issue.analysis.subProcess')}</span>
              <input
                className="app-input"
                value={subProcess}
                required
                maxLength={ISSUE_SUB_PROCESS_MAX}
                data-issue-field="sub"
                aria-invalid={errorField === 'sub' || undefined}
                onChange={e => { setSubProcess(e.target.value); edited('sub') }}
                placeholder={t('issue.analysis.subProcessPh')}
              />
              <FieldError show={errorField === 'sub'} message={error} />
              <AiRecommendedHint
                show={matchesAiDraft(draft?.analysis?.subProcess, subProcess)}
                text={t('issue.analysis.subProcessRecommended')}
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-semibold text-fg-secondary">{t('issue.analysis.ownerDepartment')}</span>
              <input
                className="app-input"
                value={ownerDepartment}
                required
                maxLength={ISSUE_OWNER_DEPARTMENT_MAX}
                data-issue-field="owner"
                aria-invalid={errorField === 'owner' || undefined}
                onChange={e => { setOwnerDepartment(e.target.value); edited('owner') }}
                placeholder={t('issue.analysis.ownerDepartmentPh')}
              />
              <FieldError show={errorField === 'owner'} message={error} />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-semibold text-fg-secondary">
                {t('issue.analysis.relatedSystems')} <span className="font-normal text-fg-muted">{t('issue.analysis.optional')}</span>
              </span>
              <input
                className="app-input"
                value={relatedSystemsText}
                data-issue-field="systems"
                aria-invalid={errorField === 'systems' || undefined}
                onChange={e => { setRelatedSystemsText(e.target.value); edited('systems') }}
                placeholder={t('issue.analysis.relatedSystemsPh')}
              />
              <FieldError show={errorField === 'systems'} message={error} />
              <span className="mt-1 block text-meta leading-4 text-fg-muted">{t('issue.analysis.relatedSystemsHint')}</span>
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-semibold text-fg-secondary">{t('issue.analysis.sourceType')}</span>
              <select
                className="app-input"
                value={sourceType}
                disabled={minuteSourceLocked}
                required
                aria-describedby={minuteSourceLocked ? 'issue-source-locked' : undefined}
                data-issue-field="sourceType"
                aria-invalid={errorField === 'sourceType' || undefined}
                onChange={e => { setSourceType(e.target.value as IssueSourceType | ''); edited('sourceType') }}
              >
                <option value="">{t('issue.analysis.sourceTypePlaceholder')}</option>
                {sourceOptions.map(type => (
                  <option key={type} value={type}>{vocabLabel('issues.sources', sourceList, type, t)}</option>
                ))}
              </select>
              <FieldError show={errorField === 'sourceType'} message={error} />
              {minuteSourceLocked && (
                <p id="issue-source-locked" className="mt-1 text-meta leading-4 text-action">
                  {t('issue.analysis.minuteAutoLinked')}
                </p>
              )}
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-semibold text-fg-secondary">
                {t('issue.analysis.sourceDetail')} <span className="font-normal text-fg-muted">{t('issue.analysis.optional')}</span>
              </span>
              <input
                className="app-input"
                value={sourceDetail}
                maxLength={ISSUE_SOURCE_DETAIL_MAX}
                data-issue-field="sourceDetail"
                aria-invalid={errorField === 'sourceDetail' || undefined}
                onChange={e => { setSourceDetail(e.target.value); edited('sourceDetail') }}
                placeholder={t('issue.analysis.sourceDetailPh')}
              />
              <FieldError show={errorField === 'sourceDetail'} message={error} />
            </label>
          </fieldset>}
        </section>}
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold text-fg-secondary">{t('issue.form.severity')}</span>
            <select className="app-input" value={severity} onChange={e => setSeverity(e.target.value as IssueSeverity)}>
              {severityOptions.map(s => (
                <option key={s} value={s}>{vocabLabel('issues.severities', severityList, s, t)}</option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold text-fg-secondary">{t('issue.form.start')}</span>
            <input
              type="date"
              className="app-input"
              value={startDate}
              max={dueDate || undefined}
              data-issue-field="dates"
              aria-invalid={errorField === 'dates' || undefined}
              onChange={e => { setStartDate(e.target.value); edited('dates') }}
            />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold text-fg-secondary">{t('issue.form.due')}</span>
            <input
              type="date"
              className="app-input"
              value={dueDate}
              min={startDate || undefined}
              aria-invalid={errorField === 'dates' || undefined}
              onChange={e => { setDueDate(e.target.value); edited('dates') }}
            />
          </label>
        </div>
        <FieldError show={errorField === 'dates'} message={error} />
        {/* 다중 선택 피커는 셀렉트보다 키가 커서 그리드 한 칸에 안 들어간다 — 전체 폭 배치 */}
        <div>
          <span className="mb-1.5 block text-xs font-semibold text-fg-secondary">{t('issue.form.assignee')}</span>
          <IssueAssigneePicker members={members} selected={assignees} onChange={setAssignees} />
        </div>
        <p className="text-meta text-fg-muted">{t('issue.form.dueHint')}</p>
        {customEnabled && customUnreadable && <p role="alert" className="text-xs text-danger">{t('issue.custom.unreadable')}</p>}
        {customEnabled && customReady && !customUnreadable && <CustomFieldDraft defs={customDefs} values={customDraft} base={customBase} canAdmin={customCanAdmin} creating={!isEdit} disabled={pending || createdIdRef.current !== null} errors={customErrors}
          onChange={(key,value)=>{setCustomDraft(prev=>{const next={...prev};if(value===undefined)delete next[key];else next[key]=value;return next});setCustomErrors({})}} />}
        {customEnabled && customStale && <div className="space-y-2">
          <p role="alert" className="text-xs text-danger">{t('issue.custom.changed')}</p>
          <button type="button" disabled={pending} className="btn btn-ghost text-xs" onClick={adoptCustom}>{t('issue.custom.discardDraft')}</button>
        </div>}
        {/* 수정 폼은 이슈가 이미 있으니 고르는 즉시 올린다. 등록 폼은 id 가 없어 담아만 두고,
            저장이 성공한 뒤 submit() 이 발급된 id 로 올린다. */}
        <IssueAttachments
          issueId={isEdit ? initial!.id : null}
          editable
          pending={isEdit ? undefined : pendingFiles}
          onPendingChange={setPendingFiles}
          disabled={pending}
          scope={attachScope}
        />
        {/* 칸을 아는 오류는 그 칸 아래에 이미 보인다 — 여기는 칸을 모르는 오류만(서버 응답·첨부) */}
        {error && !errorField && <div data-issue-error><ErrorBox message={error === ENTRY_CONTEXT_FAILED ? t(ENTRY_CONTEXT_FAILED) : error} /></div>}
      </div>
    </Modal>
  )
}

export function DeleteIssueModal({ issue, onClose }: { issue: Issue | null; onClose: () => void }) {
  const { t } = useLocale()
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)

  useEffect(() => { setError(null) }, [issue])

  function run() {
    if (!issue) return
    startTransition(async () => {
      const res = await deleteIssue(issue.id)
      if (res.ok) {
        onClose()
        router.refresh()
      } else {
        setError(res.error ?? t('issue.err.deleteFailed'))
      }
    })
  }

  return (
    <Modal
      open={issue !== null}
      onClose={onClose}
      title={t('issue.delete.title')}
      footer={
        <div className="flex w-full items-center justify-end gap-2">
          <button onClick={onClose} className="btn btn-ghost text-xs">{t('issue.delete.cancel')}</button>
          <button onClick={run} disabled={pending} className="btn btn-primary bg-danger text-xs">{t('issue.delete.run')}</button>
        </div>
      }
    >
      <div className="space-y-3">
        <p className="text-sm text-fg">{t('issue.delete.confirmPrefix')}</p>
        {issue && (
          <p className="rounded-xl border border-border bg-surface-subtle px-3 py-2 text-sm font-medium text-fg [overflow-wrap:anywhere]">
            {issue.code} {issue.title}
          </p>
        )}
        {error && <ErrorBox message={error === ENTRY_CONTEXT_FAILED ? t(ENTRY_CONTEXT_FAILED) : error} />}
      </div>
    </Modal>
  )
}
