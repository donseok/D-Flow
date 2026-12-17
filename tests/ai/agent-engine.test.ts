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
    const found = await runMenuCli('menu find 이슈', { groups, t: k => k, openPage, searchHelp: async () => [] })
    expect(found.content).toContain('p.issues')
    const opened = await runMenuCli('menu open p.issues', { groups, t: k => k, openPage, searchHelp: async () => [] })
    expect(opened.error).toBeFalsy()
    expect(openPage).toHaveBeenCalledTimes(1)
    const missing = await runMenuCli('menu open secret.admin', { groups, t: k => k, openPage, searchHelp: async () => [] })
    expect(missing.error).toBe(true)

    // 접근 가능한 프로젝트 + 내 계정·도움말 노출 및 프로젝트 섹션 해석
    const projects = [
      { id: 'proj-alpha', name: '스마트팩토리 MES' },
      { id: 'proj-beta', name: '품질 ERP' },
    ]
    const foundProj = await runMenuCli('menu find 스마트팩토리', { groups, projects, t: k => k, openPage, searchHelp: async () => [] })
    expect(foundProj.content).toContain('proj.proj-alpha')
    expect(foundProj.content).toContain('/p/proj-alpha/dashboard')
    const foundAccount = await runMenuCli('menu find 계정', { groups, projects, t: k => k, openPage, searchHelp: async () => [] })
    expect(foundAccount.content).toContain('global.account')
    expect(findProjectRef(projects, '스마트팩토리')?.id).toBe('proj-alpha')
    expect(findProjectRef(projects, 'proj-beta')?.id).toBe('proj-beta')
    expect(resolveProjectSection('이슈')).toBe('issues')
    expect(resolveProjectSection('작업계획')).toBe('wbs')
    expect(resolveProjectSection('칸반')).toBe('kanban')
    expect(resolveProjectSection(undefined)).toBe('dashboard')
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
})
