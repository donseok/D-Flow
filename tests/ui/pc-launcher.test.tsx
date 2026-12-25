// @vitest-environment jsdom
// 「내 PC 연결」 화면은 한 길이다 — 요청 복사 → AI CLI 에 붙여 넣기 → 브라우저에서 허용. 설치 ZIP 은 없다.
// 실제 LocaleProvider 로 그려 사전 키 연결까지 본다.
import { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { render } from '../shell/_dom'
import { LocaleProvider } from '@/components/providers/LocaleProvider'
import { PcLauncher } from '@/components/agent-hub/PcLauncher'
import { PAIR_SCRIPT, pairingCommand, pairingKey } from '@/lib/domain/agentConnect'
import { agentsUiKo } from '@/lib/i18n/dict/agentsUi'

vi.mock('@/app/actions/agentTokens', () => ({ pairAgentPc: vi.fn() }))

const P = '11111111-1111-4111-8111-111111111111'
const writeText = vi.fn().mockResolvedValue(undefined)
beforeEach(() => {
  localStorage.clear()
  writeText.mockClear()
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
})
afterEach(() => { vi.clearAllMocks() })

const draw = () => render(<LocaleProvider><PcLauncher projectId={P} /></LocaleProvider>)
const nonce = () => localStorage.getItem(pairingKey(P))!.split('.')[0]

it('한 길 — 요청 복사 버튼이 첫 버튼이고 내려받기는 없다', () => {
  const { container } = draw()
  expect(container.querySelector('button')?.textContent).toContain('AI에게 보낼 설정 요청 복사')
  expect(container.textContent).not.toMatch(/\.zip|WSL|D'Flow\.command/)
  const details = container.querySelectorAll('details')
  expect(details).toHaveLength(2)
  expect(details[0].querySelector('summary')?.textContent).toBe('터미널에서 직접 실행하기')
  expect(details[1].querySelector('summary')?.textContent).toBe('이미 연결한 PC 점검하기')
  expect(container.textContent).not.toMatch(/\b(pcLab|agentStart|agentHub)\.[a-zA-Z.]+/) // 풀리지 않은 키 없음
})

it('화면 순서 — 제목, 요청 복사, 안내 두 줄, 개인정보, 접힌 두 길', () => {
  const { container } = draw()
  const text = container.textContent ?? ''
  const order = [
    agentsUiKo['agentStart.install'], agentsUiKo['agentStart.copySetup'], agentsUiKo['agentStart.paste'],
    agentsUiKo['agentStart.allow'], agentsUiKo['pcLab.privacy'], agentsUiKo['agentStart.direct'], agentsUiKo['agentStart.check'],
  ].map(s => text.indexOf(s))
  expect(order.every(i => i >= 0), JSON.stringify(order)).toBe(true)
  expect([...order].sort((a, b) => a - b)).toEqual(order)
})

it('복사되는 요청은 요청문 + 명령 + --guided 다', async () => {
  const { container } = draw()
  await act(async () => { container.querySelector('button')!.click() })
  expect(writeText).toHaveBeenCalledWith(
    agentsUiKo['agentStart.setupPrompt'] + '\n' + pairingCommand(location.origin, P, nonce()) + ' --guided')
})

it('요청문은 WSL 을 시키지 않고, jq 설치와 재실행(점검만)을 미리 알린다', () => {
  const prompt = agentsUiKo['agentStart.setupPrompt']
  expect(prompt).not.toMatch(/WSL|dflow\.sh/)
  for (const part of ['winget', 'brew', '확인 번호', '점검만', '키와 .env 내용은 출력하지 마', '작업을 시작하거나 병합하지 마']) expect(prompt).toContain(part)
})

it('직접 실행 명령은 Node 한 줄이고 "새 명령 만들기"가 일회용 값을 바꾼다', () => {
  const { container } = draw()
  const code = () => container.querySelector('details code')!.textContent!
  const first = nonce()
  expect(code()).toBe(`node -e "${PAIR_SCRIPT}" ${location.origin} ${P} ${first}`)
  const retry = [...container.querySelectorAll('button')].find(b => b.textContent === agentsUiKo['agentStart.retry'])!
  act(() => retry.click())
  expect(nonce()).not.toBe(first)
  expect(code()).toContain(nonce())
})

it('이미 연결한 PC 는 점검 명령을 복사한다', async () => {
  const { container } = draw()
  const check = [...container.querySelectorAll('details')[1].querySelectorAll('button')].find(b => b.textContent === agentsUiKo['pcLab.copy'])!
  await act(async () => { check.click() })
  expect(writeText).toHaveBeenCalledWith('node "$HOME/.dflow/agent.mjs" --diagnose')
})

it('Windows 는 실기 확인 전까지 "확인 중"으로 적는다', () => {
  expect(agentsUiKo['agentStart.require']).toContain('확인 중')
  expect(agentsUiKo['agentHub.connect.windows']).toContain('확인 중')
})
