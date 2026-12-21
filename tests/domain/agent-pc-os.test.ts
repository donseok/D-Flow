// PC 점검의 OS 값 — Windows 에 직접 설치한 PC(windows)를 받고, 화면 표기는 한 곳에서 정한다.
import { expect, it } from 'vitest'
import { isPcReport, PC_OS, pcOsLabel } from '@/lib/domain/agentPc'

const valid = {
  project_id: '11111111-1111-4111-8111-111111111111', installation_id: '22222222-2222-4222-8222-222222222222', os: 'macos',
  checks: { git: true, repo: true, kit: true, claude: true, codex: false, jq: true, curl: true, tar: true },
}

it.each([['macos', 'macOS'], ['windows', 'Windows'], ['wsl', 'Windows (WSL)'], ['linux', 'Linux']])('%s → %s', (os, label) =>
  expect(pcOsLabel(os as never)).toBe(label))

it('받는 값의 목록은 네 가지다 — 마이그레이션의 check 제약과 같다', () => {
  expect([...PC_OS].sort()).toEqual(['linux', 'macos', 'windows', 'wsl'])
})

it('windows 를 받고, 목록 밖 값은 거부한다', () => {
  expect(isPcReport({ ...valid, os: 'windows' })).toBe(true)
  for (const os of PC_OS) expect(isPcReport({ ...valid, os })).toBe(true)
  for (const os of ['win32', 'Windows', '', null]) expect(isPcReport({ ...valid, os })).toBe(false)
})
