'use client'
import { newUuid } from '@/lib/domain/uuid'
import { useLocale } from '@/components/providers/LocaleProvider'
import { useState } from 'react'
import { DEFAULT_WEEKLY_COLUMNS, parseWeeklyColumns, WEEKLY_COLUMNS_MAX, type WeeklyColumn } from '@/lib/domain/weeklyColumns'
import { HelpBox, useHelpDescription } from './help/HelpTopic'
import { WeeklyColumnsPicture } from './help/ProjectPictures'
import { useSettingsCommand } from './useSettingsCommand'

export function WeeklyColumnsEditor({ projectId, value, revision, canEdit }: {
  projectId: string; value: WeeklyColumn[] | null; revision: number; canEdit: boolean
}) {
  const { t } = useLocale()
  const describedBy = useHelpDescription()
  const [draft, setDraft] = useState(() => (value ?? DEFAULT_WEEKLY_COLUMNS).map(c => ({ ...c })))
  const [baseline, setBaseline] = useState(JSON.stringify(value))
  const cmd = useSettingsCommand(projectId, revision, set => setBaseline(JSON.stringify(set['weekly.columns'])))
  const parsed = parseWeeklyColumns(draft)
  const locked = !canEdit || cmd.pending || cmd.uncertain
  function change(next: WeeklyColumn[]) { setDraft(next); cmd.clear() }
  function move(i: number, step: number) {
    const next = [...draft]; [next[i], next[i + step]] = [next[i + step], next[i]]; change(next)
  }
  return <div className="space-y-3">
    <p className="text-sm text-fg-secondary">{t('settings.weeklyColumns.hint')}</p>
    <HelpBox><WeeklyColumnsPicture columns={draft} /></HelpBox>
    {value === null && <p role="alert" className="text-sm text-danger">{t('settings.weeklyColumns.invalid')}</p>}
    <ol className="space-y-2" aria-describedby={describedBy}>
      {/* 이름 칸은 9rem 아래로 줄지 않는다 — 좁은 줄(폰)에서는 단추 묶음이 다음 줄로 내려간다. 예전에는 이름 칸이 남는 폭만 받아(min-w-0 flex-1)
          320 에서 글자 한 자도 보이지 않았다(2026-12-17 반응형 점검). 위·아래·삭제는 한 묶음으로 같이 내려간다 */}
      {draft.map((c, i) => <li key={c.id} className="flex flex-wrap items-center gap-2 rounded border border-border p-2">
        <span className="text-sm text-fg-muted">{i + 1}.</span>
        <input aria-label={t('settings.weeklyColumns.itemName').replace('{n}', String(i + 1))} className="app-input min-w-[min(100%,9rem)] flex-[1_1_9rem]" maxLength={40} value={c.label} disabled={locked}
          onChange={e => change(draft.map(v => v.id === c.id ? { ...v, label: e.target.value } : v))} />
        <label className="flex min-h-6 items-center gap-1 text-sm"><input type="checkbox" checked={c.carryOver} disabled={locked}
          onChange={e => change(draft.map(v => v.id === c.id ? { ...v, carryOver: e.target.checked } : v))} />{t('settings.weeklyColumns.carry')}</label>
        <span className="ml-auto flex shrink-0 items-center gap-2">
          <button type="button" className="btn btn-ghost px-2" aria-label={t('settings.weeklyColumns.up').replace('{name}', c.label)} disabled={locked || i === 0} onClick={() => move(i, -1)}>↑</button>
          <button type="button" className="btn btn-ghost px-2" aria-label={t('settings.weeklyColumns.down').replace('{name}', c.label)} disabled={locked || i === draft.length - 1} onClick={() => move(i, 1)}>↓</button>
          <button type="button" className="btn btn-ghost px-2" aria-label={t('settings.weeklyColumns.removeLabel').replace('{name}', c.label)} disabled={locked || draft.length === 1} onClick={() => change(draft.filter(v => v.id !== c.id))}>{t('settings.weeklyColumns.remove')}</button>
        </span>
      </li>)}
    </ol>
    {/* 보조 단추는 btn-ghost — 옛 btn-secondary 는 정의가 없어 테두리 없는 글자였다. 단추 글자는 한 줄이라 좁으면 줄을 바꾼다 */}
    <div className="flex flex-wrap gap-2">
      <button type="button" className="btn btn-ghost" disabled={locked || draft.length >= WEEKLY_COLUMNS_MAX}
        onClick={() => change([...draft, { id: `item_${newUuid().replaceAll('-', '').slice(0, 24)}`, label: '', carryOver: true }])}>{t('settings.weeklyColumns.add')}</button>
      {canEdit && <button type="button" className="btn btn-primary" disabled={cmd.pending || (!cmd.uncertain && (!parsed.ok || JSON.stringify(draft) === baseline))}
        onClick={() => cmd.save({ 'weekly.columns': parsed.ok ? parsed.value : draft })}>{cmd.uncertain ? t('settings.weeklyColumns.retry') : t('settings.weeklyColumns.save')}</button>}
    </div>
    <p className="text-xs text-fg-muted">{t('settings.weeklyColumns.footnote').replace('{max}', String(WEEKLY_COLUMNS_MAX))}</p>
    {!parsed.ok && <p role="alert" className="text-sm text-danger">{parsed.error}</p>}
    {(cmd.fieldErrors['weekly.columns'] ?? cmd.error) && <p role="alert" className="text-sm text-danger">{cmd.fieldErrors['weekly.columns'] ?? cmd.error}</p>}
    {cmd.saved && <p role="status" className="text-sm text-success">{t('settings.weeklyColumns.saved')}</p>}
  </div>
}
