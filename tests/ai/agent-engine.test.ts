import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { runInSandbox, type SandboxChannel } from '@/lib/ai/code-sandbox'
import { splitFollowups } from '@/lib/ai/chat/followups'
import { stripThoughtTags } from '@/lib/ai/chat/thoughts'
import { confirmAnswer, isUiCancelWord, parseA2uiSpec } from '@/lib/ai/agent/a2ui'
import { chatHtml, chatFileName } from '@/lib/ai/agent/chat-export'
import { buildFeedbackPayload, didWork, shouldAskFeedback } from '@/lib/ai/agent/feedback'
import { fitSize, prepareImages } from '@/lib/ai/agent/image-input'
import { findProjectRef, resolveProjectSection, runMenuCli } from '@/lib/ai/agent/menu-cli'
import { runAgentTurn } from '@/lib/ai/agent/loop'
import { runScreenCode } from '@/lib/ai/agent/code-runner'
import { screenOpsStore } from '@/lib/screen-ops'
import type { NavGroup } from '@/lib/nav/registry'
import type { ScreenHint } from '@/lib/manual/hints'
import { HELP_FIND_MAX } from '@/lib/manual/helpSearch'
import { HINT_CARD_MARK, HINT_INDEX_MARK, openedScreenPayload, questionScreenPayload, screenIdForHref } from '@/lib/ai/hints/render'
import { AGENT_SYSTEM_PROMPT, AGENT_TOOLS } from '@/lib/ai/agent/prompt'
import { SCREEN_MARKER } from '@/lib/ai/agent/types'

/** 테스트용 가상 샌드박스 채널 — Worker 없이 메시지 계약을 검증한다. */
function fakeChannel(script: (postToHost: (m: unknown) => void, onFromHost: (cb: (m: unknown) => void) => void) => void): () => Promise<SandboxChannel> {
  return async () => {
    let hostCb: ((m: unknown) => void) | null = null
    let fromHostCb: ((m: unknown) => void) | null = null
    return {
      onMessage(cb) {
        hostCb = cb
        script(m => hostCb?.(m), c => { fromHostCb = c })
      },
      post(msg) { fromHostCb?.(msg) },
      close() { hostCb = null; fromHostCb = null },
    }
  }
}


const NO_HELP = { hints: [], labelOf: (id: string) => id, helpText: async () => '' }
const HELP_GROUPS: NavGroup[] = [{ group: 'p.plan', items: [
  { id: 'p.wbs', href: '/p/p1/wbs', label: '작업 계획', icon: 'ListTree' },
  { id: 'p.issues', href: '/p/p1/issues', label: '이슈', icon: 'CircleAlert' },
] }]
const HELP_LABEL = (id: string) => ({ 'p.wbs': '작업 계획', 'p.issues': '이슈', 'p.wiki': '위키' } as Record<string, string>)[id] ?? id
const HELP_HINTS: ScreenHint[] = [
  {
    id: 'p.wbs', chapter: 'wbs', desc: '작업 표', keywords: ['간트', '일정표'],
    notFor: [{ task: '이슈 처리', screen: 'p.issues' }], next: ['p.issues', 'p.wiki'],
    tasks: [{ title: '진척 입력하기', ref: 'wbs#진척-입력하기' }], sections: [], terms: {}, guides: [],
  },
  { id: 'p.wiki', chapter: 'wiki', desc: '위키 문서', keywords: [], notFor: [], next: [], tasks: [], sections: [], terms: {}, guides: [] },
]

describe('AI 도우미 순수 엔진 & 샌드박스', () => {
  it('추천 질문 표식과 생각 태그를 안전하게 분리한다', () => {
    expect(splitFollowups('답변입니다.\n<<<FOLLOWUPS>>>["이슈 보기","요약해줘","이슈 보기"]')).toEqual({
      text: '답변입니다.',
      suggestions: ['이슈 보기', '요약해줘'],
    })
    expect(splitFollowups('답변입니다.\n<<<FOL')).toEqual({ text: '답변입니다.', suggestions: [] })
    expect(stripThoughtTags('<think>추론 중</think>최종 답')).toBe('최종 답')
  })

  it('A2UI 스펙과 확인/취소 구어를 검증한다', () => {
    const pick = parseA2uiSpec({ kind: 'PickList', label: '대상 선택', options: [{ value: '1', title: '작업 A' }] })
    expect(pick.ok).toBe(true)
    const table = parseA2uiSpec({ kind: 'ResultTable', title: '집계', columns: [{ key: 'n', label: '건수', sum: true }], rows: [{ n: 3 }] })
    expect(table.ok).toBe(true)
    expect(parseA2uiSpec({ kind: 'Unknown' }).ok).toBe(false)
    expect(confirmAnswer('계속')).toBe('yes')
    expect(confirmAnswer('아니요')).toBe('no')
    expect(confirmAnswer('모르겠어')).toBeNull()
    expect(isUiCancelWord('그만해')).toBe(true)
  })

  it('이미지 리사이즈와 포맷/개수 제한을 적용한다', async () => {
    expect(fitSize(3200, 1600)).toEqual({ width: 1600, height: 800 })
    expect(fitSize(800, 600)).toEqual({ width: 800, height: 600 })
    const codec = {
      decode: async () => ({ width: 100, height: 50 }),
      encode: async (_img: { width: number; height: number }, _w: number, _h: number, type: 'image/png' | 'image/jpeg') =>
        new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type }),
    }
    const f1 = new File(['x'], 'a.png', { type: 'image/png' })
    const bad = new File(['x'], 'doc.pdf', { type: 'application/pdf' })
    const res = await prepareImages([f1, bad], { existing: 0, max: 3, codec })
    expect(res.images).toHaveLength(1)
    expect(res.images[0].dataUrl.startsWith('data:image/png;base64,')).toBe(true)
    expect(res.errors).toHaveLength(1)
  })

  it('대화 HTML 내보내기는 XSS 를 이스케이프하고 CSP 를 포함한다', () => {
    const html = chatHtml([
      { id: '1', kind: 'user', text: '<script>alert(1)</script>', at: new Date('2026-12-17T03:00:00Z'), screen: '이슈' },
      { id: '2', kind: 'assistant', text: '**굵게** `코드`' },
    ], new Date('2026-12-17T03:00:00Z'))
    expect(html).toContain("Content-Security-Policy")
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).toContain('<strong>굵게</strong> <code>코드</code>')
    expect(chatFileName(new Date('2026-12-17T03:05:00Z'), 'UTC')).toBe('AI대화_20261217_0305.html')
  })

  it('만족도 피드백은 일한 턴에서만 묻고, 1~3점에만 대화를 첨부한다', () => {
    const rec = { messages: [{ role: 'assistant' as const, text: '', toolCalls: [{ id: '1', name: 'run_code', input: { code: 'return 1' } }] }] }
    expect(didWork(rec)).toBe(true)
    expect(shouldAskFeedback({ didWork: true, askedThisConversation: false, rate: 0.2, random: 0.1 })).toBe(true)
    expect(shouldAskFeedback({ didWork: true, askedThisConversation: true, rate: 1, random: 0.1 })).toBe(false)
    const low = buildFeedbackPayload({
      workspaceId: 'ws1', projectId: null, turnId: 't1', mode: 'work', pagePath: '/w/a', modelLabel: 'm1',
      score: 2, source: 'USER', question: 'q', comment: '느림', ratedItemId: 'i1', items: [{ id: 'i1' }], history: [],
    })
    expect(low.convJson).toBeTruthy()
    const high = buildFeedbackPayload({
      workspaceId: 'ws1', projectId: null, turnId: 't1', mode: 'work', pagePath: '/w/a', modelLabel: 'm1',
      score: 5, source: 'USER', question: 'q', comment: '좋음', ratedItemId: 'i1', items: [{ id: 'i1' }], history: [],
    })
    expect(high.convJson).toBeUndefined()
  })

  it('runInSandbox 는 허용 목록 밖 함수 호출과 호출 횟수 초과를 차단한다', async () => {
    const denied = await runInSandbox('ignored', {
      functions: ['state'],
      call: () => ({ ok: true }),
      openChannel: fakeChannel((toHost, onHost) => {
        onHost(m => {
          const msg = m as Record<string, unknown>
          if (msg.t === 'run') toHost({ t: 'call', id: 1, name: 'evalDanger', args: [] })
          else if (msg.t === 'ret') toHost({ t: 'done', json: JSON.stringify(msg) })
        })
      }),
    })
    expect(denied.ok).toBe(true)
    if (denied.ok) expect(denied.value).toMatchObject({ ok: false, error: expect.stringContaining('evalDanger') })

    const over = await runInSandbox('ignored', {
      functions: ['press'],
      limits: { maxCallsByName: { press: 1 } },
      call: () => 'ok',
      openChannel: fakeChannel((toHost, onHost) => {
        onHost(m => {
          const msg = m as Record<string, unknown>
          if (msg.t === 'run') toHost({ t: 'call', id: 1, name: 'press', args: ['a'] })
          else if (msg.t === 'ret') toHost({ t: 'call', id: 2, name: 'press', args: ['b'] })
        })
      }),
    })
    expect(over).toMatchObject({ ok: false, kind: 'limit' })
  })

  it('menu_cli 는 셸이 제공한 권한 내 메뉴만 찾고 연다', async () => {
    const groups: NavGroup[] = [{ group: 'p.plan', items: [{ id: 'p.issues', href: '/p/p1/issues', label: '이슈', icon: 'CircleAlert' }] }]
    const openPage = vi.fn(async () => ({ ok: true, screen: '{"title":"이슈"}' }))
    const found = await runMenuCli('menu find 이슈', { groups, t: k => k, openPage, ...NO_HELP })
    expect(found.content).toContain('p.issues')
    const opened = await runMenuCli('menu open p.issues', { groups, t: k => k, openPage, ...NO_HELP })
    expect(opened.error).toBeFalsy()
    expect(openPage).toHaveBeenCalledTimes(1)
    const missing = await runMenuCli('menu open secret.admin', { groups, t: k => k, openPage, ...NO_HELP })
    expect(missing.error).toBe(true)

    // 접근 가능한 프로젝트 + 내 계정·도움말 노출 및 프로젝트 섹션 해석
    const projects = [
      { id: 'proj-alpha', name: '스마트팩토리 MES' },
      { id: 'proj-beta', name: '품질 ERP' },
    ]
    const foundProj = await runMenuCli('menu find 스마트팩토리', { groups, projects, t: k => k, openPage, ...NO_HELP })
    expect(foundProj.content).toContain('proj.proj-alpha')
    expect(foundProj.content).toContain('/p/proj-alpha/dashboard')
    const foundAccount = await runMenuCli('menu find 계정', { groups, projects, t: k => k, openPage, ...NO_HELP })
    expect(foundAccount.content).toContain('global.account')
    expect(findProjectRef(projects, '스마트팩토리')?.id).toBe('proj-alpha')
    expect(findProjectRef(projects, 'proj-beta')?.id).toBe('proj-beta')
    expect(resolveProjectSection('이슈')).toBe('issues')
    expect(resolveProjectSection('작업계획')).toBe('wbs')
    expect(resolveProjectSection('칸반')).toBe('kanban')
    expect(resolveProjectSection(undefined)).toBe('dashboard')
  })

  it('menu_cli help read 는 서버 글을 받아 읽은 절을 helpRefs 로 돌려준다', async () => {
    const helpText = vi.fn(async (kind: 'find' | 'read', arg: string) =>
      kind === 'read' ? `[도움말: 작업 계획 > 진척 입력하기] (/help/${arg.replace(/~\d+$/, '')})\n본문` : '')
    const deps = { groups: HELP_GROUPS, t: (k: string) => k, openPage: vi.fn(), hints: HELP_HINTS, labelOf: HELP_LABEL, helpText }
    const read = await runMenuCli('help read wbs#진척-입력하기', deps)
    expect(helpText).toHaveBeenCalledWith('read', 'wbs#진척-입력하기')
    expect(read.content).toContain('본문')
    expect(read.helpRefs).toEqual(['wbs#진척-입력하기'])
    // 조각(~2)도 절 ref 는 같다
    const piece = await runMenuCli('help read wbs#진척-입력하기~2', deps)
    expect(piece.helpRefs).toEqual(['wbs#진척-입력하기'])
    // 없는 절이면 인용할 것이 없다
    helpText.mockResolvedValueOnce('볼 수 있는 매뉴얼에 그 절이 없습니다.')
    const none = await runMenuCli('help read wbs#없음', deps)
    expect(none.helpRefs).toBeUndefined()
  })

  it('menu_cli help card 는 서버를 부르지 않고 힌트로 카드를 그린다', async () => {
    const helpText = vi.fn(async () => '')
    const deps = { groups: HELP_GROUPS, t: (k: string) => k, openPage: vi.fn(), hints: HELP_HINTS, labelOf: HELP_LABEL, helpText }
    const card = await runMenuCli('help card p.wbs', deps)
    expect(helpText).not.toHaveBeenCalled()
    expect(card.content).toContain('# 작업 계획 (p.wbs)')
    expect(card.content).not.toContain('p.wiki')   // 꺼진 화면(셸에 없음)은 다음 화면에서 뺀다
    const byName = await runMenuCli('help card 작업 계획', deps)
    expect(byName.content).toContain('# 작업 계획 (p.wbs)')
    const off = await runMenuCli('help card p.wiki', deps)   // 힌트는 있어도 셸에 없는 화면
    expect(off.content).toBe('그 화면의 안내가 없습니다. help find 로 찾아 보세요.')
  })

  it('menu_cli help find 는 열 수 없는 화면 줄을 거른다', async () => {
    const lines = ['p.wiki\t위키\t위키 문서', 'p.wbs\t작업 계획\t작업 표', '설정\t주 시작 요일\t프로젝트 설정', '절\t작업 계획 > 진척\thelp read wbs#진척']
    const helpText = vi.fn(async () => lines.join('\n'))
    const deps = { groups: HELP_GROUPS, t: (k: string) => k, openPage: vi.fn(), hints: HELP_HINTS, labelOf: HELP_LABEL, helpText }
    const found = await runMenuCli('help find 문서', deps)
    expect(helpText).toHaveBeenCalledWith('find', '문서')
    // 이 프로젝트 셸에 p.settings 가 없다 — 설정 줄은 관리자가 바꾼다고 고친다(아래 시험)
    expect(found.content.split('\n')).toEqual([lines[1], '설정\t주 시작 요일\t프로젝트 설정(관리자가 바꿉니다)', lines[3]])
    helpText.mockResolvedValueOnce('p.wiki\t위키\t위키 문서')
    const empty = await runMenuCli('help find 위키', deps)
    expect(empty.content).toBe('볼 수 있는 매뉴얼에서 찾지 못했습니다. 다른 말로 한 번 더 찾아 보세요.')
  })

  it('menu_cli help find 설정 줄: 지금 범위에서 그 설정 화면을 못 열면 "관리자가 바꿉니다"로 고치고 읽을 절은 둔다', async () => {
    // 다른 프로젝트의 관리자라 독자 등급은 관리자 장을 보지만, 지금 프로젝트에서는 멤버 — 셸에 p.settings 가 없다
    const lines = [
      '설정\t주 시작 요일\t프로젝트 설정\thelp read project-admin#주-시작-요일',
      '설정\t공용 팀\t워크스페이스 설정\thelp read workspace-admin#공용-팀',
      '설정\t알림\t프로젝트 설정(관리자가 바꿉니다)',
    ]
    const helpText = vi.fn(async () => lines.join('\n'))
    const memberHere = { groups: HELP_GROUPS, t: (k: string) => k, openPage: vi.fn(), hints: HELP_HINTS, labelOf: HELP_LABEL, helpText }
    const rewritten = await runMenuCli('help find 주 시작 요일', memberHere)
    expect(rewritten.content.split('\n')).toEqual([
      '설정\t주 시작 요일\t프로젝트 설정(관리자가 바꿉니다)\thelp read project-admin#주-시작-요일',
      '설정\t공용 팀\t워크스페이스 설정(관리자가 바꿉니다)\thelp read workspace-admin#공용-팀',
      lines[2],   // 서버가 이미 붙인 것은 두 번 붙이지 않는다
    ])

    // 이 프로젝트의 관리자 — 셸에 p.settings 가 있으면 그대로(워크스페이스 설정은 이 범위에서 못 연다)
    const adminGroups: NavGroup[] = [...HELP_GROUPS, { group: 'p.settings', items: [{ id: 'p.settings', href: '/p/p1/settings', label: '설정', icon: 'Settings' }] }]
    const adminHere = { ...memberHere, groups: adminGroups }
    const kept = await runMenuCli('help find 주 시작 요일', adminHere)
    expect(kept.content.split('\n')).toEqual([
      lines[0],
      '설정\t공용 팀\t워크스페이스 설정(관리자가 바꿉니다)\thelp read workspace-admin#공용-팀',
      lines[2],
    ])

    // 워크스페이스 관리자가 워크스페이스 범위에 있으면 워크스페이스 설정 줄은 그대로
    const wsAdmin: NavGroup[] = [{ group: 'ws.ops', items: [{ id: 'ws.settings', href: '/w/a/settings', label: '설정', icon: 'Settings' }] }]
    const wsKept = await runMenuCli('help find 공용 팀', { ...memberHere, groups: wsAdmin })
    expect(wsKept.content.split('\n')[1]).toBe(lines[1])
  })

  it('menu_cli help find 는 라벨을 바꿔 길어져도 1,200자를 줄 단위로 지킨다', async () => {
    const line = (i: number) => `p.wbs\t작업 계획\t작업 표 ${i}\t절 「진척」 = help read wbs#진척-입력하기`
    // 서버가 상한에 맞춰 준 글 — 바꾸기 전에는 1,200자 이하
    const lines: string[] = []
    for (let i = 0; [...lines, line(i)].join('\n').length <= HELP_FIND_MAX; i += 1) lines.push(line(i))
    const helpText = vi.fn(async () => lines.join('\n'))
    const longLabel = (id: string) => (id === 'p.wbs' ? '아주 긴 워크스페이스 덮어쓰기 라벨 '.repeat(3).trim() : HELP_LABEL(id))
    const deps = { groups: HELP_GROUPS, t: (k: string) => k, openPage: vi.fn(), hints: HELP_HINTS, labelOf: longLabel, helpText }
    const found = await runMenuCli('help find 진척', deps)
    expect(found.content.length).toBeLessThanOrEqual(HELP_FIND_MAX)
    const got = found.content.split('\n')
    expect(got.length).toBeLessThan(lines.length)
    // 줄을 반으로 자르지 않는다 — 남은 줄은 모두 온전한 꼴
    for (const [i, l] of got.entries()) expect(l).toBe(line(i).replace('작업 계획', longLabel('p.wbs')))
  })

  it('menu_cli help 는 도움말을 못 불러오면 오류(error: true)로 돌려준다', async () => {
    const helpText = vi.fn(async () => { throw new Error('500') })
    const deps = { groups: HELP_GROUPS, t: (k: string) => k, openPage: vi.fn(), hints: HELP_HINTS, labelOf: HELP_LABEL, helpText }
    for (const cmd of ['help find 진척', 'help read wbs#진척-입력하기']) {
      const out = await runMenuCli(cmd, deps)
      expect(out).toMatchObject({ content: '매뉴얼을 불러오는 중 오류가 발생했습니다.', error: true })
      expect(out.helpRefs).toBeUndefined()
    }
  })

  it('menu_cli menu open·find 는 화면 힌트의 찾는 말(keywords)도 본다', async () => {
    const openPage = vi.fn(async () => ({ ok: true, screen: '{}' }))
    const deps = { groups: HELP_GROUPS, t: (k: string) => k, openPage, hints: HELP_HINTS, labelOf: HELP_LABEL, helpText: vi.fn() }
    const opened = await runMenuCli('menu open 간트', deps)
    expect(opened.error).toBeFalsy()
    expect(openPage).toHaveBeenCalledWith(expect.objectContaining({ id: 'p.wbs' }))
    const found = await runMenuCli('menu find 일정 표', deps)
    expect(found.content).toContain('p.wbs')
  })

  it('code-runner 는 screen.portal · searchMinutes · readMinute · openProject 를 안전하게 호출한다', async () => {
    const portalQuery = vi.fn(async (action: string, params?: Record<string, unknown>) => ({ action, params, ok: true }))
    const openProject = vi.fn(async (ref: string, section?: string) => ({ ok: true, href: `/p/${ref}/${section ?? 'dashboard'}` }))
    const res = await runScreenCode('portal-ops', {
      getPathname: () => '/w/acme/minutes/min-99',
      getScreenTitle: () => '회의록 상세',
      openMenu: async () => ({ ok: false }),
      queryData: async () => '',
      portalQuery,
      openProject,
      getCurrentMinuteId: () => 'min-99',
      wbsCommand: async () => ({ ok: false, message: '' }),
      askConfirm: async () => true,
      isAutoRun: () => false,
      approvedSet: new Set(),
      onChanges: () => {},
      signal: new AbortController().signal,
      openChannel: fakeChannel((toHost, onHost) => {
        onHost(m => {
          const msg = m as Record<string, unknown>
          if (msg.t === 'run') toHost({ t: 'call', id: 1, name: 'portal', args: ['issues', { status: 'open' }] })
          else if (msg.t === 'ret' && msg.id === 1) toHost({ t: 'call', id: 2, name: 'searchMinutes', args: ['결제', { limit: 5 }] })
          else if (msg.t === 'ret' && msg.id === 2) toHost({ t: 'call', id: 3, name: 'readMinute', args: [] })
          else if (msg.t === 'ret' && msg.id === 3) toHost({ t: 'call', id: 4, name: 'openProject', args: ['스마트팩토리', 'issues'] })
          else if (msg.t === 'ret' && msg.id === 4) toHost({ t: 'done', json: JSON.stringify(msg.value) })
        })
      }),
    })
    expect(res.error).toBe(false)
    expect(portalQuery).toHaveBeenNthCalledWith(1, 'issues', { status: 'open' })
    expect(portalQuery).toHaveBeenNthCalledWith(2, 'minutes_search', { limit: 5, query: '결제' })
    expect(portalQuery).toHaveBeenNthCalledWith(3, 'minute_detail', { minuteId: 'min-99' })
    expect(openProject).toHaveBeenCalledWith('스마트팩토리', 'issues')
  })

  it('code-runner 는 confirm 단추를 확인 카드로 묻고, autoRun 이 켜지면 바로 누르며, undo 를 기록한다', async () => {
    let status = 'open'
    const pressed = vi.fn(() => ({ ok: true, message: '저장되었습니다.' }))
    const off = screenOpsStore.register(Symbol('test'), () => ({
      screenId: 'issues',
      title: '이슈',
      getButtons: () => [{ id: 'save', label: '저장', kind: 'confirm' }],
      fillField: (_f, k, v) => {
        const before = status
        status = String(v)
        return { ok: true, message: 'ok', changes: [{ label: k, before, after: status, undo: () => { status = before } }] }
      },
      pressButton: pressed,
    }))
    try {
      const askConfirm = vi.fn(async () => false)
      const changes: unknown[] = []
      const resDenied = await runScreenCode('fill+press', {
        getPathname: () => '/p/p1/issues',
        getScreenTitle: () => '이슈',
        openMenu: async () => ({ ok: false }),
        queryData: async () => '',
        wbsCommand: async () => ({ ok: false, message: '' }),
        askConfirm,
        isAutoRun: () => false,
        approvedSet: new Set(),
        onChanges: c => changes.push(...c),
        signal: new AbortController().signal,
        openChannel: fakeChannel((toHost, onHost) => {
          onHost(m => {
            const msg = m as Record<string, unknown>
            if (msg.t === 'run') toHost({ t: 'call', id: 1, name: 'fillField', args: ['form', '상태', 'closed'] })
            else if (msg.t === 'ret' && msg.id === 1) toHost({ t: 'call', id: 2, name: 'press', args: ['저장', { why: '종료 처리' }] })
            else if (msg.t === 'ret' && msg.id === 2) toHost({ t: 'fail', error: String(msg.error) })
          })
        }),
      })
      expect(askConfirm).toHaveBeenCalledTimes(1)
      expect(pressed).not.toHaveBeenCalled()
      expect(resDenied.error).toBe(true)
      expect(status).toBe('closed')
      // undo 로 복구
      const firstChange = changes[0] as { undo?: () => void }
      firstChange.undo?.()
      expect(status).toBe('open')

      // autoRun ON 이면 확인 카드 없이 즉시 누른다
      const askConfirm2 = vi.fn(async () => false)
      const resAuto = await runScreenCode('press-auto', {
        getPathname: () => '/p/p1/issues',
        getScreenTitle: () => '이슈',
        openMenu: async () => ({ ok: false }),
        queryData: async () => '',
        wbsCommand: async () => ({ ok: false, message: '' }),
        askConfirm: askConfirm2,
        isAutoRun: () => true,
        approvedSet: new Set(),
        onChanges: () => {},
        signal: new AbortController().signal,
        openChannel: fakeChannel((toHost, onHost) => {
          onHost(m => {
            const msg = m as Record<string, unknown>
            if (msg.t === 'run') toHost({ t: 'call', id: 1, name: 'press', args: ['저장'] })
            else if (msg.t === 'ret') toHost({ t: 'done', json: JSON.stringify(msg.value) })
          })
        }),
      })
      expect(askConfirm2).not.toHaveBeenCalled()
      expect(pressed).toHaveBeenCalledTimes(1)
      expect(resAuto.error).toBe(false)
    } finally {
      off()
    }
  })

  it('runAgentTurn 은 도구 호출 뒤 최종 답과 추천 질문을 반환한다', async () => {
    const step = vi.fn()
      .mockResolvedValueOnce({
        text: '', finish: 'tool', thinking: false, modelLabel: 'm1', remainingToday: 499,
        toolCalls: [{ id: 'c1', name: 'menu_cli', input: { command: 'menu list' } }],
      })
      .mockResolvedValueOnce({
        text: '메뉴는 이슈가 있습니다.\n<<<FOLLOWUPS>>>["이슈 열어줘"]',
        finish: 'stop', thinking: false, modelLabel: 'm1', remainingToday: 498, toolCalls: [],
      })
    const out = await runAgentTurn('메뉴 뭐 있어?', {
      step,
      runMenu: async () => ({ content: '- p.issues: 이슈' }),
      runCode: async () => ({ content: '' }),
      describe: () => '{"title":"홈"}',
      history: [],
      signal: new AbortController().signal,
    })
    expect(out.kind).toBe('answer')
    expect(out.text).toBe('메뉴는 이슈가 있습니다.')
    expect(out.suggestions).toEqual(['이슈 열어줘'])
    expect(step).toHaveBeenCalledTimes(2)
  })

  it('질문 메시지는 [화면 설명] 뒤에 [화면 목록]·[지금 화면 안내]를, 화면 이동 결과는 새 화면 카드만 싣는다', async () => {
    const step = vi.fn()
      .mockResolvedValueOnce({
        text: '', finish: 'tool', thinking: false, modelLabel: 'm1', remainingToday: 9,
        toolCalls: [{ id: 'c1', name: 'menu_cli', input: { command: 'menu open p.issues' } }],
      })
      .mockResolvedValueOnce({ text: '열었습니다.', finish: 'stop', thinking: false, modelLabel: 'm1', remainingToday: 8, toolCalls: [] })
    const issuesHint: ScreenHint = { id: 'p.issues', chapter: 'issues', desc: '이슈 목록', keywords: [], notFor: [], next: [], tasks: [], sections: [], terms: {}, guides: [] }
    const hints = [...HELP_HINTS, issuesHint]
    const payload = { hints, groups: HELP_GROUPS, labelOf: HELP_LABEL }
    const openPage = vi.fn(async (entry: { href: string }) => ({
      ok: true,
      screen: openedScreenPayload({ ...payload, screenId: screenIdForHref(entry.href, HELP_GROUPS), screenJson: '{"title":"이슈"}' }),
    }))
    const out = await runAgentTurn('이슈 화면 열어줘', {
      step,
      runMenu: cmd => runMenuCli(cmd, { groups: HELP_GROUPS, t: k => k, openPage, hints, labelOf: HELP_LABEL, helpText: vi.fn() }),
      runCode: async () => ({ content: '' }),
      describe: () => questionScreenPayload({ ...payload, screenId: 'p.wbs', screenJson: '{"title":"작업 계획"}' }),
      history: [],
      signal: new AbortController().signal,
    })
    expect(out.kind).toBe('answer')
    const first = step.mock.calls[0][0] as { role: string; text?: string }[]
    const asked = first.at(-1)!.text!
    expect(asked.split(SCREEN_MARKER)[0]).toBe('이슈 화면 열어줘')
    const screen = asked.split(SCREEN_MARKER)[1]
    expect(screen.startsWith(HINT_INDEX_MARK)).toBe(true)
    expect(screen).toContain(`${HINT_CARD_MARK}\n# 작업 계획 (p.wbs)`)
    expect(screen.endsWith('{"title":"작업 계획"}')).toBe(true)

    const second = step.mock.calls[1][0] as { role: string; toolResults?: { content: string }[] }[]
    const result = second.at(-1)!.toolResults![0].content
    expect(result).toContain(`${HINT_CARD_MARK}\n# 이슈 (p.issues)`)
    expect(result).not.toContain(HINT_INDEX_MARK)
  })

  it('runAgentTurn 은 이 턴에 help read 하지 않은 절의 도움말 링크를 글자로 바꾼다', async () => {
    const step = vi.fn()
      .mockResolvedValueOnce({
        text: '', finish: 'tool', thinking: false, modelLabel: 'm1', remainingToday: 9,
        toolCalls: [{ id: 'c1', name: 'menu_cli', input: { command: 'help read wbs#진척-입력하기' } }],
      })
      .mockResolvedValueOnce({
        text: '진척은 표에서 입력합니다.\n[도움말: 작업 계획 > 진척 입력하기](/help/wbs#진척-입력하기)\n[도움말: 작업 계획 > 일정 바꾸기](/help/wbs#일정-바꾸기)',
        finish: 'stop', thinking: false, modelLabel: 'm1', remainingToday: 8, toolCalls: [],
      })
    const out = await runAgentTurn('진척 어떻게 넣어?', {
      step,
      runMenu: async () => ({ content: '[도움말: 작업 계획 > 진척 입력하기] (/help/wbs#진척-입력하기)\n본문', helpRefs: ['wbs#진척-입력하기'] }),
      runCode: async () => ({ content: '' }),
      describe: () => '{}',
      history: [],
      signal: new AbortController().signal,
    })
    expect(out.text).toBe('진척은 표에서 입력합니다.\n[도움말: 작업 계획 > 진척 입력하기](/help/wbs#진척-입력하기)\n도움말: 작업 계획 > 일정 바꾸기')
    expect(out.record.answer).toBe(out.text)

    // 읽은 절이 없는 턴: 모든 절 링크가 글자로
    const lone = await runAgentTurn('일정은?', {
      step: vi.fn().mockResolvedValueOnce({ text: '[일정](/help/wbs#일정-바꾸기) 참고', finish: 'stop', thinking: false, modelLabel: 'm1', remainingToday: 7, toolCalls: [] }),
      runMenu: async () => ({ content: '' }),
      runCode: async () => ({ content: '' }),
      describe: () => '{}',
      history: [],
      signal: new AbortController().signal,
    })
    expect(lone.text).toBe('일정 참고')
  })

  it('시스템 지시문은 고정 글이고 help 세 명령과 화면 안내 규칙을 담는다', () => {
    for (const s of ['help find <말>', 'help card <화면id>', 'help read <장>#<절id>', '[화면 목록]', '[지금 화면 안내]', '매뉴얼에 없습니다']) {
      expect(AGENT_SYSTEM_PROMPT).toContain(s)
    }
    // [화면 목록]에 없는 화면은 지금 열 수 없다 — 그쪽으로 보내지 말고 관리자에게 요청하게 한다
    expect(AGENT_SYSTEM_PROMPT).toMatch(/\[화면 목록\]에 없는 메뉴 화면\(ws\.\*·p\.\* 코드\)은 지금 열 수 없다[^\n]*관리자에게/)
    // 내 계정 같은 공통 화면(menu list 의 global.*)은 [화면 목록]에 없어도 열 수 있다 — 비밀번호 질문을 관리자에게 돌리지 않게
    expect(AGENT_SYSTEM_PROMPT).toMatch(/내 계정 같은 공통 화면은[^\n]*열 수 있다/)
    // menu find 는 이름만이 아니라 화면의 찾는 말과 정확히 같은 것도 찾는다
    expect(AGENT_SYSTEM_PROMPT).toMatch(/- menu find <말>: [^\n]*찾는 말/)
    // 날짜·사용자·워크스페이스처럼 바뀌는 값이 없다(프리픽스 캐시)
    expect(AGENT_SYSTEM_PROMPT).not.toMatch(/\d{4}-\d{2}-\d{2}/)
    expect(AGENT_SYSTEM_PROMPT).not.toContain('${')
    const menu = AGENT_TOOLS.find(t => t.name === 'menu_cli')!
    expect(JSON.stringify(menu.parameters)).toContain('help read')
  })

  it('시스템 지시문은 WBS 를 바꾸기 전에 최하위 작업을 모두 읽게 하는 규칙과 leaves 도구 설명을 담는다', () => {
    // 규칙 1 — 바꾸기 전에 최하위 확인, 바꾸는 것은 최하위뿐
    expect(AGENT_SYSTEM_PROMPT).toContain('- WBS 작업을 바꾸라는 말은 바꾸기 전에 대상의 최하위 작업을 확인한다. 바꾸는 것은 최하위 작업뿐이고, 상위 작업의 실적·진척은 하위에서 계산되니 직접 바꾸지 않는다.')
    // 규칙 2 — 실적·완료·일정은 wbsCommand 에 이름 그대로(그 확인 카드가 확인이다)
    expect(AGENT_SYSTEM_PROMPT).toContain('- 실적·완료·일정은 screen.wbsCommand(명령)에 작업 이름을 그대로 넣는다. 상위 작업 이름이면 최하위 작업 목록이 든 확인 카드가 뜨고 그 카드가 확인이므로, 미리 leaves 로 읽거나 채팅에서 따로 묻지 않는다.')
    // 규칙 3 — 담당·단계·위임은 leaves 로 다 읽고 목록을 보인 뒤, 접힌 줄은 화면만 믿지 않는다
    expect(AGENT_SYSTEM_PROMPT).toContain(`- 담당·단계·위임처럼 화면에서 직접 바꾸는 일은 먼저 screen.portal('wbs', { mode: 'leaves', itemId 또는 query })로 최하위 작업을 모두 읽고, 바꿀 작업 목록(이름·바꿀 값)을 답에 보인 뒤 진행한다. 저장 단추의 확인 카드가 따로 뜨므로 채팅에서 "진행할까요?"를 다시 묻지 않는다. 화면 표에 접힌 줄이나 "외 N개"가 있으면 화면에 보이는 줄만 믿지 않는다.`)
    // 규칙 4 — 모호(후보)·대상 없음·truncated
    expect(AGENT_SYSTEM_PROMPT).toContain('- leaves 결과가 ambiguous 로 후보(candidates)를 주면 임의로 고르지 말고 show_ui PickList 로 어느 작업인지 묻고, 고른 id 를 itemId 로 다시 leaves 한다. 대상이 없다는 경고면 아무것도 바꾸지 말고 그렇게 알린다. truncated 면 범위를 좁혀 달라고 한다.')
    // 규칙 5 — wbsCommand 의 후보 여럿(되묻기)도 임의로 고르지 않는다
    expect(AGENT_SYSTEM_PROMPT).toContain('- screen.wbsCommand 가 후보 여러 개를 주면 임의로 고르지 말고 show_ui PickList 로 어느 작업인지 묻고, 고른 작업의 정확한 이름으로 다시 screen.wbsCommand 한다.')
    // 도구 설명 — portal wbs 의 mode 목록에 leaves, wbsCommand 줄에 상위 이름 확인 카드
    expect(AGENT_SYSTEM_PROMPT).toMatch(/· wbs: \{[^\n]*mode\?: '[^\n]*'leaves'/)
    expect(AGENT_SYSTEM_PROMPT).toMatch(/- screen\.wbsCommand\(command\):[^\n]*상위 작업 이름을 주면 최하위 작업 목록 확인 카드가 뜬다/)
    // 고정 글 — 값 끼워 넣기(${})가 새 규칙에 없다(상수 MAX_STEPS·ANSWER_LANGUAGE_RULE 만 모듈 로드 때 끼워지고 호출마다 같다)
    const src = fs.readFileSync(path.join(process.cwd(), 'src/lib/ai/agent/prompt.ts'), 'utf8')
    const leafLines = src.split('\n').filter((l) => l.includes("mode: 'leaves'"))
    expect(leafLines.length).toBeGreaterThan(0)
    for (const l of leafLines) expect(l).not.toContain('${')
  })
})
