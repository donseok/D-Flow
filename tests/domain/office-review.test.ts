import { expect, it } from 'vitest'
import { reviewWorkSpec } from '@/lib/domain/officeReview'

const spec = { spec: '그리디 매칭을 사용한다.', acceptance: ['최소 송금 횟수 보장'], externalRef: 'demo/pay', depends: ['demo/menu'] }
it('명세와 수용 기준 사이에서 검토할 조합을 찾아 근거를 함께 제시한다', () => {
  expect(reviewWorkSpec(spec)).toEqual([{ key: 'optimal', source: '그리디 매칭을 사용한다. / 최소 송금 횟수 보장' }])
  expect(reviewWorkSpec({ ...spec, acceptance: ['송금 합계가 채무액과 같다'] })).toEqual([])
})
it('빈 기준, 자기 참조, 미정 사항과 중복은 별도로 제시한다', () => {
  expect(reviewWorkSpec({ ...spec, spec: null, acceptance: [' '] }).map(f => f.key)).toEqual(['body', 'criteria'])
  expect(reviewWorkSpec({ ...spec, spec: '추후 결정', acceptance: ['a', ' a'], depends: ['demo/pay', 'demo/pay'], unresolvedDepends: ['demo/pay', 'demo/missing', 'demo/missing'] }).map(f => [f.key, f.source]))
    .toEqual([
      ['repeated', 'a'],
      ['dependency', 'demo/pay'],
      ['self', 'demo/pay'],
      ['unresolved', 'demo/missing'],
      ['placeholder', '추후 결정'],
    ])
})
// 정산 앱 명세(점심 룰렛 실습)에 흔한 낱말이다 — '미정'이 다른 낱말의 앞머리일 뿐이면 미확정 문구가 아니다.
it.each([
  ['미정산 금액을 화면에 보여 준다'],
  ['미정리 내역을 한곳에 모은다'],
  ['목록은 미정렬 상태로 내려온다'],
  ['미정의 동작은 오류로 처리한다'],
])('다른 낱말의 일부인 미정은 미확정 문구로 보지 않는다 — %s', (line) => {
  expect(reviewWorkSpec({ ...spec, spec: line, acceptance: ['기준'] }).map(f => f.key)).not.toContain('placeholder')
})
it.each([
  ['담당자 미정'],
  ['일정은 미정이다.'],
  ['범위 미정임'],
  ['(미정)'],
  ['세부 규칙은 미정으로 둔다'],
  ['미정인 항목은 따로 표시한다'],
  ['아직 미정입니다'],
  ['배포 일정미정'],
])('실제 미확정 표현은 계속 찾는다 — %s', (line) => {
  expect(reviewWorkSpec({ ...spec, spec: line, acceptance: ['기준'] }).map(f => [f.key, f.source])).toContainEqual(['placeholder', line])
})
