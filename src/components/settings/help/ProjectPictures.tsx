'use client'
// 프로젝트 설정의 그림 — 편집 중인(저장 전) 값을 그린다. 값이 비거나 틀리면 그림 대신 고칠 점을 말한다.
// 판정은 새로 만들지 않고 제품이 쓰는 함수를 그대로 쓴다(이슈 번호 codeExample) — 그림과 실제가 어긋나지 않게.
import { ArrowRight, Bot, Columns3, FileText, GanttChart, Table2 } from 'lucide-react'
import { useLocale } from '@/components/providers/LocaleProvider'
import { useStageLabel } from '@/components/wbs/StageLabelsProvider'
import type { PredecessorGate } from '@/lib/domain/agentWork'
import type { Approver } from '@/lib/domain/approvalSteps'
import type { WeeklyColumn } from '@/lib/domain/weeklyColumns'
import type { DictKey } from '@/lib/i18n/dict'
import { fill } from '@/lib/i18n/translate'
import { codeExample, parseIdPolicy, type IdPolicy } from '@/lib/issues/idPolicy'
import { ISSUE_CATEGORIES, type IssueCategory } from '@/lib/settings/vocab'
import type { WbsView } from '@/lib/wbs/view'
import { Cell, PictureFrame } from './PictureFrame'

const Bar = ({ className = '' }: { className?: string }) => <span className={`h-2 rounded-full bg-border ${className}`} />
const Arrow = () => <ArrowRight className="size-3.5 shrink-0 text-fg-muted" />
const Text = ({ children }: { children: string }) => <span className="truncate px-1.5">{children}</span>

/** areas = 저장된 활성 영역의 이름(순서대로) */
export function WeeklyAreasPicture({ areas }: { areas: readonly string[] }) {
  const { t } = useLocale()
  const sample = areas.length === 0
  const rows = sample ? [t('settings.help.pic.areas.sampleA'), t('settings.help.pic.areas.sampleB')] : areas.slice(0, 3)
  return (
    <PictureFrame caption={t(sample ? 'settings.help.pic.areas.captionSample' : 'settings.help.pic.areas.caption')}>
      <div className="space-y-1">
        {rows.map((name, i) => (
          <div key={i} className="grid grid-cols-[5.5rem_1fr_1fr] items-center gap-1.5">
            <Cell tone="work"><Text>{name}</Text></Cell><Bar className="w-full" /><Bar className="w-2/3" />
          </div>
        ))}
      </div>
    </PictureFrame>
  )
}

/** 앞뒤 공백을 뺀 이름으로 본다 — 저장할 때의 검사와 같다 */
const repeats = (names: readonly string[]) => new Set(names.map((n) => n.trim())).size !== names.length

const LEVELS_SHOWN = 4
export function LevelsPicture({ labels }: { labels: readonly string[] }) {
  const { t } = useLocale()
  const blank = labels.some((l) => !l.trim())
  const more = labels.length > LEVELS_SHOWN ? ` ${fill(t('settings.help.pic.levels.more'), { n: LEVELS_SHOWN })}` : ''
  return (
    <PictureFrame caption={blank ? t('settings.help.pic.levels.blank') : repeats(labels) ? t('settings.help.pic.levels.same') : fill(t('settings.help.pic.levels.caption'), { n: labels.length }) + more}>
      <div className="space-y-1">
        {labels.slice(0, LEVELS_SHOWN).map((label, i) => (
          <div key={i} className="flex items-center gap-1.5" style={{ paddingLeft: `${i}rem` }}>
            <Cell tone={i === 0 ? 'on' : 'work'} className="max-w-28"><Text>{label.trim() || '…'}</Text></Cell><Bar className="w-10" />
          </div>
        ))}
      </div>
    </PictureFrame>
  )
}

export function MilestonePicture({ keywords }: { keywords: readonly string[] }) {
  const { t } = useLocale()
  const word = keywords[0]
  return (
    <PictureFrame caption={word ? fill(t('settings.help.pic.milestone.caption'), { word }) : t('settings.help.pic.milestone.none')}>
      <div className="flex items-center gap-1.5 text-xs">
        {word && <Cell tone="on" className="max-w-24"><Text>{word}</Text></Cell>}
        <Bar className="w-6" /><Arrow />
        <span className="relative flex h-7 flex-1 items-center"><span className="h-px w-full bg-border-input" /><span className="absolute left-2/3 size-3 rotate-45 bg-action" /></span>
      </div>
    </PictureFrame>
  )
}

/** null = 적은 글자가 쓸 수 있는 숫자가 아니다 */
export function ThresholdsPicture({ days, red }: { days: number | null; red: number | null }) {
  const { t } = useLocale()
  if (days === null || red === null) return <PictureFrame caption={t('settings.help.pic.thresholds.none')}><Cell tone="off">?</Cell></PictureFrame>
  const chip = 'rounded-sm px-1.5 py-1 text-center'
  return (
    <PictureFrame caption={fill(t('settings.help.pic.thresholds.caption'), { days, red })}>
      <div className="flex items-center gap-1 text-meta text-fg-muted">
        <span className="shrink-0">{t('settings.help.pic.thresholds.today')}</span>
        <Cell tone="on" className="flex-1">{fill(t('settings.help.pic.thresholds.soon'), { days })}</Cell>
        <span className="h-px w-8 shrink-0 bg-border-input" />
      </div>
      <div className="mt-2 flex gap-1 text-meta">
        <span className={`${chip} flex-1 bg-success-weak text-success`}>{t('settings.help.pic.thresholds.ok')}</span>
        {red > 1 && <span className={`${chip} flex-1 bg-warning-weak text-warning`}>{t('settings.help.pic.thresholds.amber')}<br />{fill(t(red === 2 ? 'settings.help.pic.thresholds.one' : 'settings.help.pic.thresholds.range'), { n: red - 1 })}</span>}
        <span className={`${chip} flex-1 bg-danger-weak text-danger`}>{t('settings.help.pic.thresholds.red')}<br />{fill(t('settings.help.pic.thresholds.from'), { n: red })}</span>
      </div>
    </PictureFrame>
  )
}

const VIEWS: readonly { view: WbsView; label: DictKey; Icon: typeof Table2 }[] = [
  { view: 'sheet', label: 'wbs.view.sheet', Icon: Table2 }, { view: 'timeline', label: 'wbs.view.timeline', Icon: GanttChart }, { view: 'board', label: 'wbs.view.board', Icon: Columns3 },
]
export function ViewsPicture({ view }: { view: WbsView }) {
  const { t } = useLocale()
  return (
    <PictureFrame caption={fill(t('settings.help.pic.views.caption'), { view: t(VIEWS.find((v) => v.view === view)!.label) })}>
      <div className="grid grid-cols-3 gap-1.5">
        {VIEWS.map(({ view: v, label, Icon }) => <Cell key={v} tone={v === view ? 'on' : 'work'} className="h-12 flex-col gap-0.5"><Icon className="size-4" />{t(label)}</Cell>)}
      </div>
    </PictureFrame>
  )
}

const TOKEN_LABEL: readonly (readonly [RegExp, DictKey])[] = [
  [/^\{prefix\}$/, 'settings.help.pic.code.prefix'], [/^\{area\}$/, 'settings.help.pic.code.area'], [/^\{yy(yy)?\}$/, 'settings.help.pic.code.year'], [/^\{seq:/, 'settings.help.pic.code.seq'],
]
const CODE_CAPTION: Readonly<Record<IdPolicy['counter_scope'], Readonly<Record<IdPolicy['reset'], DictKey>>>> = {
  project: { never: 'settings.help.pic.code.caption', yearly: 'settings.help.pic.code.captionYearly' },
  area: { never: 'settings.help.pic.code.captionArea', yearly: 'settings.help.pic.code.captionAreaYearly' },
}
export function IssueCodePicture({ policy, areaCode, year }: { policy: IdPolicy; areaCode: string | null; year: number }) {
  const { t } = useLocale()
  const parsed = parseIdPolicy(policy)
  if (!parsed.ok) return <PictureFrame caption={t('settings.help.pic.code.invalid')}><Cell tone="off">?</Cell></PictureFrame>
  const example = (pattern: string) => codeExample({ ...parsed.value, pattern }, { areaCode, year })
  const TAIL = '{seq:2}', tail = example(TAIL).length
  // 조각마다 같은 함수로 만든다 — 번호 조각은 그대로, 나머지는 번호를 붙여 만든 뒤 뗀다(번호 조각이 꼭 하나 있어야 해서)
  const pieces = parsed.value.pattern.split(/(\{[^}]+\})/).filter(Boolean).map((part) => ({
    part, text: part.startsWith('{seq:') ? example(part) : example(part + TAIL).slice(0, -tail), label: TOKEN_LABEL.find(([re]) => re.test(part))?.[1],
  })).filter((p) => p.text)
  return (
    <PictureFrame caption={fill(t(CODE_CAPTION[parsed.value.counter_scope][parsed.value.reset]), { code: example(parsed.value.pattern) })}>
      <div className="flex flex-wrap items-start gap-x-0.5 gap-y-1">
        {pieces.map((p, i) => (
          <span key={i} className="flex flex-col items-center gap-0.5">
            <Cell tone={p.part.startsWith('{seq:') ? 'on' : 'work'} className="px-1.5 font-mono">{p.text}</Cell>
            {p.label && <span className="text-meta text-fg-muted">{t(p.label)}</span>}
          </span>
        ))}
      </div>
    </PictureFrame>
  )
}

export function AutoFilePicture({ on }: { on: boolean }) {
  const { t } = useLocale()
  const sent = t('settings.help.pic.autoFile.sent')
  return (
    <PictureFrame caption={t(on ? 'settings.help.pic.autoFile.on' : 'settings.help.pic.autoFile.off')}>
      <div className="flex items-center gap-1.5">
        <FileText className="size-4 shrink-0 text-fg-muted" />
        <Cell tone={on ? 'work' : 'off'} className="flex-1"><Text>{sent}</Text></Cell><Arrow />
        <div className="min-w-0 flex-1 space-y-1">
          <Cell tone="on"><Text>{t('settings.help.pic.autoFile.team')}</Text></Cell>
          {on && <Cell tone="on" className="ml-3"><Text>{sent}</Text></Cell>}
        </div>
      </div>
    </PictureFrame>
  )
}

export function FormsPicture() {
  const { t } = useLocale()
  return (
    <PictureFrame caption={t('settings.help.pic.forms.caption')}>
      <div className="flex items-center gap-1.5">
        <Cell tone="work" className="flex-1"><Text>{t('settings.help.pic.forms.form')}</Text></Cell><span className="text-xs text-fg-muted">+</span>
        <Cell tone="work" className="flex-1"><Text>{t('settings.help.pic.forms.content')}</Text></Cell><Arrow />
        <Cell tone="on" className="flex-1"><Text>{t('settings.help.pic.forms.report')}</Text></Cell>
      </div>
    </PictureFrame>
  )
}

const WEEKLY_SHOWN = 3
export function WeeklyColumnsPicture({ columns }: { columns: readonly WeeklyColumn[] }) {
  const { t } = useLocale()
  const labels = columns.map((c) => c.label)
  const more = columns.length > WEEKLY_SHOWN ? ` ${fill(t('settings.help.pic.weekly.more'), { n: WEEKLY_SHOWN })}` : ''
  const caption = labels.some((l) => !l.trim()) ? t('settings.help.pic.weekly.blank') : repeats(labels) ? t('settings.help.pic.weekly.same')
    : t(columns.some((c) => c.carryOver) ? 'settings.help.pic.weekly.caption' : 'settings.help.pic.weekly.none') + more
  return (
    <PictureFrame caption={caption}>
      <div className="grid grid-cols-[1fr_0.875rem_1fr] items-center gap-x-1.5 gap-y-1 text-meta text-fg-muted">
        <span>{t('settings.help.pic.weekly.last')}</span><span /><span>{t('settings.help.pic.weekly.this')}</span>
        {columns.slice(0, WEEKLY_SHOWN).map((c) => {
          const label = c.label.trim() || '…'
          return [<Cell key={`${c.id}-a`} tone="work"><Text>{label}</Text></Cell>, <span key={`${c.id}-b`}>{c.carryOver && <Arrow />}</span>,
            <Cell key={`${c.id}-c`} tone={c.carryOver ? 'on' : 'off'}><Text>{label}</Text></Cell>]
        })}
      </div>
    </PictureFrame>
  )
}

/** 쓰는 상태가 하나는 있어야 저장되는 묶음(vocab.ts 의 규칙) */
const REQUIRED_CATEGORIES: readonly IssueCategory[] = ['open', 'resolved']
export function IssueStatusPicture({ statuses }: { statuses: readonly { label: string; category: string; active: boolean }[] }) {
  const { t } = useLocale()
  const of = (c: IssueCategory) => statuses.filter((s) => s.active && s.category === c)
  const missing = REQUIRED_CATEGORIES.find((c) => of(c).length === 0)
  return (
    <PictureFrame caption={missing ? fill(t('settings.help.pic.statuses.missing'), { group: t(`issue.status.${missing}`) }) : t('settings.help.pic.statuses.caption')}>
      <div className="grid grid-cols-4 gap-1">
        {ISSUE_CATEGORIES.map((c) => (
          <div key={c} className="min-w-0 space-y-1 rounded-sm bg-surface-subtle p-1 text-center text-meta text-fg-muted">
            <span className="block truncate">{t(`issue.status.${c}`)}</span>
            {of(c).slice(0, 2).map((s, i) => <Cell key={i} tone="on" className="h-6 text-meta"><span className="truncate px-0.5">{s.label.trim() || '…'}</span></Cell>)}
            {of(c).length > 2 && <span className="block">+{of(c).length - 2}</span>}
          </div>
        ))}
      </div>
    </PictureFrame>
  )
}

const APPROVER: Readonly<Record<Approver, DictKey>> = { subtree_or_admin: 'settings.help.pic.approval.subtree', admin: 'settings.help.pic.approval.admin' }
export function ApprovalPicture({ steps }: { steps: readonly { label: string; approver: Approver }[] }) {
  const { t } = useLocale()
  const stage = useStageLabel()
  const name = (label: string, i: number) => label.trim() || (steps.length === 1 ? t('wbs.approveStepDefault') : fill(t('settings.help.pic.approval.nth'), { n: i + 1 }))
  return (
    <PictureFrame caption={steps.length === 1 ? t('settings.help.pic.approval.once') : fill(t('settings.help.pic.approval.caption'), { n: steps.length })}>
      <ol className="space-y-1">
        <li><Cell tone="work" className="w-24"><Text>{stage('im', t('wbs.stageIm'))}</Text></Cell></li>
        {steps.map((s, i) => (
          <li key={i} className="flex items-center gap-2 pl-3 text-meta text-fg-muted"><Cell tone="on" className="max-w-28"><Text>{name(s.label, i)}</Text></Cell><span className="min-w-0 truncate">{t(APPROVER[s.approver])}</span></li>
        ))}
        <li><Cell tone="work" className="w-24"><Text>{stage('xx', t('wbs.stageXx'))}</Text></Cell></li>
      </ol>
    </PictureFrame>
  )
}

/** 사람이 직접 시작하는 것은 막지 않는 설정이라 '에이전트'라고 밝힌다 */
export function PredecessorPicture({ gate }: { gate: PredecessorGate }) {
  const { t } = useLocale()
  const stage = useStageLabel()
  const im = stage('im', t('wbs.stageIm')), xx = stage('xx', t('wbs.stageXx'))
  return (
    <PictureFrame caption={gate === 'final' ? fill(t('settings.help.pic.predecessor.final'), { stage: xx }) : fill(t('settings.help.pic.predecessor.reached'), { stage: im })}>
      <div className="grid grid-cols-3 gap-1">
        <Cell tone="off"><Text>{stage('ip', t('wbs.stageIp'))}</Text></Cell><Cell tone={gate === 'reached' ? 'on' : 'off'}><Text>{im}</Text></Cell><Cell tone="on"><Text>{xx}</Text></Cell>
        <span className={`flex items-center gap-1 text-meta text-action ${gate === 'reached' ? 'col-start-2' : 'col-start-3'} whitespace-nowrap`}><Bot className="size-3.5 shrink-0" />{t('settings.help.pic.predecessor.from')}</span>
      </div>
    </PictureFrame>
  )
}
