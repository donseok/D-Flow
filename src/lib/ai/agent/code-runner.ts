/**
 * run_code 도구 실행기 — 격리 샌드박스(iframe+Worker)와 D'Flow screen-ops 및 포털 통합 조회기를 연결한다.
 * - fillField 는 예약했다가 실행 완료 또는 press 직전에 일괄 적용하고, 되돌리기(undo) 스택을 쌓는다.
 * - confirm 성격의 단추(저장·삭제·등록 등)는 autoRun 이 꺼져 있고 처음 누르는 작업이면 확인 카드로 사용자 승인을 받는다.
 */
import { runInSandbox, type SandboxChannel } from '@/lib/ai/code-sandbox'
import {
  describeCurrentScreen,
  fillDomField,
  pressDomButton,
  readDomRows,
  screenOpsStore,
  type ScreenChange,
} from '@/lib/screen-ops'
import { RESULT_MAX, type ToolOutcome } from './types'

export const FILL_CONFIRM_OVER = 20
const CODE_MAX = 20_000
const ROWS_MAX = 50_000

const FUNCTIONS = [
  'open',
  'openProject',
  'state',
  'rows',
  'setFilter',
  'resetFilters',
  'openItem',
  'openForm',
  'fillField',
  'buttons',
  'press',
  'portal',
  'searchMinutes',
  'readMinute',
  'queryData',
  'wbsCommand',
] as const

const CALL_LIMITS: Readonly<Record<string, number>> = {
  open: 3,
  openProject: 3,
  state: 20,
  rows: 20,
  setFilter: 15,
  resetFilters: 5,
  openItem: 10,
  openForm: 5,
  fillField: 500,
  buttons: 20,
  press: 10,
  portal: 10,
  searchMinutes: 6,
  readMinute: 6,
  queryData: 4,
  wbsCommand: 5,
}

export interface ConfirmRequest {
  text: string
  note?: string
  remember?: boolean
}

export interface CodeRunnerDeps {
  getPathname: () => string
  getScreenTitle: () => string
  getCurrentMinuteId?: () => string | null
  openMenu: (idOrName: string) => Promise<{ ok: boolean; title?: string; error?: string; screen?: string | null }>
  openProject?: (projectIdOrName: string, section?: string) => Promise<{ ok: boolean; title?: string; error?: string; screen?: string | null }>
  portalQuery?: (action: string, params: Record<string, unknown>) => Promise<unknown>
  queryData: (question: string) => Promise<string>
  wbsCommand: (command: string) => Promise<{ ok: boolean; message: string; changes?: ScreenChange[] }>
  askConfirm: (req: ConfirmRequest) => Promise<boolean>
  isAutoRun: () => boolean
  approvedSet: Set<string>
  onChanges: (changes: ScreenChange[]) => void
  onCode?: (code: string) => void
  signal: AbortSignal
  openChannel?: () => Promise<SandboxChannel>
}

interface PendingFill {
  formId: string
  fieldKey: string
  value: unknown
}

function clipJson(value: unknown): string {
  const s = typeof value === 'string' ? value : JSON.stringify(value)
  if (s === undefined) return '(완료)'
  return s.length <= RESULT_MAX ? s : `${s.slice(0, RESULT_MAX)}…(잘림: 전체 ${s.length}자 중 ${RESULT_MAX}자)`
}

export async function runScreenCode(code: string, deps: CodeRunnerDeps): Promise<ToolOutcome> {
  if (code.length > CODE_MAX) {
    return { content: `코드가 너무 깁니다(${CODE_MAX}자 이하로 나눠 주세요).`, error: true }
  }
  deps.onCode?.(code)

  const pendingFills: PendingFill[] = []
  const allChanges: ScreenChange[] = []
  const doneNotes: string[] = []
  let screenChanged = false

  const flushPendingFills = async (): Promise<{ ok: boolean; error?: string }> => {
    if (pendingFills.length === 0) return { ok: true }
    const batch = pendingFills.splice(0, pendingFills.length)
    if (batch.length > FILL_CONFIRM_OVER && !deps.isAutoRun()) {
      const yes = await deps.askConfirm({
        text: `값 ${batch.length}개를 한꺼번에 입력합니다. 계속할까요?`,
      })
      if (!yes) return { ok: false, error: '사용자가 값 입력을 거절했습니다.' }
    }
    const adapter = screenOpsStore.current()
    const batchChanges: ScreenChange[] = []
    for (const item of batch) {
      const res = adapter?.fillField
        ? await adapter.fillField(item.formId, item.fieldKey, item.value)
        : fillDomField(item.fieldKey, item.value)
      if (!res.ok) return { ok: false, error: res.message }
      if (res.changes?.length) batchChanges.push(...res.changes)
    }
    if (batchChanges.length > 0) {
      allChanges.push(...batchChanges)
      doneNotes.push(`값 ${batchChanges.length}개 입력`)
      screenChanged = true
    }
    return { ok: true }
  }

  const result = await runInSandbox(code, {
    functions: FUNCTIONS,
    signal: deps.signal,
    limits: { computeMs: 5_000, totalMs: 60_000, maxCalls: 200, maxCallsByName: CALL_LIMITS },
    openChannel: deps.openChannel,
    call: async (name, args) => {
      const adapter = screenOpsStore.current()

      switch (name) {
        case 'open': {
          const id = typeof args[0] === 'string' ? args[0].trim() : ''
          if (!id) throw new Error('열 화면 id 나 이름을 적으세요.')
          const res = await deps.openMenu(id)
          if (!res.ok) throw new Error(res.error ?? '화면을 열지 못했습니다.')
          screenChanged = true
          doneNotes.push(`${res.title ?? id} 열기`)
          return describeCurrentScreen(deps.getPathname(), deps.getScreenTitle())
        }

        case 'openProject': {
          const target = typeof args[0] === 'string' ? args[0].trim() : ''
          const section = typeof args[1] === 'string' ? args[1].trim() : undefined
          if (!target) throw new Error('열 프로젝트 이름이나 ID 를 적으세요.')
          if (!deps.openProject) throw new Error('프로젝트 이동을 지원하지 않는 환경입니다.')
          const res = await deps.openProject(target, section)
          if (!res.ok) throw new Error(res.error ?? '프로젝트를 열지 못했습니다.')
          screenChanged = true
          doneNotes.push(`${res.title ?? target} 열기`)
          return describeCurrentScreen(deps.getPathname(), deps.getScreenTitle())
        }

        case 'state':
          return describeCurrentScreen(deps.getPathname(), deps.getScreenTitle())

        case 'rows': {
          const tableId = typeof args[0] === 'string' ? args[0] : undefined
          const rows = adapter?.getRows ? [...adapter.getRows(tableId)] : readDomRows(tableId)
          if (rows.length > ROWS_MAX) throw new Error(`행이 너무 많습니다(${ROWS_MAX}건 초과). 필터로 먼저 좁혀 주세요.`)
          return { rows, total: rows.length, truncated: false }
        }

        case 'setFilter': {
          const patch = args[0]
          if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
            throw new Error('setFilter 인자는 { 키: 값 } 객체여야 합니다.')
          }
          if (!adapter?.setFilter) throw new Error('이 화면은 필터 변경 어댑터를 지원하지 않습니다.')
          const res = await adapter.setFilter(patch as Record<string, unknown>)
          if (!res.ok) throw new Error(res.message)
          if (res.changes?.length) allChanges.push(...res.changes)
          else if (res.undo) allChanges.push({ label: '필터 변경', before: '', after: JSON.stringify(patch), undo: res.undo })
          screenChanged = true
          doneNotes.push('필터 변경')
          return { ok: true, message: res.message, state: describeCurrentScreen(deps.getPathname(), deps.getScreenTitle()) }
        }

        case 'resetFilters': {
          if (!adapter?.resetFilters) throw new Error('이 화면은 필터 초기화를 지원하지 않습니다.')
          const res = await adapter.resetFilters()
          if (!res.ok) throw new Error(res.message)
          if (res.changes?.length) allChanges.push(...res.changes)
          screenChanged = true
          doneNotes.push('필터 초기화')
          return { ok: true, message: res.message }
        }

        case 'openItem': {
          const key = typeof args[0] === 'string' || typeof args[0] === 'number' ? String(args[0]) : ''
          if (!key) throw new Error('열 항목의 __key 를 적으세요.')
          if (!adapter?.openItem) throw new Error('이 화면은 항목 열기를 지원하지 않습니다.')
          const res = await adapter.openItem(key)
          if (!res.ok) throw new Error(res.message)
          screenChanged = true
          doneNotes.push('항목 열기')
          return { ok: true, message: res.message, state: describeCurrentScreen(deps.getPathname(), deps.getScreenTitle()) }
        }

        case 'openForm': {
          const formName = typeof args[0] === 'string' ? args[0] : undefined
          if (!adapter?.openForm) throw new Error('이 화면은 입력 폼 열기를 지원하지 않습니다.')
          const res = await adapter.openForm(formName)
          if (!res.ok) throw new Error(res.message)
          screenChanged = true
          doneNotes.push('입력 폼 열기')
          await new Promise(r => setTimeout(r, 40))
          return { ok: true, message: res.message, state: describeCurrentScreen(deps.getPathname(), deps.getScreenTitle()) }
        }

        case 'fillField': {
          const [formId, fieldKey, value] = args
          if (typeof formId !== 'string' || typeof fieldKey !== 'string' || !fieldKey.trim()) {
            throw new Error('fillField(formId, fieldKey, value) 형식으로 부르세요.')
          }
          pendingFills.push({ formId, fieldKey: fieldKey.trim(), value })
          return { queued: true, count: pendingFills.length }
        }

        case 'buttons': {
          return describeCurrentScreen(deps.getPathname(), deps.getScreenTitle()).buttons
        }

        case 'press': {
          const idOrLabel = typeof args[0] === 'string' ? args[0].trim() : ''
          const opts = args[1] && typeof args[1] === 'object' ? (args[1] as { why?: unknown }) : {}
          const why = typeof opts.why === 'string' ? opts.why.trim().slice(0, 200) : ''
          if (!idOrLabel) throw new Error('누를 단추 이름이나 id 를 적으세요.')

          const flushed = await flushPendingFills()
          if (!flushed.ok) throw new Error(flushed.error)
          await new Promise(r => setTimeout(r, 40))

          const desc = describeCurrentScreen(deps.getPathname(), deps.getScreenTitle())
          const btn = desc.buttons.find(b => b.id === idOrLabel || b.label === idOrLabel)
          if (!btn) throw new Error(`단추를 찾지 못했습니다: ${idOrLabel}. screen.buttons() 로 목록을 확인하세요.`)
          if (btn.disabled) throw new Error(`[${btn.label}] 단추는 현재 누를 수 없습니다.`)

          let skippedNote = ''
          if (btn.kind === 'confirm') {
            const approvalKey = `${desc.screenId}::${btn.place ?? ''}::${btn.label}`
            if (deps.isAutoRun()) {
              skippedNote = ' (자동 모드로 확인 카드 없이 진행했습니다)'
            } else if (deps.approvedSet.has(approvalKey)) {
              skippedNote = ' (이 대화에서 이미 확인한 작업이라 확인 카드 없이 진행했습니다)'
            } else {
              const summary = why
                ? `[${btn.label}] 단추를 누릅니다.\n사유: ${why}`
                : `[${btn.label}] 단추를 누릅니다. 계속할까요?`
              const yes = await deps.askConfirm({ text: summary, remember: true })
              if (!yes) throw new Error(`사용자가 거절해 [${btn.label}] 단추를 누르지 않았습니다. 다시 시도하지 말고 그대로 알리세요.`)
              deps.approvedSet.add(approvalKey)
            }
          }

          const hasAdapterBtn = adapter?.getButtons?.().some(b => b.id === btn.id || b.label === btn.label)
          const res = hasAdapterBtn && adapter?.pressButton
            ? await adapter.pressButton(btn.id, { why })
            : pressDomButton(btn.id)
          if (!res.ok) throw new Error(res.message)
          if (res.changes?.length) allChanges.push(...res.changes)
          else allChanges.push({ label: `[${btn.label}] 누름`, before: '', after: '', fixed: true })
          screenChanged = true
          doneNotes.push(`[${btn.label}] 누름`)
          await new Promise(r => setTimeout(r, 60))
          return {
            pressed: btn.label,
            message: `${res.message}${skippedNote}`,
            state: describeCurrentScreen(deps.getPathname(), deps.getScreenTitle()),
          }
        }

        case 'portal': {
          const action = typeof args[0] === 'string' ? args[0].trim() : ''
          const params = args[1] && typeof args[1] === 'object' && !Array.isArray(args[1])
            ? (args[1] as Record<string, unknown>)
            : {}
          if (!action) throw new Error('portal(action, params?) 형식으로 호출하세요.')
          if (!deps.portalQuery) throw new Error('포털 통합 조회 브리지가 연결되어 있지 않습니다.')
          return await deps.portalQuery(action, params)
        }

        case 'searchMinutes': {
          const query = typeof args[0] === 'string' ? args[0].trim() : ''
          const filters = args[1] && typeof args[1] === 'object' && !Array.isArray(args[1])
            ? (args[1] as Record<string, unknown>)
            : {}
          if (!deps.portalQuery) throw new Error('회의록 검색 브리지가 연결되어 있지 않습니다.')
          return await deps.portalQuery('minutes_search', { ...filters, ...(query ? { query } : {}) })
        }

        case 'readMinute': {
          const explicit = typeof args[0] === 'string' && args[0].trim() ? args[0].trim() : null
          const minuteId = explicit ?? deps.getCurrentMinuteId?.() ?? null
          if (!minuteId) throw new Error('읽을 회의록 ID 를 적거나 회의록 상세 화면에서 호출하세요.')
          if (!deps.portalQuery) throw new Error('회의록 상세 조회 브리지가 연결되어 있지 않습니다.')
          return await deps.portalQuery('minute_detail', { minuteId })
        }

        case 'queryData': {
          const q = typeof args[0] === 'string' ? args[0].trim() : ''
          if (!q) throw new Error('조회할 질문 문장을 적으세요.')
          return await deps.queryData(q)
        }

        case 'wbsCommand': {
          const cmd = typeof args[0] === 'string' ? args[0].trim() : ''
          if (!cmd) throw new Error('실행할 WBS 명령을 적으세요.')
          const res = await deps.wbsCommand(cmd)
          if (!res.ok) throw new Error(res.message)
          if (res.changes?.length) allChanges.push(...res.changes)
          doneNotes.push('WBS 변경')
          return res.message
        }

        default:
          throw new Error(`알 수 없는 함수입니다: ${name}`)
      }
    },
  })

  if (!result.ok) {
    if (allChanges.length > 0) deps.onChanges(allChanges)
    return {
      content: result.error,
      error: true,
      ...(screenChanged ? { screen: JSON.stringify(describeCurrentScreen(deps.getPathname(), deps.getScreenTitle())) } : {}),
      ...(doneNotes.length ? { done: doneNotes.join(' · ') } : {}),
    }
  }

  const flushed = await flushPendingFills()
  if (!flushed.ok) {
    if (allChanges.length > 0) deps.onChanges(allChanges)
    return {
      content: flushed.error ?? '값 입력을 중단했습니다.',
      error: true,
      ...(doneNotes.length ? { done: doneNotes.join(' · ') } : {}),
    }
  }

  if (allChanges.length > 0) deps.onChanges(allChanges)
  const changeCount = allChanges.filter(c => !c.fixed).length
  const prefix = changeCount > 0 ? `값 ${changeCount}개를 바꿨습니다.\n` : ''
  return {
    content: `${prefix}${clipJson(result.value)}`,
    error: false,
    ...(screenChanged ? { screen: JSON.stringify(describeCurrentScreen(deps.getPathname(), deps.getScreenTitle())) } : {}),
    ...(doneNotes.length ? { done: doneNotes.join(' · ') } : {}),
  }
}
