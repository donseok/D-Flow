// 실행기의 플랫폼 층 — OS 판정·셸 찾기·브라우저 명령. 순수 함수라 Windows 가 없는 PC 에서도 Windows 갈래를 본다.
import { expect, it } from 'vitest'
import { browserArgv, findShell, osName } from '../../kit/agent.mjs'

it('OS 판정', () => {
  expect(osName('win32', '10.0.26100', {})).toBe('windows')
  expect(osName('darwin', '24.0.0', {})).toBe('macos')
  expect(osName('linux', '5.15.0-microsoft-standard-WSL2', {})).toBe('wsl')
  expect(osName('linux', '6.8.0', { WSL_DISTRO_NAME: 'Ubuntu' })).toBe('wsl')
  expect(osName('linux', '6.8.0', {})).toBe('linux')
})

it('Windows 밖에서는 PATH 의 sh 를 쓴다', () => {
  expect(findShell('darwin', { shOnPath: true, gitExecPath: null, exists: () => false })).toEqual({ sh: 'sh', prepend: [] })
  expect(findShell('linux', { shOnPath: false, gitExecPath: null, exists: () => false })).toEqual({ sh: 'sh', prepend: [] })
})

it('Windows — PATH 에 sh 가 있으면 그것을 쓰고, 없으면 Git 루트를 찾아 올라간다', () => {
  const tree = new Set(['C:\\Program Files\\Git\\usr\\bin\\sh.exe'])
  const probe = { shOnPath: false, gitExecPath: 'C:/Program Files/Git/mingw64/libexec/git-core', exists: (p: string) => tree.has(p) }
  expect(findShell('win32', probe)).toEqual({ sh: 'C:\\Program Files\\Git\\usr\\bin\\sh.exe', prepend: ['C:\\Program Files\\Git\\usr\\bin'] })
  expect(findShell('win32', { ...probe, shOnPath: true })).toEqual({ sh: 'sh', prepend: [] })
})

it('Windows — ARM64·scoop 처럼 깊이가 다른 배치도 찾는다', () => {
  const tree = new Set(['C:\\Users\\홍 길동\\scoop\\apps\\git\\current\\usr\\bin\\sh.exe'])
  const probe = { shOnPath: false, gitExecPath: 'C:/Users/홍 길동/scoop/apps/git/current/clangarm64/libexec/git-core', exists: (p: string) => tree.has(p) }
  expect(findShell('win32', probe)).toEqual({
    sh: 'C:\\Users\\홍 길동\\scoop\\apps\\git\\current\\usr\\bin\\sh.exe', prepend: ['C:\\Users\\홍 길동\\scoop\\apps\\git\\current\\usr\\bin'],
  })
})

it('Windows — Git 의 curl 폴더도 앞에 둔다(Git Bash 와 같은 도구를 쓰게 — curl 은 usr\\bin 이 아니라 mingw64\\bin 에 있다)', () => {
  const git = 'C:\\Program Files\\Git'
  const tree = new Set([git + '\\usr\\bin\\sh.exe', git + '\\mingw64\\bin\\curl.exe'])
  const probe = { shOnPath: false, gitExecPath: 'C:/Program Files/Git/mingw64/libexec/git-core', exists: (p: string) => tree.has(p) }
  expect(findShell('win32', probe)?.prepend).toEqual([git + '\\mingw64\\bin', git + '\\usr\\bin'])
  const arm = 'C:\\Program Files\\Git'
  const armTree = new Set([arm + '\\usr\\bin\\sh.exe', arm + '\\clangarm64\\bin\\curl.exe'])
  expect(findShell('win32', { shOnPath: false, gitExecPath: 'C:/Program Files/Git/clangarm64/libexec/git-core', exists: (p: string) => armTree.has(p) })?.prepend)
    .toEqual([arm + '\\clangarm64\\bin', arm + '\\usr\\bin'])
})

it('Windows — Git 이 없거나 sh.exe 를 못 찾으면 null', () => {
  expect(findShell('win32', { shOnPath: false, gitExecPath: null, exists: () => false })).toBeNull()
  expect(findShell('win32', { shOnPath: false, gitExecPath: 'D:/x/libexec/git-core', exists: () => false })).toBeNull()
})

it('Windows — 엉뚱하게 먼 조상의 sh.exe 는 쓰지 않는다(다섯 단계까지만 올라간다)', () => {
  const tree = new Set(['D:\\usr\\bin\\sh.exe'])
  const probe = { shOnPath: false, gitExecPath: 'D:/a/b/c/d/e/f/libexec/git-core', exists: (p: string) => tree.has(p) }
  expect(findShell('win32', probe)).toBeNull()
})

it('브라우저 명령은 주소를 셸 해석 없이 인자 하나로 넘긴다', () => {
  const link = 'https://example.org/p/x/agents#dflow-pair=a.b.c'
  expect(browserArgv('darwin', link, false)).toEqual(['open', link])
  expect(browserArgv('win32', link, false)).toEqual(['rundll32', 'url.dll,FileProtocolHandler', link])
  expect(browserArgv('linux', link, true)).toEqual(['wslview', link])
  expect(browserArgv('linux', link, false)).toEqual(['xdg-open', link])
})
