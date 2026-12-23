// 라우트 시험의 업로드 파일 — 감지·파싱을 목으로 바꾼 시험도 압축 살피기(packageCheck)는 실제로 지나므로 열리는 묶음이어야 한다.
import * as XLSX from 'xlsx'

export function tinyXlsxBlob(): Blob {
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['작업']]), 'WBS')
  return new Blob([XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
}
