'use client'
import Link from 'next/link'
import { memo, useMemo, useState, type RefObject } from 'react'
import { useLocale } from '@/components/providers/LocaleProvider'
import { buildOfficeBrief } from '@/lib/domain/officeBrief'
import type { Seat, Seatmap } from '@/lib/domain/seatmap'
import { formatStampIn } from '@/lib/i18n/format'
import { fill, wbsHref, type Translate } from './labelKeys'
import { STATE_LABEL } from './Seat'
import { OfficeWeek } from './OfficeWeek'
import { CopyText } from './OfficeJournal'

type Brief = ReturnType<typeof buildOfficeBrief>
type Line = { title: string; detail: string; orderId?: string; href?: string }

const shorten = (s: string) => s.length > 120 ? s.slice(0, 119) + '…' : s
const taskTitle = (project: string, seat: Seat) => `${project} · ${seat.code} ${seat.name}`

function sectionsFor(brief: Brief, timeZone: string, t: Translate): { heading: string; lines: Line[] }[] {
  return [
    {
      heading: t('agents.brief.reports'),
      lines: brief.updates.map(({ project, seat, at, kind, summary }) => ({
        title: taskTitle(project, seat), orderId: seat.orderId,
        detail: [formatStampIn(at, timeZone).slice(11), t(kind === 'completion' ? 'agents.journal.completion' : 'agents.journal.progress'), shorten(summary)].filter(Boolean).join(' · '),
      })),
    },
    {
      heading: t('agents.brief.attention'),
      lines: brief.attention.map(({ project, seat }) => ({
        title: taskTitle(project, seat), orderId: seat.orderId,
        detail: [seat.waitReason?.label ?? t(STATE_LABEL[seat.state]), shorten(seat.note ?? seat.reviewNote ?? '')].filter(Boolean).join(' · '),
      })),
    },
    {
      heading: t('agents.brief.barriers'),
      lines: brief.barriers.map(({ project, projectId, dependency: dep, waiting }) => ({
        title: `${project} · ${dep.found ? `${dep.code} ${dep.name}` : fill(t('agents.brief.missing'), { ref: dep.ref })}`,
        href: dep.itemId ? wbsHref(projectId, dep.itemId) : undefined,
        detail: fill(t('agents.brief.impact'), { n: waiting.length, codes: waiting.slice(0, 3).map(x => x.seat.code).join(', ') + (waiting.length > 3 ? ' …' : '') }),
      })),
    },
    {
      heading: t('agents.brief.next'),
      lines: brief.next.map(({ project, seat }) => ({
        title: taskTitle(project, seat), orderId: seat.orderId, detail: seat.waitReason?.label ?? '',
      })),
    },
  ]
}

function BriefSection({ heading, lines, onSelect }: { heading: string; lines: Line[]; onSelect: (id: string) => void }) {
  const { t } = useLocale()
  const [limit, setLimit] = useState(4)
  // pointer-coarse:py-1 — 글 한 줄(16px)만 눌리던 글자 단추를 터치 기기에서 24px 로(2026-12-17 반응형 점검). 마우스 기기 모양은 그대로다
  const action = 'block cursor-pointer text-left font-medium break-keep text-action hover:underline pointer-coarse:py-1'
  return (
    <section className="min-w-0 rounded-xl bg-surface-subtle p-3 text-xs text-fg-secondary">
      <h3 className="mb-1 font-bold text-fg">{heading} · {lines.length}</h3>
      {!lines.length && <p className="py-1 text-fg-muted">{t('agents.brief.none')}</p>}
      <ul className="max-h-56 divide-y divide-border overflow-y-auto [overflow-wrap:anywhere]">
        {lines.slice(0, limit).map(line => (
          <li key={line.orderId ?? line.href ?? line.title} className="py-2">
            {line.href ? <Link href={line.href} className={action}>{line.title} ↗</Link> : line.orderId
              ? <button type="button" className={action} onClick={() => onSelect(line.orderId!)}>{line.title}</button>
              : <b>{line.title}</b>}
            <p className="mt-0.5 whitespace-pre-wrap">{line.detail}</p>
          </li>
        ))}
      </ul>
      {lines.length > limit && <button type="button" className="mt-1 cursor-pointer font-semibold text-action pointer-coarse:py-1" onClick={() => setLimit(n => n + 20)}>{fill(t('agents.brief.more'), { n: lines.length - limit })}</button>}
    </section>
  )
}

/** 1초 단위의 경과 시간 변경은 브리핑 계산과 무관하다. */
export const OfficeBrief = memo(function OfficeBrief({ map, timeZone, panelRef, onSelect, projectId }: {
  projectId?: string
  map: Seatmap; timeZone: string; panelRef: RefObject<HTMLDetailsElement | null>; onSelect: (id: string) => void
}) {
  const { t } = useLocale()
  const [open, setOpen] = useState(false)
  const brief = useMemo(() => buildOfficeBrief(map, timeZone), [map, timeZone])
  const summary = fill(t('agents.brief.summary'), { reports: brief.updates.length, attention: brief.attention.length, waiting: brief.waitingCount, next: brief.next.length })
  const scope = t(map.scope === 'mine' ? 'agents.scope.mine' : 'agents.scope.all')
  const meta = `${scope} · ${brief.stamp} (${timeZone}) · ${t('agents.brief.source')}`
  const sections = open ? sectionsFor(brief, timeZone, t) : []
  const copy = [t('agents.brief.title'), meta, summary, ...sections.filter(s => s.lines.length).map(({ heading, lines }) =>
    [`\n${heading} (${lines.length})`, ...lines.map(line => `- ${line.title} · ${line.detail}`)].join('\n'))].join('\n')
  return (
    <details ref={panelRef} data-office-brief className="mt-1 rounded-2xl border border-border bg-surface px-4 shadow-sm"
      onToggle={e => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer py-3 text-sm font-bold text-fg">
        {t('agents.brief.title')}
        <span className="ml-3 text-xs font-medium break-keep text-fg-secondary tabular-nums">{summary}</span>
      </summary>
      {open && (
        <div className="pb-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-x-3">
            <p className="text-meta text-fg-muted">{meta}</p>
            <CopyText stable label={t('agents.brief.copy')} text={copy} />
          </div>
          <div className="grid gap-2 [grid-template-columns:repeat(auto-fit,minmax(min(100%,235px),1fr))]">
            {sections.map(s => <BriefSection key={s.heading} {...s} onSelect={onSelect} />)}
          </div>
        </div>
      )}
      {projectId && <OfficeWeek key={projectId + map.scope} projectId={projectId} scope={map.scope} day={brief.stamp.slice(0, 10)} />}
    </details>
  )
})
