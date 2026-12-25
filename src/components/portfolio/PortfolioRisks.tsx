'use client'
import dynamic from 'next/dynamic'
import { useRouter } from 'next/navigation'
import { useRef, useState } from 'react'
import { ShieldAlert } from 'lucide-react'
import { createIssueFromRisk, fetchIssueProjectMembers, type IssueActionResult, type IssueInput } from '@/app/actions/issues'
import { NavigationLink as Link } from '@/components/app/NavigationLink'
import { useLocale } from '@/components/providers/LocaleProvider'
import { MiniEmpty } from '@/components/dashboard/bits'
import { SIGNAL_META } from '@/components/dashboard/signalStyle'
import { SectionCard } from '@/components/ui/SectionCard'
import { IssueStatusPill } from '@/components/ui/StatusPill'
import { useToast } from '@/components/ui/Toast'
import { wbsItemHref } from '@/lib/ai/chat/deep-links'
import type { BoardIssue, BoardLine, RiskBoard, RiskGroup } from '@/lib/domain/portfolioActions'
import type { ProjectMember } from '@/lib/domain/types'
import { fill } from '@/lib/i18n/translate'
import { shortDate } from './dates'

const IssueFormModal = dynamic(() => import('@/components/issues/IssueModals').then((m) => m.IssueFormModal))

type FormTarget = { group: RiskGroup; line: BoardLine; members: ProjectMember[] }
const lineId = (g: RiskGroup, l: BoardLine) => `${g.projectId}|${l.key}`

/** 위험과 조치 — 프로젝트별로 위험 한 줄에 이유·근거 작업·이슈 상태. 등록은 이슈 화면과 같은 폼을 연다 */
export function PortfolioRisks({ board, workspaceId, issuesFailed }: { board: RiskBoard; workspaceId: string; issuesFailed: boolean }) {
  const { t } = useLocale()
  const { toast } = useToast()
  const router = useRouter()
  const [form, setForm] = useState<FormTarget | null>(null)
  const [opening, setOpening] = useState<string | null>(null)
  const [failed, setFailed] = useState<{ id: string; message: string } | null>(null)
  const latest = useRef(0)

  // 담당자 후보는 누를 때 읽는다 — 프로젝트마다 명단을 미리 싣지 않는다. 읽는 사이 다른 줄을 누르면 나중 것만 연다
  async function openForm(group: RiskGroup, line: BoardLine) {
    const id = lineId(group, line), mine = ++latest.current
    setOpening(id); setFailed(null)
    try {
      const r = await fetchIssueProjectMembers(group.projectId)
      if (mine !== latest.current) return
      if (r.ok && r.members) setForm({ group, line, members: r.members })
      else setFailed({ id, message: r.error ?? t('pf.risk.openFailed') })
    } catch {
      if (mine === latest.current) setFailed({ id, message: t('pf.risk.openFailed') })
    } finally {
      if (mine === latest.current) setOpening(null)
    }
  }
  const create = (projectId: string, input: IssueInput): Promise<IssueActionResult> =>
    createIssueFromRisk(projectId, input, { key: form!.line.key, title: form!.line.title, detail: form!.line.detail })

  const activeIds = new Set(form?.members.filter((m) => m.active).map((m) => m.id))
  const { red, amber, unregistered } = board.counts
  return (
    <SectionCard icon={ShieldAlert} title={t('pf.risk.title')}
      actions={<p className="text-xs tabular-nums text-fg-secondary">
        <span className={red ? 'font-semibold text-danger' : ''}>{fill(t('pf.risk.countRed'), { n: red })}</span>
        {' · '}<span className={amber ? 'font-semibold text-warning' : ''}>{fill(t('pf.risk.countAmber'), { n: amber })}</span>
        {' · '}{issuesFailed ? t('pf.risk.countUnknown') : fill(t('pf.risk.countUnregistered'), { n: unregistered })}
      </p>}>
      <div className="space-y-5">
        {issuesFailed && <p role="alert" className="rounded-lg border border-danger/40 bg-danger-weak px-3 py-2 text-xs text-danger">{t('pf.risk.issuesFailed')}</p>}
        {board.failed.length > 0 && <p className="rounded-lg border border-danger/40 bg-danger-weak px-3 py-2 text-xs text-danger">{fill(t('pf.risk.unknownProjects'), { names: board.failed.join(', ') })}</p>}
        {board.groups.length === 0 && <MiniEmpty text={t(board.failed.length ? 'pf.risk.noneKnown' : 'pf.risk.none')} />}
        {board.groups.map((g) => (
          <section key={g.projectId} aria-label={g.projectName}>
            <h4 className="text-sm font-semibold"><Link href={`/p/${g.projectId}/dashboard`} className="break-words text-fg hover:text-action hover:underline">{g.projectName}</Link></h4>
            <ul className="mt-1 divide-y divide-border/60 border-y border-border/60">
              {g.lines.map((l) => {
                const m = SIGNAL_META[l.severity], id = lineId(g, l)
                return (
                  <li key={l.key} className="py-3">
                    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
                      <div className="min-w-0 flex-1 basis-64">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-meta font-semibold ${m.chip}`}>
                            <m.icon className="h-3.5 w-3.5" aria-hidden />{t(l.severity === 'red' ? 'pf.signal.red' : 'pf.signal.amber')}
                          </span>
                          <span className="min-w-0 break-words text-sm font-semibold text-fg">{l.title}</span>
                          {l.fresh > 0 && <span className="badge bg-danger-weak font-semibold text-danger">{fill(t('pf.risk.fresh'), { n: l.fresh })}</span>}
                        </div>
                        <p className="mt-1 break-words text-xs text-fg-secondary">{l.detail}</p>
                      </div>
                      {l.draft && (
                        <button type="button" className="btn btn-ghost btn-sm shrink-0" disabled={opening === id} onClick={() => void openForm(g, l)}
                          aria-label={fill(t('pf.risk.registerLabel'), { project: g.projectName, title: l.title })}>
                          {t(opening === id ? 'pf.risk.opening' : l.state === 'resolved' ? 'pf.risk.registerAgain' : 'pf.risk.register')}
                        </button>
                      )}
                      {l.state === 'unknown' && <span className="text-xs text-danger">{t('pf.risk.stateUnknown')}</span>}
                      {l.state === 'off' && <span className="text-xs text-fg-muted">{t('pf.risk.stateOff')}</span>}
                    </div>
                    {failed?.id === id && <p role="alert" className="mt-2 text-xs text-danger">{failed.message}</p>}
                    {l.state === 'resolved' && <p className="mt-2 text-xs font-medium text-warning">{t('pf.risk.resolvedButRemains')}</p>}
                    {l.issues.length > 0 && <IssueList projectId={g.projectId} issues={l.issues} />}
                    {l.taskCount > 0 && <TaskList projectId={g.projectId} line={l} />}
                  </li>
                )
              })}
              {g.leftover.length > 0 && (
                <li className="py-3">
                  <p className="text-xs text-fg-secondary">{t('pf.risk.leftover')}</p>
                  <IssueList projectId={g.projectId} issues={g.leftover} />
                </li>
              )}
              {g.unjudged.length > 0 && (
                <li className="py-3">
                  <p className="text-xs text-fg-secondary">{t('pf.risk.leftoverUnknown')}</p>
                  <IssueList projectId={g.projectId} issues={g.unjudged} />
                </li>
              )}
            </ul>
          </section>
        ))}
      </div>
      {form?.line.draft && (
        <IssueFormModal open onClose={() => setForm(null)} projectId={form.group.projectId} workspaceId={workspaceId} initial={null}
          members={form.members} supportsCustomFields onCreate={create}
          draft={{ ...form.line.draft, assigneeMemberIds: form.line.draft.assigneeMemberIds.filter((id) => activeIds.has(id)) }}
          onCreated={(_id, r) => { toast({ title: t('pf.risk.created'), description: r.code ? fill(t('pf.risk.createdCode'), { code: r.code }) : undefined }); router.refresh() }} />
      )}
    </SectionCard>
  )
}

function IssueList({ projectId, issues }: { projectId: string; issues: BoardIssue[] }) {
  const { t } = useLocale()
  return (
    <ul className="mt-2 space-y-1.5">
      {issues.map((i) => (
        <li key={i.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-surface-subtle px-3 py-2 text-xs">
          <IssueStatusPill category={i.status} />
          <Link href={`/p/${projectId}/issues?focus=${i.id}`} className="min-w-0 break-words font-medium text-fg hover:text-action hover:underline">{i.code} {i.title}</Link>
          <span className={i.noAssignee ? 'font-semibold text-danger' : 'text-fg-secondary'}>
            {i.noAssignee ? t('pf.issue.noAssignee') : i.assignees.map((n) => n ?? t('pf.issue.nameUnknown')).join(', ')}
          </span>
          <span className={i.noDue || i.overdue ? 'font-semibold text-danger' : 'text-fg-secondary'}>
            {i.noDue ? t('pf.issue.noDue') : fill(t(i.overdue ? 'pf.issue.overdue' : 'pf.task.due'), { date: shortDate(i.dueDate) })}
          </span>
          {i.titleAt && <span className="text-fg-muted">{fill(t('pf.issue.titleAt'), { title: i.titleAt })}</span>}
        </li>
      ))}
    </ul>
  )
}

function TaskList({ projectId, line }: { projectId: string; line: BoardLine }) {
  const { t } = useLocale()
  const rest = line.taskCount - line.tasks.length
  return (
    <details className="mt-2 text-xs">
      <summary className="w-fit cursor-pointer text-fg-secondary hover:text-action pointer-coarse:py-1.5">{fill(t('pf.risk.tasks'), { n: line.taskCount })}</summary>
      <ul className="mt-1.5 space-y-1.5 border-l-2 border-border pl-3">
        {line.tasks.map((k) => (
          <li key={k.id}>
            <Link href={wbsItemHref(projectId, k.id)} className="break-words font-medium text-fg hover:text-action hover:underline">{k.code} {k.name}</Link>
            {k.isNew && <span className="badge ml-1.5 bg-danger-weak font-semibold text-danger">{t('pf.task.new')}</span>}
            <div className="mt-0.5 text-meta text-fg-muted">
              {fill(t('pf.task.due'), { date: shortDate(k.plannedEnd) })}{k.overdueDays !== null && ` (${fill(t('pf.task.overdueDays'), { n: k.overdueDays })})`}
              {' · '}{fill(t('pf.task.actualPlanned'), { actual: k.actualPct, planned: k.plannedPct })}
              {' · '}{k.assignee ?? (k.assigneeMemberId ? t('pf.issue.nameUnknown') : k.teams.length ? k.teams.join(', ') : t('pf.task.noOwner'))}
            </div>
          </li>
        ))}
        {rest > 0 && <li className="text-meta text-fg-muted">{fill(t('pf.more'), { n: rest })}</li>}
      </ul>
    </details>
  )
}
