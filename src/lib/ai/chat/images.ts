/**
 * 채팅에 첨부된 이미지(data URL)의 형식·크기·base64 정규성·매직 바이트를 검증한다.
 * 서버와 클라이언트 계약(최대 3장, 1장당 디코드 1MB, PNG/JPEG/WEBP)을 한곳에 둔다.
 */

export type ChatImageMediaType = 'image/png' | 'image/jpeg' | 'image/webp'

export interface ChatImage {
  mediaType: ChatImageMediaType
  data: string
}

export const CHAT_IMAGES_MAX = 3
export const CHAT_IMAGE_MAX_BYTES = 1024 * 1024
const BASE64_MAX_CHARS = Math.ceil(CHAT_IMAGE_MAX_BYTES / 3) * 4

const IMAGE_HEADS: Readonly<Record<string, ChatImageMediaType>> = {
  'data:image/png;base64': 'image/png',
  'data:image/jpeg;base64': 'image/jpeg',
  'data:image/webp;base64': 'image/webp',
}

export type ImageValidationCode = 'too_many' | 'too_large' | 'invalid'

export class ChatImageValidationError extends Error {
  readonly code: ImageValidationCode
  constructor(code: ImageValidationCode) {
    super(code)
    this.code = code
  }
}

function matches(bytes: Uint8Array, offset: number, expected: readonly number[]): boolean {
  if (bytes.length < offset + expected.length) return false
  for (let i = 0; i < expected.length; i += 1) {
    if (bytes[offset + i] !== expected[i]) return false
  }
  return true
}

function startsAs(mediaType: ChatImageMediaType, bytes: Uint8Array): boolean {
  switch (mediaType) {
    case 'image/png':
      return matches(bytes, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    case 'image/jpeg':
      return matches(bytes, 0, [0xff, 0xd8, 0xff])
    case 'image/webp':
      return matches(bytes, 0, [0x52, 0x49, 0x46, 0x46]) && matches(bytes, 8, [0x57, 0x45, 0x42, 0x50])
  }
}

const STRICT_BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/

/** 단일 data URL 검증: 헤더·엄격한 base64·디코드 1MB 이하·첫 바이트(매직 넘버) 일치. */
export function parseDataUrlImage(raw: unknown): ChatImage {
  if (typeof raw !== 'string') throw new ChatImageValidationError('invalid')
  const comma = raw.indexOf(',')
  if (comma < 0) throw new ChatImageValidationError('invalid')
  const mediaType = IMAGE_HEADS[raw.slice(0, comma)]
  if (!mediaType) throw new ChatImageValidationError('invalid')
  const base64 = raw.slice(comma + 1)
  if (!base64 || base64.length % 4 !== 0 || !STRICT_BASE64_RE.test(base64)) {
    throw new ChatImageValidationError('invalid')
  }
  if (base64.length > BASE64_MAX_CHARS) throw new ChatImageValidationError('too_large')
  const buf = Buffer.from(base64, 'base64')
  if (buf.length === 0) throw new ChatImageValidationError('invalid')
  if (buf.length > CHAT_IMAGE_MAX_BYTES) throw new ChatImageValidationError('too_large')
  if (buf.toString('base64') !== base64) throw new ChatImageValidationError('invalid')
  if (!startsAs(mediaType, buf)) throw new ChatImageValidationError('invalid')
  return { mediaType, data: base64 }
}

/** data URL 배열 검증(undefined/null/[] 은 빈 배열 반환). */
export function parseDataUrlImages(raw: unknown): ChatImage[] {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw)) throw new ChatImageValidationError('invalid')
  if (raw.length > CHAT_IMAGES_MAX) throw new ChatImageValidationError('too_many')
  return raw.map(parseDataUrlImage)
}
