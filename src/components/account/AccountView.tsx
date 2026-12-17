'use client'

import { useMemo, useState } from 'react'
import { KeyRound, Mail, User as UserIcon } from 'lucide-react'
import { PageFrame } from '@/components/app/PageFrame'
import { PageHeader } from '@/components/app/PageHeader'
import type { UiPrefs } from '@/lib/domain/types'
import type { WorkspaceNotifyOff } from '@/lib/notify/workspaceOff'
import { WorkspacePrefsSection } from './WorkspacePrefsSection'
import { NotifPrefsSection } from './NotifPrefsSection'
import { ChangePasswordModal } from '@/components/account/ChangePasswordModal'
import { MyTokensSection } from '@/components/account/MyTokensSection'
import { useLocale } from '@/components/providers/LocaleProvider'
import { accountScreenAdapter, useScreenOps } from '@/lib/screen-ops'

/**
 * 내 계정 — 결정 D. 구획: 프로필 정보 · 비밀번호 변경 · 알림 유형 토글(SPU1, 개정 §4.10) · PAT 발급/관리.
 * '화면' 카드(언어·테마 선택)는 한국어 전용·라이트 전용 결정(2026-10-10)으로 남는 항목이 없어 카드째 뺐다.
 * HeaderChrome 드롭다운의 비밀번호 변경 진입은 이 화면으로 이동했다(ChangePasswordModal 재사용).
 */
export function AccountView({ assistantSettings, email, displayName, projects, currentWorkspace = null, currentWorkspaceError = false, startPage = null, projectsView, tokenWorkspaces = [], tokenWorkspaceError = false, notif = {}, workspaceOff = {} }: {
  assistantSettings?: React.ReactNode
  email: string | null
  displayName: string | null
  projects: { id: string; name: string; workspace_id?: string }[]
  tokenWorkspaces?: { id: string; name: string }[]
  tokenWorkspaceError?: boolean
  currentWorkspace?: { id: string; name: string } | null
  currentWorkspaceError?: boolean
  startPage?: UiPrefs['startPage'] | null
  projectsView?: 'rows' | 'cards'
  /** 계정 키 notif(알림 유형 → 켜짐). null = 조회 실패 — 토글을 열지 않는다 */
  notif?: Record<string, boolean> | null
  /** 소속 워크스페이스가 정책으로 끈 유형 — 토글 옆 안내용(개인 토글의 조작은 막지 않는다) */
  workspaceOff?: WorkspaceNotifyOff
}) {
  const [pwOpen, setPwOpen] = useState(false)
  const { t } = useLocale()
  const accountAdapter = useMemo(
    () => accountScreenAdapter({
      displayName,
      email,
      workspaceName: currentWorkspace?.name ?? null,
      projectCount: projects.length,
      openPasswordModal: () => setPwOpen(true),
    }),
    [displayName, email, currentWorkspace?.name, projects.length],
  )
  useScreenOps(accountAdapter)

  return (
    <PageFrame header={<PageHeader title={t('account.title')} />}>
      <div className="w-full min-w-0 max-w-full space-y-6 pb-6">
        <div className="card p-5 sm:p-6">
          <h2 className="mt-0.5 text-sm font-semibold text-fg">{t('account.profile')}</h2>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div className="flex items-center gap-2.5 rounded-xl border border-border bg-surface-subtle px-3.5 py-3">
              <UserIcon className="h-4 w-4 text-fg-muted" />
              <div className="min-w-0">
                <div className="text-meta text-fg-secondary">{t('account.name')}</div>
                <div className="truncate text-sm text-fg">{displayName ?? '—'}</div>
              </div>
            </div>
            <div className="flex items-center gap-2.5 rounded-xl border border-border bg-surface-subtle px-3.5 py-3">
              <Mail className="h-4 w-4 text-fg-muted" />
              <div className="min-w-0">
                <div className="text-meta text-fg-secondary">{t('account.email')}</div>
                <div className="truncate text-sm text-fg">{email ?? '—'}</div>
              </div>
            </div>
          </div>
          <button onClick={() => setPwOpen(true)} className="btn btn-ghost mt-4">
            <KeyRound className="h-4 w-4" />{t('account.pw.change')}
          </button>
        </div>

        <WorkspacePrefsSection key={currentWorkspace?.id ?? 'none'} currentWorkspace={currentWorkspace} currentWorkspaceError={currentWorkspaceError} startPage={startPage} projectsView={projectsView} />

        {assistantSettings && <div className="card px-5">{assistantSettings}</div>}

        <NotifPrefsSection notif={notif} workspaceOff={workspaceOff} />

        <MyTokensSection projects={projects} workspaces={tokenWorkspaces} currentWorkspaceId={currentWorkspace?.id} workspaceError={tokenWorkspaceError} />

        <ChangePasswordModal open={pwOpen} onClose={() => setPwOpen(false)} />
      </div>
    </PageFrame>
  )
}
