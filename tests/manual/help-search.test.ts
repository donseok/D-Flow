import { describe, it, expect } from 'vitest'
import { findHelp, termMatch, tokenizeQuery, HELP_WEIGHTS, HELP_STOPWORDS, type HelpDoc } from '@/lib/manual/helpSearch'

const section = (slug: string, id: string, heading: string, body: string): HelpDoc => ({
  kind: 'section', key: `${slug}#${id}`, title: heading, ref: `${slug}#${id}`,
  fields: { heading: [heading], body: [body] },
})

describe('tokenizeQuery', () => {
  it('정규화(NFC·소문자·글자·숫자만)하고 불용어를 뺀다', () => {
    expect(tokenizeQuery('간트에서 일정을 바꾸려면 어떻게 해?')).toEqual(['간트에서', '일정을', '바꾸려면'])
    expect(tokenizeQuery('  WBS,  가져오기!! ')).toEqual(['wbs', '가져오기'])
    // NFD 로 들어온 한글도 NFC 로 모은다
    expect(tokenizeQuery('일정'.normalize('NFD'))).toEqual(['일정'])
  })
  it('불용어 목록은 dmes HelpTerms 수준(약 60개)이고 필수 낱말을 포함한다', () => {
    for (const w of ['어떻게', '어디', '어디서', '방법', '해줘', '하려면', '알려줘', '뭐야', '무엇', '화면', '하는', '해']) {
      expect(HELP_STOPWORDS.has(w)).toBe(true)
    }
    expect(HELP_STOPWORDS.size).toBeGreaterThanOrEqual(50)
    expect(tokenizeQuery('어디서 하는 방법 알려줘')).toEqual([])
    expect(tokenizeQuery('')).toEqual([])
  })
  it('조사·어미가 붙은 불용어도 뺀다(줄기가 불용어) — 내용 낱말과 한 글자 불용어 + 조사로 된 낱말은 남긴다', () => {
    expect(tokenizeQuery('작업 계획 화면에서 필터 거는 법')).toEqual(['작업', '계획', '필터', '거는', '법'])
    expect(tokenizeQuery('보기로 바꾸는 방법도')).toEqual(['바꾸는'])
    expect(tokenizeQuery('어디까지 방법을 무엇을')).toEqual([])
    expect(tokenizeQuery('일정을 제도 수도')).toEqual(['일정을', '제도', '수도'])
  })
  it('`…보고 싶어` 의 보고(보다)는 빼고, 낱말로 쓴 보고(완료 보고)는 남긴다', () => {
    expect(tokenizeQuery('회의 목록 보고 싶어')).toEqual(['회의', '목록'])
    expect(tokenizeQuery('근태 보고 싶은데')).toEqual(['근태'])
    expect(tokenizeQuery('완료 보고 어디서 봐')).toEqual(['완료', '보고', '봐'])
  })
})

describe('termMatch', () => {
  it('포함이면 1', () => {
    expect(termMatch('일정', '일정 바꾸기')).toBe(1)
    expect(termMatch('wbs', 'WBS 가져오기')).toBe(1)
  })
  it('조각 겹침은 0 초과 0.5 이하', () => {
    const v = termMatch('일정표', '일정 바꾸기')
    expect(v).toBeGreaterThan(0)
    expect(v).toBeLessThanOrEqual(0.5)
  })
  it('조사·하다 어미가 붙은 낱말은 줄기로 잰다(§6 검색 시험 조정)', () => {
    expect(termMatch('일정을', '일정 바꾸기')).toBe(1)
    expect(termMatch('프로젝트에서', '프로젝트 목록')).toBe(1)
    expect(termMatch('초대하려면', '이메일로 초대하기')).toBe(1)
    expect(termMatch('삭제하고', '프로젝트 삭제')).toBe(1)
  })
  it('붙은 조사의 두 글자 조각만으로는 걸리지 않는다(`홈에서` 의 `에서`)', () => {
    expect(termMatch('홈에서', '화면에서 고르기')).toBe(0)
    expect(termMatch('홈에서', '홈 화면')).toBe(0.5)
  })
  it('하다 어미는 줄기가 두 글자 이상일 때만 뗀다(한 글자 줄기 + 어미는 낱말 그대로 잰다)', () => {
    expect(termMatch('설정할', '설정 찾기')).toBe(1)
    expect(termMatch('팀할', '팀 관리')).toBe(0)
  })
  it('한 글자 낱말은 낱말이 정확히 같을 때만', () => {
    expect(termMatch('팀', '팀 관리')).toBe(1)
    expect(termMatch('팀', '팀장 지정')).toBe(0)
  })
  it('한 글자 + 조사는 그 한 글자가 낱말로 있으면 0.5', () => {
    expect(termMatch('팀을', '팀 관리')).toBe(0.5)
    expect(termMatch('팀을', '팀장 지정')).toBe(0)
  })
  it('앞 두 글자도 안 맞고 겹침이 0.5 미만이면 0', () => {
    expect(termMatch('바꾸려면', '진척 입력하기')).toBe(0)
    // 가운데 조각 하나만 겹친다(1/3 < 0.5), 앞 두 글자 '설정' 은 어느 낱말의 앞도 아니다
    expect(termMatch('설정변경', '재설정 화면')).toBe(0)
  })
  it('앞 두 글자가 낱말 앞과 맞으면 비율이 낮아도 센다', () => {
    expect(termMatch('바꾸려면', '일정 바꾸기')).toBeCloseTo(1 / 6)
  })
})

describe('findHelp', () => {
  const issues: HelpDoc = {
    kind: 'screen', key: 'p.issues', title: '이슈', screenId: 'p.issues',
    fields: { name: ['이슈', 'p.issues'], keywords: ['이슈', '문제', '버그'], desc: ['프로젝트의 이슈를 등록하고 처리한다'], heading: ['이슈 등록하기'] },
    headingRefs: ['issues#register'],
  }
  const reschedule = section('wbs', 'reschedule', '일정 바꾸기', '간트 막대를 끌어 일정을 옮깁니다. 시작일과 종료일이 함께 바뀝니다.')
  const progress = section('wbs', 'progress', '진척 입력하기', '실적 칸에 숫자를 넣습니다. 간트 막대 색이 바뀝니다.')

  it('조사·불용어가 섞인 질문: 1위가 일정 바꾸기 절', () => {
    const r = findHelp([progress, issues, reschedule], '간트에서 일정을 바꾸려면 어떻게 해?')
    expect(r.length).toBeGreaterThan(0)
    expect(r[0].doc.key).toBe('wbs#reschedule')
    expect(r[0].bestRef).toBe('wbs#reschedule')
    expect(r[0].bestHeading).toBe('일정 바꾸기')
  })

  it('IDF 감쇠: 모든 문서에 든 낱말만 맞는 문서는 한 문서에만 든 경우보다 낮다', () => {
    const a = section('a', 'x', '마감 알림', '본문')
    const b = section('b', 'x', '마감 보고', '본문')
    const c = section('c', 'x', '마감 연장', '본문')
    const everywhere = findHelp([a, b, c], '마감')
    const alone = findHelp([a, section('d', 'x', '회의록', '본문'), section('e', 'x', '위키', '본문')], '마감')
    const sa = everywhere.find((h) => h.doc.key === 'a#x')!.score
    const sb = alone.find((h) => h.doc.key === 'a#x')!.score
    expect(sa).toBeLessThan(sb)
    expect(sb).toBeCloseTo(HELP_WEIGHTS.heading)
    expect(sa).toBeCloseTo(HELP_WEIGHTS.heading / (1 + Math.log(3)))
  })

  it('문턱·개수: 아무것도 안 맞으면 [], 8개가 맞으면 5개만 내림차순', () => {
    expect(findHelp([reschedule, progress, issues], '출퇴근 기록')).toEqual([])
    expect(findHelp([reschedule], '어떻게 해?')).toEqual([])
    const many: HelpDoc[] = Array.from({ length: 8 }, (_, i) =>
      section('s', `n${i}`, i % 2 === 0 ? '회의록 올리기' : `회의록 ${i}`, i < 3 ? '회의록 회의록' : '본문'))
    many[5] = { ...many[5], fields: { ...many[5].fields, keywords: ['회의록'] } }
    const r = findHelp(many, '회의록')
    expect(r).toHaveLength(5)
    for (let i = 1; i < r.length; i++) expect(r[i - 1].score).toBeGreaterThanOrEqual(r[i].score)
    expect(r[0].doc.key).toBe('s#n5')
    expect(findHelp(many, '회의록', 2)).toHaveLength(2)
    expect(findHelp(many, '회의록', 0)).toEqual([])
  })

  it('문턱 0.3 미만은 버린다(본문의 약한 조각 겹침만 맞는 문서)', () => {
    // '바꾸려면' 은 본문 '바꾸기' 와 앞 두 글자만 맞는다 → 1/6 × 0.5 < 0.3
    const weak = section('x', 'y', '다른 제목', '이름을 바꾸기 전에 확인합니다')
    expect(findHelp([weak], '바꾸려면')).toEqual([])
  })

  it('문턱은 감쇠 전 원점수에 건다 — 흔한 낱말 하나만 맞아도 남고, 순위만 감쇠한다', () => {
    // 700개 모두 절 제목에 '회의록' — 원점수 1.5, 감쇠 뒤 1.5/(1+ln700) ≈ 0.2 < 0.3
    const many: HelpDoc[] = Array.from({ length: 700 }, (_, i) => section('m', `n${i}`, `회의록 ${i}`, '본문'))
    const r = findHelp(many, '회의록')
    expect(r).toHaveLength(5)
    expect(r[0].score).toBeCloseTo(HELP_WEIGHTS.heading / (1 + Math.log(700)))
    expect(r[0].score).toBeLessThan(0.3)
    // 본문만 맞는 두 문서 — 원점수 0.5, 감쇠 뒤 0.5/(1+ln2) ≈ 0.295
    const bodyOnly = [section('b', '1', '첫째', '회의록을 올립니다'), section('b', '2', '둘째', '회의록을 고칩니다')]
    expect(findHelp(bodyOnly, '회의록')).toHaveLength(2)
  })

  it('bestRef: 화면 문서는 가장 잘 맞은 절 ref·제목을 붙인다', () => {
    const wbs: HelpDoc = {
      kind: 'screen', key: 'p.wbs', title: '작업 계획', screenId: 'p.wbs',
      fields: { name: ['작업 계획', 'p.wbs'], keywords: ['간트', 'wbs'], heading: ['일정 바꾸기', '진척 입력하기', '작업 추가하기'] },
      headingRefs: ['wbs#reschedule', 'wbs#progress', 'wbs#add'],
    }
    const r = findHelp([wbs, issues], '간트에서 진척 입력')
    expect(r[0].doc.key).toBe('p.wbs')
    expect(r[0].bestRef).toBe('wbs#progress')
    expect(r[0].bestHeading).toBe('진척 입력하기')
    // 절이 하나도 안 맞으면 붙이지 않는다(doc.ref 도 없음)
    const r2 = findHelp([wbs], '간트')
    expect(r2[0].bestRef).toBeUndefined()
    expect(r2[0].bestHeading).toBeUndefined()
  })

  it('bestRef: 절 제목 일치 합이 0.25 미만이면 붙이지 않는다', () => {
    const wbs: HelpDoc = {
      kind: 'screen', key: 'p.wbs', title: '작업 계획', screenId: 'p.wbs',
      fields: { keywords: ['간트'], heading: ['이름 바꾸기', '일정 바꾸기'] },
      headingRefs: ['wbs#rename', 'wbs#reschedule'],
    }
    // '바꾸려면' 은 두 제목 모두와 앞 두 글자만 맞는다(1/6 < 0.25)
    const weak = findHelp([wbs], '간트 바꾸려면')
    expect(weak[0].doc.key).toBe('p.wbs')
    expect(weak[0].bestRef).toBeUndefined()
    expect(weak[0].bestHeading).toBeUndefined()
    // '일정을' 은 '일정 바꾸기' 와 0.25 — 문턱과 같으면 붙인다
    const ok = findHelp([wbs], '간트 일정을')
    expect(ok[0].bestRef).toBe('wbs#reschedule')
    expect(ok[0].bestHeading).toBe('일정 바꾸기')
  })
})
