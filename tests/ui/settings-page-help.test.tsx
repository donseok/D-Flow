// @vitest-environment jsdom
// 설정 화면의 도움말 배선(스펙 2026-12-16) — 관리자가 보는 화면을 통째로 그려 주제가 빠짐없이, 한 번씩, 물음표·설명 자리와 함께 있는지 본다.
// 편집기는 mock 하지 않는다(도움말 자리가 편집기 안에 있는 것이 많다). 데이터 조회만 막는다.
import type { ReactElement, ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeAdminActor } from '../fixtures/actor'
import { makeProjectConfig } from '../helpers/projectConfigFixture'
import { HELP_TOPICS, helpBodyId, type HelpTopicId } from '@/lib/settings/helpTopics'

// jsdom의 클라이언트 렌더는 비동기 서버 컴포넌트를 직접 실행할 수 없다.
vi.mock('@/components/settings/AssistantModelSetting', () => ({ AssistantModelSetting: () => null }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/teams/source', async () => (await import('../helpers/teams-source-mock')).teamsSourceMock())
vi.mock('@/lib/data/projectSetup', () => ({ loadProjectSetupSteps: vi.fn(async () => null) }))
vi.mock('@/lib/authz', () => ({ getActorForView: vi.fn(async () => makeAdminActor('p1')), getActorViewState: async () => ({ actor: makeAdminActor('p1'), degraded: false }) }))
vi.mock('@/lib/authz/visibility', () => ({ getHiddenProjectIds: async () => new Set<string>() }))
vi.mock('@/lib/data/wbs', () => ({ getComputedWbs: vi.fn(async () => ({ items: [], holidays: [] })) }))
vi.mock('@/app/actions/project', () => ({ listProjects: vi.fn(async () => [{ id: 'p1', name: 'Acme', start_date: null, end_date: null }]), setBaseDate: vi.fn() }))
vi.mock('@/app/actions/llmConfig', () => ({ getLlmConfig: vi.fn(async () => ({ error: 'x' })) }))
vi.mock('@/app/actions/settings', () => ({ listSettingsHistory: vi.fn(async () => ({ ok: true, rows: [], nextBefore: null })) }))
vi.mock('@/app/actions/settingsPreview', () => ({}))
vi.mock('@/app/actions/projectTeams', () => ({}))
vi.mock('@/app/actions/projectAreas', () => ({}))
vi.mock('@/app/actions/vocab', () => ({}))
vi.mock('@/app/actions/forms', () => ({}))
vi.mock('@/app/actions/assistant', () => ({}))
vi.mock('@/lib/settings/projectConfig', () => ({ getProjectConfig: vi.fn(async () => makeProjectConfig({ 'core.level_labels': ['P'] }, { projectId: 'p1', workspaceId: 'ws-1' })) }))
vi.mock('@/lib/settings/workspaceConfig', () => ({ getWorkspaceConfig: vi.fn(async () => ({ keys: { 'modules.allowed': { status: 'set', value: ['agents'] } } })) }))
vi.mock('@/lib/settings/workspacePageAccess', () => ({ workspacePageAccess: vi.fn() }))
vi.mock('@/app/actions/authzEvents', () => ({ listAuthzEvents: vi.fn(async () => ({ ok: true, rows: [], nextBefore: null })) }))
vi.mock('@/app/actions/mailSettings', () => ({ getWorkspaceMailSettings: vi.fn(async () => ({ ok: true, settings: null, status: { source: 'none' }, passwordSetBy: null, passwordSetAt: null, passwordSetterIsAdmin: null })) }))
vi.mock('@/app/actions/platformWorkspaces', () => ({}))
vi.mock('@/lib/settings/workspaceLinks', () => ({ manageableWorkspaceLinks: vi.fn(async () => []) }))
vi.mock('@/lib/ai/health', () => ({ assistantIndexStatus: vi.fn(async () => ({ freshness: 'disabled', indexed: 0 })) }))
vi.mock('@/lib/supabase/server', () => {
  const q: Record<string, unknown> = {}
  for (const m of ['select', 'eq', 'in']) q[m] = () => q
  q.order = async () => ({ data: [], error: null })
  return { createServerClient: vi.fn(async () => ({ from: () => q })) }
})
vi.mock('next/navigation', () => ({ redirect: vi.fn(() => { throw new Error('NEXT_REDIRECT') }), useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock('next/link', () => ({ default: ({ children }: { children: ReactNode }) => children }))
vi.mock('@/components/app/ProjectPageShell', () => ({ ProjectPageShell: ({ children }: { children: ReactNode }) => children }))

import { getProjectConfig } from '@/lib/settings/projectConfig'
import { ToastProvider } from '@/components/ui/Toast'
import { workspacePageAccess } from '@/lib/settings/workspacePageAccess'
import { getWorkspaceConfig } from '@/lib/settings/workspaceConfig'
import { getWorkspaceMailSettings } from '@/app/actions/mailSettings'
import { WORKSPACE_SETTINGS } from '@/lib/settings/registry'
import { resolveKeys } from '@/lib/settings/resolve'
import { CAL_FIELDS_UTC_SUN } from '../helpers/calendarFixture'
import WorkspaceSettingsPage from '@/app/(app)/w/[slug]/settings/page'
import ProjectSettingsPage from '@/app/(app)/p/[projectId]/settings/page'

const dom = (ui: ReactElement) => { const d = document.createElement('div'); d.innerHTML = renderToStaticMarkup(<ToastProvider>{ui}</ToastProvider>); return d }
const idsOf = (scope: 'project' | 'workspace') => (Object.keys(HELP_TOPICS) as HelpTopicId[]).filter((id) => id.startsWith(`${scope}.`)).sort()
/** 주제마다 하나씩 — 표식·물음표·설명 자리. 물음표와 설명은 그 주제의 것이어야 한다(안쪽 주제의 것을 세지 않는다) */
function wired(root: HTMLElement) {
  const own = (el: Element, sel: string) => [...el.querySelectorAll(sel)].filter((x) => x.closest('[data-help-topic]') === el)
  return [...root.querySelectorAll<HTMLElement>('[data-help-topic]')].map((el) => {
    const id = el.dataset.helpTopic as HelpTopicId
    expect(own(el, '[data-help-button]'), `${id} 의 물음표`).toHaveLength(1)
    expect(own(el, '[data-help-box]').map((b) => b.id), `${id} 의 설명 자리`).toEqual([helpBodyId(id)])
    expect(own(el, 'h1 [data-help-button], h2 [data-help-button], h3 [data-help-button], label [data-help-button], legend [data-help-button]'), `${id} — 이름 요소 안의 단추`).toHaveLength(0)
    return id
  }).sort()
}
/** aria-describedby 가 도움말을 가리키면 그 요소가 있어야 한다 */
function describedByResolves(root: HTMLElement) {
  for (const el of root.querySelectorAll('[aria-describedby]'))
    for (const id of el.getAttribute('aria-describedby')!.split(' ').filter((x) => x.startsWith('help-'))) expect(root.querySelector(`[id="${id}"]`), id).not.toBeNull()
}

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}) })

describe('프로젝트 설정', () => {
  it('관리자 화면에 프로젝트 주제가 빠짐없이 한 번씩 있다', async () => {
    const root = dom(await ProjectSettingsPage({ params: Promise.resolve({ projectId: 'p1' }) }) as ReactElement)
    expect(wired(root)).toEqual(idsOf('project'))
    describedByResolves(root)
  })
  it('설정 값이 손상돼 편집기 대신 안내가 나와도 설명 자리는 있다 — 옆 칸이 비지 않는다', async () => {
    vi.mocked(getProjectConfig).mockResolvedValueOnce(makeProjectConfig({ 'core.level_labels': 5, 'issues.id_policy': 'bad', 'workflow.stage_credits': 'bad', 'views.default': 1 }, { projectId: 'p1', workspaceId: 'ws-1' }))
    const root = dom(await ProjectSettingsPage({ params: Promise.resolve({ projectId: 'p1' }) }) as ReactElement)
    expect(root.querySelector('[data-level-label]')).toBeNull()
    expect(wired(root)).toEqual(idsOf('project'))
  })
})

describe('승인 그림의 단계 이름', () => {
  it('저장된 단계 이름이 화면에서 그림까지 이어진다', async () => {
    const values = { 'core.level_labels': ['P'], 'workflow.wbs_stage_labels': { im: '확인 요청' } }
    vi.mocked(getProjectConfig).mockResolvedValueOnce(makeProjectConfig(values, { projectId: 'p1', workspaceId: 'ws-1' }))
    const page = await ProjectSettingsPage({ params: Promise.resolve({ projectId: 'p1' }) }) as ReactElement
    const { LocaleProvider } = await import('@/components/providers/LocaleProvider')
    const { fireEvent, render } = await import('../shell/_dom')
    const r = render(<LocaleProvider><ToastProvider>{page}</ToastProvider></LocaleProvider>)
    fireEvent.click(r.container.querySelector('[data-help-topic="project.approval-steps"] [data-help-button]')!)
    expect(r.container.querySelector('[data-help-topic="project.approval-steps"] figure')!.textContent).toContain('확인 요청')
    r.unmount()
  })
})

describe('작업 계획 기본 보기의 그림', () => {
  it('칸반이 꺼졌는데 보드로 저장돼 있으면 실제로 열리는 표를 그린다 — 편집기의 안내와 같은 말', async () => {
    const { HelpField, HelpButton } = await import('@/components/settings/help/HelpTopic')
    const { ViewsDefaultEditor } = await import('@/components/settings/ViewsDefaultEditor')
    const { LocaleProvider } = await import('@/components/providers/LocaleProvider')
    const { fireEvent, render } = await import('../shell/_dom')
    const open = (kanbanOn: boolean) => {
      const r = render(<LocaleProvider><HelpField topic="project.views-default"><HelpButton /><ViewsDefaultEditor projectId="p1" revision={1} initial={{ wbs: 'board' }} kanbanOn={kanbanOn} /></HelpField></LocaleProvider>)
      fireEvent.click(r.container.querySelector('[data-help-button]')!)
      const caption = r.container.querySelector('figcaption')!.textContent
      r.unmount(); return caption
    }
    expect(open(true)).toBe('작업 계획을 처음 열면 「보드」 보기가 나옵니다.')
    expect(open(false)).toBe('작업 계획을 처음 열면 「표」 보기가 나옵니다.')
  })
})

describe('워크스페이스 설정', () => {
  const draw = async (isSuperuser: boolean, values: Record<string, unknown> = {}) => {
    vi.mocked(workspacePageAccess).mockResolvedValueOnce({ id: 'ws-1', slug: 'alpha', name: 'Alpha', isSuperuser, isAdmin: true } as never)
    vi.mocked(getWorkspaceConfig).mockResolvedValueOnce({
      workspaceId: 'ws-1', revision: 1, schemaVersion: 1, schemaAhead: false, unknownKeys: [], ...CAL_FIELDS_UTC_SUN,
      keys: resolveKeys({ scope: 'workspace', id: 'ws-1', values, defs: WORKSPACE_SETTINGS, env: { NODE_ENV: 'test' } }).keys,
    } as never)
    return dom(await WorkspaceSettingsPage({ params: Promise.resolve({ slug: 'alpha' }) }) as ReactElement)
  }
  it('플랫폼 관리자 화면에 워크스페이스 주제가 빠짐없이 한 번씩 있다', async () => {
    const root = await draw(true, { 'modules.allowed': ['agents'] })
    expect(wired(root)).toEqual(idsOf('workspace')); describedByResolves(root)
  })
  it('쓸 수 있는 기능의 범위는 플랫폼 관리자에게만 있다', async () => {
    expect(wired(await draw(false))).toEqual(idsOf('workspace').filter((id) => id !== 'workspace.modules-allowed'))
  })
  it('값이 손상되거나 메일 설정을 못 읽어도 설명 자리는 있다', async () => {
    vi.mocked(getWorkspaceMailSettings).mockResolvedValueOnce({ ok: false, error: 'x' } as never)
    const bad = Object.fromEntries(Object.keys(WORKSPACE_SETTINGS).map((k) => [k, 12345]))
    expect(wired(await draw(true, bad))).toEqual(idsOf('workspace'))
  })
})
