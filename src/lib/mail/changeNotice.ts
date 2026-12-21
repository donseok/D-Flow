// 변화관리 안내 메일 렌더러 — 등록·수정 안내. 회의 안내(meetingInvite)와 같은 틀(라벨·값 2단 표 + 화면 링크)이고 글자는 사전(changes.mail.*)에서 꺼낸다.
// HTML 에 들어가는 값은 모두 esc 를 지난다(제목·작성자·내용·링크) — 글 내용은 프로젝트 멤버 누구나 쓴 값이고 받는 사람은 외부 주소일 수 있다.
import { t } from '@/lib/i18n/dict'
import { fill } from '@/lib/i18n/translate'
import { esc } from './esc'
import { BODY_FONT, FONT_STACK, INK, INK_MUTED, escMultiline, oneLine } from './html'

/** 새 글 안내인지 이미 안내한 글의 수정 안내인지 — 제목 접두만 가른다(회의 안내의 InviteKind 와 같은 값). */
export type ChangeNoticeKind = 'created' | 'updated'

/** 메일에 싣는 내용의 상한(코드 포인트) — 글은 3,000자까지라 긴 글은 앞부분만 보내고 나머지는 화면 링크로. */
export const CHANGE_NOTICE_BODY_MAX = 1000

function excerpt(body: string): string {
  const cps = [...body.trim()]
  return cps.length > CHANGE_NOTICE_BODY_MAX ? `${cps.slice(0, CHANGE_NOTICE_BODY_MAX).join('')}…` : cps.join('')
}

type Row = { label: string; value: string }

export function renderChangeNotice(input: {
  /** 기본값을 두지 않는다 — 빠뜨린 호출자가 조용히 '등록'으로 나가는 대신 컴파일에서 걸려야 한다. */
  kind: ChangeNoticeKind
  projectId: string
  title: string
  body: string
  /** 작성자 표시 이름 — 비면 작성자 줄을 뺀다. */
  authorName: string
  fileCount: number
  appUrl: string | null
}): { subject: string; html: string; text: string } {
  const { kind, projectId, title, body, authorName, fileCount, appUrl } = input
  // 본문은 kind 를 보지 않는다 — '무엇이 바뀌었나'를 말하지 않는 변경 문구는 덧붙이지 않는다(회의 안내와 같은 이유).
  const subject = oneLine(`${t(kind === 'created' ? 'changes.mail.subjectCreated' : 'changes.mail.subjectUpdated')} ${title}`)
  const link = appUrl ? `${appUrl.replace(/\/$/, '')}/p/${encodeURIComponent(projectId)}/changes` : null

  const rows: Row[] = []
  if (authorName.trim()) rows.push({ label: t('changes.mail.author'), value: authorName.trim() })
  if (fileCount > 0) rows.push({ label: t('changes.mail.files'), value: fill(t('changes.mail.filesCount'), { n: fileCount }) })
  const content = excerpt(body)
  if (content) rows.push({ label: t('changes.mail.body'), value: content })
  const viewLabel = t('changes.mail.viewLink')

  const text = [
    title,
    '',
    ...rows.map(r => `${r.label}: ${r.value}`),
    ...(link ? ['', `${viewLabel}: ${link}`] : []),
  ].join('\n')

  const html = [
    `<div style="${BODY_FONT};color:${INK};max-width:560px">`,
    `<h2 style="margin:0 0 16px;font-family:${FONT_STACK};font-size:18px">${esc(title)}</h2>`,
    // role="presentation" — 라벨/값 2단 배치이지 데이터 표가 아니다. 여백은 Outlook 을 위해 HTML 속성으로도 못박는다.
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;width:100%">',
    ...rows.map(r =>
      `<tr><td style="${BODY_FONT};color:${INK_MUTED};padding:6px 12px 6px 0;white-space:nowrap;vertical-align:top">${esc(r.label)}</td>` +
      `<td style="${BODY_FONT};color:${INK};padding:6px 0">${escMultiline(r.value)}</td></tr>`),
    '</table>',
    ...(link ? [`<p style="margin:20px 0 0"><a href="${esc(link)}" style="color:#2563eb">${esc(viewLabel)}</a></p>`] : []),
    '</div>',
  ].join('')

  return { subject, html, text }
}
