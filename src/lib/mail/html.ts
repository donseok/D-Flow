// 안내 메일 HTML 의 공용 조각 — 회의 안내(meetingInvite)·변화관리 안내(changeNotice)가 같은 글꼴·색·이스케이프 규칙을 쓴다.
// 헤더 한 줄 만들기(oneLine)와 여러 줄 이스케이프(escMultiline)는 보안 관련이라 렌더러마다 사본을 두지 않는다.
import { esc } from './esc'

/**
 * 이스케이프 후 줄바꿈을 <br> 로. 순서가 중요하다 — esc() 는 줄바꿈을 건드리지 않으므로
 * 이스케이프를 먼저 해야 <br> 자체가 다시 이스케이프되지 않는다.
 * 안건·변화관리 내용은 textarea 에서 오는 여러 줄 값이고, white-space:pre-wrap 은
 * Outlook(Word 엔진)·일부 Gmail 경로에서 무시되므로 마크업으로 직접 끊는다.
 */
export function escMultiline(s: string): string {
  return esc(s).replace(/\n/g, '<br>')
}

/** 메일 헤더는 한 줄이다 — 제목의 CR/LF 는 헤더 주입 표면이므로 여기서 잘라낸다. */
export function oneLine(s: string): string {
  return s.replace(/[\r\n]+/g, ' ')
}

/**
 * 'Segoe UI' 를 맨 앞에 둔다 — Word 엔진이 아는 이름이어야 한다.
 * -apple-system 이 선두면 Word 가 스택 파싱에 실패해 통째로 무시할 위험이 있다.
 */
export const FONT_STACK = "'Segoe UI',-apple-system,BlinkMacSystemFont,Roboto,sans-serif"

/**
 * Outlook(Word 엔진)은 폰트를 표 셀로 상속시키지 않는다. 래퍼 div 에만 선언하면
 * 모든 <td> 가 Word 기본 명조체(Times New Roman)·기본 크기로 떨어져 본문 전체가 뒤틀린다.
 * 그래서 셀마다 같은 선언을 되풀이한다. 여백을 HTML 속성으로도 못박는 것과 같은 이유다.
 * color 는 여기 넣지 않는다 — 라벨 셀은 회색이라, 한 style 안에 color 가 두 번 들어가는
 * 모호한 선언(뒤가 이긴다는 규칙에 기대는)을 만들지 않기 위함이다.
 */
export const BODY_FONT = `font-family:${FONT_STACK};font-size:14px;line-height:1.6`
export const INK = '#1f2328'
export const INK_MUTED = '#6b7280'
