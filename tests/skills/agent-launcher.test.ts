import { expect, it } from 'vitest'
import { connection, localKey, projectConfig } from '../../kit/agent.mjs'
import { hashToken } from '@/lib/agent/token'
import { parsePatPrefix } from '@/lib/domain/agentToken'
import { pairingCommand, parsePairing, PAIR_MS } from '@/lib/domain/agentConnect'

const nonce = '1'.repeat(32), project = '11111111-1111-4111-8111-111111111111'
it('PC에만 키를 남기고 브라우저와 서버의 기존 형식으로 호환한다', () => {
  const { token, link, prefix, receipt } = connection('https://example.org', project, nonce)
  const fragment = new URL(link).hash
  expect(link).not.toContain(token)
  expect(receipt).toMatch(/^[a-f0-9]{64}$/)
  expect(parsePatPrefix(token)).toBe(prefix)
  expect(parsePairing(fragment, nonce + '.0', 1)).toEqual({ prefix, hash: hashToken(token), nonce, repo: null })
  expect(parsePairing(fragment, nonce + '.0', PAIR_MS)).toBeNull()
  expect(parsePairing(fragment, 'old.0', 1)).toBeNull()
  expect(parsePairing(fragment, null, 1)).toBeNull()
})
// 연결 명령을 다른 저장소의 세션에 붙여 넣으면 그 폴더가 프로젝트에 묶인다(2026-12-22 실제로 일어났다).
// 승인하는 사람이 어느 폴더인지 보고 멈출 수 있게, 실행기가 폴더 이름을 주소에 싣는다(서버로는 가지 않는다 — # 뒤다).
it('연결 주소에 저장소 폴더 이름을 실어 승인 화면이 보여 줄 수 있게 한다', () => {
  const { token, link, prefix } = connection('https://example.org', project, nonce, '아이언 너클 repo')
  const fragment = new URL(link).hash
  expect(fragment).toMatch(/^#dflow-pair=[0-9a-f]{32}\.[0-9a-f]{12}\.[0-9a-f]{64}\.[A-Za-z0-9_-]+$/)
  expect(parsePairing(fragment, nonce + '.0', 1)).toEqual({ prefix, hash: hashToken(token), nonce, repo: '아이언 너클 repo' })
})
it('폴더 이름은 48자로 자르고 제어 문자를 뺀다 — 이름이 깨져도 연결 요청은 그대로 받는다', () => {
  const long = connection('https://example.org', project, nonce, 'a'.repeat(200) + '\n')
  expect(parsePairing(new URL(long.link).hash, nonce + '.0', 1)?.repo).toBe('a'.repeat(48))
  const plain = connection('https://example.org', project, nonce, '\u0007')
  expect(new URL(plain.link).hash.split('.')).toHaveLength(3)
  const base = new URL(connection('https://example.org', project, nonce).link).hash
  expect(parsePairing(base + '.__8', nonce + '.0', 1)).toMatchObject({ nonce, repo: null }) // UTF-8 이 아닌 바이트
  expect(parsePairing(base + '.a b', nonce + '.0', 1)).toBeNull() // 형식 밖 글자는 요청 전체를 거부한다
})
it('원격 HTTP와 잘못된 인자를 거부한다', () => {
  expect(() => connection('http://example.org', project, nonce)).toThrow()
  expect(pairingCommand('http://example.org', project, nonce)).toBeNull()
  expect(pairingCommand('https://example.org', 'x;exit', nonce)).toBeNull()
  expect(pairingCommand('http://localhost:3000', project, nonce)).toContain('/api/kit/agent.mjs')
})
it('프로젝트 명령은 인자 배열을 사용한다', () => {
  expect(projectConfig('{"setup":[["npm","ci"]]}').setup).toEqual([['npm','ci']])
  expect(() => projectConfig('{"setup":["npm ci"]}')).toThrow()
  expect(() => projectConfig('{"other":true}')).toThrow()
})
it('.env 파싱은 BOM·주석을 정리하고 중복 키는 뒤의 값을 우선하며 DFLOW_AS 로 선택한다', () => {
  const first = connection('https://example.org', project, nonce)
  const second = connection('https://example.org', project, nonce)
  const raw = [
    '\uFEFFDFLOW_API_BASE=https://old.example # old',
    'export DFLOW_API_BASE="https://example.org" # active',
    `DFLOW_PROJECT_ID=${project} # project`,
    `DFLOW_PATS=${first.token},${second.token}`,
    `DFLOW_AS=${second.prefix} # pick second`,
  ].join('\r\n')
  expect(localKey(raw)).toEqual({ origin: 'https://example.org', project, token: second.token })
  expect(localKey(raw, first.prefix)).toEqual({ origin: 'https://example.org', project, token: first.token })
})
it('.env 의 따옴표·주석 규칙은 dflow.sh(load_dflow_env)와 같다 — 두 도구가 한 파일에서 다른 키를 고르지 않는다', () => {
  const key = connection('https://example.org', project, nonce)
  const base = (lines: string[]) => ['DFLOW_API_BASE=https://example.org', `DFLOW_PROJECT_ID=${project}`, ...lines].join('\n')
  const picked = { origin: 'https://example.org', project, token: key.token }
  // 따옴표 값은 첫 닫는 따옴표까지, 그 뒤는 공백과 주석만 온다
  expect(localKey(base([`DFLOW_PATS='${key.token}'   # "메모"`]))).toEqual(picked)
  expect(localKey(base([`DFLOW_PATS="${key.token}"`, `DFLOW_AS="${key.prefix}" # '첫 키'`]))).toEqual(picked)
  // 공백 없이 붙은 # 은 값의 글자다 — 주소가 달라지므로 연결 설정 오류로 멈춘다(조용히 다른 서버로 가지 않는다)
  expect(() => localKey(base([`DFLOW_PATS=${key.token}`, 'DFLOW_API_BASE=https://example.org#x']))).toThrow()
  // 소문자가 섞인 이름은 DFLOW_ 설정이 아니다(dflow.sh 도 읽지 않는다)
  expect(localKey(base([`DFLOW_PATS=${key.token}`, 'DFLOW_as=000000000000']))).toEqual(picked)
  // 키가 둘인데 고르지 않았으면 멈춘다 — dflow.sh 는 경고하고 첫 키를 쓰지만, 실행기는 PC 점검을 엉뚱한 키에 묶지 않으려고 고르게 한다
  const other = connection('https://example.org', project, nonce)
  expect(() => localKey(base([`DFLOW_PATS=${key.token},${other.token}`]))).toThrow()
})
