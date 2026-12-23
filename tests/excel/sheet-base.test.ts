// 엑셀 읽기의 바닥 — 시간대·날짜 기준·먼 칸·왼쪽이 빈 시트(압축은 xlsx-package.test.ts).
// GitHub Actions 는 UTC 라 한국 시간대에서만 하루 밀리는 문제를 못 잡는다 — 여기서 시간대를 바꿔 가며 본다.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import ExcelJS from 'exceljs'
import JSZip from 'jszip'
import * as XLSX from 'xlsx'
import { detectWorkbook } from '@/lib/excel/detect'
import { parseWithProfile } from '@/lib/excel/parseWithProfile'
import { isDateCell, isPercentCell, readSheetRows, readSheets, sheetNamesOf } from '@/lib/excel/sheetRows'
import type { ExcelProfile } from '@/lib/excel/profile'

const day = (iso: string) => new Date(`${iso}T00:00:00Z`)
const toArrayBuffer = (u8: Uint8Array): ArrayBuffer =>
  u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer

async function book(fill: (wb: ExcelJS.Workbook) => void): Promise<ArrayBuffer> {
  const wb = new ExcelJS.Workbook()
  fill(wb)
  return toArrayBuffer(new Uint8Array(await wb.xlsx.writeBuffer() as ArrayBuffer))
}

const LEVELS = ['단계', '작업']
/** 표준 꼴의 작은 계획 — 날짜 칸(서식 있는 수). firstCol 로 표가 시작하는 열을 민다 */
const planBook = (opts: { firstCol?: number; date1904?: boolean; holiday?: boolean } = {}) => book((wb) => {
  if (opts.date1904) wb.properties.date1904 = true
  const ws = wb.addWorksheet('WBS')
  const c0 = opts.firstCol ?? 1
  const rows: (string | number | Date | null)[][] = [
    ['단계', '작업', '시작일', '종료일', '가중치'],
    ['준비', null, null, null, null],
    [null, '현장 조사', day('2027-01-05'), day('2027-01-16'), 0.5],
    [null, '설계', day('2027-01-19'), day('2027-02-27'), 0.5],
  ]
  rows.forEach((row, r) => row.forEach((v, c) => {
    if (v === null) return
    const cell = ws.getCell(r + 1, c0 + c)
    cell.value = v
    if (v instanceof Date) cell.numFmt = 'yyyy-mm-dd'
    if (typeof v === 'number') cell.numFmt = '0%'
  }))
  if (opts.holiday) {
    const hs = wb.addWorksheet('Holiday')
    hs.getCell(1, 1).value = '날짜'
    hs.getCell(1, 2).value = '이름'
    hs.getCell(2, 1).value = day('2027-03-01')
    hs.getCell(2, 1).numFmt = 'yyyy-mm-dd'
    hs.getCell(2, 2).value = '쉬는 날'
  }
})

function read(buf: ArrayBuffer) {
  const d = detectWorkbook(buf, { levelLabels: LEVELS })
  if (!d.ok) throw new Error(d.error)
  const p = parseWithProfile(buf, d.result.profile)
  if (!p.ok) throw new Error(p.error)
  return { profile: d.result.profile, ...p }
}

describe.each(['Asia/Seoul', 'UTC', 'America/Los_Angeles'])('엑셀 날짜 — %s', (tz) => {
  const ORIGINAL_TZ = process.env.TZ
  beforeAll(() => { process.env.TZ = tz })
  afterAll(() => {
    if (ORIGINAL_TZ === undefined) delete process.env.TZ
    else process.env.TZ = ORIGINAL_TZ
  })

  it('시간대가 실제로 바뀌었다(이 시험이 헛돌지 않는다)', () => {
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(tz)
  })

  it('날짜 칸은 파일에 적힌 날 그대로다', async () => {
    const r = read(await planBook())
    expect(r.rows.map((x) => [x.name, x.plannedStart, x.plannedEnd])).toEqual([
      ['준비', null, null],
      ['현장 조사', '2027-01-05', '2027-01-16'],
      ['설계', '2027-01-19', '2027-02-27'],
    ])
  })

  it('1904 기준으로 저장된 통합 문서도 같은 날이다', async () => {
    const buf = await planBook({ date1904: true, holiday: true })
    expect(XLSX.read(buf, { type: 'array' }).Workbook?.WBProps?.date1904).toBe(true)
    const r = read(buf)
    expect(r.rows.map((x) => [x.plannedStart, x.plannedEnd])).toEqual([
      [null, null], ['2027-01-05', '2027-01-16'], ['2027-01-19', '2027-02-27'],
    ])
    expect(r.holidays).toEqual([{ date: '2027-03-01', name: '쉬는 날' }])
  })

  it('휴일 시트의 날짜도 밀리지 않는다', async () => {
    expect(read(await planBook({ holiday: true })).holidays).toEqual([{ date: '2027-03-01', name: '쉬는 날' }])
  })
})

describe('시트의 줄 만들기', () => {
  it('멀리 떨어진 칸 하나 때문에 멈추지 않는다 — 파일이 적은 범위가 아니라 값이 있는 칸으로 줄을 만든다', async () => {
    const buf = await book((wb) => {
      const ws = wb.addWorksheet('WBS')
      ws.getCell('A1').value = '단계'
      ws.getCell('B1').value = '작업'
      ws.getCell('A2').value = '준비'
      ws.getCell('XFD1048576').value = '끝'
    })
    const t0 = performance.now()
    const { aoa, excelRows } = readSheetRows(XLSX.read(buf, { type: 'array' }).Sheets.WBS)
    expect(performance.now() - t0).toBeLessThan(2000)
    expect(excelRows).toEqual([1, 2, 1048576])
    expect(aoa[0]).toEqual(['단계', '작업'])
    expect(aoa[2][16383]).toBe('끝')
  }, 10_000)

  it('sheet_to_json 이 돌려주던 줄과 같다 — 빈 줄은 빠지고 열 순번은 시트가 시작하는 열부터 센다', async () => {
    const buf = await book((wb) => {
      const ws = wb.addWorksheet('WBS')
      ws.getCell('C3').value = '가'
      ws.getCell('E3').value = 7
      ws.getCell('C5').value = true
      ws.getCell('D6').value = '나'
    })
    const ws = XLSX.read(buf, { type: 'array' }).Sheets.WBS
    const old = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, blankrows: false, UTC: true })
    const now = readSheetRows(ws)
    expect(now.excelRows).toEqual([3, 5, 6])
    expect(now.aoa.map((r) => Array.from(r))).toEqual(old.map((r) => Array.from(r)))
    expect(Array.from(now.aoa[0])).toEqual(['가', undefined, 7])
  })

  it('엑셀에 없는 열의 칸은 읽지 않는다 — 3억 번째 열이라고 적힌 칸 하나에 줄이 그만큼 길어져 멈춘다', () => {
    const text = (v: string): XLSX.CellObject => ({ t: 's', v })
    const { aoa } = readSheetRows({ '!ref': 'A1:B2', A1: text('단계'), ZZZZZZ1: text('끝'), XFE2: text('끝'), XFD2: text('마지막 열') })
    expect(aoa.map((row) => [row.length, Object.values(row)])).toEqual([[1, ['단계']], [16384, ['마지막 열']]])
  })

  it('오류 값(#REF! 등)만 든 줄은 빈 줄이다', () => {
    const ws: XLSX.WorkSheet = { '!ref': 'A1:B2', A1: { t: 's', v: '이름' }, A2: { t: 'e', v: 23, w: '#REF!' } }
    expect(readSheetRows(ws).excelRows).toEqual([1])
  })
})

describe('왼쪽이 빈 시트 — 표가 A 열에서 시작하지 않아도 날짜·백분율 서식을 그 칸에서 본다', () => {
  it('서식을 볼 때 시트가 시작하는 열을 더한다', async () => {
    const ws = XLSX.read(await planBook({ firstCol: 3 }), { type: 'array', cellNF: true }).Sheets.WBS
    const { aoa } = readSheetRows(ws)
    expect(aoa[0]).toEqual(['단계', '작업', '시작일', '종료일', '가중치'])
    expect(isDateCell(ws, 3, 2)).toBe(true)
    expect(isDateCell(ws, 3, 1)).toBe(false)
    expect(isPercentCell(ws, 3, 4)).toBe(true)
  })

  it('C 열에서 시작하는 계획도 가중치를 백분율로 읽는다', async () => {
    const at = async (firstCol: number) => read(await planBook({ firstCol })).rows.map((x) => [x.name, x.plannedStart, x.weight])
    expect(await at(3)).toEqual(await at(1))
  })

  it('사용자 정의 필드의 날짜 칸도 그 열에서 본다', async () => {
    const buf = await planBook({ firstCol: 3 })
    const profile: ExcelProfile = { ...read(buf).profile, customColumns: [[2, 'due']] }
    const p = parseWithProfile(buf, profile)
    expect(p.ok && p.rows.map((x) => x.custom ?? null)).toEqual([null, { due: '2027-01-05' }, { due: '2027-01-19' }])
  })
})

describe('readSheets — 고른 시트의 값만', () => {
  it('고르지 않은 시트는 읽지 않는다 — 계획 옆에 있는 큰 집계 시트를 읽느라 서버가 멈춰 있지 않게', async () => {
    const buf = await book((wb) => { for (const name of ['WBS', '집계', 'Holiday']) wb.addWorksheet(name).getCell('A1').value = name })
    expect(sheetNamesOf(buf)).toEqual(['WBS', '집계', 'Holiday'])
    expect(Object.keys(readSheets(buf, ['WBS', 'Holiday']).Sheets)).toEqual(['WBS', 'Holiday'])
  })

  it('수식은 계산된 값만 읽는다 — 한 번도 계산되지 않은 칸은 0 이 아니라 빈 칸이다', async () => {
    const buf = await book((wb) => {
      const ws = wb.addWorksheet('WBS')
      ws.getCell('A1').value = { formula: '1+1', result: 2 }
      ws.getCell('B1').value = { formula: 'A1+1' } as ExcelJS.CellFormulaValue
      ws.getCell('C1').value = '끝'
    })
    const ws = readSheets(buf, ['WBS']).Sheets.WBS
    expect(Array.from(readSheetRows(ws).aoa[0])).toEqual([2, undefined, '끝'])
    expect(ws.A1.f).toBeUndefined()
  })

  it('서식 코드 없이 번호(31)로만 적힌 날짜도 알아본다 — 한국어 엑셀의 "2027년 1월 5일"', async () => {
    const zip = await JSZip.loadAsync(await book((wb) => {
      const ws = wb.addWorksheet('WBS')
      for (let r = 1; r <= 3; r++) { ws.getCell(r, 1).value = day(`2027-01-0${r}`); ws.getCell(r, 1).numFmt = 'yyyy-mm-dd' }
    }))
    const styles = await zip.file('xl/styles.xml')!.async('string')
    const id = /numFmtId="(\d+)" formatCode="yyyy-mm-dd"/.exec(styles)![1]
    zip.file('xl/styles.xml', styles.replace(/<numFmts[\s\S]*?<\/numFmts>/, '').replaceAll(`numFmtId="${id}"`, 'numFmtId="31"'))
    const ws = readSheets(await zip.generateAsync({ type: 'arraybuffer' }), ['WBS']).Sheets.WBS
    // SheetJS 는 그 서식이 처음 나온 칸 하나만 놓친다 — 열이 날짜 열인지는 나머지로 알아본다
    expect([2, 3].map((r) => isDateCell(ws, r, 0))).toEqual([true, true])
  })
})
