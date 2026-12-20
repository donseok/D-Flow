# 회의록 후속 조치 1차 개발 체크리스트

2026-12-20 · 착수 전 · [제품 검토](../specs/2026-12-20-project-management-roadmap.md) · [기능 계약과 표본](../specs/2026-12-20-minute-followup-design.md) · [화면 시안](../specs/2026-12-20-minute-followup-mockup.html)

**목표**는 현재 회의록의 문단별 작업·이슈 상태를 읽고 원문으로 이동하는 한 경로를 완성하는 것입니다. 아래 체크박스는 실제 개발 때 사용합니다. 설계서 작성만으로 완료 표시하지 않습니다.

## 작업 순서

| 단위 | 선행 | 검토 가능한 결과 |
|---|---|---|
| A. 계산 규칙 | 없음 | 계약 표본을 통과하는 순수 함수 |
| B. 범위·데이터 조회 | A의 입력 형태 | 누락과 권한을 구분하는 서버 전용 로더 |
| C. 서버 액션 | A, B | 허용 범위만 직렬화한 조회 결과 |
| D. 화면 | A의 표본으로 시작, C로 연결 | 실제 회의록에서 필터·상세·원문 이동 |
| E. 검증·매뉴얼 | A~D | 권한 회귀와 대량 연결 검증 결과, 사용자 안내 |

### A. 첫 커밋 · 원문당 한 행을 만듭니다

- [ ] 신규 `tests/domain/minute-followup.test.ts`에 [설계 §3](../specs/2026-12-20-minute-followup-design.md)의 6행을 독립된 fixture로 작성합니다. 첫 테스트는 원문 순번 `6,1,2,3,4,5`, 개수 `unknown=1, unlinked=1, in_progress=2, done=2`를 단언합니다.
- [ ] `src/lib/domain/issueMinuteSource.ts`에 현행 버전·본문·문단 일치 함수를 추출하고 `src/components/minutes/MinuteViewer.tsx`가 이를 호출하게 합니다. 과거 버전 보기에서는 기존 선택 버전을 그대로 넘깁니다.
- [ ] 신규 `src/lib/domain/minuteFollowup.ts`에 행 타입, 연결 병합, 상태 계산, 필터 함수를 둡니다. 본문 분할·인사이트 가시성·WBS 재매칭은 기존 모듈을 재사용합니다. UI나 서버 import를 넣지 않습니다.
- [ ] 같은 문단의 액션+기한, 다른 문단에 같은 작업, 중복 링크, 동일 본문 위치 이동·동률, 삭제 후 재조회, 해결 후 재개, 99.5%, 상위 작업 롤업, 알 수 없는 상태, 수동 연결만 있는 문서를 검증합니다.

### B. 두 번째 커밋 · 접근 가능한 연결을 끝까지 조회합니다

- [ ] 신규 `src/lib/data/minuteFollowup.ts`는 server-only 모듈로 만듭니다. `getMinuteDetail`, 최신 버전, `minute_insights`, `wbs_item_links`, `issue_links`를 읽습니다. 수정 이력 전체와 첨부 본문은 응답에 포함하지 않습니다.
- [ ] `src/lib/data/{minutes,issues,wbsLinks}.ts`의 매핑을 재사용합니다. 기존 호출자는 계약을 유지하고 신규 로더는 실패를 던지는 엄격 경로를 씁니다. `fetchAllPages` 또는 `fetchAllByKeyset`에서 ID 정렬·총수 검증을 적용합니다. 이슈 비활성 시 쿼리를 아예 보내지 않습니다.
- [ ] 허용된 같은 프로젝트 작업 링크가 있을 때만 `getComputedWbs`를 한 번 호출합니다. 트리를 Map으로 바꾸고 ID·상태·진척 및 표시 필드만 꺼냅니다. 동일 문단에 작업이 늘어도 추가 작업별 쿼리가 없어야 합니다.
- [ ] 신규 `tests/minutes/followup-data.test.ts`에서 0개·1,001개, 2페이지 실패, 중복 페이지, 임베드 누락, 필수 집합 실패, 트리의 단일 상태 누락을 분리해 검증합니다. 기존 `getMinuteLinkedIssues`를 쓰는 `src/lib/ai/agent/portal-query.ts`와 요약 카드의 회귀도 확인합니다.

### C. 세 번째 커밋 · 읽기 액션을 연결합니다

- [ ] 신규 `src/app/actions/minuteFollowup.ts`의 `readMinuteFollowup(input)`에 세션과 워크스페이스 접근 검사를 적용합니다. 호출 인자의 프로젝트 ID를 신뢰하지 않습니다. 상세 페이지의 슬러그·실제 프로젝트·숨김·모듈 검사를 공유하고 [설계 §5](../specs/2026-12-20-minute-followup-design.md)의 실패 코드를 사용합니다.
- [ ] `tests/gates/manifest.ts`에 신규 액션, 세션 가드 근거, 필수 minutes·wbs 모듈과 유효 입력 표본을 등록합니다. 선택 기능인 issues는 활성/비활성 양쪽을 별도 검사합니다. Next 제어 신호는 `unstable_rethrow`로 보존합니다.
- [ ] 신규 `tests/actions/minute-followup.test.ts`에 아래 표를 작성합니다. 실패 응답 전체를 직렬화하여 제목·타 프로젝트 ID·내용·대상 수가 없는지 확인합니다.

| 사례 | 예상 동작 |
|---|---|
| 해당 프로젝트 관리자·멤버·읽기 사용자 | 같은 가시 범위에서 동일 결과. 신규 쓰기 경로 없음 |
| 로그아웃, 다른 워크스페이스, 숨겨진 프로젝트, 권한 조회 실패 | 결과 제공 중단, 대상 상태 로더 호출 0회 |
| 프로젝트 직접 귀속 없음, 문서 보관, minutes 또는 wbs 꺼짐 | 단추 없음, 직접 호출도 결과 없음 |
| issues만 꺼짐 | 작업만 집계. 이슈 조회·수·제목 없음 |
| 최신 버전 변경·본문 변경 | stale. 입력에 새 버전 ID만 덧붙여도 본문 해시가 다르면 중단 |
| 범위 내부 읽기 장애 | read_failed. 빈 결과로 성공 처리 금지 |

### D. 네 번째 커밋 · 현재 회의록에 표시합니다

- [ ] `src/app/(app)/w/[slug]/minutes/[id]/page.tsx`에서 기존 가시 범위 및 기능 여부로 진입 가능성을 전달합니다. 기존 SSR에 전체 작업 조회를 추가하지 않습니다.
- [ ] `src/components/minutes/{MinuteViewer,MinuteInsightCard}.tsx`에 진입 단추와 원문 이동을 연결하고 `MinuteFollowupModal.tsx`를 추가합니다. 기존 공개용 `ShareViewer`에는 단추를 추가하지 않습니다.
- [ ] 표시 문구는 `src/lib/i18n/dict/minutes.ts`에 둡니다. 기존 상태 배지와 공용 Modal의 키보드 동작을 사용합니다. 결과 갱신은 열기·재조회 시에만 합니다. 오류 때 이전 결과를 지웁니다.
- [ ] 신규 `tests/ui/minute-followup.test.tsx`로 초기 호출 0회, 중복 클릭, 잘못된 순서로 도착한 응답, 검색·필터 교집합, 20행 더 보기, 재조회, 닫기, 원문 포커스, 대상 링크, 오류 복구를 확인합니다.

### E. 검증 및 릴리스

- [ ] `src/content/manual/07-meetings-minutes.md`에 행의 의미와 적용 범위, 오류 복구, 작업만 집계 사례를 추가하고 `npm run manual:build` 후 생성물 차이를 확인합니다.
- [ ] 아래 검사를 실행하고 환경·결과·재현 실패를 PR에 기록합니다. 신규 테스트 경로는 A~D 구현 뒤 생성됩니다.

```sh
npx vitest run tests/domain/minute-followup.test.ts tests/domain/minute-wbs.test.ts tests/minutes/annotations.test.ts
npx vitest run tests/minutes/followup-data.test.ts tests/actions/minute-followup.test.ts tests/gates
npx vitest run tests/ui/minute-followup.test.tsx tests/ui/minute-wbs-flow.test.tsx tests/minutes/minute-detail-scope.test.tsx tests/minutes/private-project-hidden.test.ts
npm run lint
npm run typecheck
npm run test
npm run build
```

- [ ] 로컬 Supabase에서 서로 다른 워크스페이스와 비공개 프로젝트가 있는 테스트 계정으로 격리를 확인합니다. 로컬 RLS 스위트에 `tests/rls/minute-wbs-links.test.ts`를 포함합니다. 운영 데이터로 시험하지 않습니다.
- [ ] 360px·768px·1440px, 키보드, 확대 200%, AI 꺼짐을 확인합니다. 탭 이동과 Esc, 원문 강조, 긴 작업명, 조회 실패 재시도를 기록합니다.
- [ ] 기존 화면과 시안의 과제 비교 후 실제 사용자 피드백과 소요 시간을 기록합니다. 권한 유출·완료 오판·오류 시 빈 집계는 출시 차단 사유입니다.
- [ ] 배포 후 기존 회의록 등록·이슈 이동·WBS 이동과 읽기 전용 결과를 확인합니다. 문제가 생기면 D의 진입점부터 제거하고 C→B→A 순으로 관련 변경만 되돌립니다. 권한 사고는 C도 즉시 차단합니다. DB 복구 작업은 없습니다.

## 설계 시점에 확인한 기준 상태

2026-12-20 현재 기존 테스트 7개 파일 152건이 통과했습니다. 아래 명령은 새 기능을 구현하기 전의 비교 기준입니다. A~E의 신규 테스트와 운영 환경 검증은 포함하지 않습니다.

```sh
npx vitest run tests/domain/minute-wbs.test.ts tests/minutes/annotations.test.ts tests/ui/minute-wbs-flow.test.tsx tests/minutes/minute-detail-scope.test.tsx tests/minutes/private-project-hidden.test.ts tests/minutes/toc-linked-issues.test.ts tests/ui/minute-insight-card-heal-error.test.tsx
```

시안에서 상태별 개수, 검색·필터 교집합, 이슈 해결, 작업만 집계, 실패·본문 변경·빈 목록과 복구를 확인했습니다. Chrome에서 360px 및 1120px 폭의 첫 화면도 확인했습니다. 실제 사용자 검증은 남아 있습니다.

## 첫 범위에서 고른 기본값

직접 귀속된 프로젝트의 최신 회의록만, 문단 단위 집계, 별도 확인자 없음, 수동 재조회입니다. 이 기본값은 제품 검토안입니다. 여러 프로젝트가 함께 쓰는 회의록이나 사람의 확인 기록이 필수라면 권한·이력·재개 처리까지 별도 설계를 먼저 보완합니다.
