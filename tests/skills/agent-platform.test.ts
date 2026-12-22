// 실행기의 플랫폼 층 — OS 판정·셸 찾기·브라우저 명령. 순수 함수라 Windows 가 없는 PC 에서도 Windows 갈래를 본다.
import { expect, it } from 'vitest'
import { browserArgv, findShell, osName, windowsHome, winQuote } from '../../kit/agent.mjs'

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

// Windows 러너(2026-12-22): 통과 명령의 인자 it's 가 its 로 도착했다. Git 의 sh(MSYS)는 Windows 프로세스가 넘긴 명령줄을 스스로 다시 나누는데,
// 따옴표로 감싸지 않은 인자의 작은따옴표를 인용 부호로 읽고(뒤 인자까지 삼킨다) * ? [ 는 파일 이름으로 펼치고 @이름 은 파일 내용으로 바꾼다.
// Node 는 공백·큰따옴표가 없는 인자를 감싸지 않으므로, 실행기가 모든 인자를 큰따옴표로 감싸 넘긴다.
it('Windows — sh 에 넘기는 인자는 빠짐없이 큰따옴표로 감싼다', () => {
  expect(winQuote("it's")).toBe(`"it's"`)
  expect(winQuote('*')).toBe('"*"')
  expect(winQuote('@note')).toBe('"@note"')
  expect(winQuote('list')).toBe('"list"')
  expect(winQuote('a b')).toBe('"a b"')
  expect(winQuote('')).toBe('""')
})

it('Windows — 큰따옴표와 그 앞의 역슬래시, 끝의 역슬래시는 Windows 명령줄 규칙대로 적는다', () => {
  expect(winQuote('exec "$@"')).toBe('"exec \\"$@\\""')
  expect(winQuote('C:\\Users\\홍 길동\\x.sh')).toBe('"C:\\Users\\홍 길동\\x.sh"')
  expect(winQuote('C:\\dir\\')).toBe('"C:\\dir\\\\"')
  expect(winQuote('a\\"b')).toBe('"a\\\\\\"b"')
})

// Windows 러너(2026-12-22): Git for Windows 2.56 은 도구를 mingw64 가 아니라 ucrt64 에 둔다 — 이름 목록에 없어 Git 의 curl·git 이 PATH 에 빠졌다.
// 폴더 이름을 미리 아는 대신 git --exec-path 가 알려 준 자리(<루트>\\<환경>\\libexec\\git-core)에서 <환경>\\bin 을 쓴다.
it('Windows — Git 의 도구 폴더는 exec-path 에서 읽는다(ucrt64 처럼 새 이름이어도)', () => {
  const git = 'C:\\Program Files\\Git'
  const tree = new Set([git + '\\usr\\bin\\sh.exe', git + '\\ucrt64\\bin\\curl.exe', git + '\\mingw64\\bin\\curl.exe'])
  const probe = { shOnPath: false, gitExecPath: 'C:/Program Files/Git/ucrt64/libexec/git-core', exists: (p: string) => tree.has(p) }
  expect(findShell('win32', probe)?.prepend).toEqual([git + '\\ucrt64\\bin', git + '\\usr\\bin'])
  const future = new Set([git + '\\usr\\bin\\sh.exe', git + '\\newenv\\bin\\curl.exe'])
  expect(findShell('win32', { shOnPath: false, gitExecPath: 'C:/Program Files/Git/newenv/libexec/git-core', exists: (p: string) => future.has(p) })?.prepend)
    .toEqual([git + '\\newenv\\bin', git + '\\usr\\bin'])
})

// Windows 러너(2026-12-22): PowerShell 에서 띄운 Git 의 sh 는 HOME 이 없으면 HOMEPATH 를 그 PC 의 코드 페이지로 읽어 한글 홈이 "? ??" 가 됐고,
// git 이 그 홈의 설정 파일을 열지 못해 저장소 판정부터 실패했다. 실행기가 Git Bash 와 같은 규칙으로 홈을 정해 넘긴다.
it('Windows — sh 에 넘길 홈은 Git Bash 와 같은 규칙으로 정한다(HOME → HOMEDRIVE+HOMEPATH 폴더 → USERPROFILE)', () => {
  const dirs = new Set(['H:\\홍 길동'])
  const isDir = (p: string) => dirs.has(p)
  expect(windowsHome({ HOME: 'D:\\home', HOMEDRIVE: 'H:', HOMEPATH: '\\홍 길동', USERPROFILE: 'C:\\Users\\홍 길동' }, isDir)).toBe('D:\\home')
  expect(windowsHome({ HOMEDRIVE: 'H:', HOMEPATH: '\\홍 길동', USERPROFILE: 'C:\\Users\\홍 길동' }, isDir)).toBe('H:\\홍 길동')
  expect(windowsHome({ HOMEDRIVE: 'Z:', HOMEPATH: '\\없는 폴더', USERPROFILE: 'C:\\Users\\홍 길동' }, isDir)).toBe('C:\\Users\\홍 길동')
  expect(windowsHome({ USERPROFILE: 'C:\\Users\\홍 길동' }, isDir)).toBe('C:\\Users\\홍 길동')
  expect(windowsHome({}, isDir)).toBeNull()
})
