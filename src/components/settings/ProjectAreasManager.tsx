'use client'

// 주간 업무영역 편집기(SP4 §4.1.8·D26) — 설정 '팀·업무영역' 범주에 kind 고정(weekly_section)으로 붙는다. 이슈 영역은 SP5 가 같은
// 편집기를 그 kind 로 다시 쓴다(여기에는 종류 탭이 없다). 행 편집은 표 아래 폼 하나에서 한다(표 안 팝오버가 overflow 에 잘리지 않게).
// 저장은 upsertArea → RPC upsert_project_area — 활성 영역을 저장하면 이번 주 이후 주간 문서에 그 영역 행이 생긴다(rowsAdded).
// 코드는 새 영역에서만 입력한다 — 이름으로 미리 채우고 고칠 수 있으며 저장 뒤 불변이다(트리거 project_areas_guard). 삭제 없음: 비활성이 삭제다.
// SP3b 패턴 이행(상태 계약·빈 상태·글자 크기)은 SPU3 다(D52) — 지금 모양 그대로 기능만 붙인다.
import { withSubjectParticle } from '@/lib/i18n/particle'
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Pencil, Plus } from 'lucide-react'
import { upsertArea } from '@/app/actions/projectAreas'
import { orderAreas } from '@/lib/domain/weeklySheet'
import { ISSUE_AREA_CODE_RE } from '@/lib/domain/issueAreas'
import type { AreaTeamKind, AreaTeamOption } from '@/lib/domain/areas'
import { teamLabel } from '@/lib/domain/teamLabel'
import type { ConfigArea } from '@/lib/settings/projectConfig'
import { t as translate, type DictKey} from '@/lib/i18n/dict'
import { useToast } from '@/components/ui/Toast'
import { SettingsSaveBar } from './SettingsSaveBar'

const KIND_LABEL = { weekly_section: 'setup.step.areas', issue_area: 'settings.issueAreas.title' } as const
const TEAM_KIND_LABEL: Record<AreaTeamKind, DictKey> = { primary: 'settings.areas.teamKind.primary', support: 'settings.areas.teamKind.support' }
const DEACTIVATE_NOTE: DictKey = 'settings.areas.deactivateNote'

/** codeTouched — 새 영역의 코드를 사용자가 직접 고쳤는가. 고치기 전에는 이름을 따라 채운다(기존 영역은 늘 true — 코드 불변) */
type Draft = {
  id?: string; code: string; codeTouched: boolean; name: string; sortOrder: string; active: boolean
  teams: Record<string, AreaTeamKind>
}

function toDraft(a: ConfigArea): Draft {
  return {
    id: a.id, code: a.code, codeTouched: true, name: a.name, sortOrder: String(a.sortOrder), active: a.active,
    teams: Object.fromEntries(a.teams.map(t => [t.teamId, t.kind])),
  }
}

export function ProjectAreasManager({ projectId, kind, areas, teamOptions }: {
  projectId: string
  /** 영역 종류 — A1 은 주간 업무영역 하나다(이슈 영역은 SP5) */
  kind: 'weekly_section' | 'issue_area'
  areas: readonly ConfigArea[]
  teamOptions: readonly AreaTeamOption[]
}) {
  const router = useRouter()
  const { toast } = useToast()
  const [draft, setDraft] = useState<Draft | null>(null)
  const [error, setError] = useState<string | null>(null)
  const tr = (k: DictKey) => translate(k)   // 이 파일의 t 는 팀 변수다
  const [pending, startTransition] = useTransition()
  // 시트와 같은 순서(sortOrder, code, id) — 해석기는 sort_order 로만 정렬해 동률의 순서가 고정되지 않는다
  const rows = orderAreas(areas.filter(a => a.kind === kind))
  const label = tr(KIND_LABEL[kind])
  const issueArea = kind === 'issue_area'
  const text = { new: tr('settings.areas.new'), code: tr('settings.vocab.code'), name: tr('platform.ws.colName'), order: tr('settings.vocab.order'), teams: tr('settings.areas.teams'), status: tr('issue.col.status'), action: tr('wsAccounts.colActions'), active: tr('settings.forms.active'), inactive: tr('issue.analysis.areaInactive'), edit: tr('common.edit'), empty: issueArea ? tr('settings.areas.emptyIssue') : tr('settings.areas.emptyWeekly') }
  const teamOf = new Map(teamOptions.map(t => [t.id, t]))
  // 글자는 팀 이름(같은 이름이 둘이면 `이름 (code)`) — 선택자(data-area-team)와 저장 값은 code·id 그대로
  const nameOf = (t: AreaTeamOption) => teamLabel({ code: t.code, name: t.name ?? t.code }, teamOptions.map(o => ({ code: o.code, name: o.name ?? o.code })))
  const teamText = (t: AreaTeamOption) => (t.active ? nameOf(t) : tr('settings.areas.teamInactive').replace('{t}', String(nameOf(t))))
  const teamLabelOfId = (id: string) => {
    const t = teamOf.get(id)
    return t ? teamText(t) : tr('settings.areas.unknownTeam')
  }

  function startNew() {
    const next = rows.reduce((m, a) => Math.max(m, a.sortOrder), -1) + 1
    setError(null)
    setDraft({ code: '', codeTouched: false, name: '', sortOrder: String(next), active: true, teams: {} })
  }

  /** 이름 입력 — 새 영역은 코드를 직접 고치기 전까지 이름을 따라 채운다(스펙 §4.1.8). 기존 영역의 코드는 불변이라 건드리지 않는다 */
  function setName(name: string) {
    setDraft(d => (d ? { ...d, name, code: !d.id && !d.codeTouched ? name : d.code } : d))
  }

  function save() {
    if (!draft) return
    // 빈 칸을 Number('') = 0 으로 조용히 바꾸지 않는다. 소수·문자는 validateArea 가 거부한다.
    if (!draft.sortOrder.trim()) { setError(tr('settings.areas.orderRequired')); return }
    const sortOrder = Number(draft.sortOrder)
    setError(null)
    startTransition(async () => {
      const r = await upsertArea(projectId, {
        ...(draft.id ? { id: draft.id } : {}),
        kind, code: draft.code, name: draft.name, sortOrder, active: draft.active,
        teams: Object.entries(draft.teams).map(([teamId, k]) => ({ teamId, kind: k })),
      })
      if (!r.ok) { setError(r.error); return }
      toast({
        title: tr('settings.areas.saved').replace('{code}', String(draft.code.trim())),
        // RPC 가 활성 영역을 이번 주 이후 주간 문서에 채운다 — 생긴 행이 있으면 알린다
        description: r.rowsAdded > 0 ? tr('settings.areas.rowsAdded').replace('{rowsAdded}', String(r.rowsAdded)) : undefined,
        variant: 'success',
      })
      setDraft(null)
      router.refresh()
    })
  }

  // 폼의 팀: 활성 팀 + 이 영역에 이미 배정된 비활성·목록 밖 팀(해제용).
  const formTeams = draft ? teamOptions.filter(t => t.active || draft.teams[t.id]) : []

  function setTeam(teamId: string, v: AreaTeamKind | '') {
    setDraft(d => {
      if (!d) return d
      const teams = { ...d.teams }
      if (v) teams[teamId] = v
      else delete teams[teamId]
      return { ...d, teams }
    })
  }

  return (
    // 설정 카드 안의 카드라 폰에서는 안쪽 여백을 줄인다(px-3) — 카드 속 카드 속 폼이면 320 에서 입력 칸이 160px 남짓만 남았다(2026-12-17 반응형 점검)
    <section className="card overflow-hidden" data-area-editor={kind}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-3 py-4 sm:px-6">
        <p className="text-sm font-semibold text-fg">{tr('settings.areas.count').replace('{label}', String(label)).replace('{n}', String(rows.length))}</p>
        <button type="button" onClick={startNew} className="btn btn-primary" disabled={pending}>
          <Plus className="h-4 w-4" />{text.new}
        </button>
      </div>

      <div className="p-3 sm:p-6">
        {rows.length === 0 ? (
          <p className="text-sm text-fg-muted">{tr('settings.areas.emptyLead').replace('{label}', withSubjectParticle(String(label))).replace('{empty}', String(text.empty))}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="data-table w-full min-w-[560px] text-sm">
              <thead>
                <tr>
                  <th className="py-2 pr-3">{text.order}</th>
                  <th className="py-2 pr-3">{text.code}</th>
                  <th className="py-2 pr-3">{text.name}</th>
                  <th className="py-2 pr-3">{text.teams}</th>
                  <th className="py-2 pr-3">{text.status}</th>
                  <th className="py-2 pr-3 text-right">{text.action}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(a => (
                  <tr key={a.id} data-area-row={a.code} className={`border-b border-border/60 ${a.active ? '' : 'opacity-60'}`}>
                    <td className="py-2.5 pr-3 tabular-nums">{a.sortOrder}</td>
                    <td className="py-2.5 pr-3 text-xs font-semibold text-fg-secondary">{a.code}</td>
                    <td className="py-2.5 pr-3 font-medium text-fg">{a.name}</td>
                    <td className="py-2.5 pr-3">
                      <span className="flex flex-wrap gap-1">
                        {a.teams.length === 0 ? <span className="text-fg-muted">—</span> : a.teams.map(t => (
                          <span key={t.teamId} className={`chip bg-surface-subtle ${t.kind === 'primary' ? 'font-semibold text-fg' : 'text-fg-secondary'}`}>
                            {teamLabelOfId(t.teamId)} · {tr(TEAM_KIND_LABEL[t.kind])}
                          </span>
                        ))}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3">
                      <span className={`chip ${a.active ? 'bg-success-weak text-success' : 'bg-surface-subtle text-fg-muted'}`}>
                        {a.active ? text.active : text.inactive}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 text-right">
                      <button type="button" className="btn btn-ghost btn-sm" disabled={pending}
                        aria-label={`${a.code} ${text.edit}`} onClick={() => { setError(null); setDraft(toDraft(a)) }}>
                        <Pencil className="h-3.5 w-3.5" />{tr('common.edit')}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {draft && (
          <form className="panel-soft mt-4 space-y-4 p-3 sm:p-5" onSubmit={e => { e.preventDefault(); save() }}>
            <p className="text-sm font-semibold text-fg">{draft.id ? `${label} ${text.edit}` : tr('settings.areas.newOf').replace('{label}', String(label))}</p>
            {error && <p role="alert" className="rounded-lg bg-danger-weak px-3 py-2 text-sm text-danger">{error}</p>}
            {/* 코드·이름·순서는 폼 자신의 폭으로 줄을 바꾼다(2026-12-17 반응형 점검) — 화면 폭 sm 으로 세 칸을 켜면 카드 속 카드라 좁은 본문
                (사이드바를 편 1024·AI 레일 옆)에서 이름 칸이 55~95px 로 눌렸다. 이름 칸은 12rem 아래로 줄지 않고, 모자라면 다음 줄로 간다 */}
            <div className="flex flex-wrap gap-3">
              <label className="flex w-40 max-w-full flex-col gap-1 text-xs text-fg-secondary">
                {text.code}{issueArea ? tr('settings.areas.codeRule') : ''}
                <input className={`app-input ${draft.id ? 'bg-surface-subtle text-fg-secondary' : ''}`} value={draft.code} readOnly={!!draft.id} aria-readonly={!!draft.id}
                  data-area-code
                  pattern={issueArea ? ISSUE_AREA_CODE_RE.source.replace(/^\^|\$$/g, '') : undefined}
                  title={draft.id ? tr('settings.areas.codeLocked') : issueArea ? tr('settings.areas.codeIssueHint') : tr('settings.areas.codeAutoHint')}
                  onChange={e => setDraft({ ...draft, code: e.target.value, codeTouched: true })} disabled={pending} />
              </label>
              <label className="flex min-w-[min(100%,12rem)] flex-1 flex-col gap-1 text-xs text-fg-secondary">
                {text.name}
                <input className="app-input" value={draft.name} data-area-name
                  onChange={e => setName(e.target.value)} disabled={pending} />
              </label>
              <label className="flex w-24 flex-col gap-1 text-xs text-fg-secondary">
                {text.order}
                <input className="app-input" type="number" min={0} step={1} value={draft.sortOrder} data-area-order
                  onChange={e => setDraft({ ...draft, sortOrder: e.target.value })} disabled={pending} />
              </label>
            </div>
            {/* min-w-0 — fieldset 의 기본 최소 폭은 내용 폭(min-content)이라 팀 알약들이 폼보다 넓게 밀어 카드(overflow-hidden)가
                고르기 칸을 잘랐다(320 폰, 2026-12-17 반응형 점검) */}
            <fieldset className="min-w-0 space-y-2">
              <legend className="text-xs text-fg-secondary">{text.teams}</legend>
              {formTeams.length === 0 ? (
                <p className="text-xs text-fg-muted">{tr('settings.areas.noTeams')}</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {formTeams.map(t => (
                    // 고르기 칸은 제 글자 폭(w-auto) — app-input 의 w-full 이면 줄어드는 알약 안에서 칸이 폭을 다 가져가 팀 이름이 자리가 남는데도
                    // 말줄임으로 잘렸다. 알약은 폼 폭을 넘지 않고(max-w-full) 이름만 줄어든다(2026-12-17 반응형 점검)
                    <label key={t.id} className={`flex max-w-full items-center gap-1.5 whitespace-nowrap rounded-lg border border-border px-2 py-1 text-xs ${t.active ? 'text-fg' : 'text-fg-muted'}`}>
                      <span className="min-w-0 max-w-[12rem] truncate" title={teamText(t)}>{teamText(t)}</span>
                      <select className="app-input h-7 w-auto shrink-0 py-0 text-xs" value={draft.teams[t.id] ?? ''} data-area-team={t.code}
                        aria-label={tr('settings.areas.teamRole').replace('{t}', String(nameOf(t)))}
                        onChange={e => setTeam(t.id, e.target.value as AreaTeamKind | '')} disabled={pending}>
                        <option value="">—</option>
                        <option value="primary">{tr(TEAM_KIND_LABEL.primary)}</option>
                        <option value="support">{tr(TEAM_KIND_LABEL.support)}</option>
                      </select>
                    </label>
                  ))}
                </div>
              )}
            </fieldset>
            <label className="flex min-h-6 items-center gap-2 text-sm text-fg">
              <input type="checkbox" checked={draft.active} data-area-active
                onChange={e => setDraft({ ...draft, active: e.target.checked })} disabled={pending} />
              {tr('settings.forms.active')}
            </label>
            {!draft.active && <p data-area-deactivate-note className="text-xs leading-5 text-fg-secondary">{tr(DEACTIVATE_NOTE)}</p>}
            <SettingsSaveBar tone="subtle">
              <button type="button" className="btn btn-ghost" disabled={pending} onClick={() => { setDraft(null); setError(null) }}>{tr('common.cancel')}</button>
              <button type="submit" className="btn btn-primary" disabled={pending}>{pending ? tr('ann.saving') : tr('common.save')}</button>
            </SettingsSaveBar>
          </form>
        )}
        <p className="mt-3 text-xs leading-5 text-fg-muted">
          {tr('settings.areas.codeNote')}
        </p>
      </div>
    </section>
  )
}
