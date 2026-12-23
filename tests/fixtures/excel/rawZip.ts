// 도구마다 다른 ZIP 적는 법을 흉내 낸 묶음 — 시험이 그 꼴의 파일을 직접 만든다(ExcelJS·JSZip 은 한 가지 꼴로만 쓴다).
import { crc32, deflateRawSync } from 'node:zlib'

export interface RawZipOptions {
  /** 크기 칸을 0xFFFFFFFF 로 두고 진짜 크기를 덧붙임 칸에 적는다 — 자바의 POI 가 스트리밍으로 저장할 때의 꼴 */
  zip64?: boolean
  /** 로컬 머리에는 크기를 비우고 내용 뒤에 적는다 — 스트리밍으로 쓰는 도구의 꼴 */
  descriptor?: boolean
}

export function rawZip(files: Record<string, Uint8Array>, { zip64 = false, descriptor = false }: RawZipOptions = {}): ArrayBuffer {
  const body: Buffer[] = []
  const directory: Buffer[] = []
  let at = 0
  const push = (...chunks: Buffer[]) => { for (const c of chunks) { body.push(c); at += c.length } }
  for (const [name, data] of Object.entries(files)) {
    const packed = deflateRawSync(data)
    const nameBytes = Buffer.from(name)
    const crc = crc32(data)
    const extra = Buffer.alloc(zip64 ? 20 : 0)
    if (zip64) {
      extra.writeUInt16LE(1, 0)
      extra.writeUInt16LE(16, 2)
      extra.writeBigUInt64LE(BigInt(data.length), 4)
      extra.writeBigUInt64LE(BigInt(packed.length), 12)
    }
    const sizes = zip64 ? [0xffffffff, 0xffffffff] : [packed.length, data.length]
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(zip64 ? 45 : 20, 4)
    local.writeUInt16LE(descriptor ? 8 : 0, 6)
    local.writeUInt16LE(8, 8)
    if (!descriptor) {
      local.writeUInt32LE(crc, 14)
      local.writeUInt32LE(sizes[0], 18)
      local.writeUInt32LE(sizes[1], 22)
    }
    local.writeUInt16LE(nameBytes.length, 26)
    local.writeUInt16LE(extra.length, 28)
    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(0x02014b50, 0)
    entry.writeUInt16LE(zip64 ? 45 : 20, 6)
    entry.writeUInt16LE(descriptor ? 8 : 0, 8)
    entry.writeUInt16LE(8, 10)
    entry.writeUInt32LE(crc, 16)
    entry.writeUInt32LE(sizes[0], 20)
    entry.writeUInt32LE(sizes[1], 24)
    entry.writeUInt16LE(nameBytes.length, 28)
    entry.writeUInt16LE(extra.length, 30)
    entry.writeUInt32LE(at, 42)
    directory.push(entry, nameBytes, extra)
    push(local, nameBytes, extra, packed)
    if (descriptor) {
      const tail = Buffer.alloc(16)
      tail.writeUInt32LE(0x08074b50, 0)
      tail.writeUInt32LE(crc, 4)
      tail.writeUInt32LE(packed.length, 8)
      tail.writeUInt32LE(data.length, 12)
      push(tail)
    }
  }
  const start = at
  push(...directory)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(Object.keys(files).length, 8)
  end.writeUInt16LE(Object.keys(files).length, 10)
  end.writeUInt32LE(at - start, 12)
  end.writeUInt32LE(start, 16)
  push(end)
  return new Uint8Array(Buffer.concat(body)).buffer
}
