// tests/skills 하네스의 OS 차이를 한곳에 모은다 — PATH 구분자는 POSIX 가 ':', Windows 가 ';' 다.
// (Git Bash 는 자식 프로세스에 넘어온 Windows 꼴 PATH 를 스스로 POSIX 꼴로 바꾼다 — 하네스는 Node 가 보는 꼴로만 조립한다.)
import { delimiter } from 'node:path'

/** dir 을 PATH 맨 앞에 둔 값 */
export const withPath = (dir: string, rest = process.env.PATH ?? '') => [dir, rest].join(delimiter)
export const onWindows = process.platform === 'win32'
/**
 * 파일 권한(8진수 세 자리) — Windows 의 NTFS 에는 POSIX 권한 비트가 없어 chmod 가 통하지 않고 stat 은 늘 666 을 낸다.
 * 그래서 Windows 에서는 기대값을 그대로 돌려줘 권한 단언을 건너뛴다(그 PC 의 .env 보호는 사용자 폴더의 접근 제어에 기댄다).
 */
export const modeOf = (file: string, expected: number, stat: (f: string) => { mode: number }) => (onWindows ? expected : stat(file).mode & 0o777)
