import { describe, expect, it } from 'vitest'
import { guardHelpCitations } from '@/lib/ai/hints/citations'

describe('도움말 근거 링크 가드', () => {
  const read = new Set(['wbs#진척-입력하기'])

  it('읽지 않은 도움말 링크는 글자로 바꾼다', () => {
    const text = '[진척](/help/wbs#진척-입력하기) 과 [일정](/help/wbs#일정-바꾸기), [매뉴얼](/help/wbs)'
    expect(guardHelpCitations(text, read)).toBe('[진척](/help/wbs#진척-입력하기) 과 일정, [매뉴얼](/help/wbs)')
  })

  it('다른 링크와 절 없는 도움말 링크는 그대로 둔다', () => {
    const text = '[회의록](/minutes/m1) · [도움말](/help) · [이슈](/help/issues)'
    expect(guardHelpCitations(text, new Set())).toBe(text)
  })

  it('퍼센트 인코딩한 절 이름도 같은 절로 본다', () => {
    const enc = `/help/wbs#${encodeURIComponent('진척-입력하기')}`
    expect(guardHelpCitations(`[진척](${enc})`, read)).toBe(`[진척](${enc})`)
    expect(guardHelpCitations(`[일정](/help/wbs#${encodeURIComponent('일정-바꾸기')})`, read)).toBe('일정')
  })

  it('[도움말: 장 > 절] 꼴의 근거 줄도 읽은 절만 링크로 남긴다', () => {
    const text = '답입니다.\n[도움말: 작업 계획 > 진척 입력하기](/help/wbs#진척-입력하기)\n[도움말: 작업 계획 > 일정 바꾸기](/help/wbs#일정-바꾸기)'
    expect(guardHelpCitations(text, read)).toBe(
      '답입니다.\n[도움말: 작업 계획 > 진척 입력하기](/help/wbs#진척-입력하기)\n도움말: 작업 계획 > 일정 바꾸기',
    )
  })
})
