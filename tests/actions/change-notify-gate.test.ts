// 변화관리 안내 메일(notifyChangePostSaved) — 관문 순서(범위 → 멤버 가드 → 모듈 → 입력 → 글 → 작성자/관리자), 구성원 수신자는 서버가 명단에서
// 다시 읽는다(다른 프로젝트·명단 밖 id 는 버린다), 추가 수신 이메일 상한·형식, 트랜스포트 미설정, 발송 성공·거절 보고.
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { getTransport, send } = vi.hoisted(() => {
  const send = vi.fn()
  return {
    send,
    getTransport: vi.fn<(opts: { workspaceId: string | null; fromName?: string }) => Promise<unknown>>(async () => ({ ok: true, send })),
  }
})
const { requireProjectMember, resolveScope } = vi.hoisted(() => ({ requireProjectMember: vi.fn(), resolveScope: vi.fn() }))
const { getChangePost, getProjectRoster, getSession } = vi.hoisted(() => ({
  getChangePost: vi.fn(), getProjectRoster: vi.fn(), getSession: vi.fn(),
}))
vi.mock('@/lib/auth', () => ({ getSession }))
vi.mock('@/lib/authz', () => ({ requireProjectMember, resolveScope }))
vi.mock('@/lib/data/changes', () => ({ getChangePost }))
vi.mock('@/lib/data/members', () => ({ getProjectRoster }))
vi.mock('@/lib/mail/transport', () => ({ getTransport }))
vi.mock('@/lib/settings/displayBranding', () => ({
  loadDisplayBranding: vi.fn(async () => ({ productName: 'D\'Flow', mailFromName: '한빛 변화관리' })),
}))

import { requireModule } from '@/lib/modules/gate'
import { notifyChangePostSaved } from '@/app/actions/changeNotify'
import { makeAdminActor, makeMemberActor } from '../fixtures/actor'
import { makeRosterMember } from '../fixtures/rosterMember'
import { ERR_MODULE_DISABLED } from '@/lib/authz/errors'

const PID = '11111111-1111-4111-8111-111111111111'
const POST = '22222222-2222-4222-8222-222222222222'
const M1 = '33333333-3333-4333-8333-000000000001'
const M2 = '33333333-3333-4333-8333-000000000002'
const M3 = '33333333-3333-4333-8333-000000000003'
const FOREIGN = '33333333-3333-4333-8333-0000000000ff'

const MEMBER = makeMemberActor(PID, [], { userId: 'u-author' })
const ADMIN = makeAdminActor(PID, { userId: 'u-admin' })

const ROSTER = [
  makeRosterMember({ id: M1, projectId: PID, name: '박영희', email: 'y@example.com' }),
  makeRosterMember({ id: M2, projectId: PID, name: '최지훈', email: 'j@example.com' }),
  makeRosterMember({ id: M3, projectId: PID, name: '이민수', email: null }),
]

function post(createdBy: string | null = 'u-author') {
  return {
    ok: true, post: {
      id: POST, title: '출하 검사 기준 변경', body: '검사 항목을 줄입니다.', version: 1,
      createdAt: '2026-12-21T00:00:00Z', createdBy, createdByName: '김철수', updatedAt: null, updatedByName: null,
      files: [{ id: 'f1', name: 'a.png', size: 1, mime: 'image/png', preview: true }],
    },
  }
}

beforeEach(() => {
  getTransport.mockClear(); send.mockReset()
  requireProjectMember.mockReset(); requireProjectMember.mockResolvedValue({ ok: true, actor: MEMBER })
  resolveScope.mockReset(); resolveScope.mockResolvedValue({ ok: true, projectId: PID, workspaceId: 'w1' })
  getChangePost.mockReset(); getChangePost.mockResolvedValue(post())
  getProjectRoster.mockReset(); getProjectRoster.mockResolvedValue({ ok: true, rows: ROSTER })
  getSession.mockReset(); getSession.mockResolvedValue({ id: 'u-author', email: 'author@example.com', user_metadata: {} })
  send.mockResolvedValue({ rejected: [] })
})

describe('notifyChangePostSaved — 관문', () => {
  it('글 id 모양이 아니면 범위 조회도 하지 않는다', async () => {
    const res = await notifyChangePostSaved('../x', 'created', [M1], [])
    expect(res).toMatchObject({ ok: false, sentTo: [], skipped: [] })
    expect(resolveScope).not.toHaveBeenCalled()
    expect(getTransport).not.toHaveBeenCalled()
  })

  it('글의 프로젝트·워크스페이스를 change_posts 에서 먼저 확정하고, 못 읽으면 가드에 가지 않는다', async () => {
    resolveScope.mockResolvedValue({ ok: false, error: '권한을 확인할 수 없어 중단했습니다.' })
    const res = await notifyChangePostSaved(POST, 'created', [M1], [])
    expect(resolveScope).toHaveBeenCalledWith('change_posts', POST)
    expect(res).toMatchObject({ ok: false, error: '권한을 확인할 수 없어 중단했습니다.' })
    expect(requireProjectMember).not.toHaveBeenCalled()
  })

  it('프로젝트 멤버가 아니면 거부하고 글·명단을 읽지 않는다', async () => {
    requireProjectMember.mockResolvedValue({ ok: false, error: '권한 없음' })
    const res = await notifyChangePostSaved(POST, 'created', [M1], [])
    expect(requireProjectMember).toHaveBeenCalledWith(PID)
    expect(res).toMatchObject({ ok: false, error: '권한 없음' })
    expect(getChangePost).not.toHaveBeenCalled()
    expect(getTransport).not.toHaveBeenCalled()
  })

  it('변화관리 모듈이 꺼져 있으면 거부한다(가드 뒤·입력 검증 앞)', async () => {
    vi.mocked(requireModule).mockResolvedValueOnce({ ok: false, error: ERR_MODULE_DISABLED })
    const res = await notifyChangePostSaved(POST, 'created', 'junk' as never, [])
    expect(requireModule).toHaveBeenCalledWith({ projectId: PID }, 'changes')
    expect(res).toMatchObject({ ok: false, error: ERR_MODULE_DISABLED })
    expect(getChangePost).not.toHaveBeenCalled()
    expect(getTransport).not.toHaveBeenCalled()
  })

  it('작성자도 프로젝트 관리자도 아닌 멤버는 거부하고 트랜스포트를 만들지 않는다', async () => {
    getChangePost.mockResolvedValue(post('someone-else'))
    const res = await notifyChangePostSaved(POST, 'created', [M1], ['guest@partner.co.kr'])
    expect(res).toMatchObject({ ok: false, error: expect.any(String), sentTo: [] })
    expect(getProjectRoster).not.toHaveBeenCalled()
    expect(getTransport).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
  })

  it('프로젝트 관리자는 남의 글도 보낼 수 있다', async () => {
    requireProjectMember.mockResolvedValue({ ok: true, actor: ADMIN })
    getChangePost.mockResolvedValue(post('someone-else'))
    const res = await notifyChangePostSaved(POST, 'updated', [M1], [])
    expect(res).toMatchObject({ ok: true, sentTo: ['박영희'] })
  })

  it('작성자 계정이 지워진 글(createdBy null)은 관리자만 보낼 수 있다', async () => {
    getChangePost.mockResolvedValue(post(null))
    expect((await notifyChangePostSaved(POST, 'created', [M1], [])).ok).toBe(false)
  })

  it('글 조회 실패는 그 사유로, 없는 글은 「없음」으로 — 보내지 않는다', async () => {
    getChangePost.mockResolvedValueOnce({ ok: false, error: '변화관리 글을 불러오지 못했습니다.' })
    expect(await notifyChangePostSaved(POST, 'created', [M1], [])).toMatchObject({ ok: false, error: '변화관리 글을 불러오지 못했습니다.' })
    getChangePost.mockResolvedValueOnce({ ok: false, error: '대상을 찾을 수 없습니다.' })
    expect((await notifyChangePostSaved(POST, 'created', [M1], [])).ok).toBe(false)
    expect(send).not.toHaveBeenCalled()
  })

  it('kind 가 등록·수정이 아니면 거부한다', async () => {
    const res = await notifyChangePostSaved(POST, 'deleted' as never, [M1], [])
    expect(res.ok).toBe(false)
    expect(getChangePost).not.toHaveBeenCalled()
  })
})

describe('notifyChangePostSaved — 수신자', () => {
  it('구성원 이메일은 서버가 명단에서 다시 읽는다 — 명단 밖(다른 프로젝트) id·모양이 아닌 값은 버린다', async () => {
    const res = await notifyChangePostSaved(POST, 'created', [M1, FOREIGN, 'not-a-uuid', 42 as never, M1], [])
    expect(getProjectRoster).toHaveBeenCalledWith(PID)
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ to: ['y@example.com'] }))
    expect(res).toEqual({ ok: true, sentTo: ['박영희'], skipped: [] })
  })

  it('비활성 명단 행은 보내지 않는다(선택기에도 없는 사람)', async () => {
    getProjectRoster.mockResolvedValue({ ok: true, rows: [{ ...ROSTER[0], active: false }, ROSTER[1]] })
    await notifyChangePostSaved(POST, 'created', [M1, M2], [])
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ to: ['j@example.com'] }))
  })

  it('이메일 없는 구성원은 no_email 로 보고한다', async () => {
    const res = await notifyChangePostSaved(POST, 'created', [M1, M3], [])
    expect(res).toEqual({ ok: true, sentTo: ['박영희'], skipped: [{ name: '이민수', reason: 'no_email' }] })
  })

  it('명단 조회 실패는 보내지 않고 실패로 올린다(일부만 보내지 않는다)', async () => {
    getProjectRoster.mockResolvedValue({ ok: false, error: '명단을 불러오지 못했습니다.' })
    const res = await notifyChangePostSaved(POST, 'created', [M1], ['guest@partner.co.kr'])
    expect(res).toMatchObject({ ok: false, error: '구성원 명단을 불러오지 못했습니다.' })
    expect(send).not.toHaveBeenCalled()
  })

  it('구성원을 고르지 않으면 명단을 읽지 않고 추가 이메일만으로 보낸다', async () => {
    const res = await notifyChangePostSaved(POST, 'created', [], ['guest@partner.co.kr'])
    expect(getProjectRoster).not.toHaveBeenCalled()
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ to: ['guest@partner.co.kr'] }))
    expect(res).toMatchObject({ ok: true, sentTo: ['guest@partner.co.kr'] })
  })

  it('추가 이메일 상한(20)을 넘으면 글을 읽기 전에 거부한다', async () => {
    const many = Array.from({ length: 21 }, (_, i) => `g${i}@x.com`)
    const res = await notifyChangePostSaved(POST, 'created', [M1], many)
    expect(res.ok).toBe(false)
    expect(res.error).toContain('최대 20개')
    expect(getChangePost).not.toHaveBeenCalled()
  })

  it('구성원 id 가 너무 많으면(상한 초과) 거부한다', async () => {
    const many = Array.from({ length: 1001 }, (_, i) => `33333333-3333-4333-8333-${String(i).padStart(12, '0')}`)
    const res = await notifyChangePostSaved(POST, 'created', many, [])
    expect(res.ok).toBe(false)
    expect(getChangePost).not.toHaveBeenCalled()
  })

  it('형식이 깨진 추가 이메일은 건너뛰고 skipped 에 주소로 보고한다', async () => {
    const res = await notifyChangePostSaved(POST, 'created', [M1], ['broken-email', 'guest@partner.co.kr'])
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ to: ['y@example.com', 'guest@partner.co.kr'] }))
    expect(res.skipped).toEqual([{ name: 'broken-email', reason: 'invalid_email' }])
  })

  it('유효한 수신자가 없으면 트랜스포트를 만들지 않고 ok:true 로 전원 제외를 보고한다', async () => {
    const res = await notifyChangePostSaved(POST, 'created', [M3], [])
    expect(res).toEqual({ ok: true, sentTo: [], skipped: [{ name: '이민수', reason: 'no_email' }] })
    expect(getTransport).not.toHaveBeenCalled()
  })
})

describe('notifyChangePostSaved — 발송', () => {
  it('글이 속한 워크스페이스의 메일 설정·발신 표시명으로 보내고, Reply-To 는 호출자, 본문은 글 내용을 담는다', async () => {
    const res = await notifyChangePostSaved(POST, 'created', [M1, M2], ['guest@partner.co.kr'])
    expect(getTransport).toHaveBeenCalledWith({ workspaceId: 'w1', fromName: '한빛 변화관리' })
    expect(send).toHaveBeenCalledWith(expect.objectContaining({
      to: ['y@example.com', 'j@example.com', 'guest@partner.co.kr'],
      replyTo: 'author@example.com',
      subject: '[변화관리] 출하 검사 기준 변경',
      html: expect.stringContaining('검사 항목을 줄입니다.'),
      text: expect.stringContaining('작성자: 김철수'),
    }))
    expect(res).toEqual({ ok: true, sentTo: ['박영희', '최지훈', 'guest@partner.co.kr'], skipped: [] })
  })

  it("kind:'updated' 는 수정 안내 제목으로 보낸다", async () => {
    await notifyChangePostSaved(POST, 'updated', [M1], [])
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ subject: '[변화관리 수정] 출하 검사 기준 변경' }))
  })

  it('트랜스포트 미설정이면 ok:false 로 그 사유를 올리고 보내지 않는다', async () => {
    getTransport.mockResolvedValueOnce({ ok: false, error: '메일 발송이 설정되지 않았습니다.' })
    const res = await notifyChangePostSaved(POST, 'created', [M1], [])
    expect(res).toEqual({ ok: false, error: '메일 발송이 설정되지 않았습니다.', sentTo: [], skipped: [] })
    expect(send).not.toHaveBeenCalled()
  })

  it('SMTP 가 거절한 주소는 rejected 로 합쳐 가나다순으로 보고한다', async () => {
    send.mockResolvedValue({ rejected: ['J@example.com'] })
    const res = await notifyChangePostSaved(POST, 'created', [M1, M2, M3], [])
    expect(res.sentTo).toEqual(['박영희'])
    expect(res.skipped).toEqual([{ name: '이민수', reason: 'no_email' }, { name: '최지훈', reason: 'rejected' }])
  })

  it('발송 예외는 자격증명을 드러내지 않는 문구로 바꾼다', async () => {
    send.mockRejectedValue(Object.assign(new Error('535 Password not accepted'), { code: 'EAUTH' }))
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await notifyChangePostSaved(POST, 'created', [M1], [])
    err.mockRestore()
    expect(res.ok).toBe(false)
    expect(res.error).not.toContain('Password')
  })
})
