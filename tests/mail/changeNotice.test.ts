import { describe, it, expect } from 'vitest'
import { renderChangeNotice, CHANGE_NOTICE_BODY_MAX } from '@/lib/mail/changeNotice'

const PROJECT = '11111111-1111-4111-8111-111111111111'

function render(over: Partial<Parameters<typeof renderChangeNotice>[0]> = {}) {
  return renderChangeNotice({
    kind: 'created',
    projectId: PROJECT,
    title: '출하 검사 기준 변경',
    body: '검사 항목 2개를 줄입니다.\n다음 주부터 적용합니다.',
    authorName: '김철수',
    fileCount: 0,
    appUrl: 'https://app.example.com/',
    ...over,
  })
}

describe('renderChangeNotice — 제목', () => {
  it('등록은 [변화관리] 접두, 수정은 [변화관리 수정] 접두', () => {
    expect(render().subject).toBe('[변화관리] 출하 검사 기준 변경')
    expect(render({ kind: 'updated' }).subject).toBe('[변화관리 수정] 출하 검사 기준 변경')
  })

  it('제목의 줄바꿈은 헤더 주입이 되지 않게 한 줄로 편다', () => {
    expect(render({ title: '가\r\nBcc: x@y.com' }).subject).toBe('[변화관리] 가 Bcc: x@y.com')
  })
})

describe('renderChangeNotice — 본문', () => {
  it('제목·작성자·내용·링크를 담고, 링크는 그 프로젝트의 변화관리 화면이다', () => {
    const { html, text } = render()
    const link = `https://app.example.com/p/${PROJECT}/changes`
    expect(text).toContain('출하 검사 기준 변경')
    expect(text).toContain('작성자: 김철수')
    expect(text).toContain('검사 항목 2개를 줄입니다.\n다음 주부터 적용합니다.')
    expect(text).toContain(`변화관리에서 보기: ${link}`)
    expect(html).toContain(`href="${link}"`)
    expect(html).toContain('검사 항목 2개를 줄입니다.<br>다음 주부터 적용합니다.')
  })

  it('HTML 에 들어가는 값은 모두 이스케이프한다(제목·작성자·내용)', () => {
    const { html } = render({
      title: '<script>alert(1)</script>', authorName: '"김"&<b>', body: '<img src=x onerror=alert(1)>\n& 끝',
    })
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('<img')
    expect(html).not.toContain('<b>')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).toContain('&quot;김&quot;&amp;&lt;b&gt;')
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;<br>&amp; 끝')
  })

  it('첨부가 있으면 개수 줄을, 작성자 이름이 비면 작성자 줄을 뺀다', () => {
    const withFiles = render({ fileCount: 3 }).text
    expect(withFiles).toContain('첨부: 3개')
    expect(render().text).not.toContain('첨부')
    expect(render({ authorName: '  ' }).text).not.toContain('작성자')
  })

  it('앱 주소를 모르면 링크를 생략한다', () => {
    const { html, text } = render({ appUrl: null })
    expect(html).not.toContain('href=')
    expect(text).not.toContain('변화관리에서 보기')
  })

  it('긴 내용은 상한에서 자르고 말줄임을 붙인다(코드 포인트 기준)', () => {
    const long = '가'.repeat(CHANGE_NOTICE_BODY_MAX + 50)
    const { text } = render({ body: long })
    expect(text).toContain(`${'가'.repeat(CHANGE_NOTICE_BODY_MAX)}…`)
    expect(text).not.toContain('가'.repeat(CHANGE_NOTICE_BODY_MAX + 1))
  })
})
