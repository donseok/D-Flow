// 옆으로 넓거나 머리글이 빈 표 — 남의 양식에서는 흔하다. 감지는 값이 있는 칸만 보므로 열이 많아도 느려지지 않아야 한다.
import { describe, expect, it } from 'vitest'
import ExcelJS from 'exceljs'
import { detectColumnHierarchy, detectWorkbook } from '@/lib/excel/detect'
import { parseWithProfile } from '@/lib/excel/parseWithProfile'
import { LEVEL_LABELS_MAX } from '@/lib/domain/levelSettings'

/** ExcelJS 로 만든다 — SheetJS 는 쓸 때도 시트의 범위를 다 돌아 먼 칸이 있는 파일을 만들지 못한다 */
async function book(rows: (string | null)[][], more: Record<string, string> = {}): Promise<ArrayBuffer> {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('WBS')
  ws.addRows(rows)
  for (const [address, v] of Object.entries(more)) ws.getCell(address).value = v
  return new Uint8Array(await wb.xlsx.writeBuffer() as ArrayBuffer).buffer
}
function detect(buf: ArrayBuffer) {
  const t0 = performance.now()
  // 단계 이름과 다른 머리글 — 남의 양식은 자료의 모양으로 계층을 찾는다(detectColumnHierarchy)
  const d = detectWorkbook(buf, { levelLabels: ['단계', '작업'] })
  if (!d.ok) throw new Error(d.error)
  return { ...d.result, ms: performance.now() - t0 }
}
/** 묶음 줄 하나에 작업 줄 아홉 */
const plan = (rows: number): (string | null)[][] =>
  Array.from({ length: rows }, (_, i) => (i % 10 === 0 ? [`묶음 ${i / 10 + 1}`, null, null, null] : [null, `일 ${i}`, '2027-01-05', '2027-01-16']))
const HEAD = ['구분', '세부 내용', '시작일', '종료일']

describe('머리글 줄의 빈 칸', () => {
  it('가운데가 비어 있어도 읽는다(칸을 합친 머리글이 이 꼴이다)', async () => {
    const buf = await book([['구분', '세부 내용', null, '시작일', '종료일'], ...plan(20).map(([a, b, s, e]) => [a, b, null, s, e])])
    const d = detect(buf)
    expect(d.preview.headers).toEqual(['구분', '세부 내용', '', '시작일', '종료일'])
    expect(d.profile).toMatchObject({ hierarchy: { kind: 'columns', columns: [0, 1] }, logical: { start: 3, end: 4 } })
    const p = parseWithProfile(buf, d.profile)
    expect(p.ok && p.rows.slice(0, 2).map((r) => [r.name, r.plannedStart])).toEqual([['묶음 1', null], ['일 1', '2027-01-05']])
  })

  it('머리글 줄의 맨 끝 칸(XFD1)에 글자가 있어도 읽는다', async () => {
    const d = detect(await book([HEAD, ...plan(20)], { XFD1: '끝' }))
    expect(d.profile).toMatchObject({ hierarchy: { kind: 'columns', columns: [0, 1] }, logical: { start: 2, end: 3 } })
    expect(d.ms).toBeLessThan(3000)
  })
})

describe('넓은 표', () => {
  it('글자가 든 열이 수백 개여도 금방 끝난다', async () => {
    const rows = Array.from({ length: 400 }, (_, r) => Array.from({ length: 400 }, (_, c) => `가${r % 7}-${c}`))
    expect(detect(await book(rows)).ms).toBeLessThan(5000)
  }, 200_000)

  it('날짜마다 열을 둔 간트에서도 계층은 왼쪽 두 열이고, 금방 끝난다', async () => {
    const days = 365
    const head = [...HEAD, ...Array.from({ length: days }, (_, d) => `${1 + (d % 12)}/${1 + (d % 28)}`)]
    const rows = plan(200).map((r, i) => {
      const bar = Array.from({ length: days }, (_, d): string | null => (r[1] && d >= (i * 3) % days && d < (i * 3) % days + 13 ? '■' : null))
      return [...r, ...bar]
    })
    const d = detect(await book([head, ...rows]))
    expect(d.profile.hierarchy).toEqual({ kind: 'columns', columns: [0, 1] })
    expect(d.ms).toBeLessThan(5000)
  }, 60_000)

  it('줄이 많은 계획의 먼 칸에 글자가 하나 있어도 금방 끝난다', async () => {
    const d = detect(await book([HEAD, ...plan(20_000)], { XFD9: '끝' }))
    expect(d.profile).toMatchObject({ hierarchy: { kind: 'columns', columns: [0, 1] }, logical: { start: 2, end: 3 } })
    expect(d.ms).toBeLessThan(5000)
  }, 60_000)
})

describe('detectColumnHierarchy — 계층 열은 많아야 단계 수의 한도만큼이다', () => {
  it('줄마다 표시가 하나씩 든 달력 열은 계층이 아니다 — 왼쪽의 진짜 계층을 고른다', () => {
    const months = 24
    const rows = plan(100).map(([a, b], i) => [a, b, null, ...Array.from({ length: months }, (_, m) => (m === i % months ? '●' : null))])
    expect(detectColumnHierarchy(rows)).toEqual({ columns: [0, 1], ratio: 1 })
  })

  it('한도만큼 깊은 계층은 그대로 찾는다', () => {
    const rows = Array.from({ length: 60 }, (_, i) => Array.from({ length: LEVEL_LABELS_MAX }, (_, c) => (c === i % LEVEL_LABELS_MAX ? `이름 ${i}` : null)))
    expect(detectColumnHierarchy(rows)).toEqual({ columns: Array.from({ length: LEVEL_LABELS_MAX }, (_, c) => c), ratio: 1 })
  })
})
