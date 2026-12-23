// 올린 엑셀의 압축을 SheetJS 대신 푸는 곳 — 깨졌거나 크게 풀리는 파일에 서버가 멈추지 않는가, 멀쩡한 파일을 막지는 않는가.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ExcelJS from 'exceljs'
import JSZip from 'jszip'
import * as XLSX from 'xlsx'
import { XLSX_LIMITS, repackXlsx } from '@/lib/excel/xlsxPackage'
import { rawZip } from '../fixtures/excel/rawZip'

const toArrayBuffer = (u8: Uint8Array): ArrayBuffer => new Uint8Array(u8).buffer

async function sample(): Promise<Uint8Array<ArrayBuffer>> {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('WBS')
  ws.addRow(['단계', '작업', '시작일'])
  for (let i = 0; i < 40; i++) ws.addRow([i % 10 === 0 ? `단계 ${i}` : null, i % 10 === 0 ? null : `작업 ${i}`, 46000 + i])
  ws.addRow([null, 'hyperlink 점검 <hyperlink 표>', 46100])
  return new Uint8Array(await wb.xlsx.writeBuffer() as ArrayBuffer)
}
async function partsOf(buf: ArrayBuffer | Uint8Array): Promise<Record<string, Uint8Array>> {
  const zip = await JSZip.loadAsync(buf)
  const out: Record<string, Uint8Array> = {}
  for (const f of Object.values(zip.files)) if (!f.dir) out[f.name] = await f.async('uint8array')
  return out
}
const rowsOf = (buf: ArrayBuffer) => XLSX.utils.sheet_to_json(XLSX.read(buf, { type: 'array' }).Sheets.WBS, { header: 1 })
/** 목차(중앙 디렉터리) 항목의 머리 자리들 */
function directoryEntries(u8: Uint8Array): { name: string; at: number }[] {
  const b = Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength)
  const out: { name: string; at: number }[] = []
  for (let at = b.indexOf('PK\x01\x02', 0, 'latin1'); at >= 0; at = b.indexOf('PK\x01\x02', at + 4, 'latin1')) {
    out.push({ name: b.toString('utf8', at + 46, at + 46 + b.readUInt16LE(at + 28)), at })
  }
  return out
}

describe('repackXlsx — 멀쩡한 파일', () => {
  it('내용은 그대로 두고 압축만 푼 묶음을 준다 — SheetJS 가 풀 것이 없다', async () => {
    const original = await sample()
    const r = repackXlsx(toArrayBuffer(original))
    if (!r.ok) throw new Error(r.reason)
    expect(await partsOf(r.buf)).toEqual(await partsOf(original))
    expect(rowsOf(r.buf)).toEqual(rowsOf(toArrayBuffer(original)))
    const packed = Buffer.from(r.buf)
    for (const { at } of directoryEntries(new Uint8Array(r.buf))) expect(packed.readUInt16LE(at + 10)).toBe(0)
  })

  it.each([
    ['크기를 덧붙임 칸에 적는 파일(자바 POI — ZIP64)', { zip64: true }],
    ['크기를 내용 뒤에 적는 파일(스트리밍)', { descriptor: true }],
  ])('%s도 읽는다', async (_name, options) => {
    const original = await sample()
    const r = repackXlsx(rawZip(await partsOf(original), options))
    if (!r.ok) throw new Error(r.reason)
    expect(rowsOf(r.buf)).toEqual(rowsOf(toArrayBuffer(original)))
  })

  it.each(['', 'x:'])('열을 통째로 골라 링크를 건 파일(<%shyperlink>) — 링크가 걸린 범위의 칸을 모두 만들지 않는다', async (prefix) => {
    const parts = await partsOf(await sample())
    const sheet = 'xl/worksheets/sheet1.xml'
    const link = `<${prefix}hyperlinks><${prefix}hyperlink ref="A1:A1048576" location="WBS!A1" display="위로"/></${prefix}hyperlinks>`
    parts[sheet] = Buffer.from(Buffer.from(parts[sheet]).toString().replace('</sheetData>', `</sheetData>${link}`))
    const r = repackXlsx(rawZip(parts))
    if (!r.ok) throw new Error(r.reason)
    expect(Object.keys(XLSX.read(r.buf, { type: 'array' }).Sheets.WBS).length).toBeLessThan(200)
    expect(rowsOf(r.buf)).toEqual(rowsOf(toArrayBuffer(await sample())))
  })

  it.each([
    ['그림', 'xl/media/image1.bmp'],
    ['피벗 집계가 품은 원본 자료의 사본', 'xl/pivotCache/pivotCacheRecords1.xml'],
    ['다른 통합 문서에서 가져온 값의 사본', 'xl/externalLinks/externalLink1.xml'],
    ['메모·그림을 찾아가는 시트의 딸림 목록', 'xl/worksheets/_rels/sheet1.xml.rels'],
  ])('쓰지 않는 것은 풀지도 넘기지도 않는다, 그것이 클 뿐인 파일을 막지 않는다 — %s', async (_what, name) => {
    const original = await sample()
    const r = repackXlsx(rawZip({ ...await partsOf(original), [name]: new Uint8Array(XLSX_LIMITS.bytes).fill(255) }))
    if (!r.ok) throw new Error(r.reason)
    expect(await partsOf(r.buf)).toEqual(await partsOf(original))
  })

  it('뒤에 군더더기 바이트가 붙은 파일도 읽는다', async () => {
    const u8 = await sample()
    const padded = new Uint8Array(u8.length + 64)
    padded.set(u8)
    expect(repackXlsx(padded.buffer).ok).toBe(true)
  })
})

describe('repackXlsx — 읽지 못할 파일', () => {
  // 까닭은 서버 로그에 남긴다 — 멀쩡한 파일이 막혔을 때 무엇 때문인지 찾는 자리다
  beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}) })
  afterEach(() => { vi.restoreAllMocks() })

  it('몇 바이트 깨진 파일은 거절하거나 원래 내용 그대로다 — 멈추지도, 바뀐 값을 읽지도 않는다', async () => {
    const original = await sample()
    const expected = await partsOf(original)
    const directory = directoryEntries(original)[0].at
    let seed = 7
    const random = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
    const t0 = performance.now()
    let broken = 0
    for (let n = 0; n < 300; n++) {
      const u8 = original.slice()
      for (let i = 0; i < 4; i++) u8[Math.floor(random() * directory)] ^= 1 + Math.floor(random() * 255)
      const r = repackXlsx(u8.buffer)
      if (r.ok) expect(await partsOf(r.buf)).toEqual(expected)
      else { expect(r.reason).toBe('broken'); broken++ }
    }
    expect(broken).toBeGreaterThan(200)
    expect(performance.now() - t0).toBeLessThan(10_000)
  }, 20_000)

  it('어디에서 잘려도 깨진 파일이다', async () => {
    const u8 = await sample()
    for (let n = 1; n < 40; n++) {
      expect(repackXlsx(u8.slice(0, Math.floor(u8.length * n / 40)).buffer)).toEqual({ ok: false, reason: 'broken' })
    }
    expect(repackXlsx(new ArrayBuffer(0))).toEqual({ ok: false, reason: 'broken' })
  })

  it('작은 파일이 한도보다 크게 풀리면 풀지 않고 거절한다', async () => {
    const buf = rawZip({ ...await partsOf(await sample()), 'xl/worksheets/sheet9.xml': new Uint8Array(XLSX_LIMITS.bytes + 1) })
    expect(buf.byteLength).toBeLessThan(300 * 1024)
    const before = process.memoryUsage().rss
    expect(repackXlsx(buf)).toEqual({ ok: false, reason: 'too-large' })
    expect(process.memoryUsage().rss - before).toBeLessThan(XLSX_LIMITS.bytes / 2)
  })

  it('크기를 작다고 거짓으로 적은 항목은 다 풀지 않고 거절한다', async () => {
    const u8 = new Uint8Array(rawZip({ ...await partsOf(await sample()), 'xl/worksheets/sheet9.xml': new Uint8Array(XLSX_LIMITS.bytes) }))
    const entry = directoryEntries(u8).find((e) => e.name === 'xl/worksheets/sheet9.xml')!
    new DataView(u8.buffer).setUint32(entry.at + 24, 1000, true)
    const before = process.memoryUsage().rss
    expect(repackXlsx(u8.buffer)).toEqual({ ok: false, reason: 'broken' })
    expect(process.memoryUsage().rss - before).toBeLessThan(XLSX_LIMITS.bytes / 2)
  })

  it('항목이 너무 많으면 거절한다', async () => {
    const u8 = await sample()
    const end = Buffer.from(u8.buffer).lastIndexOf('PK\x05\x06', undefined, 'latin1')
    new DataView(u8.buffer).setUint16(end + 10, XLSX_LIMITS.parts + 1, true)
    expect(repackXlsx(u8.buffer)).toEqual({ ok: false, reason: 'too-large' })
    expect(console.warn).toHaveBeenCalledWith(expect.any(String), `항목 ${XLSX_LIMITS.parts + 1}개`)
  })

  it('엑셀이 아닌 ZIP 은 거절한다 — SheetJS 는 그 안의 다른 묶음을 또 풀려고 한다', async () => {
    const parts: Record<string, Uint8Array<ArrayBuffer>> = { ...await partsOf(await sample()), 'Index.zip': await sample() }
    delete parts['[Content_Types].xml']
    expect(repackXlsx(rawZip(parts))).toEqual({ ok: false, reason: 'broken' })
  })
})
