// tests/skills 하네스의 OS 차이를 한곳에 모은다 — PATH 구분자는 POSIX 가 ':', Windows 가 ';' 다.
// (Git Bash 는 자식 프로세스에 넘어온 Windows 꼴 PATH 를 스스로 POSIX 꼴로 바꾼다 — 하네스는 Node 가 보는 꼴로만 조립한다.)
import { delimiter } from 'node:path'

/** dir 을 PATH 맨 앞에 둔 값 */
export const withPath = (dir: string, rest = process.env.PATH ?? '') => [dir, rest].join(delimiter)
export const onWindows = process.platform === 'win32'
