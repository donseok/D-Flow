// jq 가 없는 PC — 실행기가 OS 의 패키지 관리자로 설치하고, 못 하면 반쪽 연결로 넘어가지 않고 멈춘다.
import { expect, it } from 'vitest'
import { ensureJq } from '../../kit/agent.mjs'

const LOCAL = 'C:\\Users\\홍 길동\\AppData\\Local'
const LINKS = LOCAL + '\\Microsoft\\WinGet\\Links'
const PACKAGE = LOCAL + '\\Microsoft\\WinGet\\Packages\\jqlang.jq_Microsoft.Winget.Source_8wekyb3d8bbwe'
const WINGET = ['winget', 'install', '--id', 'jqlang.jq', '-e', '--accept-source-agreements', '--accept-package-agreements', '--disable-interactivity']

type Over = { platform?: string; guided?: boolean; tools?: string[]; code?: number; answer?: string; files?: string[]; afterInstall?: string[]; env?: Record<string, string> }
function deps(over: Over = {}) {
  const calls: string[][] = [], asked: string[] = [], lines: string[] = []
  const tools = new Set(over.tools ?? [])
  const files = new Set(over.files ?? [])
  return {
    calls, asked, lines,
    platform: over.platform ?? 'win32', guided: over.guided ?? true,
    has: (cmd: string) => tools.has(cmd),
    exec: (argv: string[]) => {
      calls.push(argv)
      // 설치가 성공하면 그때 생기는 것(파일·PATH 의 도구)을 흉내 낸다
      if ((over.code ?? 0) === 0) for (const made of over.afterInstall ?? []) (made.includes('\\') ? files : tools).add(made)
      return over.code ?? 0
    },
    ask: async (q: string) => { asked.push(q); return over.answer ?? '' },
    env: over.env ?? { LOCALAPPDATA: LOCAL }, exists: (p: string) => files.has(p), log: (line: string) => { lines.push(line) },
  }
}

it('jq 가 있으면 아무것도 하지 않는다', async () => {
  const d = deps({ tools: ['jq', 'winget'] })
  expect(await ensureJq(d)).toEqual({ installed: false, dir: null })
  expect(d.calls).toHaveLength(0)
  expect(d.asked).toHaveLength(0)
})

it('Windows · guided — 묻지 않고 알린 뒤 winget 으로 설치하고 Links 폴더를 돌려준다', async () => {
  const d = deps({ tools: ['winget'], afterInstall: [LINKS + '\\jq.exe'] })
  expect(await ensureJq(d)).toEqual({ installed: true, dir: LINKS })
  expect(d.calls).toEqual([WINGET])
  expect(d.asked).toHaveLength(0)
  expect(d.lines.join('\n')).toContain('jq')
  expect(d.lines.join('\n')).toContain('winget')
})

it('Windows — 링크를 만들 수 없는 PC 는 패키지 폴더의 jq.exe 를 쓴다', async () => {
  const d = deps({ tools: ['winget'], afterInstall: [PACKAGE + '\\jq.exe'] })
  expect(await ensureJq(d)).toEqual({ installed: true, dir: PACKAGE })
})

it('Windows — 이미 깔렸는데 이 터미널의 PATH 에만 없으면 다시 설치하지 않고 그 위치를 쓴다', async () => {
  const d = deps({ tools: ['winget'], files: [LINKS + '\\jq.exe'] })
  expect(await ensureJq(d)).toEqual({ installed: false, dir: LINKS })
  expect(d.calls).toHaveLength(0)
})

// Windows 러너(2026-12-22): winget 은 "Successfully installed" 였는데 실행기가 위치를 찾지 못했다 — winget 은 LOCALAPPDATA 환경변수가 아니라
// 사용자 프로필에서 설치 폴더를 정한다. 두 값이 어긋난 PC(프로필을 옮긴 PC 등)에서도 찾게 프로필 쪽도 본다.
it('Windows — LOCALAPPDATA 가 다른 곳을 가리켜도 사용자 프로필 아래의 winget 폴더를 찾는다', async () => {
  const profile = 'D:\\Profiles\\홍 길동'
  const links = profile + '\\AppData\\Local\\Microsoft\\WinGet\\Links'
  const d = deps({ tools: ['winget'], afterInstall: [links + '\\jq.exe'], env: { LOCALAPPDATA: LOCAL, USERPROFILE: profile } })
  expect(await ensureJq(d)).toEqual({ installed: true, dir: links })
})

it('Windows — 기기 전체에 설치된 jq(Program Files\\WinGet)도 찾는다', async () => {
  const links = 'C:\\Program Files\\WinGet\\Links'
  const d = deps({ tools: ['winget'], files: [links + '\\jq.exe'], env: { LOCALAPPDATA: LOCAL, ProgramFiles: 'C:\\Program Files' } })
  expect(await ensureJq(d)).toEqual({ installed: false, dir: links })
  expect(d.calls).toHaveLength(0)
})

it('Windows · 직접 실행 — y 가 아니면 설치하지 않고 멈춘다', async () => {
  const d = deps({ guided: false, tools: ['winget'], answer: 'n' })
  await expect(ensureJq(d)).rejects.toThrow('jq')
  expect(d.asked).toHaveLength(1)
  expect(d.calls).toHaveLength(0)
})

it('Windows · 직접 실행 — y 면 설치한다', async () => {
  const d = deps({ guided: false, tools: ['winget'], answer: 'y', afterInstall: [LINKS + '\\jq.exe'] })
  expect(await ensureJq(d)).toEqual({ installed: true, dir: LINKS })
})

it('macOS — brew 가 있으면 brew install jq', async () => {
  const d = deps({ platform: 'darwin', tools: ['brew'], afterInstall: ['jq'] })
  expect(await ensureJq(d)).toEqual({ installed: true, dir: null })
  expect(d.calls).toEqual([['brew', 'install', 'jq']])
})

it('macOS — brew 가 끝났는데도 jq 가 안 잡히면 멈춘다', async () => {
  await expect(ensureJq(deps({ platform: 'darwin', tools: ['brew'] }))).rejects.toThrow('jq')
})

it('설치 수단이 없으면 OS 별 방법을 안내하고 멈춘다', async () => {
  const again = 'IDE 를 다시 열고 요청을 새로 복사'
  await expect(ensureJq(deps({ platform: 'win32' }))).rejects.toThrow('winget install jqlang.jq')
  await expect(ensureJq(deps({ platform: 'win32' }))).rejects.toThrow(again)
  await expect(ensureJq(deps({ platform: 'darwin' }))).rejects.toThrow('brew install jq')
  await expect(ensureJq(deps({ platform: 'darwin' }))).rejects.toThrow(again)
  await expect(ensureJq(deps({ platform: 'linux' }))).rejects.toThrow('sudo apt install jq')
})

it('winget 이 실패(종료 코드 ≠ 0)하면 멈춘다', async () => {
  const d = deps({ tools: ['winget'], code: 1 })
  await expect(ensureJq(d)).rejects.toThrow('jq')
  expect(d.calls).toEqual([WINGET])
})

it('설치는 끝났는데 jq.exe 위치를 못 찾으면 멈춘다 — 반쪽 연결로 넘어가지 않는다', async () => {
  await expect(ensureJq(deps({ tools: ['winget'] }))).rejects.toThrow('IDE 를 다시 열고')
})
