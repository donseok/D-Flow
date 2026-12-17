/**
 * AI 도우미 작은 화면(A2UI) 검증·요약 및 확인/취소 구어 인식.
 */

export interface A2uiOption {
  value: string
  title: string
  sub?: string
}

export interface A2uiField {
  key: string
  label: string
  type?: 'text' | 'longText' | 'number' | 'date' | 'time' | 'select' | 'checkbox'
  required?: boolean
  options?: readonly { value: string; label: string }[]
  placeholder?: string
  value?: unknown
}

export interface A2uiColumn {
  key: string
  label: string
  unit?: string
  sum?: boolean
  format?: 'text' | 'number'
}

export type A2uiSpec =
  | {
      kind: 'PickList'
      label: string
      options: readonly A2uiOption[]
      multiple?: boolean
      actionLabel?: string
    }
  | {
      kind: 'FormCard'
      title: string
      fields: readonly A2uiField[]
      actionLabel?: string
    }
  | {
      kind: 'ResultTable'
      title: string
      columns: readonly A2uiColumn[]
      rows: readonly Record<string, unknown>[]
      note?: string
    }

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

const FIELD_TYPES = new Set(['text', 'longText', 'number', 'date', 'time', 'select', 'checkbox'])

/** show_ui 도구의 ui 인자를 검사해 안전한 A2uiSpec 으로 변환한다. */
export function parseA2uiSpec(raw: unknown): { ok: true; spec: A2uiSpec } | { ok: false; error: string } {
  let obj: unknown = raw
  if (typeof raw === 'string') {
    try { obj = JSON.parse(raw) } catch { return { ok: false, error: 'ui JSON 을 읽을 수 없습니다.' } }
  }
  // dmes-standard 1.0 배열 포맷도 호환 지원
  if (Array.isArray(obj) && obj.length > 0 && isRecord(obj[0]) && isRecord(obj[0].createSurface)) {
    const comps = (obj[0].createSurface as Record<string, unknown>).components
    if (Array.isArray(comps) && isRecord(comps[0])) {
      obj = { ...comps[0], kind: comps[0].component }
    }
  }
  if (!isRecord(obj)) return { ok: false, error: 'ui 는 객체여야 합니다.' }
  const kind = obj.kind ?? obj.component

  if (kind === 'PickList') {
    const label = str(obj.label, 120)
    const rawOpts = Array.isArray(obj.options) ? obj.options : []
    const options: A2uiOption[] = []
    for (const o of rawOpts.slice(0, 50)) {
      if (!isRecord(o)) continue
      const value = str(o.value, 200)
      const title = str(o.title, 160) || value
      if (!value) continue
      const sub = str(o.sub, 160)
      options.push({ value, title, ...(sub ? { sub } : {}) })
    }
    if (!label || options.length === 0) return { ok: false, error: 'PickList 에는 label 과 1개 이상의 options 가 필요합니다.' }
    return {
      ok: true,
      spec: {
        kind: 'PickList',
        label,
        options,
        multiple: obj.multiple === true,
        actionLabel: str(obj.actionLabel, 40) || undefined,
      },
    }
  }

  if (kind === 'FormCard') {
    const title = str(obj.title, 120)
    const rawFields = Array.isArray(obj.fields) ? obj.fields : []
    const fields: A2uiField[] = []
    for (const f of rawFields.slice(0, 30)) {
      if (!isRecord(f)) continue
      const key = str(f.key, 80)
      const label = str(f.label, 120) || key
      if (!key) continue
      const rawType = typeof f.type === 'string' && FIELD_TYPES.has(f.type) ? (f.type as A2uiField['type']) : 'text'
      const options = Array.isArray(f.options)
        ? f.options
            .filter(isRecord)
            .map(o => ({ value: str(o.value, 120), label: str(o.label, 120) || str(o.value, 120) }))
            .filter(o => o.value)
        : undefined
      fields.push({
        key,
        label,
        type: rawType,
        required: f.required === true,
        ...(options?.length ? { options } : {}),
        ...(str(f.placeholder, 120) ? { placeholder: str(f.placeholder, 120) } : {}),
        ...(f.value !== undefined ? { value: f.value } : {}),
      })
    }
    if (!title || fields.length === 0) return { ok: false, error: 'FormCard 에는 title 과 1개 이상의 fields 가 필요합니다.' }
    return {
      ok: true,
      spec: {
        kind: 'FormCard',
        title,
        fields,
        actionLabel: str(obj.actionLabel, 40) || undefined,
      },
    }
  }

  if (kind === 'ResultTable') {
    const title = str(obj.title, 120)
    const rawCols = Array.isArray(obj.columns) ? obj.columns : []
    const columns: A2uiColumn[] = []
    for (const c of rawCols.slice(0, 20)) {
      if (!isRecord(c)) continue
      const key = str(c.key, 80)
      const label = str(c.label, 120) || key
      if (!key) continue
      columns.push({
        key,
        label,
        ...(str(c.unit, 20) ? { unit: str(c.unit, 20) } : {}),
        ...(c.sum === true ? { sum: true } : {}),
        ...(c.format === 'text' || c.format === 'number' ? { format: c.format } : {}),
      })
    }
    const rawRows = Array.isArray(obj.rows) ? obj.rows.filter(isRecord).slice(0, 200) : []
    if (!title || columns.length === 0) return { ok: false, error: 'ResultTable 에는 title 과 columns 가 필요합니다.' }
    const note = str(obj.note, 200)
    return {
      ok: true,
      spec: {
        kind: 'ResultTable',
        title,
        columns,
        rows: rawRows,
        ...(note ? { note } : {}),
      },
    }
  }

  return { ok: false, error: '지원하는 ui kind 는 PickList, FormCard, ResultTable 뿐입니다.' }
}

export function summarizeA2uiSpec(spec: A2uiSpec): string {
  switch (spec.kind) {
    case 'PickList': return `선택 목록(${spec.label}, ${spec.options.length}개)`
    case 'FormCard': return `입력 카드(${spec.title}, ${spec.fields.length}개 항목)`
    case 'ResultTable': return `결과 표(${spec.title}, ${spec.rows.length}행)`
  }
}

export function defaultUiAnswer(spec: A2uiSpec): string {
  switch (spec.kind) {
    case 'PickList': return '아래에서 골라 주세요.'
    case 'FormCard': return '아래 칸을 채워 주세요.'
    case 'ResultTable': return '아래 표를 확인해 주세요.'
  }
}

const YES_WORDS = new Set(['계속', '예', '네', '응', '확인', '진행', '진행해', '진행해줘', '해줘', '좋아', 'ok', 'yes', 'y'])
const NO_WORDS = new Set(['아니요', '아니오', '아니', '취소', '그만', '중지', '안해', '하지마', 'no', 'n', 'cancel'])
const CANCEL_WORDS = new Set(['취소', '취소해', '취소해줘', '그만', '그만해', '그만둬', '닫기', '닫아', '닫아줘', 'cancel'])

const normSpoken = (t: string) => t.toLowerCase().replace(/[\s.,!~?]/g, '')

export function confirmAnswer(text: string): 'yes' | 'no' | null {
  const n = normSpoken(text)
  if (YES_WORDS.has(n)) return 'yes'
  if (NO_WORDS.has(n)) return 'no'
  return null
}

export function isUiCancelWord(text: string): boolean {
  return CANCEL_WORDS.has(normSpoken(text))
}
