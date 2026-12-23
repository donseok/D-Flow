// 엑셀 파일·시트 읽기의 공통 바닥(BUG-04·01) — 감지기(detect.ts)와 파서(parseWithProfile.ts)가 같이 쓴다.
import * as XLSX from 'xlsx'

/** 엑셀(.xlsx)이 아닌 파일 — 화면에 그대로 보이는 문구 */
export const NOT_XLSX_ERROR = '유효한 엑셀(.xlsx) 파일이 아닙니다'

/** .xlsx 는 ZIP 묶음이다 — 첫 4바이트가 로컬 파일 머리(PK\x03\x04)인지 본다.
 *  SheetJS 는 ZIP 이 아닌 내용을 CSV·평문으로 **읽어 준다**(오류가 아니다) — 확장자만 .xlsx 인 글자 파일이 본문 글자를 열 이름으로 삼은
 *  "양식"이 되어 0건 성공·양식 저장까지 갔다(BUG-04). 읽기 전에 여기서 막는다. 빈 ZIP(PK\x05\x06)·옛 .xls(OLE)도 엑셀 통합 문서가 아니다 */
export function isXlsxBuffer(buf: ArrayBuffer): boolean {
  if (buf.byteLength < 4) return false
  const b = new Uint8Array(buf, 0, 4)
  return b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04
}

/** 시트의 이름들(내용은 읽지 않는다). 엑셀 묶음이 아니면 던진다 */
export function sheetNamesOf(buf: ArrayBuffer): string[] {
  return XLSX.read(buf, { type: 'array', bookSheets: true }).SheetNames
}

/** 고른 시트만 읽는다 — 통합 문서에는 계획과 무관한 집계·차트 자료 시트도 있고, 그것까지 읽는 동안 서버가 멈춰 있다. 엑셀 묶음이 아니면 던진다.
 *  · 날짜는 일련번호로 받아 우리가 바꾼다(cellDates:false). 날짜·백분율인지는 서식 코드(cellNF)로 안다.
 *  · 수식은 읽지 않는다 — 여러 칸이 나눠 쓰는 수식을 칸마다 다시 적느라 멈춘다. 한 번도 계산되지 않은 칸(엑셀이 아닌 도구가 쓴 수식)은 0 이 아니라 빈 칸이다.
 *  · 보이는 글자(cellText)는 쓰지 않지만 끄지 않는다 — 끄면 서식 코드 없이 번호로만 적힌 날짜("2027년 1월 5일")를 알아보지 못한다 */
export function readSheets(buf: ArrayBuffer, names: readonly (string | null)[]): XLSX.WorkBook {
  return XLSX.read(buf, {
    type: 'array', sheets: names.filter((n) => n !== null), cellDates: false, cellNF: true, cellFormula: false, cellHTML: false,
  })
}

/** 열 순번 0 이 가리키는 엑셀 열. 양식(ExcelProfile)의 열 번호는 A 열이 아니라 **시트가 시작하는 열**부터 센다(파일의 !ref) —
 *  칸의 서식을 주소로 찾을 때는 이만큼 더해야 한다(더하지 않으면 C 열에서 시작하는 표의 날짜·백분율 서식을 엉뚱한 칸에서 본다) */
function firstColOf(ws: XLSX.WorkSheet): number {
  return ws['!ref'] == null ? 0 : XLSX.utils.decode_range(ws['!ref']).s.c
}
function cellAt(ws: XLSX.WorkSheet, excelRow: number, col: number): XLSX.CellObject | undefined {
  return ws[XLSX.utils.encode_cell({ r: excelRow - 1, c: firstColOf(ws) + col })] as XLSX.CellObject | undefined
}

/** 엑셀의 마지막 열. 그 밖의 주소는 엑셀이 만들 수 없는 것이라 읽지 않는다 — 'ZZZZZZ1'(3억 번째 열)이라고 적힌 칸 하나에 줄이 그만큼 길어진다 */
const LAST_COL = XLSX.utils.decode_col('XFD')

/** 시트의 값이 있는 행들과 그 행의 **엑셀 행 번호**(1부터).
 *  빈 행은 뺀다(sheet_to_json 의 blankrows:false 와 같은 행 집합 — 양식의 headerRow 는 이 압축된 순번이다). 다만 순번만으로 행 번호를 세면
 *  빈 행 뒤의 오류가 엉뚱한 줄을 가리킨다("엑셀 7행" 인데 실제는 9행) — 행 오류는 사람이 그 줄을 찾아 고치라는 말이라 실제 번호를 같이 돌려준다.
 *  sheet_to_json 을 쓰지 않고 **있는 칸만** 돈다. 두 가지 때문이다: 그 함수는 파일이 적은 범위를 다 돌아서 XFD1048576 에 글자가 하나만 있어도
 *  170억 칸을 돌며 멈추고, 날짜 칸을 이 컴퓨터 시간대의 Date 로 바꿔 한국에서 하루 밀린다(여기서는 칸의 일련번호를 그대로 준다) */
export function readSheetRows(ws: XLSX.WorkSheet | undefined): { aoa: unknown[][]; excelRows: number[] } {
  if (!ws || ws['!ref'] == null) return { aoa: [], excelRows: [] }
  const firstCol = firstColOf(ws)
  const byRow = new Map<number, unknown[]>()
  for (const address of Object.keys(ws)) {
    if (address[0] === '!') continue
    const cell = ws[address] as XLSX.CellObject
    // 'e' 는 #REF! 같은 오류 값, 'z' 는 서식만 있는 칸 — 둘 다 값이 없는 칸이다
    if (cell.v == null || cell.t === 'e' || cell.t === 'z') continue
    const { r, c } = XLSX.utils.decode_cell(address)
    if (c < firstCol || c > LAST_COL) continue
    let row = byRow.get(r)
    if (!row) byRow.set(r, row = [])
    row[c - firstCol] = cell.v
  }
  const rows = [...byRow].sort((a, b) => a[0] - b[0])
  return { aoa: rows.map(([, row]) => row), excelRows: rows.map(([r]) => r + 1) }
}

/** 그 칸이 % 서식인가(엑셀이 0.5 를 50% 로 보인다) — 워크북을 cellNF:true 로 읽었을 때만 서식(z)이 온다 */
export function isPercentCell(ws: XLSX.WorkSheet, excelRow: number, col: number): boolean {
  const cell = cellAt(ws, excelRow, col)
  return typeof cell?.z === 'string' && cell.z.includes('%')
}

/** 그 칸이 날짜 서식의 수인가(엑셀 날짜는 일련번호 + 날짜 서식이다) */
export function isDateCell(ws: XLSX.WorkSheet, excelRow: number, col: number): boolean {
  const cell = cellAt(ws, excelRow, col)
  if (!cell) return false
  return cell.t === 'd' || (cell.t === 'n' && typeof cell.z === 'string' && XLSX.SSF.is_date(cell.z))
}

/** 날짜를 1904-01-01 부터 세는 통합 문서인가(맥에서 만든 옛 파일). 이 표시를 보지 않으면 모든 날짜가 말없이 4년 하루 앞당겨진다 */
export function isDate1904(wb: XLSX.WorkBook): boolean {
  return wb.Workbook?.WBProps?.date1904 === true
}
