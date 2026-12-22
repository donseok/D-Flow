// 실행기 main 의 두 길 — sh 가 없는 셸을 위한 dflow 통과 명령, 그리고 이미 연결된 저장소에서 같은 요청을 다시 받았을 때.
// 임시 홈·임시 git 저장소·가짜 dflow.sh 로 실제 자식 프로세스를 돌린다(서버만 fetch 대체).
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { connection, main } from '../../kit/agent.mjs'

const origin = 'https://lab.invalid', nonce = '1'.repeat(32)
const project = '11111111-1111-4111-8111-111111111111', otherProject = '22222222-2222-4222-8222-222222222222'
const KIT = '.claude/skills/dflow-work/scripts/dflow.sh'
// 받은 인자를 한 줄씩 적고 FAKE_EXIT 로 끝난다
const FAKE_DFLOW = '#!/bin/sh\nprintf \'%s\\n\' "$@" > args.txt\nexit "${FAKE_EXIT:-0}"\n'

let root = '', repo = ''
const saved = { cwd: process.cwd(), env: { ...process.env }, fetch: globalThis.fetch }
let packets: unknown[] = []

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'dflow-main-')))
  repo = join(root, '저장소 repo')
  mkdirSync(join(repo, 'sub', 'deep'), { recursive: true })
  mkdirSync(join(root, 'bin'))
  // 도구 설치 여부는 고정한다 — 이 테스트가 보는 것은 실행기의 분기이지 이 PC 의 도구가 아니다
  for (const tool of ['jq', 'curl', 'tar', 'codex']) writeFileSync(join(root, 'bin', tool), '#!/bin/sh\nexit 0\n', { mode: 0o755 })
  process.env.PATH = [join(root, 'bin'), process.env.PATH ?? ''].join(delimiter)
  process.env.HOME = join(root, 'home')
  process.env.USERPROFILE = join(root, 'home')
  expect(spawnSync('git', ['init', '-q', repo]).status).toBe(0)
  process.chdir(repo)
  packets = []
  globalThis.fetch = (async (url: string, options: { body: string }) => {
    if (url !== origin + '/api/v1/agent/diagnostics') throw new Error('예상 밖 요청 ' + url)
    packets.push(JSON.parse(options.body))
    return Response.json({ ok: true, can_claim: true })
  }) as never
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  process.chdir(saved.cwd)
  for (const key of Object.keys(process.env)) if (!(key in saved.env)) delete process.env[key]
  Object.assign(process.env, saved.env)
  globalThis.fetch = saved.fetch
  process.exitCode = undefined
  vi.restoreAllMocks()
  rmSync(root, { recursive: true, force: true })
})

function installKit() {
  mkdirSync(join(repo, '.claude/skills/dflow-work/scripts'), { recursive: true })
  writeFileSync(join(repo, KIT), FAKE_DFLOW, { mode: 0o755 })
}
const passed = () => readFileSync(join(repo, 'args.txt'), 'utf8').split('\n')

it('dflow 통과 — 인자를 그대로 넘기고 종료 코드를 돌려준다', async () => {
  installKit()
  process.env.FAKE_EXIT = '7'
  await main(['dflow', 'list', '--scope', 'a b', "it's"])
  expect(passed().slice(0, 4)).toEqual(['list', '--scope', 'a b', "it's"])
  expect(process.exitCode).toBe(7)
})

// Windows 의 Git sh 는 받은 명령줄을 스스로 다시 나눈다 — 작은따옴표·별표·@·큰따옴표·한글 문장이 든 보고 인자가 한 글자도 바뀌지 않아야 한다
it('dflow 통과 — 보고 문장에 들 수 있는 문자(작은따옴표·* ? [·@·큰따옴표·역슬래시·한글·빈 값)를 그대로 넘긴다', async () => {
  installKit()
  writeFileSync(join(repo, 'a1.txt'), '')
  const args = ['report', '1', '--summary', "don't", '--pct', '100', '한글 요약 문장입니다', '*', 'a?.txt', '[x]', '@a1.txt', 'say "hi"', 'back\\slash\\', '', 'end']
  await main(['dflow', ...args])
  expect(passed().slice(0, args.length)).toEqual(args)
  expect(process.exitCode).toBe(0)
})

it('dflow 통과 — 하위 폴더에서 불러도 저장소 최상위의 킷을 쓴다', async () => {
  installKit()
  process.chdir(join(repo, 'sub', 'deep'))
  await main(['dflow', 'me'])
  expect(passed()[0]).toBe('me')
  expect(process.exitCode ?? 0).toBe(0)
})

it('dflow 통과 — 사용자가 준 DFLOW_ 환경변수를 지우지 않는다(연결 선택 DFLOW_AS 가 그대로 간다)', async () => {
  mkdirSync(join(repo, '.claude/skills/dflow-work/scripts'), { recursive: true })
  writeFileSync(join(repo, KIT), '#!/bin/sh\nprintf \'%s\\n\' "$DFLOW_AS" > args.txt\n', { mode: 0o755 })
  process.env.DFLOW_AS = 'abcdef012345'
  await main(['dflow', 'me'])
  expect(passed()[0]).toBe('abcdef012345')
})

it('dflow 통과 — 킷이 없으면 연결부터 하라고 말한다', async () => {
  await expect(main(['dflow', 'list'])).rejects.toThrow('내 PC 연결')
})

it('guided 재실행 — 같은 프로젝트면 .env 를 건드리지 않고 점검만 한 뒤 내 작업을 보여 준다', async () => {
  installKit()
  const key = connection(origin, project, nonce)
  writeFileSync(join(repo, '.env'), `DFLOW_API_BASE=${origin}\nDFLOW_PROJECT_ID=${project}\nDFLOW_PATS=${key.token}\n`)
  const before = readFileSync(join(repo, '.env'), 'utf8')
  await main([origin, project, nonce, '--guided'])
  expect(readFileSync(join(repo, '.env'), 'utf8')).toBe(before)
  expect(packets).toHaveLength(1) // 점검 1회 — 키를 새로 만들었다면 fetch 대체가 다른 주소에서 던졌다
  expect(passed().slice(0, 3)).toEqual(['list', '--scope', 'assigned'])
  expect(process.exitCode ?? 0).toBe(0)
})

it('guided 재실행 — CRLF 로 저장된 .env 도 같은 연결로 읽는다', async () => {
  installKit()
  const key = connection(origin, project, nonce)
  writeFileSync(join(repo, '.env'), `DFLOW_API_BASE=${origin}\r\nDFLOW_PROJECT_ID=${project}\r\nDFLOW_PATS=${key.token}\r\n`)
  await main([origin, project, nonce, '--guided'])
  expect(packets).toHaveLength(1)
})

it('guided 재실행 — 다른 프로젝트의 연결이면 멈춘다', async () => {
  installKit()
  const key = connection(origin, project, nonce)
  writeFileSync(join(repo, '.env'), `DFLOW_API_BASE=${origin}\nDFLOW_PROJECT_ID=${project}\nDFLOW_PATS=${key.token}\n`)
  await expect(main([origin, otherProject, nonce, '--guided'])).rejects.toThrow('기존 연결')
  expect(packets).toHaveLength(0)
})

it('guided 재실행 — 키가 여럿이라 고를 수 없으면 기존 연결 안내로 멈춘다', async () => {
  installKit()
  const a = connection(origin, project, nonce), b = connection(origin, project, nonce)
  writeFileSync(join(repo, '.env'), `DFLOW_API_BASE=${origin}\nDFLOW_PROJECT_ID=${project}\nDFLOW_PATS=${a.token},${b.token}\n`)
  await expect(main([origin, project, nonce, '--guided'])).rejects.toThrow('기존 연결')
})

it('guided 재실행 — 내 작업 조회가 실패하면 0 으로 끝내지 않는다(반쪽 연결을 성공으로 말하지 않는다)', async () => {
  installKit()
  const key = connection(origin, project, nonce)
  writeFileSync(join(repo, '.env'), `DFLOW_API_BASE=${origin}\nDFLOW_PROJECT_ID=${project}\nDFLOW_PATS=${key.token}\n`)
  process.env.FAKE_EXIT = '3'
  await main([origin, project, nonce, '--guided'])
  expect(process.exitCode).toBe(1)
})
