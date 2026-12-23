'use client'
// 위임 표 — WBS 트리 순서로 항목을 나열하고 리프마다 위임 체크·단계·주문 상태·착수 대기 사유·에이전트·마지막 신호·조정.
// 부모 행 체크 = 하위 리프 일괄(관리자). 체크는 즉시 표시되고 잠기지 않는다. 1.5초 모아 applyHubDelegations 1건으로
// 보내고 응답의 허브로 표를 갱신한다(2026-09-14 체크 지연 개선 — 종전 체크 1개 = 액션 2건 직렬 + 0.8~1.0초 잠김).
// 조정(승인·반려·승인 취소·재작업 요청·중단)과 단계 직접 조정은 관리자 또는 서브트리 관리자
// (대상 리프의 strict 조상 중 담당자가 나, HubRow.canManage — 트랙 B, 2026-09-15) — 승인만은 자기 담당·자기 착수를
// 뺀 HubRow.canApprove(AUTH-07a) — runHubProcessOp 1건으로 끝나고 응답의 허브로 교체한다(스펙 §11).
// 페이지 전체 refresh 금지(스펙 §7).
//
// 표 서식(2026-09-17 개편):
// 열 10개를 7개 + 여유 열로 줄이고 table-layout: fixed + <colgroup> 으로 폭을 사용자가 끌어 바꾼다.
// 좌우 스크롤 상자에 높이를 줘 세로 sticky 머리글이 실제로 붙게 했고, 왼쪽 두세 열을 고정한다.
// 상태 변형(hover·열림 여부로 display 를 바꾸는) 유틸은 쓰지 않는다 — globals.css 끝의 반응형
// 안전망이 named layer 를 이겨 조용히 죽는다(CLAUDE.md). 조정 버튼은 상시 노출이다.
//
// 보기 도구(2026-12-16): 번호·열 숨김·돋보기·완료 숨김·글자 크기·전체 화면은 작업 계획과 같은 부품·같은 저장 값을 쓴다.
// 저장 대기 표시는 도구 줄이 아니라 표 아래에 둔다 — 체크할 때마다 도구 줄이 접히면 표가 밀려 다음 체크가 엉뚱한 줄에 떨어진다.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ChevronRight, Hash, ListChecks, Maximize2, Minimize2, Pencil } from 'lucide-react'
import type { AgentHub, HubRow } from '@/lib/domain/agentHub'
import { hideDoneRows } from '@/lib/domain/hubRows'
import { ageLabel } from '@/lib/domain/seatmap'
import { useStageLabel } from '@/components/wbs/StageLabelsProvider'
import { updateAgentPrompt } from '@/app/actions/wbsSpec'
import { applyHubDelegations, runHubProcessOp, type HubDelegationsResult, type HubProcessOp, type WbsStageCode } from '@/app/actions/agentHub'
import { PendingSaveChip } from '@/components/wbs/PendingSaveChip'
import { WbsFontSizeControl } from '@/components/wbs/WbsFontSizeControl'
import { useWbsFontScale } from '@/components/wbs/useWbsFontScale'
import type { ProgressLens } from '@/components/wbs/useProgressLens'
import { Icon } from '@/components/ui/Icon'
import { hubFontScaleVariables } from '@/lib/wbsFontScale'
import { queueUiPref } from '@/lib/prefs/debouncedSave'
import { useRoomyViewport } from '@/lib/hooks/useCompactViewport'
import { PresenceStrip } from '@/components/app/PresenceStrip'
import { ConflictResolver, type ConflictField } from '@/components/ui/ConflictResolver'
import { HUB_ROW_PEERS_MAX, type HubActivityKind, type HubOnlineUser, type HubPresencePeer } from '@/lib/domain/hubPresence'
import { presenceStyle } from '@/lib/domain/sheetPresence'
import { editSessionStore } from '@/lib/sync/editSession'
import { usePendingDelegations } from './usePendingDelegations'
import type { DictKey } from '@/lib/i18n/dict'
import { TaskFinder, useTaskFinder } from '@/components/wbs/TaskFinder'
import { useLocale } from '@/components/providers/LocaleProvider'
import { fill } from '@/components/agents/labelKeys'
import { NEEDS_DELEGATION_TONE, NO_ORDER, REASON_TONE, STAGE_CODES, STATE_TONE } from './labels'
import { NOTE_PLACEHOLDER_KEY, OP_LABEL_KEY, OP_TITLE_KEY, STATE_LABEL_KEY, type HubOpKind } from './labelKeys'
import s from './delegationTable.module.css'

export type HubFilter = 'mine' | 'all'

type Props = {
  rows: readonly HubRow[]
  /** 항목 id → 개요 번호(작업 계획의 번호 열과 같은 값) */
  numbers: ReadonlyMap<string, string>
  projectId: string
  isAdmin: boolean
  filter: HubFilter
  onFilter: (f: HubFilter) => void
  nowMs: number
  /** 묶음 저장·조정 응답에 실린 허브로 화면을 교체한다 — 재조회 요청 없음. */
  onHub: (hub: AgentHub) => void
  /** 재조회가 필요한 변경(프롬프트 저장, 저장 뒤 재조회 실패) — refreshAgentHub 1회. */
  onChanged: () => Promise<void> | void
  /** 이름 클릭 → 그 WBS 항목의 상세 패널을 이 화면 위에 연다(AgentHubView 가 RowDetailPanel 을 띄운다). */
  onSelect?: (itemId: string) => void
  /** 현재 위임·승인 화면 접속자 목록(본인 포함) — 툴바 오른쪽 끝에 작업 계획과 같은 아바타 스트립으로 표시한다. */
  online?: readonly HubOnlineUser[]
  meId?: string | null
  /** 행 id → 그 행을 현재 편집·검토 중인 타 사용자 목록(프레즌스). */
  rowPeers?: ReadonlyMap<string, HubPresencePeer[]>
  /** 내가 현재 편집 중인 행·활동을 상위 프레즌스 훅으로 전달한다. */
  onActivityChange?: (activity: { itemId: string; activity: HubActivityKind } | null) => void
  /** 계정에 남은 보기 값 — 작업 계획의 번호 열·완료 숨김과 같은 값이다 */
  initialOutline: boolean
  initialHideDone: boolean
  /** 진척 돋보기 — 상태는 화면이 쥔다(카드와 전체 화면의 Esc 가 같이 본다) */
  lens: ProgressLens
  /** 돋보기를 쓸 수 없는 이유 — 있으면 단추를 잠그고 이유를 툴팁으로 보인다 */
  lensBlocked: string | null
  /** 전체 화면은 승인 대기까지 덮으므로 화면이 연다 */
  fullscreen: boolean
  onFullscreen: () => void
}

type NoteKind = 'reject' | 'rework'
type HubConflict =
  | { kind: 'prompt'; itemId: string; target: string; mine: string; latest: string | null; base: string | null }
  | { kind: 'stage'; itemId: string; target: string; mine: WbsStageCode | null; latest: WbsStageCode | null; base: WbsStageCode | null }

const normPrompt = (v: string | null | undefined): string | null => {
  const trimmed = (v ?? '').trim()
  return trimmed === '' ? null : trimmed
}
/**
 * 주문 상태별 조정 버튼(§11). note 가 있는 것은 사유 입력 줄을, confirm 인 것(중단 — 되돌리기 어렵다)은
 * 같은 자리에 확인 줄을 먼저 연다(브라우저 confirm() 금지).
 * who='admin' 은 관리자 또는 서브트리 관리자(중단), 'review' 는 관리자·담당자 본인·서브트리
 * 관리자(반려·승인 취소·재작업 요청, 2026-09-14 "담당자 본인도 허용" + 2026-09-15 트랙 B). 서버 자격
 * (loadOrderForAdmin·loadOrderForReview·requireSubtreeManagerOrAdmin, runHubProcessOp)과 같은 경계다.
 * 승인은 who 대신 r.canApprove 만 본다 — 서브트리 관리자라도 그 리프의 담당자 본인이거나 그 주문을 claim 한
 * 계정이면 안 뜬다(분리 원칙, requireCompletionApprover — AUTH-07a).
 */
type OpButton = { kind: HubOpKind; who: 'admin' | 'review'; note?: NoteKind; confirm?: true }
const OPS_BY_STATUS: Readonly<Record<string, readonly OpButton[]>> = {
  reported: [{ kind: 'approve', who: 'admin' }, { kind: 'reject', who: 'review', note: 'reject' }],
  approved: [{ kind: 'unapprove', who: 'review' }, { kind: 'rework', who: 'review', note: 'rework' }],
  claimed: [{ kind: 'stop', who: 'admin', confirm: true }],
}

/**
 * 열 정의 — 여기 순서가 곧 <colgroup> 과 셀 순서다. w 는 기본 폭, min 은 끌어서 줄일 수 있는 하한.
 * table-layout: fixed 는 내용이 열보다 길면 잘라내므로 하한을 열마다 따로 둔다.
 * 맨 끝 "여유" 열은 남는 폭을 먹는 자리라 손잡이를 두지 않는다.
 */
const COLS = [
  { key: 'check', label: 'agentHub.col.check', w: 44, min: 38 },
  { key: 'outline', label: 'wbs.colOutline', w: 84, min: 52 },
  { key: 'code', label: 'agentHub.col.code', w: 126, min: 80 },
  { key: 'name', label: 'agentHub.col.name', w: 296, min: 140 },
  { key: 'owner', label: 'agentHub.col.owner', w: 88, min: 60 },
  { key: 'state', label: 'agentHub.col.state', w: 208, min: 140 },
  { key: 'reason', label: 'agentHub.col.reason', w: 116, min: 72 },
  { key: 'agent', label: 'agentHub.col.agent', w: 162, min: 92 },
  { key: 'ops', label: 'agentHub.col.ops', w: 176, min: 96 },
] as const satisfies ReadonlyArray<{ key: string; label: DictKey; w: number; min: number }>
/** WBS(WbsGanttSheet) 와 같은 1단계(루트) 색 스트립 팔레트 — 루트 순서대로 순환(rootIdx % 길이). */
const L1_BAND = ['#3b82f6', '#14b8a6', '#8b5cf6', '#f59e0b', '#f43f5e', '#22c55e', '#06b6d4', '#64748b'] as const
type ColKey = (typeof COLS)[number]['key']
/** 「열 숨김」이 접는 열 — 맡기고 승인하는 데 쓰는 열(위임·코드·작업·단계·상태·조정)은 늘 남는다 */
const HIDEABLE: ReadonlySet<ColKey> = new Set<ColKey>(['owner', 'reason', 'agent'])
/** 글자를 키우면 같은 비율로 넓히는 열 — 번호·단추·선택은 잘리면 뜻이 달라진다. 나머지 열은 말줄임과 툴팁이 있다 */
const WIDENED: ReadonlySet<ColKey> = new Set<ColKey>(['outline', 'state', 'reason', 'ops'])
const COL_W = Object.fromEntries(COLS.map(c => [c.key, c.w])) as Record<ColKey, number>
const COL_MIN = Object.fromEntries(COLS.map(c => [c.key, c.min])) as Record<ColKey, number>
/** 열 너비는 이 브라우저에만 남는다 — 읽기·쓰기 모두 try/catch(사생활 보호 창·차단된 사이트 데이터). */
/** 단계 기본 이름의 사전 키 — WBS 화면(wbs.stage*)과 같은 문구. 프로젝트가 정한 이름이 있으면 그쪽이 이긴다(useStageLabel). */
const STAGE_KEY: Readonly<Record<(typeof STAGE_CODES)[number], DictKey>> = { as: 'wbs.stageAs', ip: 'wbs.stageIp', im: 'wbs.stageIm', xx: 'wbs.stageXx' }
const COL_W_KEY = 'dflow-hub-colw'
const VIEW_KEY = 'dflow-hub-view'
/**
 * 동결 예산 — 왼쪽에 붙는 열(위임·번호·코드·작업)이 표 상자 폭에서 차지할 수 있는 최대 비율. 작업 계획(WbsGanttSheet)과 같은 값이다.
 * 휴대폰에서 위임+코드(170px)·번호(+84)·작업(+296)이 상자를 거의 다 덮어 단계·상태·조정 열이 30~100px 틈으로만 보였다
 * (2026-12-17 반응형 점검). 예산에 들지 못하는 열은 동결을 풀어 함께 스크롤한다 — 위임 열은 늘 남는다(이 화면의 주 조작).
 */
const FROZEN_MAX_RATIO = 0.55

const cls = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(' ')

/**
 * 부모 → 내가 켤 수 있는 자손 리프 id. 표 행이 전위 순서라 stack 없이 한 번에 만든다.
 * canToggle(리프·마일스톤 아님·관리자 또는 담당자 본인)로 미리 거른다 — 서버 가드
 * (requireDelegationRight)와 같은 규칙이라 묶음에 거부당할 항목이 실리지 않는다.
 * 관리자는 모든 리프가 canToggle 이라 종전과 같고, 멤버는 자기 담당 리프만 한 번에 켠다.
 * 완료 숨김으로 감춘 리프(hidden)는 뺀다 — 화면에 없는 끝난 작업이 묶음 체크로 다시 맡겨지면 안 된다.
 */
function leafDescendants(rows: readonly HubRow[], hidden: ReadonlySet<string> | undefined): Map<string, string[]> {
  const parentOf = new Map(rows.map(r => [r.itemId, r.parentId]))
  const out = new Map<string, string[]>()
  for (const r of rows) {
    if (!r.canToggle || hidden?.has(r.itemId)) continue
    let p = r.parentId
    while (p) { const l = out.get(p); if (l) l.push(r.itemId); else out.set(p, [r.itemId]); p = parentOf.get(p) ?? null }
  }
  return out
}

function ParentCheckbox({ state, count, onClick }: { state: 'all' | 'some' | 'none'; count: number; onClick: () => void }) {
  const { t } = useLocale()
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => { if (ref.current) ref.current.indeterminate = state === 'some' }, [state])
  // 네이티브 체크박스를 그대로 쓴다 — indeterminate 3상태를 직접 그리지 않으려는 것이고,
  // 날것으로 보이던 원인은 형태가 아니라 파란 기본색이라 accent-color 만 바꾼다.
  return (
    <label className={s.checkHit}>
      <input ref={ref} type="checkbox" data-hub-parent-toggle checked={state === 'all'}
        aria-label={fill(t('agentHub.parent.aria'), { n: count })} title={fill(t('agentHub.parent.title'), { n: count })}
        onChange={onClick} className="h-[15px] w-[15px] accent-action" />
    </label>
  )
}

/** 보기 도구의 그림 단추 — 작업 계획 도구 줄과 같은 모양. label 은 넓은 화면에서만 준다 */
function IconTool({ on, icon, label, children, ...rest }: { on: boolean; icon: React.ReactNode; label: string | null } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" {...rest} className={`btn h-9 px-3 text-xs ${on ? 'border border-border-focus bg-action-soft text-action' : 'btn-ghost'}`}>
      {icon}{label !== null && <span data-btn-label>{label}</span>}{children}
    </button>
  )
}

export function DelegationTable({
  rows, numbers, projectId, isAdmin, filter, onFilter, nowMs, onHub, onChanged, onSelect, online, meId, rowPeers, onActivityChange,
  initialOutline, initialHideDone, lens, lensBlocked, fullscreen, onFullscreen,
}: Props) {
  const { t } = useLocale()
  const stageName = useStageLabel()   // 프로젝트의 단계 이름(SP5b W2) — 없는 칸은 사전의 기본 이름
  /** null → 미착수, 모르는 코드 → 코드 그대로(표시 = 로깅 — 감추면 "단계 없음"으로 위장한다). */
  const stageDefault = (stage: string | null): string =>
    stage === null ? t('wbs.stageNoneOption') : (STAGE_CODES as readonly string[]).includes(stage) ? t(STAGE_KEY[stage as (typeof STAGE_CODES)[number]]) : stage
  const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set())
  // 프롬프트 저장·조정 처리 중인 행 — 체크는 잠그지 않으므로 여기에 들어가지 않는다.
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set())
  const [rowErr, setRowErr] = useState<ReadonlyMap<string, string>>(() => new Map())
  const [rowWarn, setRowWarn] = useState<ReadonlyMap<string, string>>(() => new Map())
  const [notice, setNotice] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  /** 프롬프트 편집을 시작할 때 화면이 본 서버 값(CAS 기대값) — 편집 중 원격 변경 감지·저장 충돌 비교에 쓴다. */
  const [promptBase, setPromptBase] = useState<string | null>(null)
  /** 저장 충돌 비교(작업 계획 ConflictResolver 와 동일 UX — 조용히 덮지도, 입력을 버리지도 않는다). */
  const [conflict, setConflict] = useState<HubConflict | null>(null)
  // 사유가 필요한 조정(반려·재작업)의 입력 줄. 한 번에 하나만 연다.
  const [noteOp, setNoteOp] = useState<{ itemId: string; orderId: string; kind: NoteKind } | null>(null)
  const [confirmOp, setConfirmOp] = useState<{ itemId: string; orderId: string; kind: 'stop' } | null>(null)
  const [noteDraft, setNoteDraft] = useState('')
  // 단계 select 의 낙관 표시 — 응답(성공·실패)이 오면 지운다. 실패면 서버값으로 돌아간다.
  const [stageOpt, setStageOpt] = useState<ReadonlyMap<string, string | null>>(() => new Map())
  // 착수 대기 사유 전문을 펼친 행. 칩을 누르면 열린다.
  const [reasonOpen, setReasonOpen] = useState<string | null>(null)
  // 표 보기 — 열 너비, 고정 범위(1=위임·코드, 2=작업까지), 밀도(기본 false = WBS 40px 행 높이).
  const [colW, setColW] = useState<Record<ColKey, number>>(COL_W)
  const [freeze, setFreeze] = useState<1 | 2>(1)
  const [dense, setDense] = useState(false)
  const [onlyWait, setOnlyWait] = useState(false)
  // 작업 계획과 같은 보기 도구 — 번호·완료 숨김은 계정에, 글자 크기는 이 브라우저에 같은 값으로 남는다. 열 숨김은 남기지 않는다.
  const [outline, setOutline] = useState(initialOutline)
  const [hideDone, setHideDone] = useState(initialHideDone)
  const [colsHidden, setColsHidden] = useState(false)
  const font = useWbsFontScale()
  const roomy = useRoomyViewport()
  /** 도구의 글자 이름 — 작업 계획처럼 폭 1600px 이상에서만 붙인다 */
  const labelOf = (key: DictKey) => (roomy ? t(key) : null)

  const byId = useMemo(() => new Map(rows.map(r => [r.itemId, r])), [rows])
  const serverValues = useMemo(() => new Map(rows.filter(r => r.isLeaf).map(r => [r.itemId, r.delegated] as const)), [rows])
  // 편집 중인 프롬프트의 원격 변경 여부 — 다른 사용자가 먼저 저장해 rows 가 갱신돼도 내 초안(draft)은 덮지 않고 알린다.
  const editingRow = editing ? byId.get(editing) ?? null : null
  const editingRemoteChanged = editing !== null && editingRow !== null && normPrompt(editingRow.prompt) !== promptBase
  // 1단계(루트) 순번·2단계(depth 1) 그룹 — WBS 의 좌측 색 띠와 1/2단계 가로 경계선을 같은 규칙으로 그린다.
  const l1Index = useMemo(() => {
    const rootIdx = new Map<string, number>()
    let seq = 0
    for (const r of rows) {
      if (r.depth === 0 || !r.parentId || !byId.has(r.parentId)) rootIdx.set(r.itemId, seq++)
    }
    const out = new Map<string, number>()
    for (const r of rows) {
      let cur: HubRow | undefined = r
      while (cur && !rootIdx.has(cur.itemId) && cur.parentId) cur = byId.get(cur.parentId)
      out.set(r.itemId, (cur ? rootIdx.get(cur.itemId) : undefined) ?? 0)
    }
    return out
  }, [rows, byId])
  const l2GroupId = useMemo(() => {
    const out = new Map<string, string | null>()
    for (const r of rows) {
      if (r.depth === 0) { out.set(r.itemId, null); continue }
      let cur: HubRow | undefined = r
      while (cur && cur.depth > 1 && cur.parentId) cur = byId.get(cur.parentId)
      out.set(r.itemId, cur && cur.depth === 1 ? cur.itemId : null)
    }
    return out
  }, [rows, byId])

  const pend = usePendingDelegations<HubDelegationsResult>({
    serverValues,
    commit: changes => applyHubDelegations(projectId, changes),
    onResult: (res, sent) => {
      const sid = `agent_hub:delegations:${projectId}`
      if (!res.ok) {
        // 묶음 전체 거부(가드·입력·타 프로젝트) — 보낸 행마다 같은 문구. 대기는 훅이 비워 서버값으로 돌아가 있다.
        setRowErr(m => { const n = new Map(m); for (const c of sent) n.set(c.itemId, res.error); return n })
        editSessionStore.setSession(sid, 'agent_hub', projectId, 'failed', { error: { kind: 'server_reject', message: res.error } })
        return
      }
      setRowErr(m => { const n = new Map(m); for (const c of sent) n.delete(c.itemId); for (const f of res.failed) n.set(f.itemId, f.error); return n })
      setRowWarn(m => { const n = new Map(m); for (const c of sent) n.delete(c.itemId); for (const w of res.warnings) n.set(w.itemId, w.warning); return n })
      setNotice(res.failed.length > 1
        ? fill(t('agentHub.notice.failed'), { n: res.failed.length, codes: res.failed.map(f => byId.get(f.itemId)?.code ?? f.itemId).join(', ') })
        : res.hubError ?? null)
      if (res.failed.length > 0) {
        editSessionStore.setSession(sid, 'agent_hub', projectId, 'failed', { error: { kind: 'partial_failed', message: res.failed[0].error } })
      } else {
        editSessionStore.setSession(sid, 'agent_hub', projectId, 'saved')
      }
      if (res.hub) onHub(res.hub)
      else void onChanged() // 저장은 됐고 재조회만 실패 — 한 번 더 시도한다.
    },
    onError: (message, sent) => {
      setRowErr(m => { const n = new Map(m); for (const c of sent) n.set(c.itemId, message); return n })
      editSessionStore.setSession(`agent_hub:delegations:${projectId}`, 'agent_hub', projectId, 'failed', { error: { kind: 'network', message } })
    },
  })

  // 전역 동기화 표시(GlobalBar SyncStatus) 연동 — 위임 대기·프롬프트 초안·사유 작성 상태를 보고한다(작업 계획과 동일).
  useEffect(() => {
    const sid = `agent_hub:delegations:${projectId}`
    if (pend.saving) {
      editSessionStore.setSession(sid, 'agent_hub', projectId, 'saving')
    } else if (pend.isPending) {
      editSessionStore.setSession(sid, 'agent_hub', projectId, 'editing')
    } else {
      const cur = editSessionStore.getSession(sid)
      if (cur && cur.status === 'editing') editSessionStore.removeSession(sid)
    }
  }, [pend.isPending, pend.saving, projectId])

  useEffect(() => {
    if (!editing) return
    const sid = `agent_hub:prompt:${editing}`
    if (busy.has(editing)) {
      editSessionStore.setSession(sid, 'agent_hub', editing, 'saving')
    } else if (editingRemoteChanged || (conflict?.kind === 'prompt' && conflict.itemId === editing)) {
      editSessionStore.setSession(sid, 'agent_hub', editing, 'conflict', {
        error: { kind: 'conflict', message: t('agentHub.prompt.remoteChanged') },
      })
    } else {
      editSessionStore.setSession(sid, 'agent_hub', editing, 'editing')
    }
    return () => {
      const cur = editSessionStore.getSession(sid)
      if (cur && cur.status !== 'saved' && cur.status !== 'saving') {
        editSessionStore.removeSession(sid)
      }
    }
  }, [editing, editingRemoteChanged, busy, conflict, t])

  useEffect(() => {
    if (!noteOp) return
    const sid = `agent_hub:note:${noteOp.itemId}`
    if (busy.has(noteOp.itemId)) {
      editSessionStore.setSession(sid, 'agent_hub', noteOp.itemId, 'saving')
    } else if (noteDraft.trim() !== '') {
      editSessionStore.setSession(sid, 'agent_hub', noteOp.itemId, 'editing')
    } else {
      editSessionStore.removeSession(sid)
    }
    return () => {
      const cur = editSessionStore.getSession(sid)
      if (cur && cur.status !== 'saved' && cur.status !== 'saving') {
        editSessionStore.removeSession(sid)
      }
    }
  }, [noteOp, noteDraft, busy])

  // 현재 편집 중인 행·활동을 상위 프레즌스 훅으로 전달 — 타 접속자 화면의 해당 행에 편집자 배지가 뜬다.
  const firstPendingId = pend.pending.size > 0 ? (pend.pending.keys().next().value ?? null) : null
  const activeItemId = editing ?? noteOp?.itemId ?? firstPendingId
  const activeKind: HubActivityKind = editing ? 'prompt' : noteOp ? 'note' : firstPendingId ? 'delegating' : ''
  useEffect(() => {
    onActivityChange?.(activeItemId && activeKind ? { itemId: activeItemId, activity: activeKind } : null)
  }, [activeItemId, activeKind, onActivityChange])

  // 완료 숨김 — 쓰던 글·확인 줄·저장 전 체크·실패·경고가 걸린 줄은 끝난 작업이어도 감추지 않는다.
  const noteItemId = noteOp?.itemId ?? null, confirmItemId = confirmOp?.itemId ?? null
  const done = useMemo(() => {
    if (!hideDone) return null
    const touched = [editing, noteItemId, confirmItemId].filter((id): id is string => id !== null)
    return hideDoneRows(rows, new Set([...touched, ...pend.pending.keys(), ...rowErr.keys(), ...rowWarn.keys()]))
  }, [hideDone, rows, editing, noteItemId, confirmItemId, pend.pending, rowErr, rowWarn])
  const leaves = useMemo(() => leafDescendants(rows, done?.hiddenIds), [rows, done])

  // 표시 행: mine 이면 내 담당 리프 + 내가 서브트리 관리자인 리프(트랙 B), 「승인 대기만」이면 WAIT 리프,
  // 그리고 그 조상만. 접힌 부모의 자손은 숨긴다. hiddenHere 는 이 보기에서 완료 숨김이 감춘 줄 수(접힘과 무관 — 작업 계획과 같다).
  const { candidates, hiddenHere } = useMemo(() => {
    let keep: Set<string> | null = null
    if (filter === 'mine' || onlyWait) {
      keep = new Set()
      for (const r of rows) {
        if (filter === 'mine' && !(r.isLeaf && (r.assigneeMine || r.canManage))) continue
        if (onlyWait && r.order?.state !== 'WAIT') continue
        keep.add(r.itemId)
        let p = r.parentId
        while (p) { keep.add(p); p = byId.get(p)?.parentId ?? null }
      }
    }
    const out: HubRow[] = []
    let gone = 0
    for (const r of rows) {
      if (keep && !keep.has(r.itemId)) continue
      if (done?.hiddenIds.has(r.itemId)) { gone++; continue }
      out.push(r)
    }
    return { candidates: out, hiddenHere: gone }
  }, [rows, filter, onlyWait, byId, done])
  const searchable = useMemo(() => candidates.map(r => ({
    id: r.itemId, name: r.name, parentId: r.parentId,
  })), [candidates])
  const finder = useTaskFinder(searchable, numbers)
  const visible = useMemo(() => candidates.filter(r => {
    let p = r.parentId
    while (p) {
      if (folded.has(p) && !finder.open.has(p)) return false
      p = byId.get(p)?.parentId ?? null
    }
    return true
  }), [candidates, folded, finder.open, byId])

  const waitCount = useMemo(() => rows.filter(r => r.order?.state === 'WAIT').length, [rows])

  const mapWith = <V,>(m: ReadonlyMap<string, V>, k: string, v: V | null) => { const n = new Map(m); if (v === null) n.delete(k); else n.set(k, v); return n }
  const setWith = (s2: ReadonlySet<string>, k: string, on: boolean) => { const n = new Set(s2); if (on) n.add(k); else n.delete(k); return n }

  // 폭의 동기 사본 — 상태 갱신은 다음 렌더에야 보이는데, 드래그의 pointermove·pointerup 과
  // 키 반복은 한 배치에 여러 번 들어온다. 매번 state 를 읽으면 그 배치의 첫 값만 반영된다.
  const wRef = useRef(colW)
  // ── 보기 설정 저장 — 이 브라우저 한정. 읽지 못해도 기본값으로 정상 동작해야 한다.
  useEffect(() => {
    try {
      const raw = localStorage.getItem(COL_W_KEY)
      if (raw) {
        const saved = JSON.parse(raw) as Partial<Record<ColKey, number>>
        const n = { ...COL_W }
        for (const c of COLS) { const v = saved[c.key]; if (typeof v === 'number' && Number.isFinite(v)) n[c.key] = Math.max(c.min, Math.round(v)) }
        wRef.current = n
        setColW(n)
      }
      const view = localStorage.getItem(VIEW_KEY)
      if (view) {
        const v = JSON.parse(view) as { freeze?: number; dense?: boolean }
        if (v.freeze === 2) setFreeze(2)
        if (typeof v.dense === 'boolean') setDense(v.dense)
      }
    } catch { /* 사생활 보호 창·차단된 사이트 데이터 — 기본값으로 간다 */ }
  }, [])

  const saveColW = (w: Record<ColKey, number>) => { try { localStorage.setItem(COL_W_KEY, JSON.stringify(w)) } catch {} }
  const saveView = (v: { freeze: 1 | 2; dense: boolean }) => { try { localStorage.setItem(VIEW_KEY, JSON.stringify(v)) } catch {} }

  const applyW = (next: Record<ColKey, number>, persist: boolean) => {
    wRef.current = next
    setColW(next)
    if (persist) saveColW(next)
  }
  const bump = (key: ColKey, px: number, persist: boolean) =>
    applyW({ ...wRef.current, [key]: Math.max(COL_MIN[key], Math.round(px)) }, persist)

  // 저장하는 폭은 글자 100% 기준이고, 화면에는 글자 크기를 곱해 그린다 — 키웠다 되돌려도 정해 둔 폭으로 돌아온다.
  const zoomOf = (key: ColKey) => (WIDENED.has(key) ? font.scale / 100 : 1)
  const shownW = (key: ColKey) => Math.round(colW[key] * zoomOf(key))

  const drag = useRef<{ key: ColKey; x: number; w: number } | null>(null)

  const onHandleDown = (key: ColKey) => (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.currentTarget.setPointerCapture?.(e.pointerId) // 포인터 캡처가 없는 환경(jsdom)에서도 드래그는 된다
    drag.current = { key, x: e.clientX, w: wRef.current[key] }
  }
  const onHandleMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = drag.current
    if (!d) return
    bump(d.key, d.w + (e.clientX - d.x) / zoomOf(d.key), false)
  }
  const onHandleUp = () => {
    if (!drag.current) return
    drag.current = null
    saveColW(wRef.current)
  }
  const onHandleKey = (key: ColKey) => (e: React.KeyboardEvent<HTMLButtonElement>) => {
    const step = e.shiftKey ? 32 : 8
    const cur = wRef.current[key]
    const next = e.key === 'ArrowLeft' ? cur - step : e.key === 'ArrowRight' ? cur + step : e.key === 'Home' ? COL_W[key] : null
    if (next === null) return
    e.preventDefault()
    bump(key, next, true)
  }
  const resetOne = (key: ColKey) => bump(key, COL_W[key], true)
  const resetAll = () => applyW(COL_W, true)

  // 가로로 밀려 있는 동안에만 고정 구역 오른쪽에 경계 그림자 — 속성만 바꿔 다시 그리지 않는다.
  const boxRef = useRef<HTMLDivElement>(null)
  const onScroll = () => { const el = boxRef.current; if (el) el.dataset.shift = el.scrollLeft > 0 ? '1' : '0' }
  // 표 상자 폭 — 동결 예산(FROZEN_MAX_RATIO)의 재료. 창 크기·사이드바·상세 패널·전체 화면이 바뀌면 상자 폭이 바뀌므로
  // 한 번 재고 끝내지 않고 따라간다(2026-12-17 반응형 점검 — 작업 계획과 같은 방식). 칠하기 전에 재서 좁은 화면의 첫 그림에 넓은 동결이
  // 비치지 않게 하고, 8px 단위로 내려 적어 창을 끄는 동안 수백 행을 픽셀마다 다시 그리지 않는다. 재기 전(0)은 예산 없음 = 종전 동결이다
  const [boxW, setBoxW] = useState(0)
  useLayoutEffect(() => {
    const el = boxRef.current
    if (!el) return
    const read = () => setBoxW(Math.min(2400, Math.floor(el.clientWidth / 8) * 8))
    read()
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', read)
      return () => window.removeEventListener('resize', read)
    }
    const ro = new ResizeObserver(read)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const toggleLeaf = (r: HubRow) => {
    setRowErr(m => mapWith(m, r.itemId, null)); setRowWarn(m => mapWith(m, r.itemId, null))
    pend.set(r.itemId, !pend.value(r.itemId))
  }

  const toggleParent = (r: HubRow) => {
    const ids = leaves.get(r.itemId) ?? []
    if (ids.length === 0) return
    const allOn = ids.every(id => pend.value(id))
    setNotice(null)
    pend.setMany(ids.map(id => [id, !allOn] as const))
  }

  const savePrompt = async (r: HubRow, expectedOverride?: string | null) => {
    const expected = expectedOverride !== undefined ? expectedOverride : promptBase
    const sid = `agent_hub:prompt:${r.itemId}`
    setBusy(s2 => setWith(s2, r.itemId, true)); setRowErr(m => mapWith(m, r.itemId, null))
    editSessionStore.setSession(sid, 'agent_hub', r.itemId, 'saving')
    try {
      const res = await updateAgentPrompt(r.itemId, draft, expected)
      if (!res.ok) {
        if (res.conflict) {
          // 동시 편집 충돌 — 초안(draft)을 버리지 않고 ConflictResolver 비교 창을 연다(작업 계획 §5.8 과 동일).
          editSessionStore.setSession(sid, 'agent_hub', r.itemId, 'conflict', {
            error: { kind: 'conflict', message: res.error ?? t('agentHub.prompt.remoteChanged') },
          })
          setConflict({
            kind: 'prompt',
            itemId: r.itemId,
            target: `${r.code} · ${r.name}`,
            mine: draft.trim(),
            latest: res.latest ?? null,
            base: expected,
          })
          void onChanged()
          return
        }
        const msg = res.error ?? t('agentHub.failed')
        editSessionStore.setSession(sid, 'agent_hub', r.itemId, 'failed', { error: { kind: 'server_reject', message: msg } })
        setRowErr(m => mapWith(m, r.itemId, msg))
        return
      }
      editSessionStore.setSession(sid, 'agent_hub', r.itemId, 'saved')
      setEditing(null)
      setPromptBase(null)
      await onChanged()
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      editSessionStore.setSession(sid, 'agent_hub', r.itemId, 'failed', { error: { kind: 'network', message: msg } })
      setRowErr(m => mapWith(m, r.itemId, msg))
    } finally { setBusy(s2 => setWith(s2, r.itemId, false)) }
  }

  /** 조정 1건 — 요청 1건, 응답의 허브로 교체. 실패·경고는 그 행 아래에. 단계 충돌(conflict+latest)은 비교 창을 열고, 그 밖의 stale 은 다시 읽는다. */
  const runOp = async (r: HubRow, op: HubProcessOp) => {
    const sid = `agent_hub:op:${r.itemId}`
    setBusy(s2 => setWith(s2, r.itemId, true)); setRowErr(m => mapWith(m, r.itemId, null)); setRowWarn(m => mapWith(m, r.itemId, null))
    editSessionStore.setSession(sid, 'agent_hub', r.itemId, 'saving')
    try {
      const res = await runHubProcessOp(projectId, op)
      if (!res.ok) {
        if (op.kind === 'stage' && res.conflict && res.latest !== undefined) {
          editSessionStore.setSession(sid, 'agent_hub', r.itemId, 'conflict', { error: { kind: 'conflict', message: res.error } })
          setConflict({
            kind: 'stage',
            itemId: r.itemId,
            target: `${r.code} · ${r.name}`,
            mine: op.stage,
            latest: (res.latest ?? null) as WbsStageCode | null,
            base: (op.expectedStage ?? null) as WbsStageCode | null,
          })
          await onChanged()
          return
        }
        editSessionStore.setSession(sid, 'agent_hub', r.itemId, res.stale ? 'conflict' : 'failed', { error: { kind: res.stale ? 'conflict' : 'server_reject', message: res.error } })
        setRowErr(m => mapWith(m, r.itemId, res.error))
        if (res.stale) await onChanged()
        return
      }
      editSessionStore.setSession(sid, 'agent_hub', r.itemId, 'saved')
      if (res.warning) setRowWarn(m => mapWith(m, r.itemId, res.warning ?? null))
      if (noteOp?.itemId === r.itemId) {
        editSessionStore.setSession(`agent_hub:note:${r.itemId}`, 'agent_hub', r.itemId, 'saved')
        setNoteOp(null); setNoteDraft('')
      }
      if (confirmOp?.itemId === r.itemId) setConfirmOp(null)
      if (res.hub) onHub(res.hub)
      else { setNotice(res.hubError ?? null); await onChanged() }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      editSessionStore.setSession(sid, 'agent_hub', r.itemId, 'failed', { error: { kind: 'network', message: msg } })
      setRowErr(m => mapWith(m, r.itemId, msg))
    } finally {
      setBusy(s2 => setWith(s2, r.itemId, false))
      setStageOpt(m => mapWith(m, r.itemId, null))
    }
  }

  const keepMineConflict = () => {
    const c = conflict
    if (!c) return
    setConflict(null)
    const targetRow = byId.get(c.itemId)
    if (!targetRow) return
    if (c.kind === 'prompt') {
      void savePrompt(targetRow, c.latest ?? null)
    } else {
      setStageOpt(m => { const n = new Map(m); n.set(c.itemId, c.mine); return n })
      void runOp(targetRow, { kind: 'stage', itemId: c.itemId, stage: c.mine, expectedStage: c.latest })
    }
  }

  const takeLatestConflict = () => {
    const c = conflict
    setConflict(null)
    if (!c) return
    if (c.kind === 'prompt') {
      editSessionStore.removeSession(`agent_hub:prompt:${c.itemId}`)
      setEditing(null)
      setPromptBase(null)
      void onChanged()
    } else {
      editSessionStore.removeSession(`agent_hub:op:${c.itemId}`)
    }
  }

  const continueConflict = () => {
    const c = conflict
    setConflict(null)
    if (!c) return
    if (c.kind === 'prompt') {
      editSessionStore.setSession(`agent_hub:prompt:${c.itemId}`, 'agent_hub', c.itemId, 'editing')
    } else {
      editSessionStore.removeSession(`agent_hub:op:${c.itemId}`)
    }
  }

  const conflictFields: ConflictField[] = conflict
    ? conflict.kind === 'prompt'
      ? [{
          key: 'prompt',
          label: t('agentHub.prompt.label'),
          mine: conflict.mine,
          latest: conflict.latest ?? '',
          base: conflict.base ?? '',
        }]
      : [{
          key: 'stage',
          label: t('agentHub.stage.conflictLabel'),
          mine: stageName(conflict.mine, stageDefault(conflict.mine)),
          latest: stageName(conflict.latest, stageDefault(conflict.latest)),
          base: stageName(conflict.base, stageDefault(conflict.base)),
        }]
    : []

  const peerActivityTitle = (peer: HubPresencePeer): string => {
    const key: DictKey = peer.activity === 'prompt'
      ? 'agentHub.peer.prompt'
      : peer.activity === 'note'
        ? 'agentHub.peer.note'
        : peer.activity === 'delegating'
          ? 'agentHub.peer.delegating'
          : 'agentHub.peer.detail'
    return fill(t(key), { name: peer.name })
  }

  const changeStage = (r: HubRow, raw: string) => {
    const stage = (raw || null) as WbsStageCode | null
    setStageOpt(m => { const n = new Map(m); n.set(r.itemId, stage); return n })
    // 기대값 = 이 행에 그려져 있던 서버 단계(낙관 표시 stageOpt 는 요청이 끝나면 지워지므로 r.stage 가 곧 본 값이다)
    void runOp(r, { kind: 'stage', itemId: r.itemId, stage, expectedStage: (r.stage ?? null) as WbsStageCode | null })
  }

  const parentState = (r: HubRow): 'all' | 'some' | 'none' => {
    const ids = leaves.get(r.itemId) ?? []
    const on = ids.filter(id => pend.value(id)).length
    return on === 0 ? 'none' : on === ids.length ? 'all' : 'some'
  }

  const seg = (f: HubFilter, label: string) => (
    <button type="button" data-hub-filter={f} aria-pressed={filter === f} onClick={() => onFilter(f)}
      className={`rounded-(--radius-control) px-3 py-1 text-xs font-medium transition-[color,background-color] duration-(--motion-fast) ${filter === f ? 'bg-surface font-semibold text-fg shadow-(--shadow-card)' : 'text-fg-secondary hover:text-fg'}`}>{label}</button>
  )
  const tool = (on: boolean, label: string, title: string, onClick: () => void, extra?: Record<string, string>) => (
    <button type="button" aria-pressed={on} title={title} onClick={onClick} {...extra}
      className={`btn h-9 px-3 text-xs ${on ? 'border border-border-focus bg-action-soft text-action' : 'btn-ghost'}`}>{label}</button>
  )

  const toggleOutline = () => { const next = !outline; setOutline(next); queueUiPref({ wbsOutline: next }) }
  const toggleHideDone = () => { const next = !hideDone; setHideDone(next); queueUiPref({ wbsHideDone: next }) }

  // 고정 열 판정 — 동결 예산 안에서 위임 → 코드 → 작업(작업 열까지 고정일 때) → 번호 순으로 붙인다(2026-12-17 반응형 점검).
  // 작업 열은 최소 폭까지 줄여서라도 붙인다 — 무엇의 줄인지 알려 주는 열이라 번호보다 먼저다(작업 계획의 작업명 열과 같은 규칙).
  // 넓은 화면(상자 약 1000px 이상)은 예산이 넉넉해 종전과 같다. 마지막 고정 열에만 경계 그림자를 붙인다.
  const budget = boxW > 0 ? Math.floor(boxW * FROZEN_MAX_RATIO) : Infinity
  let frozenUsed = shownW('check')
  const codeFrozen = frozenUsed + shownW('code') <= budget
  if (codeFrozen) frozenUsed += shownW('code')
  /** 작업 열이 예산에 드는가 — 「작업 열까지 고정」을 켜도 좁은 상자에서는 붙지 않는다(단추 툴팁이 그 사유를 말한다) */
  const nameFits = codeFrozen && frozenUsed + COL_MIN.name <= budget
  const nameFrozen = freeze === 2 && nameFits
  const outlineFrozen = outline && codeFrozen && frozenUsed + (nameFrozen ? COL_MIN.name : 0) + shownW('outline') <= budget
  if (outlineFrozen) frozenUsed += shownW('outline')
  /** 붙인 작업 열은 남은 예산까지만 — 저장한 폭은 그대로 두고 그리는 폭만 줄인다(넓어지면 돌아온다) */
  const colWidth = (key: ColKey) => (key === 'name' && nameFrozen ? Math.min(shownW('name'), budget - frozenUsed) : shownW(key))
  const isFrozen = (key: ColKey) => key === 'check' || (key === 'code' && codeFrozen) || (key === 'outline' && outlineFrozen) || (key === 'name' && nameFrozen)
  const lastFrozen: ColKey = nameFrozen ? 'name' : codeFrozen ? 'code' : 'check'
  const colCls = (key: ColKey) => {
    const frozen = isFrozen(key)
    return cls(
      frozen && s.freeze,
      key === 'check' && s.cCheck, key === 'outline' && s.cOutline, key === 'code' && s.cCode, key === 'name' && s.cName,
      frozen && key === lastFrozen && s.edge,
    )
  }
  const cols = COLS.filter(c => (c.key === 'outline' ? outline : !(colsHidden && HIDEABLE.has(c.key))))
  const totalW = cols.reduce((a, c) => a + colWidth(c.key), 0)
  // 좌측 고정 열의 left 오프셋 — 붙인 열만 더한다. 풀린 번호 열은 가로 스크롤을 따라 위임 열 밑으로 지나간다.
  const codeLeft = shownW('check') + (outlineFrozen ? shownW('outline') : 0)
  const boxVars = {
    ...hubFontScaleVariables(font.scale),
    '--l-outline': `${shownW('check')}px`, '--l-code': `${codeLeft}px`, '--l-name': `${codeLeft + (codeFrozen ? shownW('code') : 0)}px`,
  } as React.CSSProperties
  let leafSeq = 0

  return (
    <section aria-label={t('agentHub.table.aria')} className="flex flex-1 flex-col">
      <div data-hub-toolbar className={cls('card mb-2 flex shrink-0 flex-wrap items-center justify-between gap-2 p-2 sm:mb-2.5 sm:p-2.5', s.toolbar)}>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-0.5 rounded-(--radius-control) bg-surface-subtle p-0.5" role="group" aria-label={t('agents.scope.aria')}>{seg('mine', t('agentHub.filter.mine'))}{seg('all', t('agents.scope.all'))}</div>
          {tool(onlyWait, `${t('agentHub.onlyWait')}${waitCount ? ` ${waitCount}` : ''}`, t('agentHub.onlyWaitTitle'), () => setOnlyWait(v => !v), { 'data-hub-only-wait': '' })}
          <TaskFinder finder={finder} scope={boxRef} />
          <IconTool data-hub-outline-toggle on={outline} aria-pressed={outline} label={null} icon={<Hash className="h-3.5 w-3.5" />}
            title={t('wbs.outlineToggleTitle')} onClick={toggleOutline} />
          <IconTool data-hub-columns-toggle on={colsHidden} aria-expanded={!colsHidden} icon={<Icon name={colsHidden ? 'eye' : 'eyeOff'} className="h-3.5 w-3.5" />}
            label={labelOf(colsHidden ? 'wbs.showPlanningColumnsShort' : 'wbs.hidePlanningColumnsShort')}
            title={t(colsHidden ? 'agentHub.showCols' : 'agentHub.hideCols')} onClick={() => setColsHidden(v => !v)} />
          <IconTool data-hub-lens-toggle on={lens.enabled} aria-pressed={lens.enabled} icon={<Icon name="search" className="h-3.5 w-3.5" />}
            label={labelOf('wbs.progressLensShort')} disabled={lensBlocked !== null} title={lensBlocked ?? t('wbs.progressLensTitle')} onClick={lens.toggle} />
          <IconTool data-hub-hide-done-toggle on={hideDone} aria-pressed={hideDone} icon={<ListChecks className="h-3.5 w-3.5" />}
            label={labelOf('wbs.hideDone')} title={t('agentHub.hideDoneTitle')} onClick={toggleHideDone}>
            {hideDone && <span className="tabular-nums">· {hiddenHere}</span>}
          </IconTool>
          <WbsFontSizeControl scale={font.scale} onDecrease={font.decrease} onIncrease={font.increase} onReset={font.reset}
            canDecrease={font.canDecrease} canIncrease={font.canIncrease} />
          <IconTool data-hub-fullscreen-toggle on={fullscreen} aria-pressed={fullscreen} icon={fullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            label={labelOf(fullscreen ? 'wbs.viewSmaller' : 'wbs.viewLarger')} title={t(fullscreen ? 'wbs.exitFullscreenTitle' : 'wbs.enterFullscreenTitle')} onClick={onFullscreen} />
        </div>
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          {tool(dense, t('agentHub.dense'), t('agentHub.denseTitle'), () => { const v = !dense; setDense(v); saveView({ freeze, dense: v }) })}
          {tool(freeze === 2, t('agentHub.freezeName'), t(nameFits ? 'agentHub.freezeNameTitle' : 'agentHub.freezeNameNarrowTitle'), () => { const v = freeze === 2 ? 1 : 2; setFreeze(v); saveView({ freeze: v, dense }) })}
          {tool(false, t('agentHub.resetWidths'), t('agentHub.resetWidthsTitle'), resetAll)}
          {online && online.length > 0 && (
            <div data-hub-presence className="hidden items-center sm:flex">
              <span aria-hidden className="mr-2 h-4 w-px bg-border" />
              <PresenceStrip online={[...online]} meId={meId} />
            </div>
          )}
        </div>
      </div>
      {notice && <p data-hub-notice role="status" className="mb-2 shrink-0 rounded-(--radius-control) border border-border bg-pending-weak px-3 py-2 text-xs text-pending">{notice}</p>}
      <div ref={boxRef} data-hub-box data-shift="0" onScroll={onScroll} style={boxVars} className={cls('card', s.box)}>
        <table className={cls(s.table, dense && s.dense)} style={{ minWidth: `${totalW}px` }}>
          <colgroup>
            {cols.map(c => <col key={c.key} data-col={c.key} style={{ width: `${colWidth(c.key)}px` }} />)}
            <col data-col="slack" />
          </colgroup>
          <thead>
            <tr>
              {cols.map(c => (
                <th key={c.key} scope="col" className={colCls(c.key)}>
                  {t(c.label)}
                  <button type="button" data-rsz={c.key} className={s.rsz} aria-label={fill(t('agentHub.col.widthAria'), { label: t(c.label) })}
                    title={t('agentHub.col.widthTitle')}
                    onPointerDown={onHandleDown(c.key)} onPointerMove={onHandleMove} onPointerUp={onHandleUp} onPointerCancel={onHandleUp}
                    onDoubleClick={() => resetOne(c.key)} onKeyDown={onHandleKey(c.key)} />
                </th>
              ))}
              <th scope="col"><span className="sr-only">{t('agentHub.col.slack')}</span></th>
            </tr>
          </thead>
          <tbody>
            {visible.map((r, idx) => {
              const checked = pend.value(r.itemId)
              const isBusy = busy.has(r.itemId)
              const err = rowErr.get(r.itemId), warn = rowWarn.get(r.itemId)
              const canEditPrompt = r.canToggle
              const sig = r.order?.lastSignalAt ? ageLabel(r.order.lastSignalAt, nowMs, t) : ''
              const stageShown = stageOpt.has(r.itemId) ? stageOpt.get(r.itemId) ?? null : r.stage
              // 단계 select 는 관리자 또는 서브트리 관리자. 조정 버튼은 관리자 + 담당자 본인 + 서브트리
              // 관리자가 볼 수 있고, 버튼별 who 로 다시 거른다(트랙 B, 2026-09-15).
              // 단계는 개발 워크플로 리프의 것이다(스펙 §3.5) — dev_workflow 가 꺼진 행에는 select 를 두지 않는다.
              const canStage = (isAdmin || r.canManage) && r.isLeaf && !r.milestone && r.devWorkflow
              const canReviewRow = (isAdmin || r.assigneeMine || r.canManage) && r.isLeaf && !r.milestone
              const ops = canReviewRow && r.order
                ? (OPS_BY_STATUS[r.order.status] ?? []).filter(b => b.kind === 'approve' ? r.canApprove : b.who === 'admin' ? (isAdmin || r.canManage) : (isAdmin || r.assigneeMine || r.canManage))
                : []
              const noteOpen = noteOp?.itemId === r.itemId ? noteOp : null
              const confirmOpen = confirmOp?.itemId === r.itemId ? confirmOp : null
              const showReason = !colsHidden && reasonOpen === r.itemId && r.waitReason !== null
              const peers = rowPeers?.get(r.itemId) ?? null
              const editingPeers = peers ? peers.filter(p => p.activity === 'prompt' || p.activity === 'note') : []
              const hasExtra = editing === r.itemId || !!noteOpen || !!confirmOpen || showReason || !!err || !!warn
              const zebra = r.depth >= 2 && leafSeq++ % 2 === 1
              const bandIdx = l1Index.get(r.itemId) ?? 0
              const bandColor = L1_BAND[bandIdx % L1_BAND.length]
              const nextRow = visible[idx + 1]
              const isL1End = !nextRow || (l1Index.get(nextRow.itemId) ?? 0) !== bandIdx
              const isL2End = !isL1End && l2GroupId.get(r.itemId) != null && l2GroupId.get(nextRow.itemId) !== l2GroupId.get(r.itemId)
              const depthCls = r.depth === 0 ? s.depth0 : r.depth === 1 ? s.depth1 : zebra && s.zebra
              const nameWeight = r.depth === 0 ? 'font-semibold text-fg' : r.depth === 1 ? 'font-medium text-fg' : 'text-fg'
              const rowStyle = { '--l1-color': bandColor } as React.CSSProperties
              return [
                <tr key={r.itemId} data-hub-row={r.itemId} data-task-match={finder.id === r.itemId || undefined} style={rowStyle} data-lens-active={lens.activeId === r.itemId ? 'true' : undefined}
                  {...lens.rowProps(r.itemId)}
                  className={cls(s.row, depthCls, !hasExtra && isL1End && s.l1End, !hasExtra && isL2End && s.l2End, (lens.activeId === r.itemId || finder.id === r.itemId) && s.lens, done?.dimIds.has(r.itemId) && 'opacity-50')}>
                  <td className={colCls('check')}>
                    <span aria-hidden data-l1-band={bandIdx % L1_BAND.length} className="pointer-events-none absolute inset-y-0 left-0 w-2.5" style={{ backgroundColor: bandColor }} />
                    {r.order?.state === 'WAIT' && <span aria-hidden className="pointer-events-none absolute inset-y-0 left-2.5 w-1 bg-action" />}
                    {r.isLeaf
                      ? <label className={s.checkHit}>
                          <input type="checkbox" data-hub-toggle checked={checked} disabled={!r.canToggle}
                            title={!r.canToggle ? t('agentHub.toggle.denied') : checked ? t('agentHub.toggle.offTitle') : t('agentHub.toggle.onTitle')} aria-label={fill(t('agentHub.toggle.aria'), { code: r.code })}
                            onChange={() => toggleLeaf(r)} className="h-[15px] w-[15px] accent-action" />
                        </label>
                      : (leaves.get(r.itemId)?.length ?? 0) > 0
                        ? <ParentCheckbox count={leaves.get(r.itemId)!.length} state={parentState(r)} onClick={() => toggleParent(r)} />
                        : null}
                  </td>
                  {outline && (
                    <td data-hub-number className={cls(colCls('outline'), 'text-meta tabular-nums text-fg-secondary')}>
                      <span className={s.trunc} title={numbers.get(r.itemId)}>{numbers.get(r.itemId) ?? ''}</span>
                    </td>
                  )}
                  <td className={cls(colCls('code'), 'font-mono text-meta tabular-nums text-fg-muted')}>
                    <span className={s.trunc} title={r.code}>{r.code}</span>
                  </td>
                  <td className={colCls('name')}>
                    {Array.from({ length: r.depth }, (_, i) => (
                      <span key={i} aria-hidden data-indent-guide className="pointer-events-none absolute inset-y-0 w-px bg-border" style={{ left: 8 + i * 16 + 12 }} />
                    ))}
                    <span data-hub-name style={{ paddingLeft: `${r.depth * 16}px` }} className="flex min-w-0 items-center">
                      {!r.isLeaf ? (
                        <button type="button" data-hub-fold aria-expanded={!(folded.has(r.itemId) && !finder.open.has(r.itemId))} aria-label={fill(t('agentHub.fold.aria'), { code: r.code })}
                          onClick={() => setFolded(s2 => setWith(s2, r.itemId, !s2.has(r.itemId)))} className="mr-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-fg-muted hover:bg-border hover:text-fg">
                          <ChevronRight size={14} strokeWidth={2} className={`transition-transform duration-150 ${(folded.has(r.itemId) && !finder.open.has(r.itemId)) ? '' : 'rotate-90'}`} />
                        </button>
                      ) : (
                        <span aria-hidden data-toggle-spacer className="mr-1 w-6 shrink-0" />
                      )}
                      {onSelect
                        // 이름 단추는 줄 높이(24px)를 가진다 — 글 한 줄(16px)만 눌리던 것을 손가락 크기로(2026-12-17 반응형 점검). 줄 가운데라 보이는 모양은 같다
                        ? <button type="button" data-hub-open={r.itemId} onClick={() => onSelect(r.itemId)}
                            title={r.name} className={cls(s.trunc, 'min-w-0 text-left leading-6 hover:text-action hover:underline', nameWeight)}>{r.name}</button>
                        : <span className={cls(s.trunc, 'min-w-0', nameWeight)} title={r.name}>{r.name}</span>}
                      {canEditPrompt && (
                        <button type="button" data-hub-prompt-edit aria-label={fill(t('agentHub.prompt.editAria'), { code: r.code })} disabled={isBusy}
                          onClick={() => { setEditing(r.itemId); setDraft(r.prompt ?? ''); setPromptBase(normPrompt(r.prompt)) }}
                          title={r.prompt ? fill(t('agentHub.prompt.title'), { prompt: r.prompt }) : t('agentHub.prompt.emptyTitle')}
                          className={cls('ml-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg hover:bg-border hover:text-fg', r.prompt ? 'text-action' : 'text-fg-muted')}>
                          <Pencil className="h-3 w-3" />
                        </button>
                      )}
                      {peers && peers.length > 0 && (
                        <span data-hub-row-peers={r.itemId} className="ml-1.5 inline-flex shrink-0 items-center gap-1">
                          {peers.slice(0, HUB_ROW_PEERS_MAX).map(peer => (
                            <span
                              key={peer.connKey}
                              data-hub-peer={peer.userId}
                              title={peerActivityTitle(peer)}
                              className="inline-flex h-5 max-w-[84px] items-center gap-0.5 truncate rounded-full px-1.5 text-meta font-semibold leading-none"
                              style={presenceStyle(peer.userId)}
                            >
                              <span className="truncate">{peer.name}</span>
                              {peer.activity !== 'detail' && <span aria-hidden>✎</span>}
                            </span>
                          ))}
                          {peers.length > HUB_ROW_PEERS_MAX && (
                            <span
                              title={fill(t('agentHub.peer.more'), { n: peers.length - HUB_ROW_PEERS_MAX })}
                              className="inline-flex h-5 items-center rounded-full bg-neutral-weak px-1.5 text-meta font-semibold leading-none text-fg"
                            >
                              +{peers.length - HUB_ROW_PEERS_MAX}
                            </span>
                          )}
                        </span>
                      )}
                    </span>
                  </td>
                  {!colsHidden && (
                    <td className={cls(colCls('owner'), 'text-fg-secondary')}>
                      <span className={s.trunc} title={r.canManage && !r.assigneeMine ? fill(t('agentHub.owner.subtreeTitle'), { name: r.assigneeName ?? '' }) : r.assigneeName ?? undefined}>{r.assigneeName ?? ''}</span>
                    </td>
                  )}
                  <td className={cls(colCls('state'), s.clip)}>
                    <span className="flex flex-nowrap items-center gap-1">
                      {canStage
                        ? <select data-hub-stage value={stageShown ?? ''} disabled={isBusy || r.stageLocked} aria-label={fill(t('agentHub.stage.aria'), { code: r.code })}
                            title={r.stageLocked
                              ? t('agentHub.stage.lockedTitle')
                              : t('agentHub.stage.title')}
                            /* 단계 select 는 칸이 모자라면 줄어든다(min-w 76px 까지) — 터치 기기에서 글자가 16px 로 커지면 select 가 넓어져
                               오른쪽 상태 칩 끝이 잘렸다. 칩은 shrink-0 으로 남긴다(2026-12-17 반응형 점검) */
                            onChange={e => changeStage(r, e.target.value)} className={cls('app-input w-auto min-w-[76px] px-2 py-0 text-meta', dense ? 'h-6' : 'h-7')}>
                            <option value="">{stageName(null, stageDefault(null))}</option>
                            {STAGE_CODES.map(c => <option key={c} value={c}>{stageName(c, stageDefault(c))}</option>)}
                          </select>
                        : r.isLeaf && !r.milestone
                          ? <span data-hub-stage-text className="shrink-0 text-meta text-fg-secondary">{stageName(r.stage, stageDefault(r.stage))}</span>
                          : null}
                      {r.order
                        ? <span className={`chip shrink-0 ${STATE_TONE[r.order.state]}`}><span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />{t(STATE_LABEL_KEY[r.order.state])}</span>
                        : <span className="shrink-0 text-fg-muted">{NO_ORDER}</span>}
                    </span>
                  </td>
                  {!colsHidden && (
                    <>
                      <td className={cls(colCls('reason'), s.clip)}>
                        {/* 끝난 작업(실적 100%·단계 완료)에는 권하지 않는다 — 맡겨도 주문이 나가지 않고 에이전트가 가져가지 않는다(isFinishedWork 와 같은 두 축) */}
                        {r.isLeaf && r.devWorkflow && !r.delegated && !r.done && r.stage !== 'xx' && <span className={`chip ${NEEDS_DELEGATION_TONE}`}>{t('agentHub.needsDelegation')}</span>}
                        {r.waitReason && (
                          <button type="button" data-hub-depends data-wait-reason={r.waitReason.kind}
                            aria-expanded={showReason} title={r.waitReason.text}
                            onClick={() => setReasonOpen(v => v === r.itemId ? null : r.itemId)}
                            className={`chip whitespace-nowrap pointer-coarse:min-h-6 ${REASON_TONE[r.waitReason.kind]}`}>{r.waitReason.label}</button>
                        )}
                      </td>
                      <td className={cls(colCls('agent'), s.clip)}>
                        <span className={cls(s.trunc, 'font-mono text-meta text-fg-secondary')} title={r.order?.agent ?? undefined}>{r.order?.agent ?? ''}</span>
                        <span className="block text-meta tabular-nums text-fg-muted">{sig}</span>
                      </td>
                    </>
                  )}
                  <td className={cls(colCls('ops'), s.clip)}>
                    {ops.length > 0 && (
                      <span className="flex flex-nowrap gap-1">
                        {ops.map(b => (
                          <button key={b.kind} type="button" data-hub-op={b.kind} disabled={isBusy} title={t(OP_TITLE_KEY[b.kind])}
                            aria-expanded={b.note ? noteOpen?.kind === b.note : b.confirm ? confirmOpen?.kind === b.kind : undefined}
                            onClick={() => {
                              const orderId = r.order?.id
                              if (!orderId) return
                              if (b.confirm && b.kind === 'stop') { setConfirmOp(confirmOpen ? null : { itemId: r.itemId, orderId, kind: b.kind }); setNoteOp(null); return }
                              if (b.note) { setNoteOp(noteOpen?.kind === b.note ? null : { itemId: r.itemId, orderId, kind: b.note }); setNoteDraft(''); setConfirmOp(null); return }
                              // 승인은 이 행이 본 최신 완료 보고와 대기 승인 단계를 싣는다 — 그 사이 재보고됐거나 단계가 넘어갔으면 서버가 stale 로 거부한다.
                              // 단계를 빼면 승인 단계가 둘 이상인 프로젝트에서 이 버튼이 늘 "단계가 바뀌었습니다" 로 실패한다(2026-12-23 점검).
                              void runOp(r, b.kind === 'approve'
                                ? { kind: 'approve', orderId, expectedReportId: r.order?.reportId ?? null, ...(r.order?.approvalStep ? { expectedStep: r.order.approvalStep } : {}) }
                                : { kind: b.kind, orderId } as HubProcessOp)
                            }}
                            className={`btn shrink-0 whitespace-nowrap px-2 text-meta ${dense ? 'h-6' : 'h-7'} ${b.kind === 'approve' ? 'btn-primary' : 'btn-ghost'}`}>{t(OP_LABEL_KEY[b.kind])}</button>
                        ))}
                      </span>
                    )}
                  </td>
                  <td />
                </tr>,
                hasExtra ? (
                  <tr key={`${r.itemId}-x`} data-hub-row-extra={r.itemId} style={rowStyle}
                    className={cls(s.extra, isL1End && s.l1End, isL2End && s.l2End)}>
                    <td colSpan={cols.length + 1}>
                      {/* 보이는 폭에 붙는 안쪽 상자 — 칸은 표 전체 폭이라 그대로 쓰면 입력칸·문장이 상자 밖으로 뻗는다(.extraBody) */}
                      <div data-hub-extra-body className={s.extraBody}>
                      <span aria-hidden className="pointer-events-none absolute inset-y-0 left-0 w-2.5" style={{ backgroundColor: bandColor }} />
                      {showReason && r.waitReason && (
                        <p data-hub-reason-text className="mb-1 text-meta leading-relaxed text-fg-secondary">{r.waitReason.text}</p>
                      )}
                      {editing === r.itemId && (
                        <div className="flex flex-col gap-1">
                          {editingPeers.length > 0 && (
                            <p data-hub-peer-editing className="text-meta font-medium text-warning">
                              {fill(t('agentHub.peer.editingNotice'), { names: editingPeers.map(p => p.name).join(', ') })}
                            </p>
                          )}
                          {editingRemoteChanged && (
                            <p data-hub-remote-changed role="status" className="text-meta font-medium text-warning">
                              {t('agentHub.prompt.remoteChanged')}
                            </p>
                          )}
                          {/* app-textarea — app-input 의 고정 높이(36px)가 rows 를 이겨 여러 줄 칸이 한 줄 남짓으로 보였다(2026-12-17 반응형 점검) */}
                          <textarea value={draft} onChange={e => setDraft(e.target.value)} rows={3} className="app-textarea text-xs" placeholder={t('agentHub.prompt.placeholder')} />
                          <div className="flex flex-wrap gap-2">
                            <button type="button" data-hub-prompt-save disabled={isBusy} onClick={() => { void savePrompt(r) }} className="btn btn-primary h-7 px-2 text-xs">{t('common.save')}</button>
                            <button type="button" onClick={() => { setEditing(null); setPromptBase(null) }} className="btn btn-ghost h-7 px-2 text-xs">{t('common.cancel')}</button>
                          </div>
                        </div>
                      )}
                      {noteOpen && (
                        <div data-hub-note={noteOpen.kind} className="flex flex-col gap-1">
                          {editingPeers.length > 0 && (
                            <p data-hub-peer-editing className="text-meta font-medium text-warning">
                              {fill(t('agentHub.peer.editingNotice'), { names: editingPeers.map(p => p.name).join(', ') })}
                            </p>
                          )}
                          <textarea value={noteDraft} onChange={e => setNoteDraft(e.target.value)} rows={2} className="app-textarea text-xs" placeholder={t(NOTE_PLACEHOLDER_KEY[noteOpen.kind])} />
                          <div className="flex flex-wrap gap-2">
                            <button type="button" data-hub-note-confirm disabled={isBusy || noteDraft.trim() === ''}
                              onClick={() => {
                                const note = noteDraft.trim()
                                void runOp(r, noteOpen.kind === 'reject'
                                  ? { kind: 'reject', orderId: noteOpen.orderId, note, expectedReportId: r.order?.reportId ?? null }
                                  : { kind: noteOpen.kind, orderId: noteOpen.orderId, note })
                              }}
                              className="btn btn-primary h-7 px-2 text-xs">{fill(t('agents.op.confirmGo'), { label: t(OP_LABEL_KEY[noteOpen.kind]) })}</button>
                            <button type="button" onClick={() => { setNoteOp(null); setNoteDraft('') }} className="btn btn-ghost h-7 px-2 text-xs">{t('common.cancel')}</button>
                          </div>
                        </div>
                      )}
                      {confirmOpen && (
                        <div data-hub-confirm={confirmOpen.kind} className="flex flex-col gap-1">
                          <p className="text-meta leading-relaxed text-fg-secondary">{fill(t('agents.op.confirmAsk'), { label: t(OP_LABEL_KEY[confirmOpen.kind]), title: t(OP_TITLE_KEY[confirmOpen.kind]) })}</p>
                          <div className="flex flex-wrap gap-2">
                            <button type="button" data-hub-confirm-go disabled={isBusy}
                              onClick={() => { void runOp(r, { kind: confirmOpen.kind, orderId: confirmOpen.orderId }) }}
                              className="btn btn-primary h-7 px-2 text-xs">{fill(t('agents.op.confirmGo'), { label: t(OP_LABEL_KEY[confirmOpen.kind]) })}</button>
                            <button type="button" data-hub-confirm-cancel onClick={() => setConfirmOp(null)} className="btn btn-ghost h-7 px-2 text-xs">{t('common.cancel')}</button>
                          </div>
                        </div>
                      )}
                      {err && <span data-hub-error className="block text-meta text-warning [overflow-wrap:anywhere]">{err}</span>}
                      {warn && <span data-hub-warning className="block text-meta text-pending [overflow-wrap:anywhere]">{warn}</span>}
                      </div>
                    </td>
                  </tr>
                ) : null,
              ]
            })}
          </tbody>
        </table>
        {/* 완료 숨김이 표를 비웠을 때 — 빈 표를 "작업 없음"으로 읽히지 않게 이유와 되돌리는 길을 같이 둔다(작업 계획과 같은 문구) */}
        {visible.length === 0 && hiddenHere > 0 && (
          <div data-hub-all-done role="status" className="sticky left-0 flex w-full flex-col items-center gap-1.5 px-4 py-8 text-center">
            <span className="text-sm font-medium text-fg-secondary">{t('wbs.allDoneHidden')}</span>
            <span className="text-meta text-fg-muted">{t('wbs.allDoneHiddenHint')}</span>
            <button type="button" onClick={toggleHideDone} className="btn btn-ghost mt-1 h-8 px-3 text-xs">{t('wbs.showDone')}</button>
          </div>
        )}
        {/* 돋보기 카드는 화면 아래에 떠 있다 — 마지막 줄을 그 위로 올려 볼 수 있게 여백을 둔다 */}
        {lens.enabled && <div aria-hidden data-lens-clearance className="h-96 lg:h-52" />}
      </div>
      {/* 저장 대기 줄 — 저장할 것이 있을 때만 그린다. 늘 떠 있던 안내 문구는 뺐다(표 아래 공간 확보, 2026-12-22) */}
      {(pend.isPending || pend.saving) && (
        <div data-hub-foot className="mt-2 flex shrink-0 flex-wrap items-center justify-end gap-x-3 gap-y-1 rounded-xl border border-border/70 bg-surface/70 px-3 py-1.5 text-meta text-fg-muted">
          <span data-hub-pending className="-my-0.5 inline-flex items-center gap-1 text-fg-secondary">
            <span data-hub-pending-count>{fill(t('agentHub.pendingCount'), { n: pend.count })}</span>
            <PendingSaveChip isPending={pend.isPending} saving={pend.saving} remainingMs={pend.remainingMs} onSaveNow={() => { void pend.flush() }} />
          </span>
        </div>
      )}
      <ConflictResolver
        open={!!conflict}
        target={conflict?.target}
        fields={conflictFields}
        onKeepMine={keepMineConflict}
        onTakeLatest={takeLatestConflict}
        onContinue={continueConflict}
        busy={conflict ? busy.has(conflict.itemId) : false}
      />
    </section>
  )
}
