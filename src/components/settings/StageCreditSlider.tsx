'use client'

// 개발 워크플로 크레딧(스펙 2026-09-15 §5.1, 목업 2f1a7669) — 트랙 하나에 AS·IP·RW·IM 핸들과 100 에 잠긴 XX.
// 표는 프로젝트마다 하나다(2026-09-16). 카테고리별 if·doc 표를 없앴고 항목 credit_key 는 전이 계산에 쓰지 않는다.
// 값은 핸들 위에서 바로 고치고, XX 는 승인으로만 100 이 되므로 입력 없이 자물쇠로 굳힌다.
// 아래 미리보기는 지금 값으로 위임 Task 의 사건 흐름을 보여 준다(저장과 무관한 계산기).
// 순서·간격·단위 제약의 정본은 도메인(clampCredit·validateStageCredits — 프로젝트의 크레딧 정책 workflow.credit_policy, SP5b)이고 설정 액션(updateProjectSettings,
// workflow.stage_credits)이 다시 검사한다. 저장은 소급하지 않는다 — 이미 기록된 실적%는 그대로이고 다음 단계 전이부터 새 값이 쓰인다.
import { useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { useLocale } from '@/components/providers/LocaleProvider'
import { getSettingsCommandOutcome, updateProjectSettings, type SettingsCommandResult, type SettingsPatch } from '@/app/actions/settings'
import { newUuid } from '@/lib/domain/uuid'
import { statusOf } from '@/lib/domain/progress'
import type { DictKey } from '@/lib/i18n/dict'
import { ConflictCompare } from './ConflictCompare'
import { ConfigStateNotice } from './ConfigStateNotice'
import { SettingsSaveBar } from './SettingsSaveBar'
import {
  CREDIT_KEYS, CREDIT_MIN_GAP_MAX, CREDIT_POLICY_STEPS, DEFAULT_CREDIT_POLICY, DEFAULT_STAGE_CREDITS, STRUCTURAL_CREDIT_POLICY,
  clampCredit, validateStageCredits, type CreditKey, type CreditPolicy, type CreditTable, type StageCredits,
} from '@/lib/domain/stageCredits'

type Status = ReturnType<typeof statusOf>
/** 슬라이더 위 「현재 위치」 — 핸들 값이거나 사람이 직접 넣은 실적%. */
type Cursor = CreditKey | 'manual'

/** 설정 액션 결과 → 표시 문구(ok 면 null). LevelSettingsManager 와 같은 형태지만 서로 import 하지 않는다. */
function messageOf(r: SettingsCommandResult): string | null {
  if (r.ok) return null
  return r.kind === 'invalid' ? (r.fieldErrors[0]?.message ?? r.error) : r.error
}

const KEY_LABEL: Record<CreditKey, DictKey> = {
  as: 'settings.creditKey_as', ip: 'settings.creditKey_ip', rw: 'settings.creditKey_rw',
  im: 'settings.creditKey_im', xx: 'settings.creditKey_xx',
}
/** 색 — WBS 단계 칩과 같은 계열. RW 는 단계가 아니라 반려·재작업 사건이라 범례에서 마름모다. */
const DOT_CLS: Record<CreditKey, string> = {
  as: 'bg-pending', ip: 'bg-progress', rw: 'bg-danger', im: 'bg-action', xx: 'bg-success',
}
const RING_CLS: Record<CreditKey, string> = {
  as: 'border-pending', ip: 'border-progress', rw: 'border-danger', im: 'border-action', xx: 'border-success',
}
const STATUS_LABEL: Record<Status, DictKey> = {
  not_started: 'settings.creditPvNotStarted', in_progress: 'settings.creditPvInProgress',
  delayed: 'settings.creditPvDelayed', done: 'settings.creditPvDone',
}
const STATUS_CHIP: Record<Status, string> = {
  not_started: 'bg-surface-subtle text-fg-muted', in_progress: 'bg-progress-weak text-progress',
  delayed: 'bg-danger-weak text-danger', done: 'bg-success-weak text-success',
}
/** 눈금 — 5 마다 긋고 10 마다 숫자를 붙인다(읽기용 자 — 입력 단위·최소 간격은 프로젝트의 크레딧 정책이 정한다, SP5b). */
const TICK = 5
const TICK_MAJOR = 10
const SCALE_TICKS = Array.from({ length: 100 / TICK + 1 }, (_, i) => i * TICK)

/** 미리보기 흐름 — 위임 Task 하나가 거치는 사건 순서(스펙 §3.4 사건 표). */
const FLOW: { ev: DictKey; order: string; stage: Exclude<CreditKey, 'rw'>; cur: Cursor; same?: boolean }[] = [
  { ev: 'settings.creditPvEvAssign', order: 'ready', stage: 'as', cur: 'as' },
  { ev: 'settings.creditPvEvClaim', order: 'claimed', stage: 'ip', cur: 'ip' },
  { ev: 'settings.creditPvEvManual', order: 'claimed', stage: 'ip', cur: 'manual', same: true },
  { ev: 'settings.creditPvEvReport', order: 'reported', stage: 'im', cur: 'im' },
  { ev: 'settings.creditPvEvApprove', order: 'approved', stage: 'xx', cur: 'xx' },
  { ev: 'settings.creditPvEvUnapprove', order: 'reported', stage: 'im', cur: 'im' },
  { ev: 'settings.creditPvEvReject', order: 'claimed', stage: 'ip', cur: 'rw' },
]

function LockGlyph({ spin }: { spin: boolean }) {
  return (
    <svg viewBox="0 0 10 10" aria-hidden className={`block h-2 w-2 ${spin ? '-rotate-45' : ''}`}>
      <path d="M2.5 4.5V3.2a2.5 2.5 0 0 1 5 0v1.3" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <rect x="1.6" y="4.5" width="6.8" height="4.6" rx="1" fill="currentColor" />
    </svg>
  )
}

export function StageCreditSlider({ projectId, initial, initialPolicy = null, editable, revision }: {
  projectId: string
  /** workflow.stage_credits — null 이면 코드 기본값으로 시작한다. */
  initial: StageCredits | null
  /** workflow.credit_policy(SP5b) — 입력 단위·최소 간격. null 이면 기본 정책(5 단위·간격 10 = 현행). 표와 한 명령으로 저장한다 */
  initialPolicy?: CreditPolicy | null
  editable: boolean
  /** 설정 문서의 revision — 첫 마운트 때 편집 세션의 기준(base)이 된다. 뒤에 바뀐 값은 저장에 쓰지 않는다(FN-2) */
  revision: number
}) {
  const router = useRouter()
  const { t } = useLocale()
  const [pending, startTransition] = useTransition()
  const [table, setTable] = useState<CreditTable>(() => ({ ...(initial?.default ?? DEFAULT_STAGE_CREDITS.default) }))
  const [baseline, setBaseline] = useState<CreditTable>(() => ({ ...(initial?.default ?? DEFAULT_STAGE_CREDITS.default) }))
  const [dirty, setDirty] = useState(false)
  const [policy, setPolicy] = useState<CreditPolicy>(() => ({ ...(initialPolicy ?? DEFAULT_CREDIT_POLICY) }))
  const [basePolicy, setBasePolicy] = useState<CreditPolicy>(() => ({ ...(initialPolicy ?? DEFAULT_CREDIT_POLICY) }))
  const policyChanged = policy.step !== basePolicy.step || policy.min_gap !== basePolicy.min_gap
  // 편집 세션의 기준 revision — LevelSettingsManager 와 같다(최종 리뷰 FN-2): prop 이 아니라 초안을 읽은 시점으로 보내고, 자기 저장·충돌 때만 올린다
  const [base, setBase] = useState(revision)
  const [saved, setSaved] = useState(false)
  const [noChange, setNoChange] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [fieldError, setFieldError] = useState<string | null>(null)
  const [conflict, setConflict] = useState<{ revision: number; latest: StageCredits | null } | null>(null)
  const [reviewing, setReviewing] = useState(false)
  const [uncertainPatch, setUncertainPatch] = useState<SettingsPatch | null>(null)
  // 현재 위치 — 트랙 채움과 ◆ 표시가 따라간다. 미리보기 행을 누르거나 핸들을 잡으면 바뀐다.
  const [cursor, setCursor] = useState<Cursor>('rw')
  const [manual, setManual] = useState(50)
  const [plan, setPlan] = useState(60)
  const trackRef = useRef<HTMLDivElement>(null)
  // 직접 입력은 초안으로 받고 포커스를 벗어날 때(또는 Enter) 클램프한다 — 타이핑 중간값(예: "4")이 곧바로
  // 이웃 간격에 걸려 튀지 않게.
  const [draft, setDraft] = useState<Partial<Record<CreditKey, string>>>({})

  const locked = !editable || pending || !!uncertainPatch
  const setValue = (key: CreditKey, raw: number) => {
    setTable(prev => ({ ...prev, [key]: clampCredit(raw, key, prev, policy) }))
    setDirty(true); setSaved(false); setNoChange(false); setError(null); setFieldError(null); setReviewing(false)
  }
  const commitDraft = (key: CreditKey) => {
    const raw = draft[key]
    if (raw === undefined) return
    setDraft(d => { const next = { ...d }; delete next[key]; return next })
    if (raw.trim() !== '' && Number.isFinite(Number(raw))) setValue(key, Number(raw))
  }
  const startDrag = (key: CreditKey) => (e: React.PointerEvent<HTMLDivElement>) => {
    setCursor(key)
    if (locked || !trackRef.current) return
    e.preventDefault()
    const handle = e.currentTarget
    handle.setPointerCapture?.(e.pointerId)
    const rect = trackRef.current.getBoundingClientRect()
    const move = (ev: PointerEvent) => { if (rect.width > 0) setValue(key, ((ev.clientX - rect.left) / rect.width) * 100) }
    const up = () => {
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', up)
      handle.removeEventListener('pointercancel', up)
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', up)
    handle.addEventListener('pointercancel', up)
  }
  const onHandleKey = (key: CreditKey) => (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (locked) return
    const cur = table[key]
    const next = e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? cur - policy.step
      : e.key === 'ArrowRight' || e.key === 'ArrowUp' ? cur + policy.step
        : e.key === 'Home' ? 0
          : e.key === 'End' ? 100
            : null
    if (next === null) return
    e.preventDefault()
    setValue(key, next)
  }
  async function submit(patch: SettingsPatch, resendCount = 0): Promise<void> {
    let r: SettingsCommandResult | null = null
    try { r = await updateProjectSettings(projectId, patch) } catch { /* 명령 이력에서 확인 */ }
    if (r?.ok) {
      setBase(r.revision); setBaseline({ ...table }); setBasePolicy({ ...policy }); setDirty(false); setSaved(true); setNoChange(r.revision === patch.expectedRevision)
      setReviewing(false); setUncertainPatch(null); setFieldError(null); router.refresh(); return
    }
    if (r?.kind === 'conflict') {
      // 최신 표는 고정 불변식으로만 읽는다(저장된 표는 그 시점 정책을 지켰다 — 정책 교차는 저장 때)
      const parsed = validateStageCredits(r.latest.values['workflow.stage_credits'] ?? DEFAULT_STAGE_CREDITS, STRUCTURAL_CREDIT_POLICY)
      setConflict({ revision: r.latest.revision, latest: parsed.ok ? parsed.credits : null })
      setError(messageOf(r)); setUncertainPatch(null); setReviewing(false); router.refresh(); return
    }
    if (r && (r.kind !== 'unavailable' || !r.retryable)) {
      const fieldMessage = r.kind === 'invalid' ? r.fieldErrors.find(e => e.key === 'workflow.stage_credits' || e.key === 'workflow.credit_policy')?.message : undefined
      setFieldError(fieldMessage ?? null)
      setError(fieldMessage ? null : messageOf(r) ?? t('settings.actionFailed'))
      setUncertainPatch(null); return
    }
    try {
      const found = await getSettingsCommandOutcome({ projectId }, patch.commandId)
      if (found.ok && found.outcome.status === 'applied') {
        setBase(found.outcome.revision); setBaseline({ ...table }); setBasePolicy({ ...policy }); setDirty(false); setSaved(true); setNoChange(found.outcome.revision === patch.expectedRevision)
        setReviewing(false); setUncertainPatch(null); setFieldError(null); router.refresh(); return
      }
    } catch { /* 같은 명령으로 재시도 */ }
    if (resendCount === 0) return submit(patch, 1)
    setUncertainPatch(patch)
    setError(t('settings.rootFolders.uncertain'))
  }
  function save() {
    if (conflict || (!dirty && !uncertainPatch)) return
    const v = validateStageCredits({ default: table }, policy)
    if (!v.ok) { setFieldError(v.error); return }
    if (!reviewing && !uncertainPatch) { setError(null); setReviewing(true); return }
    setError(null); setFieldError(null)
    // 정책이 바뀌었으면 표와 한 명령으로 — 서버 교차 검사(validateProjectConfig)가 두 값을 같이 본다
    const set: Record<string, unknown> = { 'workflow.stage_credits': v.credits, ...(policyChanged ? { 'workflow.credit_policy': policy } : {}) }
    const patch = uncertainPatch ?? { expectedRevision: base, commandId: newUuid(), set, unset: [] }
    startTransition(async () => submit(patch))
  }

  const cursorPct = cursor === 'manual' ? manual : table[cursor]
  const actualOf = (cur: Cursor) => cur === 'manual' ? manual : table[cur]

  return (
    <div data-stage-credits className="space-y-3 pt-2">
      <div data-credit-table="default" className="rounded-[10px] border border-border bg-surface">
        {/* ── 슬라이더 ── */}
        {/* touch-none 은 핸들에만 — 띠 전체에 두면 폰에서 띠 위에서 시작한 세로 밀기가 화면을 굴리지 않았다(2026-12-17 반응형 점검) */}
        {/* 좌우 여백은 폰(640 미만)에서 20px — 트랙이 약 190px 인 320 폰에서 이웃 값 칸이 3px 겹쳤다(2026-12-17 반응형 점검). 양 끝 값 칸(2.75em)의 반이 여백에 든다.
            값 줄(left·right)과 트랙 여백(px)은 늘 같은 값이어야 값이 핸들 위에 선다 */}
        <div className="relative select-none px-5 pb-[34px] pt-[50px] sm:px-7">
          {/* 값 — 핸들 바로 위. 핸들과 형제로 두어야 숫자를 눌러도 드래그가 걸리지 않는다. */}
          <div className="pointer-events-none absolute left-5 right-5 top-2.5 h-[38px] sm:left-7 sm:right-7">
            {CREDIT_KEYS.map(key => (
              <div key={key} data-credit-label={key}
                className="pointer-events-auto absolute top-0 flex -translate-x-1/2 flex-col items-center"
                style={{ left: `${table[key]}%` }}>
                <span className={`text-meta leading-[15px] font-semibold ${cursor === key ? 'text-critical' : 'text-fg-muted'}`}>
                  {key.toUpperCase()}
                </span>
                {key === 'xx' ? (
                  <span data-credit-fixed="xx" title={t('settings.creditXxLocked')}
                    className="w-[2.75em] text-center font-mono text-[15px] font-semibold tabular-nums text-fg-muted">
                    100
                  </span>
                ) : (
                  <input
                    type="text"
                    inputMode="numeric"
                    data-credit-input={key}
                    aria-label={`${key.toUpperCase()} ${t(KEY_LABEL[key])}`}
                    value={draft[key] ?? String(table[key])}
                    readOnly={locked}
                    onFocus={() => setCursor(key)}
                    onChange={e => setDraft(d => ({ ...d, [key]: e.target.value }))}
                    onBlur={() => commitDraft(key)}
                    onKeyDown={e => { if (e.key === 'Enter') commitDraft(key) }}
                    // 폭 2.75em — 값은 두 자리(0~99)다. 3.4em 이면 폰의 좁은 트랙(약 190px)에서 이웃 칸과 13px 넘게 겹쳐 옆 칸이 눌렸다(2026-12-17 반응형 점검)
                    className={`w-[2.75em] border-0 border-b-[1.5px] border-transparent bg-transparent p-0 text-center font-mono text-[15px] font-semibold tabular-nums outline-none hover:border-border-input focus:border-action ${cursor === key ? 'text-critical' : 'text-fg'}`}
                  />
                )}
              </div>
            ))}
          </div>

          <div ref={trackRef} data-credit-track className="relative h-[3px] rounded-sm bg-border-input">
            <div data-credit-fill className="absolute left-0 top-0 h-full rounded-sm bg-critical/55"
              style={{ width: `${cursorPct}%` }} aria-hidden />

            {cursor === 'manual' && (
              <>
                <span data-credit-manual-mark aria-hidden
                  className="absolute top-1/2 -ml-1.5 -mt-1.5 h-3 w-3 rotate-45 rounded-[2px] border-2 border-critical bg-surface"
                  style={{ left: `${manual}%` }} />
                <span aria-hidden className="absolute top-3.5 -translate-x-1/2 whitespace-nowrap text-meta font-bold text-critical"
                  style={{ left: `${manual}%` }}>
                  {t('settings.creditPvTagManual')}
                </span>
              </>
            )}

            {CREDIT_KEYS.map(key => {
              const isCursor = cursor === key
              if (key === 'xx') {
                return (
                  <span key={key} data-credit-handle="xx" data-credit-locked="" role="img"
                    aria-label={t('settings.creditXxLocked')} title={t('settings.creditXxLocked')}
                    className={`absolute top-1/2 grid cursor-not-allowed place-items-center border-2 shadow-sm ${isCursor ? '-ml-[7px] -mt-[7px] h-3.5 w-3.5 rotate-45 rounded-[2px] border-critical bg-critical text-critical-fg' : '-ml-2 -mt-2 h-4 w-4 rounded-full border-success bg-success text-success-fg'}`}
                    style={{ left: '100%' }}>
                    <LockGlyph spin={isCursor} />
                  </span>
                )
              }
              return (
                <div
                  key={key}
                  role="slider"
                  tabIndex={locked ? -1 : 0}
                  aria-label={`${key.toUpperCase()} ${t(KEY_LABEL[key])}`}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={table[key]}
                  aria-disabled={locked}
                  data-credit-handle={key}
                  onPointerDown={startDrag(key)}
                  onKeyDown={onHandleKey(key)}
                  onFocus={() => setCursor(key)}
                  // 누르는 자리는 보이는 핸들(16px)보다 넓게(40×40, 가로 가운데) — 위로는 넓히지 않고 핸들 위쪽에서 아래로만 편다
                  // (위로 넓히면 바로 위 값 칸을 덮어 칸을 누를 수 없다). 아래 눈금은 pointer-events-none 이라 가리지 않는다(2026-12-17 반응형 점검)
                  className={`absolute top-1/2 touch-none border-2 shadow-sm before:absolute before:left-1/2 before:top-1 before:-ml-5 before:size-10 before:content-[''] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-action ${isCursor ? '-ml-[7px] -mt-[7px] h-3.5 w-3.5 rotate-45 rounded-[2px] border-critical bg-critical' : `-ml-2 -mt-2 h-4 w-4 rounded-full bg-surface ${RING_CLS[key]}`} ${locked ? 'opacity-70' : 'cursor-grab active:cursor-grabbing'}`}
                  style={{ left: `${table[key]}%` }}
                />
              )
            })}
          </div>

          <div data-credit-scale className="pointer-events-none absolute bottom-1 left-7 right-7 h-[30px]" aria-hidden>
            {SCALE_TICKS.map(v => (
              <span key={v} data-credit-tick={v} className="absolute top-0" style={{ left: `${v}%` }}>
                <span className={`absolute -translate-x-[0.5px] w-px bg-border-input ${v % TICK_MAJOR === 0 ? 'h-2.5' : 'h-1.5'}`} />
                {v % TICK_MAJOR === 0 && (
                  <span data-credit-tick-label={v}
                    className="absolute top-3.5 -translate-x-1/2 text-meta leading-none tabular-nums text-fg-muted">
                    {v}
                  </span>
                )}
              </span>
            ))}
          </div>
        </div>

        {/* ── 범례 ── */}
        <div className="flex flex-wrap gap-x-3.5 gap-y-1 px-[18px] pb-3.5 text-xs text-fg-muted">
          {CREDIT_KEYS.map(key => (
            <span key={key} className="inline-flex items-center gap-1.5">
              <span className={`h-[9px] w-[9px] shrink-0 ${DOT_CLS[key]} ${key === 'rw' ? 'rotate-45 rounded-[2px]' : 'rounded-full'}`} aria-hidden />
              {key.toUpperCase()} {t(KEY_LABEL[key])}{key === 'rw' ? ` (${t('settings.creditRwNote')})` : ''}
            </span>
          ))}
        </div>

        {/* ── 미리보기 ── */}
        <div data-credit-preview className="flex flex-col gap-2.5 border-t border-border px-[18px] pb-3 pt-3.5">
          <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2">
            <h3 className="text-sm font-bold text-fg">{t('settings.creditPvTitle')}</h3>
            <label className="ml-auto inline-flex items-center gap-1.5 text-xs text-fg-secondary">
              {t('settings.creditPvPlan')}
              <input type="number" min={0} max={100} step={policy.step} data-credit-pv-plan value={plan}
                onChange={e => setPlan(Math.max(0, Math.min(100, Number(e.target.value) || 0)))}
                className="app-input h-7 w-16 text-right text-xs tabular-nums" />
              %
            </label>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] border-collapse">
              <thead>
                <tr>
                  {(['settings.creditPvColEvent', 'settings.creditPvColOrder', 'settings.creditPvColStage'] as DictKey[]).map(k => (
                    <th key={k} className="whitespace-nowrap border-b border-border px-2.5 pb-2 pt-1 text-left text-meta leading-4 font-semibold text-fg-muted">
                      {t(k)}
                    </th>
                  ))}
                  <th className="whitespace-nowrap border-b border-border px-2.5 pb-2 pt-1 text-right text-meta leading-4 font-semibold text-fg-muted">
                    {t('settings.creditPvColActual')}
                  </th>
                  <th className="whitespace-nowrap border-b border-border px-2.5 pb-2 pt-1 text-left text-meta leading-4 font-semibold text-fg-muted">
                    {t('settings.creditPvColProgress')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {FLOW.map((f, i) => {
                  const actual = actualOf(f.cur)
                  const st = statusOf(actual, plan, null, '')
                  const on = cursor === f.cur
                  return (
                    <tr key={i} data-credit-pv-row={i} aria-selected={on} tabIndex={0}
                      onClick={() => setCursor(f.cur)}
                      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setCursor(f.cur) } }}
                      className={`cursor-pointer ${on ? 'bg-critical-weak' : 'hover:bg-surface-subtle'}`}>
                      <td className="whitespace-nowrap border-b border-border px-2.5 py-[7px] text-[13px] font-medium text-fg">
                        <span className={`mr-2 inline-block h-2 w-2 rotate-45 bg-critical ${on ? '' : 'invisible'}`} aria-hidden />
                        {t(f.ev)}
                      </td>
                      <td className="whitespace-nowrap border-b border-border px-2.5 py-[7px] font-mono text-xs text-fg-secondary">
                        {f.order}
                      </td>
                      <td className="whitespace-nowrap border-b border-border px-2.5 py-[7px] text-[13px]">
                        <span className={`inline-flex items-center gap-1.5 ${f.same ? 'text-fg-muted' : 'text-fg'}`}>
                          <span className={`h-2 w-2 shrink-0 rounded-full ${DOT_CLS[f.stage]}`} aria-hidden />
                          {f.stage.toUpperCase()} {t(KEY_LABEL[f.stage])}{f.same ? ` · ${t('settings.creditPvSame')}` : ''}
                        </span>
                      </td>
                      <td data-credit-pv-actual={i} className="whitespace-nowrap border-b border-border px-2.5 py-[7px] text-right font-mono text-[13px] tabular-nums text-fg">
                        {f.cur === 'manual' ? (
                          <span className="inline-flex items-center gap-1.5">
                            <input type="number" min={0} max={99} step={policy.step} data-credit-pv-manual value={manual}
                              aria-label={t('settings.creditPvEvManual')}
                              onChange={e => { setManual(Math.max(0, Math.min(99, Number(e.target.value) || 0))); setCursor('manual') }}
                              className="app-input h-7 w-16 text-right text-xs tabular-nums" />
                            <span className="rounded bg-critical-weak px-1.5 text-meta font-semibold text-critical">
                              {t('settings.creditPvTagManual')}
                            </span>
                          </span>
                        ) : (
                          <>
                            {actual}
                            {f.cur === 'rw' && (
                              <span className="ml-1.5 rounded bg-danger-weak px-1.5 text-meta font-semibold text-danger">RW</span>
                            )}
                          </>
                        )}
                      </td>
                      <td className="whitespace-nowrap border-b border-border px-2.5 py-[7px]">
                        <span data-credit-pv-status={i} className={`inline-block rounded-full px-2 py-px text-meta font-semibold ${STATUS_CHIP[st]}`}>
                          {t(STATUS_LABEL[st])}
                        </span>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          <p className="text-xs leading-5 text-fg-muted">{t('settings.creditPvHint')}</p>
        </div>
      </div>

      {/* 크레딧 정책(SP5b — workflow.credit_policy): 입력 단위·이웃 최소 간격. 줄이면 반례(0/20/25/90/100) 같은 표를 저장할 수 있다 */}
      <div data-credit-policy className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-fg-secondary">
        <label className="flex items-center gap-1.5">
          {t('settings.creditPolicyStep')}
          <select className="app-input h-8 w-20 text-xs" value={policy.step} disabled={locked} data-credit-policy-step
            onChange={e => { setPolicy(p => ({ ...p, step: Number(e.target.value) as CreditPolicy['step'] })); setDirty(true); setSaved(false); setReviewing(false); setFieldError(null) }}>
            {CREDIT_POLICY_STEPS.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-1.5">
          {t('settings.creditPolicyGap')}
          <input type="number" min={1} max={CREDIT_MIN_GAP_MAX} step={1} className="app-input h-8 w-20 text-xs" value={policy.min_gap} disabled={locked} data-credit-policy-gap
            onChange={e => { const g = Math.round(Number(e.target.value)); if (Number.isFinite(g)) { setPolicy(p => ({ ...p, min_gap: Math.min(CREDIT_MIN_GAP_MAX, Math.max(1, g)) })); setDirty(true); setSaved(false); setReviewing(false); setFieldError(null) } }} />
        </label>
        <span className="text-meta text-fg-muted">{t('settings.creditPolicyHint')}</span>
      </div>
      {fieldError && <ConfigStateNotice kind="field" message={fieldError} />}
      {error && <div data-credit-error><ConfigStateNotice kind="patch" message={error} /></div>}
      {editable ? (
        <SettingsSaveBar summary={t('settings.creditsNoRetro')}>
          <button type="button" data-credit-save onClick={save} disabled={pending || (!dirty && !uncertainPatch) || !!conflict}
            className="btn btn-primary h-8 px-3 text-xs">
            {uncertainPatch ? t('settings.workflow.retry') : reviewing ? t('settings.creditsSave') : t('settings.review.title')}
          </button>
        </SettingsSaveBar>
      ) : (
        <p className="text-meta text-fg-muted">{t('settings.creditsNoRetro')}</p>
      )}
      {reviewing && !conflict && !uncertainPatch && <section aria-label={t('settings.review.title')} className="space-y-2 rounded-lg border border-border bg-surface-subtle p-3 text-sm">
        <h3 className="font-semibold text-fg">{t('settings.review.title')}</h3>
        {CREDIT_KEYS.filter(key => baseline[key] !== table[key]).map(key =>
          <p key={key} className="text-fg-secondary">{key.toUpperCase()}: {baseline[key]}% → {table[key]}%</p>)}
        {policyChanged && <p className="text-fg-secondary">{t('settings.creditPolicyStep')} {basePolicy.step} → {policy.step} · {t('settings.creditPolicyGap')} {basePolicy.min_gap} → {policy.min_gap}</p>}
        <p className="text-fg-secondary">{t('settings.credits.reviewNote')}</p>
        <button type="button" className="btn btn-ghost" onClick={() => setReviewing(false)}>{t('settings.credits.keepEditing')}</button>
      </section>}
      {conflict && <ConflictCompare rows={[{ key: 'workflow.stage_credits', label: t('settings.workflow.stage_credits.label'),
        mine: CREDIT_KEYS.map(key => `${key.toUpperCase()} ${table[key]}`).join(' · '),
        latest: conflict.latest ? CREDIT_KEYS.map(key => `${key.toUpperCase()} ${conflict.latest!.default[key]}`).join(' · ') : t('settings.notify.policy.corrupted'),
      }]} latestAvailable={conflict.latest !== null}
        onMine={() => { setBase(conflict.revision); setConflict(null); setReviewing(false); setError(null) }}
        onLatest={() => { if (conflict.latest) { setTable({ ...conflict.latest.default }); setBaseline({ ...conflict.latest.default }) } setBase(conflict.revision); setDirty(false); setReviewing(false); setConflict(null); setError(null) }} />}
      {saved && <p data-credit-saved role="status" className="text-xs text-success">{noChange ? t('settings.save.noChange') : t('settings.creditsSaved')}</p>}
    </div>
  )
}
