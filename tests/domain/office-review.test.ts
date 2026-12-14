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
