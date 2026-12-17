/**
 * D-Flow 화면 조작 등록소(screen-ops) 타입.
 * 각 업무 화면은 useScreenOps() 로 읽기/필터/폼/단추 어댑터를 올리고, 구독 없이 호출 시점에만 읽는다.
 */

export interface ScreenOption {
  value: string
  label: string
}

export interface ScreenFilterDesc {
  key: string
  label: string
  value: unknown
  type?: 'text' | 'select' | 'boolean' | 'date' | 'tab'
  options?: readonly ScreenOption[]
  settable?: boolean
}

export interface ScreenTableColumn {
  key: string
  label: string
  editable?: boolean
}

export interface ScreenTableDesc {
  id: string
  title: string
  rowKey: string
  columns: readonly ScreenTableColumn[]
  rowCount: number
}

export interface ScreenFormFieldDesc {
  key: string
  label: string
  type: 'text' | 'longText' | 'number' | 'date' | 'time' | 'select' | 'checkbox'
  value: unknown
  required?: boolean
  options?: readonly ScreenOption[]
  settable?: boolean
}

export interface ScreenFormDesc {
  id: string
  title: string
  open: boolean
  fields: readonly ScreenFormFieldDesc[]
}

export type ScreenButtonKind = 'direct' | 'confirm'

export interface ScreenButtonDesc {
  id: string
  label: string
  kind: ScreenButtonKind
  disabled?: boolean
  place?: string
}

export interface ScreenChange {
  label: string
  before: string
  after: string
  fixed?: boolean
  undo?: () => void | Promise<void>
}

export interface ScreenStateDesc {
  today: string
  screenId: string
  title: string
  path: string
  view?: string
  stats?: Record<string, string | number | boolean | null>
  filters: readonly ScreenFilterDesc[]
  tables: readonly ScreenTableDesc[]
  forms: readonly ScreenFormDesc[]
  buttons: readonly ScreenButtonDesc[]
}

export interface ScreenActionResult {
  ok: boolean
  message: string
  changes?: ScreenChange[]
  undo?: () => void | Promise<void>
}

export interface ScreenAdapter {
  screenId: string
  title: string
  getView?: () => string | undefined
  getStats?: () => Record<string, string | number | boolean | null> | undefined
  getFilters?: () => readonly ScreenFilterDesc[]
  setFilter?: (patch: Record<string, unknown>) => ScreenActionResult | Promise<ScreenActionResult>
  resetFilters?: () => ScreenActionResult | Promise<ScreenActionResult>
  getTables?: () => readonly ScreenTableDesc[]
  getRows?: (tableId?: string) => readonly Record<string, unknown>[]
  openItem?: (key: string) => ScreenActionResult | Promise<ScreenActionResult>
  getForms?: () => readonly ScreenFormDesc[]
  openForm?: (name?: string) => ScreenActionResult | Promise<ScreenActionResult>
  fillField?: (formId: string, fieldKey: string, value: unknown) => ScreenActionResult | Promise<ScreenActionResult>
  getButtons?: () => readonly ScreenButtonDesc[]
  pressButton?: (idOrLabel: string, opts?: { why?: string }) => ScreenActionResult | Promise<ScreenActionResult>
}
