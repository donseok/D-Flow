// @vitest-environment jsdom
import { describe, it, expect } from 'vitest'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { ASSISTANT_AVATAR_SRC, RobotMascot } from '@/components/chat/RobotMascot'

describe('RobotMascot (AI 도우미 아바타)', () => {
  it('등록된 아바타 WebP 파일이 public/ 아래에 존재한다', () => {
    const abs = join(process.cwd(), 'public', ASSISTANT_AVATAR_SRC.replace(/^\/+/, ''))
    expect(existsSync(abs)).toBe(true)
  })

  it('기본 호출에서는 원형 아바타 img 와 alt 라벨을 렌더한다', () => {
    const html = renderToStaticMarkup(<RobotMascot className="h-5 w-5" label="AI 도우미" />)
    expect(html).toContain(`src="${ASSISTANT_AVATAR_SRC}"`)
    expect(html).toContain('alt="AI 도우미"')
    expect(html).toContain('rounded-full')
    expect(html).toContain('object-cover')
  })

  it('호출자가 rounded-* 클래스를 지정하면 rounded-full 을 중복 적용하지 않는다', () => {
    const html = renderToStaticMarkup(<RobotMascot className="h-full w-full rounded-none" label="AI 도우미" />)
    expect(html).toContain('rounded-none')
    expect(html).not.toContain('rounded-full')
  })
})
