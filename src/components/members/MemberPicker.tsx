'use client'

import { useMemo, useState } from 'react'
import { AlertCircle, Search } from 'lucide-react'
import { useTeamCodes, useTeamLabel } from '@/components/app/TeamsProvider'
import { useLocale } from '@/components/providers/LocaleProvider'
import {
  buildMemberPickerSections,
  memberOptionView,
  type MemberPickerView,
} from '@/lib/domain/memberPicker'
import type { ProjectMember, TeamCode } from '@/lib/domain/types'

export function MemberPickerViewToggle({
  value,
  onChange,
  compact = false,
}: {
  value: MemberPickerView
  onChange: (view: MemberPickerView) => void
  compact?: boolean
}) {
  const { t } = useLocale()
  const options: { value: MemberPickerView; label: string }[] = [
    { value: 'name', label: t('ui.memberPicker.nameOrder') },
    { value: 'category', label: t('ui.memberPicker.categoryOrder') },
  ]

  return (
    <div
      role="group"
      aria-label={t('ui.memberPicker.viewLabel')}
      className="inline-flex shrink-0 rounded-lg border border-border bg-surface p-0.5"
    >
      {options.map(option => {
        const active = value === option.value
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className={`${compact ? 'px-2 py-1 text-meta' : 'px-2.5 py-1.5 text-xs'} rounded-md font-medium transition ${
              active
                ? 'bg-action-soft text-action shadow-sm'
                : 'text-fg-muted hover:bg-surface-subtle hover:text-fg'
            }`}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}

/** 묶음 머리 — 팀 이름(묶는 키는 code 그대로). 팀이 없으면 미지정 문구 */
function categoryLabel(category: TeamCode | null, unassignedLabel: string, teamLabelOf: (code: string) => string): string {
  return category ? teamLabelOf(category) : unassignedLabel
}

export function MemberSelectOptions({
  members,
  view,
  categoryOrder,
  selectedId = null,
}: {
  members: readonly ProjectMember[]
  view: MemberPickerView
  categoryOrder: readonly TeamCode[]
  /** 현재 선택값 — 비활성 인물이어도 선택 중이면 목록에 남긴다(네이티브 select 는 없는 옵션을 고를 수 없다). */
  selectedId?: string | null
}) {
  const { t } = useLocale()
  const teamLabelOf = useTeamLabel()
  const sections = buildMemberPickerSections(members, {
    view, categoryOrder, selectedIds: selectedId ? [selectedId] : [],
  })
  const option = (member: ProjectMember) => {
    const { label, badge } = memberOptionView(member)
    return (
      <option key={member.id} value={member.id}>
        {badge ? `${label} (${badge})` : label}
      </option>
    )
  }

  if (view === 'name') return <>{sections[0]?.members.map(option)}</>

  return (
    <>
      {sections.map(section => section.kind === 'category' && (
        <optgroup
          key={`category:${section.category ?? ''}`}
          label={`${categoryLabel(section.category, t('ui.memberPicker.unassigned'), teamLabelOf)} (${section.members.length})`}
        >
          {section.members.map(option)}
        </optgroup>
      ))}
    </>
  )
}

export function ProjectMemberMultiPicker({
  members,
  selected,
  onChange,
  searchPlaceholder,
  selectedSuffix,
  missingEmailWarning,
}: {
  members: ProjectMember[]
  selected: string[]
  onChange: (ids: string[]) => void
  searchPlaceholder: string
  selectedSuffix: string
  /** 지정하면 이메일이 없는 사람에게 회의 안내 경고를 표시한다. */
  missingEmailWarning?: string
}) {
  const { t } = useLocale()
  const categoryOrder = useTeamCodes()
  const teamLabelOf = useTeamLabel()
  const [query, setQuery] = useState('')
  const [view, setView] = useState<MemberPickerView>('name')
  const selectedSet = useMemo(() => new Set(selected), [selected])
  const sections = useMemo(
    () => buildMemberPickerSections(members, { query, view, categoryOrder, selectedIds: selected }),
    [members, query, view, categoryOrder, selected],
  )
  const visibleCount = sections.reduce((count, section) => count + section.members.length, 0)

  const toggle = (id: string) => {
    const next = new Set(selectedSet)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    onChange([...next])
  }

  const memberRow = (member: ProjectMember) => {
    const checked = selectedSet.has(member.id)
    const { badge } = memberOptionView(member)
    return (
      <label
        key={member.id}
        className={`flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 transition hover:bg-surface-subtle ${checked ? 'bg-action-soft/40' : ''}`}
      >
        <input
          type="checkbox"
          checked={checked}
          onChange={() => toggle(member.id)}
          className="h-4 w-4 accent-[var(--color-action)]"
        />
        {/* 폭이 모자라면 팀 이름이 먼저 줄어든다(shrink-[100] — 줄어드는 몫이 이름의 백 배), 이름은 팀이 다 줄어든 뒤에야 말줄임한다.
            팀 이름이 shrink-0 이라 좁은 폰에서 사람 이름이 한두 글자나 '…'로 눌리고 팀 이름만 온전히 남았다(2026-12-17 반응형 점검) */}
        <span className="flex min-w-0 flex-1 items-center gap-1.5">
          <span className="min-w-0 truncate text-sm text-fg">{member.name}</span>
          {member.teams[0]?.code && <span className="min-w-0 max-w-[8rem] shrink-[100] truncate text-meta text-fg-muted" title={teamLabelOf(member.teams[0].code)}>· {teamLabelOf(member.teams[0].code)}</span>}
          {badge && (
            <span className="shrink-0 rounded-full bg-surface-subtle px-1.5 py-0.5 text-meta font-medium text-fg-muted">
              {badge}
            </span>
          )}
        </span>
        {missingEmailWarning && !member.email && (
          <span
            className="inline-flex shrink-0 items-center gap-1 text-meta font-medium text-danger"
            title={missingEmailWarning}
          >
            <AlertCircle className="h-3 w-3" />
          </span>
        )}
      </label>
    )
  }

  return (
    <div className="rounded-xl border border-border bg-surface">
      <div className="flex items-center gap-2 border-b border-border px-3 py-2">
        <Search className="h-4 w-4 shrink-0 text-fg-muted" />
        {/* 터치 기기에서는 검색 칸을 32px 로 — 글 한 줄 높이(23px)만으로는 누르기 어려웠다(2026-12-17 반응형 점검). 마우스 화면은 그대로 */}
        <input
          value={query}
          onChange={event => setQuery(event.target.value)}
          placeholder={searchPlaceholder}
          className="w-full min-w-0 bg-transparent text-sm text-fg outline-none placeholder:text-fg-muted pointer-coarse:min-h-8"
        />
        <span className="shrink-0 text-meta font-medium text-fg-muted">
          {selected.length}{selectedSuffix}
        </span>
      </div>
      <div className="flex items-center justify-between gap-2 border-b border-border bg-surface-subtle/40 px-3 py-1.5">
        <span className="text-meta font-medium text-fg-muted">{t('ui.memberPicker.viewLabel')}</span>
        <MemberPickerViewToggle value={view} onChange={setView} compact />
      </div>
      <div className="max-h-52 overflow-y-auto p-1.5">
        {visibleCount === 0 && (
          <div className="px-2 py-6 text-center text-xs text-fg-muted">—</div>
        )}
        {sections.map((section, index) => (
          <div key={section.kind === 'all' ? `all-${index}` : `category:${section.category ?? ''}`}>
            {section.kind === 'category' && (
              <div className="sticky top-0 z-10 flex items-center justify-between bg-surface px-2 py-1.5 text-meta font-semibold text-fg-secondary">
                <span>{categoryLabel(section.category, t('ui.memberPicker.unassigned'), teamLabelOf)}</span>
                <span className="rounded-full bg-surface-subtle px-1.5 py-0.5 tabular-nums text-fg-muted">
                  {section.members.length}
                </span>
              </div>
            )}
            {section.members.map(memberRow)}
          </div>
        ))}
      </div>
    </div>
  )
}
