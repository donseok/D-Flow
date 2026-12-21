import { readFile } from 'node:fs/promises'
import path from 'node:path'

/**
 * 에이전트 킷 내려받기 — 무인증·DB 없음. `connect.sh`(사용자 PC 의 한 줄 연결 명령이 받는다)가 이 주소에서 킷을 받는다.
 * 빌드 때 scripts/kit-pack.mjs 가 묶어 둔 정적 파일(`kit-dist/`, 위치는 DFLOW_KIT_DIST 로 바꿀 수 있다)을 그대로 준다.
 * 허용 이름은 아래 목록뿐 — 이름은 **허용 목록과의 문자열 일치**로만 고르고, 목록 밖 이름은 경로에 붙이지도 않는다(경로 이탈 차단).
 */
export const dynamic = 'force-dynamic'

const TYPES = new Map<string, string>([
  ['agent.mjs', 'text/javascript; charset=utf-8'],
  ['connect.sh', 'text/x-shellscript; charset=utf-8'],
  ['dflow-kit.tgz', 'application/gzip'],
  ['VERSION', 'text/plain; charset=utf-8'],
])

const NOT_FOUND = () => Response.json({ error: 'Not Found' }, { status: 404, headers: { 'Cache-Control': 'no-store' } })

export async function GET(_request: Request, context: { params: Promise<{ file: string }> }): Promise<Response> {
  const { file } = await context.params
  const type = TYPES.get(file)
  if (type === undefined) return NOT_FOUND()

  const dir = process.env.DFLOW_KIT_DIST ?? path.join(process.cwd(), 'kit-dist')
  try {
    const bytes = await readFile(path.join(dir, file))
    return new Response(new Uint8Array(bytes), {
      headers: { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
    })
  } catch (error) {
    if ((error as NodeJS.ErrnoException | null)?.code === 'ENOENT') {
      console.error(`[kit] ${file} 가 없다 — 킷 묶음 폴더: ${dir} (빌드의 scripts/kit-pack.mjs 가 만든다)`)
      return Response.json({ error: '이 서버에는 킷이 없습니다.', code: 'kit_unavailable' }, { status: 404, headers: { 'Cache-Control': 'no-store' } })
    }
    // 없음이 아닌 읽기 오류(권한·디렉터리·입출력)는 "없음" 으로 가리지 않는다
    console.error(`[kit] ${file} 읽기 실패 — 킷 묶음 폴더: ${dir}:`, error)
    return Response.json({ error: '킷 파일을 읽지 못했습니다.', code: 'kit_read_failed' }, { status: 500, headers: { 'Cache-Control': 'no-store' } })
  }
}
