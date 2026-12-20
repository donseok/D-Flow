import { describe, it, expect } from 'vitest'
import { withDownloadName } from '@/lib/domain/signedDownload'

describe('withDownloadName — 원본 이름을 한 번만 인코딩해 download= 로 붙인다', () => {
  const base = 'https://x.supabase.co/storage/v1/object/sign/b/k?token=abc'
  it('한글·공백·괄호 이름은 한 번만 인코딩되고 %25 가 없다', () => {
    const url = withDownloadName(base, '표준 용어(개정).pdf')
    expect(url).toBe(`${base}&download=${encodeURIComponent('표준 용어(개정).pdf')}`)
    expect(url).not.toContain('%25')
    expect(decodeURIComponent(new URL(url).searchParams.get('download') ?? '')).toBe('표준 용어(개정).pdf')
  })
  it('쿼리가 없으면 ? 로 잇는다', () => {
    expect(withDownloadName('https://s/a', 'a.pdf')).toBe('https://s/a?download=a.pdf')
  })
  it('이름이 비거나 null 이면 빈 download= (이름 없는 attachment)', () => {
    expect(withDownloadName(base, '')).toBe(`${base}&download=`)
    expect(withDownloadName(base, null)).toBe(`${base}&download=`)
  })
  it('&·#·% 가 든 이름도 쿼리를 깨지 않는다', () => {
    const url = withDownloadName(base, 'a&b #3 100%.txt')
    expect(new URL(url).searchParams.get('download')).toBe('a&b #3 100%.txt')
  })
})
