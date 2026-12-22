// tests/skills/dflow-doctor.test.ts
// dflow.sh doctor 가 원인을 말하는지 검증한다(스펙 §6.3, P8·P11). 가짜 curl·격리 HOME 으로 실제 스크립트를 돌린다.
// 기본 상태: .env 세 키, 저장소 최상위, 스킬 폴더·훅·settings.json 모두 있음 → 「연결 준비 완료」.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { onWindows, withPath } from './_platform'

const ROOT = process.cwd()
const DFLOW = join(ROOT, '.claude/skills/dflow-work/scripts/dflow.sh')
// 가짜 토큰. 형식만 서버 PAT_RE 를 따른다. 실제 키가 아니다.
const SECRET = 'x'.repeat(24)
const TOKEN = `dflow_pat_AAAAAAAAAAAA_${SECRET}`
const TOKEN_C = `dflow_pat_CCCCCCCCCCCC_${SECRET}`
const P = '11111111-1111-4111-8111-111111111111'
const Q = '22222222-2222-4222-8222-222222222222'

// 오늘부터 days 일 뒤의 ISO-8601 시각(서버가 내는 꼴 그대로 소수 초가 붙는다).
const iso = (days: number) => new Date(Date.now() + days * 864e5).toISOString()
const ME = (over: Record<string, unknown> = {}) => JSON.stringify({ ok: true, contract_version: '2.5', user_email: 'me@x.test', token_name: '맥북',
  scopes: ['work:read', 'work:claim'], token_expires_at: iso(+60), projects: [{ id: P, name: 'MES 재구축', role: 'member' }], ...over })

let tmp: string, repo: string, bin: string, home: string, curlLog: string

const writeEnv = (body: string) => writeFileSync(join(repo, '.env'), body)
const last = (r: { stdout: string }) => r.stdout.trim().split('\n').at(-1)

function run(args: string[], env: Record<string, string> = {}) {
  return spawnSync('sh', [DFLOW, ...args], {
    encoding: 'utf8',
    cwd: repo,
    env: {
      NODE_ENV: process.env.NODE_ENV,
      PATH: withPath(bin),
      HOME: home,
      XDG_CACHE_HOME: join(tmp, 'cache'),
      ...env,
    },
  })
}

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'dflow-doc-'))
  repo = join(tmp, 'repo'); bin = join(tmp, 'bin'); home = join(tmp, 'home'); curlLog = join(tmp, 'curl.log')
  for (const d of [repo, bin, home, join(tmp, 'cache'), join(repo, '.claude/skills/dflow-work'), join(home, '.dflow/hooks'), join(home, '.claude')])
    mkdirSync(d, { recursive: true })
  expect(spawnSync('git', ['init', '-q', repo], { env: { ...process.env, HOME: home } }).status).toBe(0)
  writeFileSync(join(home, '.dflow/hooks/heartbeat.sh'), '#!/bin/sh\nexit 0\n')
  chmodSync(join(home, '.dflow/hooks/heartbeat.sh'), 0o755)
  writeFileSync(join(home, '.claude/settings.json'),
    JSON.stringify({ hooks: { PostToolUse: [{ hooks: [{ type: 'command', command: '~/.dflow/hooks/heartbeat.sh' }] }] } }))
  // 가짜 curl — FAKE_CURL_EXIT 면 그 코드로 죽고(네트워크 실패), 아니면 FAKE_CODE(기본 200)·FAKE_BODY 로 답한다.
  // FAKE_FAIL_PREFIX 와 prefix 가 같은 키는 401 을, FAKE_ALT_PREFIX 와 같은 키는 FAKE_ALT_BODY 를 받는다(여러 키).
  writeFileSync(join(bin, 'curl'), `#!/bin/sh
printf '%s\\n' "$*" >> "${curlLog}"
[ -z "\${FAKE_CURL_EXIT:-}" ] || exit "$FAKE_CURL_EXIT"
out=''; auth=''
while [ $# -gt 0 ]; do
  case "$1" in
    -o) out="$2"; shift 2 ;;
    -H) case "$2" in Authorization:*) auth="$2" ;; esac; shift 2 ;;
    -X|-w|--data) shift 2 ;;
    *) shift ;;
  esac
done
if [ -n "\${FAKE_FAIL_PREFIX:-}" ] && [ "$(printf '%s' "$auth" | cut -d_ -f3)" = "$FAKE_FAIL_PREFIX" ]; then
  printf '%s' '{"ok":false,"code":"unauthorized"}' > "$out"; printf '401'; exit 0
fi
body=\${FAKE_BODY:-}
if [ -n "\${FAKE_ALT_PREFIX:-}" ] && [ "$(printf '%s' "$auth" | cut -d_ -f3)" = "$FAKE_ALT_PREFIX" ]; then body=\${FAKE_ALT_BODY:-}; fi
[ -n "$body" ] || body='{}'
printf '%s' "$body" > "$out"; printf '%s' "\${FAKE_CODE:-200}"
`)
  chmodSync(join(bin, 'curl'), 0o755)
  writeEnv(`DFLOW_API_BASE=https://x.test\nDFLOW_PATS=${TOKEN}\nDFLOW_PROJECT_ID=${P}\n`)
})
afterEach(() => rmSync(tmp, { recursive: true, force: true }))

describe('dflow.sh doctor — 원인을 말한다', () => {
  it('다 맞으면 기존 줄을 유지하고 「연결 준비 완료」로 끝난다', () => {
    const r = run(['doctor', '--strict'], { FAKE_BODY: ME() })
    expect(r.status).toBe(0)
    expect(r.stdout).toContain('base: https://x.test')
    expect(r.stdout).toMatch(/^프로필 1: AAAAAAAAAAAA 맥북 me@x\.test \(계약 2\.5, 프로젝트 1\) \[선택됨\]$/m)
    expect(r.stdout).not.toMatch(/^ {2}[✗⚠]/m)
    expect(last(r)).toBe('연결 준비 완료')
    expect(r.stderr).toBe('')
  })

  it.each([
    ['착수 권한이 없는 키', { scopes: ['work:read'] }, [/착수/, /내 PC 연결/]],
    ['조회 권한이 없는 키', { scopes: ['work:claim'] }, [/조회/, /내 PC 연결/]],
    ['프로젝트에 접근할 수 없음', { projects: [{ id: Q, name: '다른 프로젝트', role: 'member' }] },
      [/멤버 권한/, /에이전트 기능/, /허용 프로젝트/, /다른 프로젝트/, /11111111/]],
  ])('%s → 문제로 세고 --strict 는 1', (_n, over, hints) => {
    const strict = run(['doctor', '--strict'], { FAKE_BODY: ME(over) })
    expect(strict.status).toBe(1)
    for (const h of hints) expect(strict.stdout).toMatch(h)
    expect(strict.stdout).toMatch(/^ {2}✗ /m)
    expect(last(strict)).toMatch(/^문제 1건 · 경고 0건$/)
    expect(run(['doctor'], { FAKE_BODY: ME(over) }).status).toBe(0) // --strict 없이는 지금처럼 0
  })

  it('옛 work:report 는 착수 권한으로 친다', () => {
    expect(run(['doctor', '--strict'], { FAKE_BODY: ME({ scopes: ['work:read', 'work:report'] }) }).status).toBe(0)
  })

  it.each([
    ['401', { FAKE_CODE: '401', FAKE_BODY: '{"error":"인증이 필요합니다.","code":"unauthorized"}' }, [/연결 키/, /만료/, /내 PC 연결/]],
    ['404', { FAKE_CODE: '404', FAKE_BODY: '{"error":"Not Found"}' }, [/주소/, /D-Flow/]],
    ['네트워크', { FAKE_CURL_EXIT: '7' }, [/서버에 닿지 않습니다/, /https:\/\/x\.test/]],
    ['5xx', { FAKE_CODE: '502', FAKE_BODY: '<html>Bad Gateway</html>' }, [/서버에 닿지 않습니다/, /https:\/\/x\.test/]],
  ])('%s 는 서로 다른 말로 알린다', (_n, env, hints) => {
    const r = run(['doctor', '--strict'], env)
    expect(r.status).toBe(1)
    for (const h of hints) expect(r.stdout).toMatch(h)
    expect(r.stdout).not.toMatch(/닿지 않습니다[\s\S]*연결 키가 틀렸/) // 한 가지 원인만 말한다
    expect(r.stdout).not.toMatch(/연결 키가 틀렸[\s\S]*닿지 않습니다/)
    expect(r.stderr).toBe('') // api_raw 의 본문·처방 줄이 doctor 의 말과 겹치지 않는다
    expect(last(r)).toBe('문제 1건 · 경고 0건')
  })

  it('「인증 실패」는 401 에만 쓰고 나머지 실패는 「확인 실패」다', () => {
    const a = run(['doctor'], { FAKE_CODE: '401', FAKE_BODY: '{}' })
    expect(a.stdout).toContain('프로필 1: AAAAAAAAAAAA 인증 실패 [선택됨]\n')
    const fails: Record<string, string>[] = [{ FAKE_CURL_EXIT: '7' }, { FAKE_CODE: '404', FAKE_BODY: '{}' }, { FAKE_CODE: '500', FAKE_BODY: '{}' }]
    for (const env of fails) {
      const r = run(['doctor'], env)
      expect(r.stdout).toContain('프로필 1: AAAAAAAAAAAA 확인 실패 [선택됨]\n')
      expect(r.stdout).not.toContain('인증 실패')
    }
  })

  it('200 이어도 JSON 이 아닌 응답(프록시 로그인 화면)은 「확인 실패」이고 주소를 보라고 한다', () => {
    const r = run(['doctor', '--strict'], { FAKE_BODY: '<html>proxy login</html>' })
    expect(r.status).toBe(1)
    expect(r.stdout).toContain('프로필 1: AAAAAAAAAAAA 확인 실패 [선택됨]\n')
    expect(r.stdout).toMatch(/^ {2}✗ .*D-Flow.*DFLOW_API_BASE/m)
    expect(r.stderr).toBe('')
    expect(last(r)).toBe('문제 1건 · 경고 0건')
  })

  it('형식이 틀린 토큰은 서버를 부르지 않고, 값을 찍지 않고 알린다', () => {
    writeEnv(`DFLOW_API_BASE=https://x.test\nDFLOW_PATS=Bearer ${TOKEN}\nDFLOW_PROJECT_ID=${P}\n`)
    const r = run(['doctor', '--strict'])
    expect(r.status).toBe(1)
    expect(r.stdout).toContain('dflow_pat_')
    expect(r.stdout).toContain('프로필 1: (형식이 틀린 키) [선택됨]\n')
    expect(r.stdout + r.stderr).not.toContain(SECRET)
    expect(r.stdout + r.stderr).not.toContain('AAAAAAAAAAAA')
    expect(existsSync(curlLog)).toBe(false)
    expect(last(r)).toBe('문제 1건 · 경고 0건')
  })

  it('고르지 않은 키의 형식 오류는 경고이고, 그 키로는 서버를 부르지 않는다', () => {
    writeEnv(`DFLOW_API_BASE=https://x.test\nDFLOW_PATS=${TOKEN}, Bearer ${TOKEN_C}\nDFLOW_PROJECT_ID=${P}\nDFLOW_AS=AAAAAAAAAAAA\n`)
    const r = run(['doctor', '--strict'], { FAKE_BODY: ME() })
    expect(r.status).toBe(0)
    expect(r.stdout).toContain('프로필 1: AAAAAAAAAAAA 맥북 me@x.test (계약 2.5, 프로젝트 1) [선택됨]\n')
    expect(r.stdout).toContain('프로필 2: (형식이 틀린 키)\n  ⚠ ')
    expect(r.stdout + r.stderr).not.toContain('CCCCCCCCCCCC')
    expect(r.stdout + r.stderr).not.toContain(SECRET)
    expect(readFileSync(curlLog, 'utf8').trim().split('\n')).toHaveLength(1) // 고른 키 A 의 /me 한 번뿐
    expect(last(r)).toBe('문제 0건 · 경고 1건')
  })

  it('쉼표 뒤 공백은 키의 일부로 보지 않는다(명령도 공백을 떼고 쓴다)', () => {
    const r = run(['doctor', '--strict'], { DFLOW_PATS: `${TOKEN}, ${TOKEN_C}`, DFLOW_AS: 'CCCCCCCCCCCC', FAKE_BODY: ME() })
    expect(r.status).toBe(0)
    expect(r.stdout).toMatch(/^프로필 2: CCCCCCCCCCCC 맥북 .*\[선택됨\]$/m)
    expect(r.stdout).not.toContain('형식이 틀린 키')
    expect(last(r)).toBe('연결 준비 완료')
  })

  it('프로젝트 ID 가 없으면 문제다', () => {
    writeEnv(`DFLOW_API_BASE=https://x.test\nDFLOW_PATS=${TOKEN}\n`)
    const r = run(['doctor', '--strict'], { FAKE_BODY: ME() })
    expect(r.status).toBe(1)
    expect(r.stdout).toMatch(/^ {2}✗ DFLOW_PROJECT_ID 가 없습니다/m)
    expect(last(r)).toBe('문제 1건 · 경고 0건')
  })

  it('DFLOW_PROJECT_MAP 만 있어도 바인딩으로 보고, 접근할 수 없는 프로젝트마다 한 줄씩 낸다', () => {
    writeEnv(`DFLOW_API_BASE=https://x.test\nDFLOW_PATS=${TOKEN}\nDFLOW_PROJECT_MAP=docs/a=${P},docs/b=${Q}\n`)
    const ok = run(['doctor', '--strict'], { FAKE_BODY: ME({ projects: [{ id: P, name: 'MES 재구축', role: 'member' }, { id: Q, name: '둘째', role: 'admin' }] }) })
    expect(ok.status).toBe(0)
    expect(last(ok)).toBe('연결 준비 완료')
    const one = run(['doctor', '--strict'], { FAKE_BODY: ME() })
    expect(one.status).toBe(1)
    expect(one.stdout).toMatch(/^ {2}✗ .*22222222/m)
    expect(one.stdout).not.toMatch(/^ {2}✗ .*11111111/m)
    expect(one.stdout).toMatch(/MES 재구축/)
    expect(last(one)).toBe('문제 1건 · 경고 0건')
    const none = run(['doctor', '--strict'], { FAKE_BODY: ME({ projects: [] }) })
    expect(none.stdout.match(/^ {2}✗ /gm)).toHaveLength(2)
    expect(none.stdout).toMatch(/쓸 수 있는 프로젝트가 없습니다/)
    expect(last(none)).toBe('문제 2건 · 경고 0건')
  })

  it('경고만 있으면 --strict 도 0 이다', () => {
    rmSync(join(home, '.claude/settings.json'))
    const r = run(['doctor', '--strict'], { FAKE_BODY: ME({ token_expires_at: iso(+3) }) })
    expect(r.status).toBe(0)
    expect(r.stdout).toMatch(/^ {2}⚠ .*실시간.*연결 명령/m)
    expect(r.stdout).toMatch(/^ {2}⚠ .*만료/m)
    expect(last(r)).toBe('문제 0건 · 경고 2건')
    // 손 등록을 안내받는 경우를 연결 명령(hook_manual)의 실제 경우 전부로 적는다 — 링크·읽기뿐 아니라 만들기·백업·쓰기 실패도
    const hook = r.stdout.split('\n').find((l) => l.includes('실시간 상태가 보이지 않습니다')) ?? ''
    for (const s of ['심볼릭 링크', '읽을 수 없거나', '새로 만들거나', '백업하거나', '고쳐 쓰지 못했을 때']) expect(hook, s).toContain(s)
  })

  // Windows 의 NTFS 에는 실행 권한 비트가 없다 — Git 의 sh 는 #! 로 시작하는 파일을 늘 실행 파일로 본다
  it.skipIf(onWindows)('훅 파일이 실행 파일이 아니어도 경고한다', () => {
    chmodSync(join(home, '.dflow/hooks/heartbeat.sh'), 0o644)
    const r = run(['doctor', '--strict'], { FAKE_BODY: ME() })
    expect(r.status).toBe(0)
    expect(r.stdout).toMatch(/실시간/)
    expect(last(r)).toBe('문제 0건 · 경고 1건')
  })

  it('만료가 없거나 7일보다 멀면 경고하지 않는다', () => {
    expect(last(run(['doctor', '--strict'], { FAKE_BODY: ME({ token_expires_at: null }) }))).toBe('연결 준비 완료')
    expect(last(run(['doctor', '--strict'], { FAKE_BODY: ME({ token_expires_at: undefined }) }))).toBe('연결 준비 완료')
    expect(last(run(['doctor', '--strict'], { FAKE_BODY: ME({ token_expires_at: '2099-01-01T00:00:00Z' }) }))).toBe('연결 준비 완료')
  })

  it('서버가 내는 꼴(마이크로초·+00:00·다른 시간대)의 만료 시각도 읽는다', () => {
    // supabase-js 는 timestamptz 를 "2026-12-18T09:00:00.123456+00:00" 꼴로 준다. jq 의 fromdateiso8601 은 이 꼴을 못 읽는다.
    const pg = (days: number, tz = '+00:00') => {
      const d = new Date(Date.now() + days * 864e5)
      const shift = tz === '+00:00' ? 0 : (tz.startsWith('-') ? -1 : 1) * (Number(tz.slice(1, 3)) * 60 + Number(tz.slice(4, 6))) * 6e4
      return new Date(d.getTime() + shift).toISOString().replace(/\.\d+Z$/, `.123456${tz}`)
    }
    for (const exp of [pg(3), pg(3, '+09:00'), pg(3, '-05:00')]) {
      const r = run(['doctor', '--strict'], { FAKE_BODY: ME({ token_expires_at: exp }) })
      expect(r.stdout).toMatch(/^ {2}⚠ 연결 키가 3일 안에 만료됩니다/m)
      expect(last(r)).toBe('문제 0건 · 경고 1건')
    }
    expect(last(run(['doctor', '--strict'], { FAKE_BODY: ME({ token_expires_at: pg(30, '+09:00') }) }))).toBe('연결 준비 완료')
  })

  it('스킬 폴더가 없으면(저장소 최상위가 아닌 자리) 경고한다', () => {
    rmSync(join(repo, '.claude'), { recursive: true })
    const r = run(['doctor', '--strict'], { FAKE_BODY: ME() })
    expect(r.status).toBe(0)
    expect(r.stdout).toMatch(/^ {2}⚠ .*저장소 최상위/m)
    expect(last(r)).toBe('문제 0건 · 경고 1건')
  })

  it('하위 폴더에서 부르면 저장소 최상위가 아니라고 경고한다', () => {
    mkdirSync(join(repo, 'sub/.claude/skills/dflow-work'), { recursive: true })
    const r = spawnSync('sh', [DFLOW, 'doctor', '--strict'], {
      encoding: 'utf8', cwd: join(repo, 'sub'),
      env: { NODE_ENV: process.env.NODE_ENV, PATH: withPath(bin), HOME: home,
        XDG_CACHE_HOME: join(tmp, 'cache'), DFLOW_ENV_FILE: join(repo, '.env'), FAKE_BODY: ME() },
    })
    expect(r.status).toBe(0)
    expect(r.stdout).toMatch(/저장소 최상위/)
    expect(r.stdout.trim().split('\n').at(-1)).toBe('문제 0건 · 경고 1건')
  })

  it('서버가 옛 판이라 scopes·projects 가 없으면 문제로 세지 않고 확인하지 못했다고 경고한다', () => {
    const r = run(['doctor', '--strict'], { FAKE_BODY: ME({ scopes: undefined, projects: undefined }) })
    expect(r.status).toBe(0)
    expect(r.stdout).not.toMatch(/^ {2}✗ /m)
    expect(r.stdout.match(/^ {2}⚠ .*확인하지 못했습니다/gm)).toHaveLength(2)
    expect(last(r)).toBe('문제 0건 · 경고 2건')
  })

  it('계약 major 가 다르면 기존 문구에 --update-skills 를 더해 경고한다', () => {
    const r = run(['doctor', '--strict'], { FAKE_BODY: ME({ contract_version: '3.0' }) })
    expect(r.status).toBe(0)
    expect(r.stdout).toMatch(/^ {2}⚠ 계약 major 불일치\(서버 3\.0 \/ 스킬 2\.\d+\) — .*--update-skills/m)
    expect(last(r)).toBe('문제 0건 · 경고 1건')
  })

  it('고르지 않은 키의 실패는 경고이고 고른 키가 멀쩡하면 --strict 도 0 이다', () => {
    const r = run(['doctor', '--strict'], { DFLOW_PATS: `${TOKEN},${TOKEN_C}`, DFLOW_AS: 'AAAAAAAAAAAA', FAKE_FAIL_PREFIX: 'CCCCCCCCCCCC', FAKE_BODY: ME() })
    expect(r.status).toBe(0)
    expect(r.stdout).toContain('프로필 2: CCCCCCCCCCCC 인증 실패\n  ⚠ ')
    expect(last(r)).toBe('문제 0건 · 경고 1건')
    // 고른 키가 죽으면 문제다
    const s = run(['doctor', '--strict'], { DFLOW_PATS: `${TOKEN},${TOKEN_C}`, DFLOW_AS: 'CCCCCCCCCCCC', FAKE_FAIL_PREFIX: 'CCCCCCCCCCCC', FAKE_BODY: ME() })
    expect(s.status).toBe(1)
    expect(s.stdout).toContain('프로필 2: CCCCCCCCCCCC 인증 실패 [선택됨]\n  ✗ ')
    expect(last(s)).toBe('문제 1건 · 경고 0건')
    expect(r.stdout + r.stderr + s.stdout + s.stderr).not.toContain(SECRET)
  })

  it('권한·프로젝트 점검은 고른 키로만 센다', () => {
    // 첫 키(고르지 않음)는 착수 권한도 바인딩한 프로젝트도 없지만 문제로 세지 않는다 — 명령은 고른 키 C 로 돈다
    const r = run(['doctor', '--strict'], { DFLOW_PATS: `${TOKEN},${TOKEN_C}`, DFLOW_AS: 'CCCCCCCCCCCC', FAKE_BODY: ME(),
      FAKE_ALT_PREFIX: 'AAAAAAAAAAAA', FAKE_ALT_BODY: ME({ scopes: ['work:read'], projects: [] }) })
    expect(r.status).toBe(0)
    expect(last(r)).toBe('연결 준비 완료')
  })

  it('토큰이 여럿인데 DFLOW_AS 가 없으면 기존 경고 한 줄을 경고 1건으로 센다', () => {
    const r = run(['doctor', '--strict'], { DFLOW_PATS: `${TOKEN},${TOKEN_C}`, FAKE_BODY: ME() })
    expect(r.status).toBe(0)
    expect(r.stdout).toContain('⚠ 토큰이 2개인데 DFLOW_AS 가 없습니다 — 첫 토큰을 씁니다(.env 에 DFLOW_AS=<prefix>).\n')
    expect(last(r)).toBe('문제 0건 · 경고 1건')
  })

  it('DFLOW_AS 가 형식이 틀린 칸 안의 키를 고르면 그 칸이 고른 키이고 문제로 센다(--strict 가 거짓으로 통과하지 않는다)', () => {
    // 명령(pick_token)은 공백에서 나눈 낱말로 고르므로 `Bearer <키>` 칸에서 <키> 를 골라 그 키로 돈다 — 착수 권한이 없는 키다.
    writeEnv(`DFLOW_API_BASE=https://x.test\nDFLOW_PATS=Bearer ${TOKEN}\nDFLOW_PROJECT_ID=${P}\nDFLOW_AS=AAAAAAAAAAAA\n`)
    const r = run(['doctor', '--strict'], { FAKE_BODY: ME({ scopes: ['work:read'] }) })
    expect(r.status).toBe(1)
    expect(r.stdout).toContain('프로필 1: (형식이 틀린 키) [선택됨]\n  ✗ ')
    expect(r.stdout + r.stderr).not.toContain(SECRET)
    expect(existsSync(curlLog)).toBe(false) // 형식이 틀린 칸은 서버에 보내지 않는다
    expect(last(r)).toBe('문제 1건 · 경고 0건')
  })

  it('--as 가 어느 키와도 맞지 않으면 문제다', () => {
    const r = run(['--as', 'ZZZZZZZZZZZZ', 'doctor', '--strict'], { FAKE_BODY: ME() })
    expect(r.status).toBe(1)
    expect(r.stdout).toMatch(/^ {2}✗ --as ZZZZZZZZZZZZ 에 맞는 키가 없어/m)
    expect(r.stdout).not.toContain('[선택됨]')
    expect(last(r)).toBe('문제 1건 · 경고 0건')
    expect(r.stdout + r.stderr).not.toContain(SECRET)
    // 이메일로 맞으면(기존 --as 동작) 그 키가 고른 키다
    const ok = run(['--as', 'me@x', 'doctor', '--strict'], { FAKE_BODY: ME() })
    expect(ok.status).toBe(0)
    expect(ok.stdout).toMatch(/^프로필 1: AAAAAAAAAAAA .*\[선택됨\]$/m)
    expect(last(ok)).toBe('연결 준비 완료')
  })

  it('DFLOW_AS 가 어느 키와도 맞지 않으면 기존 경고 줄 아래에 문제 한 줄을 낸다', () => {
    const r = run(['doctor', '--strict'], { DFLOW_AS: 'ZZZZZZZZZZZZ', FAKE_BODY: ME() })
    expect(r.status).toBe(1)
    expect(r.stdout).toMatch(/⚠ DFLOW_AS=ZZZZZZZZZZZZ 에 맞는 토큰이 없습니다 — dflow\.sh profiles 의 prefix 를 적으세요\.\n {2}✗ .*DFLOW_AS/)
    expect(r.stdout).not.toContain('[선택됨]')
    expect(last(r)).toBe('문제 1건 · 경고 0건')
    expect(run(['doctor'], { DFLOW_AS: 'ZZZZZZZZZZZZ', FAKE_BODY: ME() }).status).toBe(0)
  })

  it('모르는 옵션은 exit 2', () => {
    const r = run(['doctor', '--nope'], { FAKE_BODY: ME() })
    expect(r.status).toBe(2)
    expect(r.stderr).toContain('--nope')
  })

  it('.env·토큰·주소가 없는 경우는 --strict 여도 지금처럼 exit 2 다', () => {
    rmSync(join(repo, '.env'))
    expect(run(['doctor', '--strict']).status).toBe(2)
    writeEnv('DFLOW_API_BASE=https://x.test\n')
    expect(run(['doctor', '--strict']).status).toBe(2)
    writeEnv(`DFLOW_PATS=${TOKEN}\n`)
    expect(run(['doctor', '--strict']).status).toBe(2)
  })
})
