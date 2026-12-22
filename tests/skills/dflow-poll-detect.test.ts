// tests/skills/dflow-poll-detect.test.ts
// 감시 스크립트(poll.sh)의 승인·반려 감지 — 가짜 dflow.sh(DFLOW_SH)로 실제 실행한다.
// 2026-12-23 점검(docs/2026-12-23-agent-flow-audit.md 4.3-①②)에서 나온 두 가지를 고정한다:
//  ① 제외 목록은 승인·반려 감지에도 적용된다 — 병합하지 못한 승인 건이 매번 exit 9 로 끝나 ready 스캔을 막았다.
//  ② 반려·재작업은 이 연결 키가 점유한 주문만 감지한다 — 병합된 작업의 상태 파일은 모든 PC 에 내려간다.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const POLL = join(process.cwd(), '.claude/skills/dflow-poll/scripts/poll.sh')
const ORDER_A = 'aaaaaaaa-1111-4111-8111-111111111111'
const ORDER_B = 'bbbbbbbb-2222-4222-8222-222222222222'
const READY_ID8 = 'cccccccc'

// 가짜 dflow.sh — show 는 $FAKE_DIR/show-<ref>.json, list 는 $FAKE_DIR/list.tsv 로 답한다. 부른 명령은 calls 에 남긴다.
const FAKE_DFLOW = `#!/bin/sh
printf '%s\\n' "$*" >> "$FAKE_DIR/calls"
case "$1" in
  watch) exit 0 ;;
  show) [ -f "$FAKE_DIR/show-$2.json" ] || exit 4; cat "$FAKE_DIR/show-$2.json" ;;
  list) [ -f "$FAKE_DIR/list.tsv" ] && cat "$FAKE_DIR/list.tsv"; exit 0 ;;
  *) exit 2 ;;
esac
`

let tmp: string
const fake = () => join(tmp, 'fake')
function run(args: string[] = []) {
  return spawnSync('sh', [POLL, '--until', 'none', '--interval', '1', ...args], {
    encoding: 'utf8', cwd: tmp, timeout: 20_000,
    env: {
      NODE_ENV: process.env.NODE_ENV, PATH: process.env.PATH ?? '', HOME: join(tmp, 'home'),
      DFLOW_SH: join(tmp, 'dflow.sh'), FAKE_DIR: fake(), DFLOW_WATCH: '0',
    },
  })
}
function state(tsk: string, order: string, phase: string) {
  mkdirSync(join(tmp, 'docs/tasks', tsk), { recursive: true })
  writeFileSync(join(tmp, 'docs/tasks', tsk, 'state.json'), JSON.stringify({ tsk, order, phase }))
}
type Show = { status: string; mine?: boolean; review?: { action: string | null; note?: string } }
function show(order: string, s: Show) {
  const body = {
    ok: true,
    order: { id: order, status: s.status, ...(s.mine === undefined ? {} : { mine: s.mine }) },
    reports: s.review ? [{ kind: 'completion', review_action: s.review.action, review_note: s.review.note ?? null }] : [],
  }
  writeFileSync(join(fake(), `show-${order}.json`), JSON.stringify(body))
}
/** 착수 대기 한 건 — 감지 단계를 지나 ready 스캔에 닿았다는 표시(exit 0) */
function ready() {
  writeFileSync(join(fake(), 'list.tsv'), `1\tRD\t-\t${READY_ID8}\t새 작업\n`)
}

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'dflow-poll-'))
  mkdirSync(join(tmp, 'home')); mkdirSync(fake())
  writeFileSync(join(tmp, 'dflow.sh'), FAKE_DFLOW, { mode: 0o755 })
  writeFileSync(join(tmp, '.env'), 'DFLOW_PROJECT_ID=11111111-1111-4111-8111-111111111111\n')
})
afterEach(() => rmSync(tmp, { recursive: true, force: true }))

describe('poll.sh 승인 감지', () => {
  it('로컬 reported + 서버 approved 면 exit 9 로 TSK 와 주문 UUID 를 낸다', () => {
    state('TSK-01-01', ORDER_A, 'reported'); show(ORDER_A, { status: 'approved', mine: true }); ready()
    const r = run()
    expect(r.status).toBe(9)
    expect(r.stdout).toBe(`TSK-01-01\t${ORDER_A}\n`)
  })

  it('남의 PC 가 한 작업의 승인도 감지한다 — 승인된 작업은 어느 PC 가 반영해도 된다', () => {
    state('TSK-01-01', ORDER_A, 'reported'); show(ORDER_A, { status: 'approved', mine: false })
    expect(run().status).toBe(9)
  })

  it.each(['--exclude', '--exclude-temp'])('%s 에 든 주문(id8)은 건너뛰고 ready 스캔으로 넘어간다', (flag) => {
    state('TSK-01-01', ORDER_A, 'reported'); show(ORDER_A, { status: 'approved', mine: true }); ready()
    const r = run([flag, ORDER_A.slice(0, 8)])
    expect(r.status).toBe(0)
    expect(r.stdout).toBe(`1\t${READY_ID8}\t새 작업\n`)
  })

  it('제외는 그 주문 하나만 뺀다 — 다른 승인 건은 그대로 감지한다', () => {
    state('TSK-01-01', ORDER_A, 'reported'); show(ORDER_A, { status: 'approved', mine: true })
    state('TSK-01-02', ORDER_B, 'reported'); show(ORDER_B, { status: 'approved', mine: true })
    const r = run(['--exclude', ORDER_A.slice(0, 8)])
    expect(r.status).toBe(9)
    expect(r.stdout).toBe(`TSK-01-02\t${ORDER_B}\n`)
  })

  it('이미 반영한(merged) 승인 주문은 다시 잡지 않는다', () => {
    state('TSK-01-01', ORDER_A, 'merged'); show(ORDER_A, { status: 'approved', mine: true, review: { action: 'approve' } }); ready()
    expect(run().status).toBe(0)
  })
})

describe('poll.sh 반려 감지', () => {
  const rejected = (mine: boolean | undefined): Show => ({ status: 'claimed', mine, review: { action: 'reject', note: '로그인 버튼이\n안 보임' } })

  it('내 주문의 반려는 exit 10 — 사유는 한 줄로 눌러 싣는다', () => {
    state('TSK-01-01', ORDER_A, 'reported'); show(ORDER_A, rejected(true)); ready()
    const r = run()
    expect(r.status).toBe(10)
    expect(r.stdout).toBe(`TSK-01-01\t${ORDER_A}\t로그인 버튼이 안 보임\n`)
  })

  it('승인 뒤 재작업 요청(로컬 merged)도 내 주문이면 잡는다', () => {
    state('TSK-01-01', ORDER_A, 'merged'); show(ORDER_A, rejected(true))
    expect(run().status).toBe(10)
  })

  it('남의 주문(mine=false)의 반려·재작업은 건너뛰고 ready 스캔으로 넘어간다', () => {
    state('TSK-01-01', ORDER_A, 'merged'); show(ORDER_A, rejected(false)); ready()
    const r = run()
    expect(r.status).toBe(0)
    expect(r.stdout).toBe(`1\t${READY_ID8}\t새 작업\n`)
  })

  it('mine 키가 없는 옛 서버의 응답은 종전대로 감지한다', () => {
    state('TSK-01-01', ORDER_A, 'reported'); show(ORDER_A, rejected(undefined))
    expect(run().status).toBe(10)
  })

  it('제외에 든 주문의 반려는 건너뛴다', () => {
    state('TSK-01-01', ORDER_A, 'reported'); show(ORDER_A, rejected(true)); ready()
    expect(run(['--exclude-temp', ORDER_A.slice(0, 8)]).status).toBe(0)
  })

  it('승인과 반려가 함께 있으면 승인이 먼저다', () => {
    state('TSK-01-01', ORDER_A, 'reported'); show(ORDER_A, rejected(true))
    state('TSK-01-02', ORDER_B, 'reported'); show(ORDER_B, { status: 'approved', mine: true })
    const r = run()
    expect(r.status).toBe(9)
    expect(r.stdout).toBe(`TSK-01-02\t${ORDER_B}\n`)
  })
})
