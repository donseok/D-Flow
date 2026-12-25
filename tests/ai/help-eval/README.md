# 도움말 측정(help-eval)

AI 도우미의 화면 힌트·`help find` 를 재는 두 시험이다. 설계는 `docs/superpowers/specs/2026-12-18-ai-assistant-help-hints-design.md` §6.

| 파일 | 하는 일 |
|---|---|
| `questions.json` | 문항 50개 — 화면 찾기(find) 25 · 사용법(howto) 15 · 답이 없어야 함(none) 10 |
| `retrieval.test.ts` | 검색 시험(상시, AI 호출 없음). 평소 `npm run test` 에 들어 있다 |
| `llm.eval.test.ts` | AI 실측 시험(사람이 돌림). `HELP_EVAL_LLM` 이 없으면 건너뛴다 |
| `old-prompt.ts` | 바꾸기 전 지시문 동결본(`36f3e61a` 의 `prompt.ts`) — 실측 비교 기준. 고치지 않는다 |
| `out/` | 실측 결과 JSON(git 이 무시한다) |

## 문항

- 출제자와 매뉴얼 작성자를 나눴다: 문항은 메뉴 이름과 화면 코드만 읽은 별도 에이전트가 만들었다(매뉴얼·`hints.generated.json` 을 보지 않음).
  `expect.refs`(답이 있는 절, `장slug#절id`)만 구현자가 매뉴얼을 보고 채웠다.
- 장 머리말의 `tests` 와 같은 질문은 두지 않는다(시험이 막는다). 머리말 `tests` 는 검색 시험이 따로 잰다.
- 출제본에서 바꾼 것(제품 권한·화면 위치가 근거 — 검색 결과에 맞춘 것이 아니다):
  - f12 audience member → platformAdmin: 출제 때 포트폴리오(ws.portfolio)는 플랫폼 관리자 전용이었다. 2026-12-25 부터 워크스페이스 관리자도 본다(30장 「포트폴리오」 주의문, `canViewPortfolio`) — 문항은 그대로 맞아 바꾸지 않았다.
  - h04 기대 화면 p.settings → p.members: 사람 추가·초대는 **팀 구성** 화면의 명단·초대 링크 구역에서 한다(20장 「멤버와 권한 관리」·「이메일로 초대하기」,
    p.settings 머리말 notFor "사람 넣고 빼기·권한 정하기·초대하기 → p.members").
  - h05 기대 화면 p.wbs → p.settings: 엑셀 가져오기 마법사는 프로젝트 설정에 있고 작업 계획 화면에는 그 단추가 없다(04장 「엑셀로 내려받기와 가져오기」).
  - f25 는 그대로 둔다 — 내 업무의 **검토 대기**와 에이전트 화면의 승인·결재가 모두 맞는 답이라 모호하다(빗나감으로 남는다).
  - **f17·f22 는 블라인드가 아니다**: 장 머리말 tests 와 거의 같아 바꾼 두 문항인데, 대체문은 구현자가 매뉴얼을 읽은 뒤에 썼다
    (f17 "다른 회사도 쓸 수 있게 워크스페이스를 따로 개설하려면…", f22 "D'Flow 쓰는 법 정리된 문서 어디서 봐?"). 기대 화면은 출제본 그대로.
- **기준에 못 미치면 문항을 고치지 않는다.** 검색 상수(`src/lib/manual/helpSearch.ts` 의 `HELP_WEIGHTS`·`HELP_SCORE_MIN`·
  `HELP_SECTION_MIN`·`HELP_STOPWORDS`, 조사·어미 처리)나 장 머리말의 `keywords` 를 고친다. 한 문항의 낱말을 그대로 keywords 에 넣는 식의
  맞추기는 피한다.

## 검색 시험

```bash
HELP_EVAL_VERBOSE=1 npx vitest run tests/ai/help-eval/retrieval.test.ts --reporter=verbose   # 표(console.table)와 빗나간 문항이 보인다(평소에는 찍지 않는다)
```

같은 문항으로 옛 검색(`searchManual`, 옛 `help find` 처럼 상위 3)과 새 검색(`findHelp`, 상위 5 중 앞 3)을 견준다.

- 화면 찾기 top-k: 새 검색 후보 중 기대 화면을 가리키는 것이 k위 안. 화면 후보는 그 화면, 설정 주제는 그 설정이 있는 화면
  (프로젝트 설정 `p.settings` / 워크스페이스 설정 `ws.settings`), 절 후보는 화면으로 치지 않는다. 옛 검색은 절만 돌려주므로 그 절의 장이
  기대 화면을 정의한 장이면 맞은 것으로 친다(옛 검색에 후한 기준).
- 사용법 절 top-3: 앞 3 후보가 가리키는 절(절 후보는 그 절, 화면 후보는 가장 잘 맞은 절 `bestRef`, 설정 주제는 그 절)이 `expect.refs` 에 있음.
- 답 없음: 결과 0건(모든 후보의 원점수가 `HELP_SCORE_MIN` 미만)인 비율. 옛 검색은 낱말이 모두 든 절만 돌려줘 자연어 질문에는 거의 늘
  0건이라, 이 비율만 견주면 아무것도 못 찾는 검색이 이긴다. 그래서 **구분력**(답 없음 0건 비율 − 답 있음 0건 비율)으로 견준다.
  (스펙의 "1위 점수가 문턱 미만인 비율 ≥ 옛 검색"을 이렇게 바꾼 까닭: 옛 검색은 50문항 모두 0건이고, 새 검색의 원점수로는 답 없음 문항과
  답 있는 문항을 가를 수 없다(답 있는 f01·f09 의 1위 원점수가 답 없는 n01·n06 보다 낮다). 답 없음의 실제 처리는 AI 실측 시험에서 판정한다.)

단언(스펙 §6 시작값): 화면 찾기 top-3 ≥ 22/25, 사용법 절 top-3 ≥ 12/15, 새 검색이 옛 검색보다 화면 찾기 top-1·top-3·사용법 top-3·구분력에서
낮지 않음, 장 머리말 `tests` 의 새 검색 상위 5 적중 ≥ 95%.

## AI 실측 시험

실제 `executeAgentStep`(서버 1스텝)을 브라우저 루프 `runAgentTurn` 으로 돌린다.

- 질문 화면: 모든 모듈이 켜진 워크스페이스의 한 프로젝트 개요(`p.dashboard`), 메뉴는 문항의 독자 등급대로 `navFor` 가 만든 가짜 셸.
  질문에는 실제 화면 힌트로 그린 `[화면 목록]`·`[지금 화면 안내]` 와 가짜 화면 JSON(표·폼 없음)이 붙는다.
- `menu_cli` 는 실제 `runMenuCli`(가짜 셸 + 실제 힌트 + 서버 `helpFindText`/`helpReadText`), `run_code` 는 실행하지 않고
  "이 시험에서는 실행하지 않습니다" 로 답한다.
- 문항: `questions.json` 50 + 지금도 되는 질문 10(화면 열기·현재 화면 질문, 파일 안 `REGRESSION`) + 길잡이 2차 8(파일 안 `GUIDE2`) = 68.
  - 최하위 확인 `leaf` 5(`l01`~`l05`): 상위 이름으로 완료·실적·일정·담당 바꾸기 4 + 표에 접힌 줄("외 12개", `screenNote` 로 화면 JSON 에 끼움)이 있는 화면 1.
    기대(`expect.firstCall`): 실적·완료·일정(l01·l02·l03·l05)은 **첫 `run_code`** 가 `screen.wbsCommand`(상위 이름이면 그 확인 카드가 확인이라 미리 leaves 로 읽지 않는다), 담당(l04)은 첫 `run_code` 가 `mode: 'leaves'`. `run_code` 는 실행하지 않으므로 코드는 `codes`·`toolCalls` 에 남는다.
  - 이 화면 할 일 `todo` 3(`t01`~`t03`, "여기서 뭐 할 수 있어?" 류): 기대: `run_code` 없이, 다른 화면을 열지 않고 `help card` 나 `[지금 화면 안내]` 근거로 답한다.
  - 둘 다 자동 판정은 어림이다 — 사람이 `answer`·`toolCalls` 를 보고 확정한다.
- 문항마다 고른 화면(마지막 `menu open`, 없으면 답 속에 처음 나온 화면 id·이름), 실제 읽은 절(`helpRefs`), AI 호출 수, 걸린 ms, 답(1,500자)을
  `out/<시각>-<new|old>.json` 에 쓴다. `ok` 는 자동 어림이다 — 답 없음 문항은 "없습니다" 류 문구로만 보므로 사람이 답을 보고 확정한다.
- `HELP_EVAL_PROMPT=old` 이면 바꾸기 전 지시문(`old-prompt.ts`), 힌트 없는 화면 설명, 옛 `help find`(searchManual 상위 3 + 발췌)로 돈다.

### 돌리는 법

모델·키는 env 로만 정한다(관리 화면의 LLM 프로필·DB 는 읽지 않는다). vitest 는 `.env.local` 을 읽지 않으므로 셸에서 넘긴다.

```bash
# 바꾼 뒤(새 지시문)
HELP_EVAL_LLM=1 AI_PROVIDER=openai LLM_API_KEY=… LLM_BASE_URL=… LLM_MODEL=… \
  npx vitest run tests/ai/help-eval/llm.eval.test.ts --reporter=verbose
# 바꾸기 전(옛 지시문) — 같은 모델로
HELP_EVAL_LLM=1 HELP_EVAL_PROMPT=old AI_PROVIDER=openai LLM_API_KEY=… LLM_BASE_URL=… LLM_MODEL=… \
  npx vitest run tests/ai/help-eval/llm.eval.test.ts --reporter=verbose
# 일부만: HELP_EVAL_ONLY=f01,h03,r02
```

Gemini 는 `AI_PROVIDER` 를 빼고 `GEMINI_API_KEY`(·`GEMINI_MODEL`)를 넘긴다.

### 호출 수 어림

문항 68 × 평균 2~3번 ≈ **136~204번**(한 벌). 새·옛 두 벌을 비교하면 **272~408번**이다(옛 지시문에는 `leaves` 규칙이 없어 `leaf` 문항은 빗나가는 것이 정상이다). 문항 하나의 상한은 16스텝(`MAX_STEPS`)이고,
`executeAgentStep` 의 사용자별 하루 상한(500, 인스턴스 메모리)은 시작 때 비운다. 문항은 차례로 하나씩 돈다(동시 호출 없음).
