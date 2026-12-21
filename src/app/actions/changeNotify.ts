'use server'
// 변화관리 안내 메일 — 등록·수정이 커밋된 뒤 폼이 부른다. 여기서 무엇이 실패하든 글은 이미 저장돼 있다(되돌리지 않는다).
// 회의 안내(meetingNotify)와 같은 틀: 범위 확정 → 가드 → 모듈 관문 → 입력 검증 → 글 조회 → 작성자·관리자 판정 → 수신자 분류 → 워크스페이스 발송 계정 → 발송.
// 수신자는 저장하지 않는다(폼에서만 사는 값) — 구성원은 id 만 받고 이메일은 서버가 그 프로젝트 명단에서 다시 읽는다(클라이언트가 보낸 주소를
// 구성원 주소로 믿지 않는다). 명단에 없는 id(다른 프로젝트 구성원 포함)는 버린다.
import { getSession } from '@/lib/auth'
import { requireProjectMember, resolveScope } from '@/lib/authz'
import { ERR_ANON, ERR_DENIED, ERR_LOOKUP, ERR_MISSING } from '@/lib/authz/errors'
import { isProjectAdmin } from '@/lib/domain/authz'
import { UUID_RE } from '@/lib/domain/validate'
import { getChangePost } from '@/lib/data/changes'
import { getProjectRoster } from '@/lib/data/members'
import { requireModule } from '@/lib/modules/gate'
import { classifyRecipients, MAX_EXTRA_EMAILS, MAX_NOTIFY_MEMBER_IDS } from '@/lib/mail/recipients'
import { renderChangeNotice, type ChangeNoticeKind } from '@/lib/mail/changeNotice'
import { getTransport } from '@/lib/mail/transport'
import { resolveAppUrl } from '@/lib/mail/appUrl'
import { smtpErrorMessage } from '@/lib/mail/errors'
import type { MeetingNotifyResult } from '@/lib/mail/outcome'
import { loadDisplayBranding } from '@/lib/settings/displayBranding'
import { sortByKoreanName } from '@/lib/domain/nameSort'
import { serverTranslator } from '@/lib/i18n/server'
import { fill } from '@/lib/i18n/translate'
import type { MeetingAttendeeInfo } from '@/lib/domain/types'

const NONE = { sentTo: [] as string[], skipped: [] as MeetingNotifyResult['skipped'] }
const KINDS: ReadonlySet<string> = new Set<ChangeNoticeKind>(['created', 'updated'])

/**
 * 변화관리 글의 등록(created)·수정(updated) 안내를 고른 구성원과 추가 수신 이메일로 보낸다. 결과 모양은 회의 안내와 같다.
 * 보낼 수 있는 사람은 그 글의 작성자(프로젝트 멤버 이상)와 프로젝트 관리자 — 남의 글 id 로 메일을 되풀이해 보내는 통로를 막는다.
 */
export async function notifyChangePostSaved(
  postId: string,
  kind: ChangeNoticeKind,
  memberIds: string[] = [],
  extraEmails: string[] = [],
): Promise<MeetingNotifyResult> {
  // 모양이 아닌 id 는 범위 조회(uuid 형변환 오류 = '판정 불가')까지 가지 않는다
  if (typeof postId !== 'string' || !UUID_RE.test(postId)) return { ok: false, error: ERR_MISSING, ...NONE }
  const targetPostId = postId.toLowerCase()
  // 글의 프로젝트·워크스페이스를 먼저 함께 확정한다 — 가드의 기준은 그 프로젝트, 발송 계정의 기준은 그 워크스페이스의 메일 설정이다.
  // 못 읽으면 가드 전에 멈춘다(3원칙 ② — 워크스페이스를 모른 채 env 계정으로 보내지 않는다).
  const scope = await resolveScope('change_posts', targetPostId)
  if (!scope.ok) return { ok: false, error: scope.error, ...NONE }
  if (!scope.projectId) return { ok: false, error: ERR_LOOKUP, ...NONE }
  const projectId = scope.projectId
  const g = await requireProjectMember(projectId)
  if (!g.ok) return { ok: false, error: g.error, ...NONE }
  const mod = await requireModule({ projectId }, 'changes')   // 가드 뒤·입력 검증·발송 앞(P17)
  if (!mod.ok) return { ok: false, error: mod.error, ...NONE }

  const tr = await serverTranslator()
  // 서버 액션 인자는 클라이언트가 임의로 만든다 — 종류·타입·개수를 여기서 다시 못박는다.
  if (typeof kind !== 'string' || !KINDS.has(kind)) return { ok: false, error: ERR_MISSING, ...NONE }
  if (!Array.isArray(memberIds) || !Array.isArray(extraEmails)) return { ok: false, error: ERR_MISSING, ...NONE }
  if (memberIds.length > MAX_NOTIFY_MEMBER_IDS) {
    return { ok: false, error: fill(tr('changes.notify.tooManyMembers'), { max: MAX_NOTIFY_MEMBER_IDS }), ...NONE }
  }
  const extras = extraEmails.filter((e): e is string => typeof e === 'string')
  if (extras.length > MAX_EXTRA_EMAILS) {
    return { ok: false, error: fill(tr('changes.notify.extraEmailsMax'), { max: MAX_EXTRA_EMAILS }), ...NONE }
  }
  // 모양이 아닌 id 는 명단의 어떤 행과도 같을 수 없다 — 버린다
  const wanted = new Set(memberIds.filter((id): id is string => typeof id === 'string' && UUID_RE.test(id)).map(id => id.toLowerCase()))

  const res = await getChangePost(projectId, scope.workspaceId, targetPostId)
  // 조회 실패를 '글 없음'으로 보이지 않는다 — 그 사유(다시 시도할 수 있는 실패)를 올린다
  if (!res.ok) return { ok: false, error: res.error, ...NONE }
  const post = res.post

  // 작성자(계정이 지워진 글은 작성자 없음) 또는 프로젝트 관리자만 — 수정·삭제 자격(작성자 본인)에 관리자 대행을 더한 회의 안내와 같은 기준
  const isAuthor = post.createdBy !== null && post.createdBy === g.actor.userId
  if (!isAuthor && !isProjectAdmin(g.actor, projectId)) return { ok: false, error: ERR_DENIED, ...NONE }

  // Reply-To 에 쓸 호출자 이메일은 Actor 에 없다(auth.users 소관)
  const user = await getSession()
  if (!user) return { ok: false, error: ERR_ANON, ...NONE }

  // 구성원 이메일은 명단에서 다시 읽는다 — 못 읽으면 일부만(추가 이메일만) 보내지 않고 멈춘다(사용자는 구성원에게도 갔다고 믿는다)
  let members: MeetingAttendeeInfo[] = []
  if (wanted.size > 0) {
    const roster = await getProjectRoster(projectId)
    if (!roster.ok) return { ok: false, error: tr('changes.notify.rosterLoadFailed'), ...NONE }
    // 명단 순서(가나다순)를 그대로 — 비활성 명단 행은 선택기에도 없으니(buildMemberPickerSections) 보내지 않는다
    members = roster.rows
      .filter(m => wanted.has(m.id.toLowerCase()) && m.active)
      .map(m => ({ id: m.id, name: m.name, email: m.email, teamCodes: m.teams.map(t => t.code) }))
  }

  const { valid, skipped } = classifyRecipients(members, extras)
  // 빈 To 로 SMTP 를 때리면 계정 평판만 깎인다
  if (valid.length === 0) return { ok: true, sentTo: [], skipped }

  // 발신 표시명은 글이 속한 워크스페이스의 브랜딩, 발송 계정은 그 워크스페이스의 메일 설정 → 배포 env → 미설정(transport.ts)
  const fromName = (await loadDisplayBranding(scope.workspaceId)).mailFromName
  const transport = await getTransport({ workspaceId: scope.workspaceId, fromName })
  if (!transport.ok) return { ok: false, error: transport.error, sentTo: [], skipped }

  const { subject, html, text } = renderChangeNotice({
    kind: kind as ChangeNoticeKind,
    projectId,
    title: post.title,
    body: post.body,
    // null(지워진 계정)·''(이름 모름)이면 렌더러가 작성자 줄을 뺀다
    authorName: post.createdByName ?? '',
    fileCount: post.files.length,
    appUrl: resolveAppUrl(),
  })

  try {
    const { rejected } = await transport.send({
      to: valid.map(v => v.email),
      replyTo: user.email ?? null,
      subject, html, text,
    })
    const rejectedSet = new Set(rejected.map(r => r.trim().toLowerCase()))
    return {
      ok: true,
      sentTo: valid.filter(v => !rejectedSet.has(v.email)).map(v => v.name),
      // 두 묶음(발송 전 제외 / 발송 거부)을 이어 붙이면 경계에서 이름 순서가 되감긴다 — 합친 뒤 가나다순으로
      skipped: sortByKoreanName([
        ...skipped,
        ...valid.filter(v => rejectedSet.has(v.email)).map(v => ({ name: v.name, reason: 'rejected' as const })),
      ], s => s.name),
    }
  } catch (e) {
    console.error(`[notifyChangePostSaved:${kind}] 발송 실패:`, e instanceof Error ? e.message : e)
    return { ok: false, error: smtpErrorMessage(tr, e), sentTo: [], skipped }
  }
}
