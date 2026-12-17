import type {
  ScreenActionResult,
  ScreenButtonDesc,
  ScreenButtonKind,
  ScreenFormDesc,
  ScreenFormFieldDesc,
  ScreenOption,
  ScreenStateDesc,
  ScreenTableDesc,
} from './types'
import { screenOpsStore } from './store'

const CONFIRM_RE = /(저장|삭제|제거|확정|승인|등록|게시|발송|적용|생성|완료|초기화|해제|보관|복원|제출|지우기)/
const SKIP_BTN_RE = /^(닫기|취소|접기|펼치기|이전|다음)$/
const MAX_DOM_ROWS = 500

function todayLocal(): string {
  return new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}

function isInsideAiOrOff(el: Element): boolean {
  return Boolean(el.closest('[data-rail="ai"], [data-ai-panel], [data-ai-fill-off]'))
}

function isVisible(el: HTMLElement): boolean {
  if (el.hidden || el.getAttribute('aria-hidden') === 'true') return false
  const style = typeof window !== 'undefined' && window.getComputedStyle ? window.getComputedStyle(el) : null
  return !style || (style.display !== 'none' && style.visibility !== 'hidden')
}

function labelForControl(el: HTMLElement): string {
  const aria = el.getAttribute('aria-label')?.trim()
  if (aria) return aria
  const id = el.id
  if (id) {
    const lbl = document.querySelector(`label[for="${CSS.escape(id)}"]`)
    if (lbl?.textContent?.trim()) return lbl.textContent.trim().replace(/\s*\*\s*$/, '')
  }
  const parentLabel = el.closest('label')
  if (parentLabel) {
    const clone = parentLabel.cloneNode(true) as HTMLElement
    clone.querySelectorAll('input,select,textarea,button').forEach(n => n.remove())
    const txt = clone.textContent?.trim()
    if (txt) return txt.replace(/\s*\*\s*$/, '')
  }
  return el.getAttribute('placeholder')?.trim() || el.getAttribute('name')?.trim() || ''
}

function openDialogRoot(): HTMLElement | null {
  if (typeof document === 'undefined') return null
  const dialogs = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')]
    .filter(d => !isInsideAiOrOff(d) && isVisible(d))
  return dialogs.at(-1) ?? null
}

function scanDomTables(): { desc: ScreenTableDesc[]; data: Map<string, Record<string, unknown>[]> } {
  const desc: ScreenTableDesc[] = []
  const data = new Map<string, Record<string, unknown>[]>()
  if (typeof document === 'undefined') return { desc, data }
  const root = openDialogRoot() ?? document.getElementById('main-content') ?? document.body
  const tables = [...root.querySelectorAll('table')].filter(t => !isInsideAiOrOff(t) && isVisible(t))
  tables.forEach((table, idx) => {
    const id = table.getAttribute('data-ai-table') || (idx === 0 ? 'table' : `table#${idx + 1}`)
    const ths = [...table.querySelectorAll('thead th')].map((th, c) => ({
      key: `col_${c}`,
      label: th.textContent?.trim() || `열${c + 1}`,
    }))
    const bodyRows = [...table.querySelectorAll('tbody tr')].slice(0, MAX_DOM_ROWS)
    const rows: Record<string, unknown>[] = bodyRows.map((tr, rIdx) => {
      const cells = [...tr.querySelectorAll('td')]
      const obj: Record<string, unknown> = { __key: tr.getAttribute('data-row-key') || String(rIdx + 1) }
      cells.forEach((td, c) => {
        const colKey = ths[c]?.label || `col_${c}`
        obj[colKey] = td.textContent?.trim() ?? ''
      })
      return obj
    })
    desc.push({
      id,
      title: table.getAttribute('aria-label') || table.querySelector('caption')?.textContent?.trim() || '목록',
      rowKey: '__key',
      columns: ths.map(c => ({ key: c.label, label: c.label })),
      rowCount: rows.length,
    })
    data.set(id, rows)
  })
  return { desc, data }
}

function scanDomForm(dialog: HTMLElement | null): { form: ScreenFormDesc | null; controls: Map<string, HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement> } {
  const controls = new Map<string, HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>()
  if (!dialog) return { form: null, controls }
  const heading = dialog.querySelector('h2, h3, [data-modal-title]')?.textContent?.trim() || dialog.getAttribute('aria-label') || '입력 창'
  const fields: ScreenFormFieldDesc[] = []
  const inputs = [...dialog.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('input, textarea, select')]
    .filter(el => !isInsideAiOrOff(el) && isVisible(el) && el.type !== 'hidden' && el.type !== 'file')
  inputs.forEach((el, idx) => {
    const label = labelForControl(el) || `항목${idx + 1}`
    const key = label
    controls.set(key, el)
    let type: ScreenFormFieldDesc['type'] = 'text'
    let value: unknown = el.value
    let options: ScreenOption[] | undefined
    if (el instanceof HTMLTextAreaElement) type = 'longText'
    else if (el instanceof HTMLSelectElement) {
      type = 'select'
      options = [...el.options].map(o => ({ value: o.value, label: o.textContent?.trim() || o.value }))
    } else if (el.type === 'checkbox') {
      type = 'checkbox'
      value = el.checked
    } else if (el.type === 'number') type = 'number'
    else if (el.type === 'date') type = 'date'
    else if (el.type === 'time') type = 'time'
    fields.push({
      key,
      label,
      type,
      value,
      required: el.required || el.getAttribute('aria-required') === 'true',
      ...(options ? { options } : {}),
      settable: !el.disabled && !('readOnly' in el && el.readOnly),
    })
  })
  if (fields.length === 0) return { form: null, controls }
  return {
    form: { id: 'dialog_form', title: heading, open: true, fields },
    controls,
  }
}

function scanDomButtons(dialog: HTMLElement | null): { list: ScreenButtonDesc[]; elements: Map<string, HTMLButtonElement> } {
  const list: ScreenButtonDesc[] = []
  const elements = new Map<string, HTMLButtonElement>()
  if (typeof document === 'undefined') return { list, elements }
  const root = dialog ?? document.getElementById('main-content')
  if (!root) return { list, elements }
  const place = dialog ? (dialog.querySelector('h2, h3')?.textContent?.trim() || '대화상자') : undefined
  const btns = [...root.querySelectorAll<HTMLButtonElement>('button')].filter(b => !isInsideAiOrOff(b) && isVisible(b))
  btns.forEach((b, idx) => {
    const label = (b.textContent?.trim() || b.getAttribute('aria-label')?.trim() || '').replace(/\s+/g, ' ')
    if (!label || label.length > 40 || SKIP_BTN_RE.test(label)) return
    const id = b.getAttribute('data-ai-action') || `dom_btn_${idx}`
    const kind: ScreenButtonKind = CONFIRM_RE.test(label) ? 'confirm' : 'direct'
    list.push({ id, label, kind, disabled: b.disabled, ...(place ? { place } : {}) })
    elements.set(id, b)
  })
  return { list, elements }
}

/** React 제어 input/textarea/select 에 값을 안전하게 주입해 onChange 를 발화시킨다. */
export function setDomControlValue(
  el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
  nextValue: unknown,
): { before: string; after: string } {
  if (el instanceof HTMLInputElement && el.type === 'checkbox') {
    const before = String(el.checked)
    const desired = Boolean(nextValue)
    if (el.checked !== desired) el.click()
    return { before, after: String(el.checked) }
  }
  const before = el.value
  const str = nextValue == null ? '' : String(nextValue)
  const proto = el instanceof HTMLTextAreaElement
    ? HTMLTextAreaElement.prototype
    : el instanceof HTMLSelectElement
      ? HTMLSelectElement.prototype
      : HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
  if (setter) setter.call(el, str)
  else el.value = str
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }))
  if (el instanceof HTMLSelectElement) el.dispatchEvent(new Event('input', { bubbles: true }))
  return { before, after: el.value }
}

/** 현재 화면의 어댑터 + 열린 대화상자/DOM 폴백을 합쳐 화면 설명을 생성한다. */
export function describeCurrentScreen(pathname: string, fallbackTitle: string): ScreenStateDesc {
  const adapter = screenOpsStore.current()
  const dialog = openDialogRoot()
  const domTables = adapter?.getTables ? null : scanDomTables()
  const domForm = scanDomForm(dialog)
  const domBtns = scanDomButtons(dialog)

  const adapterForms = adapter?.getForms?.() ?? []
  const forms: ScreenFormDesc[] = [...adapterForms]
  if (domForm.form && !forms.some(f => f.open && f.id === 'dialog_form')) {
    forms.push(domForm.form)
  }

  const adapterBtns = adapter?.getButtons?.() ?? []
  const buttons: ScreenButtonDesc[] = dialog
    ? domBtns.list
    : [...adapterBtns, ...domBtns.list.filter(b => !adapterBtns.some(a => a.label === b.label || a.id === b.id))]

  return {
    today: todayLocal(),
    screenId: adapter?.screenId ?? pathname,
    title: adapter?.title ?? fallbackTitle,
    path: pathname,
    view: adapter?.getView?.(),
    stats: adapter?.getStats?.(),
    filters: adapter?.getFilters?.() ?? [],
    tables: adapter?.getTables?.() ?? domTables?.desc ?? [],
    forms,
    buttons,
  }
}

export function readDomRows(tableId?: string): Record<string, unknown>[] {
  const { data } = scanDomTables()
  if (tableId && data.has(tableId)) return data.get(tableId)!
  const first = data.values().next().value
  return first ?? []
}

export function fillDomField(fieldKey: string, value: unknown): ScreenActionResult {
  const dialog = openDialogRoot()
  const { controls } = scanDomForm(dialog)
  const el = controls.get(fieldKey)
  if (!el) return { ok: false, message: `입력 칸을 찾지 못했습니다: ${fieldKey}` }
  if (el.disabled || ('readOnly' in el && el.readOnly)) {
    return { ok: false, message: `입력할 수 없는 칸입니다: ${fieldKey}` }
  }
  const { before, after } = setDomControlValue(el, value)
  return {
    ok: true,
    message: `${fieldKey} 값을 넣었습니다.`,
    changes: [{
      label: fieldKey,
      before,
      after,
      undo: () => { setDomControlValue(el, el instanceof HTMLInputElement && el.type === 'checkbox' ? before === 'true' : before) },
    }],
  }
}

export function pressDomButton(idOrLabel: string): ScreenActionResult {
  const dialog = openDialogRoot()
  const { list, elements } = scanDomButtons(dialog)
  const target = list.find(b => b.id === idOrLabel || b.label === idOrLabel)
  if (!target) return { ok: false, message: `단추를 찾지 못했습니다: ${idOrLabel}` }
  if (target.disabled) return { ok: false, message: `[${target.label}] 단추는 현재 누를 수 없습니다.` }
  const btn = elements.get(target.id)
  if (!btn) return { ok: false, message: `단추를 찾지 못했습니다: ${idOrLabel}` }
  btn.click()
  return {
    ok: true,
    message: `[${target.label}] 단추를 눌렀습니다.`,
    changes: [{ label: `[${target.label}] 누름`, before: '', after: '', fixed: true }],
  }
}
