// 올린 엑셀(.xlsx 는 ZIP 묶음이다)을 SheetJS 에 넘기기 전에 여기서 푼다. SheetJS 의 풀개는 받은 파일을 그대로 믿는다 — 몇 바이트만 깨져도
// 끝없이 돌고, 파일이 적은 크기만큼 메모리를 먼저 잡고(자바 도구가 저장한 7KB 파일에 4GB), 풀리는 크기에 한도가 없다(300KB 가 300MB 로).
// 서버가 멈추면 같은 인스턴스를 쓰는 다른 사람의 요청도 같이 멈춘다. 그래서 크기를 재며 다 풀어 확인한 뒤, 그 내용만 압축하지 않은 묶음으로
// 다시 싸서 준다 — SheetJS 는 우리가 싼 묶음을 읽으므로 풀 것도, 믿을 것도 없다.
import { crc32, inflateRawSync } from 'node:zlib'

/** 풀린 크기의 합과 항목 수의 한도. 숫자가 빽빽한 60MB 시트를 읽는 데 메모리가 1.6GB 든다 — 2GB 인 서버 함수가 버티는 끝이다 */
export const XLSX_LIMITS = { bytes: 60 * 1024 * 1024, parts: 5000 } as const

/** SheetJS 에 넘길 항목. 가져오기가 쓰지 않는 것 — 그림, 피벗 집계·외부 통합 문서의 자료 사본, 메모(시트의 딸림 목록으로만 찾아간다) — 은 풀지도
 *  않고 크기에도 넣지 않는다. 그런 것이 많을 뿐인 파일을 크다고 막지 않고, 한 칸에 메모가 10만 개 달린 파일에 멈추지도 않는다 */
const READABLE = /^(?!.*(?:pivotCache|externalLinks|worksheets\/_rels)\/).*\.(?:xml|rels|bin)$/i

const LOCAL = 0x04034b50
const CENTRAL = 0x02014b50
const END = 0x06054b50
const END64 = 0x06064b50
const END64_LOCATOR = 0x07064b50
/** 칸이 모두 1 이면 "진짜 값은 64비트 칸에 있다"는 표시다(ZIP64). 작은 파일에도 이렇게 적는 도구가 있다 */
const SEE_64 = 0xffffffff

/** 링크 태그. SheetJS 는 링크가 걸린 범위의 칸을 모두 만든다 — 열을 통째로 골라 링크를 걸면 104만 칸, 시트를 통째로 고르면 171억 칸이라 멈춘다 */
const LINK_TAG = /(<(?:\w+:)?)hyperlink /g

class TooLarge extends Error {}
interface Part { name: Buffer; data: Buffer; crc: number }

export function repackXlsx(buf: ArrayBuffer): { ok: true; buf: ArrayBuffer } | { ok: false; reason: 'broken' | 'too-large' } {
  try {
    return { ok: true, buf: pack(unpack(Buffer.from(buf))) }
  } catch (e) {
    // 목차가 파일 밖을 가리키는 것(Buffer 의 RangeError)과 압축이 풀리지 않는 것(zlib 오류)도 깨진 파일이다
    console.warn('[excel] 올린 파일을 열지 못했습니다:', e instanceof Error ? e.message : e)
    return { ok: false, reason: e instanceof TooLarge ? 'too-large' : 'broken' }
  }
}

function unpack(file: Buffer): Part[] {
  const directory = readDirectory(file).filter((e) => READABLE.test(e.name.toString('latin1')))
  // 풀기 전에 목차에 적힌 크기로 먼저 거른다. 목차가 거짓이면 아래에서 그 항목을 풀다가 멈춘다
  const bytes = directory.reduce((sum, e) => sum + e.size, 0)
  if (bytes > XLSX_LIMITS.bytes) throw new TooLarge(`풀린 크기 ${bytes}바이트`)
  if (directory.reduce((sum, e) => sum + e.packed, 0) > file.length) throw new Error('한 조각을 여러 항목이 나눠 쓴다')

  const parts = directory.map(({ name, method, encrypted, crc, packed, size, at }): Part => {
    if (encrypted || file.readUInt32LE(at) !== LOCAL) throw new Error('항목 머리')
    const start = at + 30 + file.readUInt16LE(at + 26) + file.readUInt16LE(at + 28)
    const raw = file.subarray(start, start + packed)
    if (raw.length !== packed || (method !== 0 && method !== 8)) throw new Error('항목 내용')
    const data = method === 0 ? raw : inflateRawSync(raw, { maxOutputLength: Math.max(size, 1) })
    // 확인값까지 맞춰 본다 — 몇 바이트만 바뀐 파일은 풀리기는 해도 숫자나 글자가 달라져 있을 수 있다
    if (data.length !== size || crc32(data) !== crc) throw new Error('목차와 다르다')
    const plain = withoutLinks(data)
    return { name, data: plain, crc: plain === data ? crc : crc32(plain) }
  })
  // 엑셀 묶음에는 반드시 있다. 없으면 SheetJS 가 다른 형식(ODS·Numbers)으로 보고 안에 든 묶음을 또 푼다
  if (!parts.some((p) => p.name.toString('latin1').toLowerCase() === '[content_types].xml')) throw new Error('엑셀 묶음이 아니다')
  return parts
}

/** 링크는 쓰지 않는다 — 태그의 이름을 바꿔 SheetJS 가 지나치게 한다. 글자로 적힌 '<' 는 XML 에서 &lt; 라 여기에 걸리지 않는다 */
function withoutLinks(data: Buffer): Buffer {
  return data.includes('hyperlink ') ? Buffer.from(data.toString('latin1').replace(LINK_TAG, '$1_ '), 'latin1') : data
}

function readDirectory(file: Buffer) {
  let end = file.length - 22
  while (file.readUInt32LE(end) !== END) end--   // 끝까지 없으면 자리가 음수가 되어 RangeError 다
  let count = file.readUInt16LE(end + 10)
  let at = file.readUInt32LE(end + 16)
  if (count === 0xffff || at === SEE_64) {
    if (file.readUInt32LE(end - 20) !== END64_LOCATOR) throw new Error('ZIP64 목차 자리')
    const end64 = Number(file.readBigUInt64LE(end - 12))
    if (file.readUInt32LE(end64) !== END64) throw new Error('ZIP64 목차 끝')
    count = Number(file.readBigUInt64LE(end64 + 32))
    at = Number(file.readBigUInt64LE(end64 + 48))
  }
  if (count > XLSX_LIMITS.parts) throw new TooLarge(`항목 ${count}개`)

  return Array.from({ length: count }, () => {
    if (file.readUInt32LE(at) !== CENTRAL) throw new Error('목차 항목')
    const nameEnd = at + 46 + file.readUInt16LE(at + 28)
    const extraEnd = nameEnd + file.readUInt16LE(at + 30)
    const entry = {
      name: file.subarray(at + 46, nameEnd),
      encrypted: (file.readUInt16LE(at + 8) & 1) === 1,
      method: file.readUInt16LE(at + 10),
      crc: file.readUInt32LE(at + 16),
      size: file.readUInt32LE(at + 24),
      packed: file.readUInt32LE(at + 20),
      at: file.readUInt32LE(at + 42),
    }
    for (let x = nameEnd; x + 4 <= extraEnd; x += 4 + file.readUInt16LE(x + 2)) {
      if (file.readUInt16LE(x) !== 1) continue
      // 64비트 칸은 표시가 있는 것만 이 차례로 이어진다
      let v = x + 4
      for (const key of ['size', 'packed', 'at'] as const) {
        if (entry[key] !== SEE_64) continue
        entry[key] = Number(file.readBigUInt64LE(v))
        v += 8
      }
    }
    at = extraEnd + file.readUInt16LE(at + 32)
    return entry
  })
}

/** 압축하지 않은 ZIP 으로 싼다 */
function pack(parts: Part[]): ArrayBuffer {
  const bodySize = parts.reduce((sum, p) => sum + 30 + p.name.length + p.data.length, 0)
  const out = Buffer.from(new ArrayBuffer(parts.reduce((sum, p) => sum + 46 + p.name.length, bodySize) + 22))
  let at = 0
  let dir = bodySize
  for (const { name, data, crc } of parts) {
    // 로컬 머리의 4~30바이트와 목차 항목의 6~32바이트는 같은 꼴이다(판·방식·확인값·크기·이름 길이)
    const common = Buffer.alloc(26)
    common.writeUInt16LE(20, 0)
    common.writeUInt32LE(crc, 10)
    common.writeUInt32LE(data.length, 14)
    common.writeUInt32LE(data.length, 18)
    common.writeUInt16LE(name.length, 22)
    out.writeUInt32LE(CENTRAL, dir)
    common.copy(out, dir + 6)
    out.writeUInt32LE(at, dir + 42)
    dir += 46 + name.copy(out, dir + 46)
    out.writeUInt32LE(LOCAL, at)
    common.copy(out, at + 4)
    at += 30 + name.copy(out, at + 30)
    at += data.copy(out, at)
  }
  out.writeUInt32LE(END, dir)
  out.writeUInt16LE(parts.length, dir + 8)
  out.writeUInt16LE(parts.length, dir + 10)
  out.writeUInt32LE(dir - bodySize, dir + 12)
  out.writeUInt32LE(bodySize, dir + 16)
  return out.buffer
}
