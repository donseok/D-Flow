// tests/skills/dflow-pilot-rules.test.ts
// 2026-12-22 실제 프로젝트(웹에서 만든 WBS, PC 두 대)에서 드러난 문제를 스킬 규칙으로 막는다.
// 스킬 문서는 실행 주체(세션)가 읽는 절차라, 규칙이 빠지면 같은 문제가 조용히 되돌아온다.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = process.cwd()
const dev = readFileSync(join(ROOT, '.claude/skills/dflow-dev/SKILL.md'), 'utf8')
const work = readFileSync(join(ROOT, '.claude/skills/dflow-work/SKILL.md'), 'utf8')

describe('웹에서 만든 항목(external_ref·depends 없음)', () => {
  it('<TSK> 는 claim 이 출력한 spec 캐시 경로에서 읽고 지어내지 않는다', () => {
    expect(dev).toContain('**`<TSK>` 는 claim 이 정한다.**')
    expect(dev).toContain('`external_ref` 가 없으면\n  주문 id8 이다')
    expect(work).toContain('`external_ref` 가 없으면 주문 id8 이다')
  })

  it('depends 가 비어 있어도 명세가 가리키는 선행 산출물이 기점에 없으면 착수하지 않는다', () => {
    expect(dev).toContain('**명세가 가리키는 선행 산출물 검사**')
    expect(dev).toContain('git cat-file -e origin/<기본브랜치>:<경로>')
    expect(dev).toContain('"명세의 선행 산출물 없음(<경로>)"')
  })
})

describe('완료 보고 요약', () => {
  it('확인하지 못한 수용 기준과 스스로 정한 결정을 요약 첫머리에 적는다', () => {
    for (const doc of [dev, work]) {
      expect(doc).toContain('요약의 첫머리에 검토자가 판단할 것을 먼저 적는다')
      expect(doc).toContain('"참고" 로 묻지 않')
    }
  })
})

describe('목록', () => {
  it('available 에 남의 배정 작업이 섞인다는 것과 착수 안내 기준을 알린다', () => {
    expect(work).toContain('`not_assignee`')
    expect(work).toContain('착수를 권할 때는 `--scope assigned`')
  })
})

// 검사 명령의 정본(.dflow/project.json 의 test)과 검증 결과 칸(evidence.checks)은 전부터 있었지만 개발·머지 스킬이 쓰지 않았다.
// 스킬이 이 둘을 쓰지 않으면 PC 마다 다른 명령을 돌리고, 검토자는 요약 글만 보고 승인한다.
describe('검사 명령은 저장소가 정하고, 돌린 결과는 승인 화면까지 간다', () => {
  const discipline = readFileSync(join(ROOT, '.claude/skills/dflow-dev/references/dev-discipline.md'), 'utf8')
  const merge = readFileSync(join(ROOT, '.claude/skills/dflow-merge/SKILL.md'), 'utf8')

  it('게이트의 테스트 명령은 .dflow/project.json 의 test 하나이고, 없으면 그 작업에서 정해 커밋한다', () => {
    expect(discipline).toContain('**`<테스트 명령>` 은 저장소가 정한다.**')
    expect(discipline).toContain('`.dflow/project.json` 의 `test`')
    expect(discipline).toContain('세션이 명령을 고르지 않는다')
    expect(discipline).toContain('`dflow.sh check <ref>`')
  })

  it('수용 기준에 적힌 명령은 글자 그대로 돌리고, 실패를 다른 명령으로 바꿔 통과시키지 않는다', () => {
    expect(discipline).toContain('dflow.sh check <ref> --name "<수용 기준>" -- <명령…>')
    expect(discipline).toContain('비슷한 다른 명령으로 바꿔 통과시키지 않는다')
  })

  it('보고 전에 기본 브랜치와 승인 대기 브랜치를 합친 상태를 돌려 본다', () => {
    expect(discipline).toContain('dflow.sh rehearse <ref> --pending')
    expect(dev).toContain('`--allow-failed`')
    expect(dev).toContain('기록을 지워 통과시키지 않는다')
  })

  it('수동 경로도 같은 명령으로 검사를 남긴다', () => {
    expect(work).toContain('### check')
    expect(work).toContain('### rehearse')
    expect(work).toContain('--allow-failed')
  })

  it('머지한 뒤 push 하기 전에 검사를 돌리고, 빨강이면 머지를 되돌린다', () => {
    expect(merge).toContain('**머지 뒤 검사**')
    expect(merge).toContain('dflow.sh check <id8> --name "머지 뒤 검사"')
    expect(merge).toContain('"머지 보류(검사 실패)"')
  })
})
