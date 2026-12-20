# 변화관리 개발 계획 · 한 페이지에서 읽고 쓰기

2026-12-20 · 개발·로컬 검증 끝(브랜치 `feat/change-management`, 운영 미적용 — 아래 「남은 일」) · [설계서](../specs/2026-12-20-change-management-design.md) · [시안](../specs/2026-12-20-change-management-mockup.html) · [로드맵](../specs/2026-12-20-project-management-roadmap.md) · [구현 계획](2026-12-20-change-management-impl.md)

**완료 기준** — 작성자가 제목과 내용만 입력해 바로 게시하고, 필요하면 이미지와 문서를 함께 첨부합니다. 독자는 목록에서 작성 및 최종 수정 정보와 첨부를 바로 확인합니다. 이 문서는 이전 단계별 변화관리 계획 전체를 대체합니다.

검증 근거(2026-12-20, 전용 로컬 스택): `npm run lint`(오류 0) · `typecheck` · `test`(1,262 파일·17,438건) · `build`(prebuild 킷 검사 포함) PASS, `db:reset`(0000~0065) → `dev:bootstrap` → `test:rls`(74 파일·1,217건) · `settings:verify` PASS, 실제 DB 롤백 리허설 PASS, 실제 Chrome 화면 확인(관리자·멤버·다른 워크스페이스 관리자, 1440·360px). 상세는 과제 9 보고서(`.superpowers/sdd/2026-12-20-change-management-impl/task-9-report.md`).

## 1. 데이터와 접근

- [x] 다음 마이그레이션 번호로 [설계 §4](../specs/2026-12-20-change-management-design.md)의 `change_posts`, `change_post_files` 두 표와 롤백을 준비합니다. 계정 삭제 시 작성·수정·업로드 계정 참조만 비우고 글과 날짜를 보존합니다. 빈 워크스페이스 삭제 검사에 글 유무를 반영합니다.
  — `0065_change_posts.sql` + `rollbacks/0065_change_posts_rollback.sql`. 세 계정 참조는 `on delete set null`(RLS ⑥ + 화면: 지운 계정의 글이 「삭제된 사용자」로 남음). 빈 워크스페이스 삭제는 0055 의 FK 훑기가 `change_posts` 를 잡고 `platform.ws.remaining.changes`(「변화관리 글 {n}건」)로 보인다(RLS ⑥).
- [x] `(workspace_id, created_at desc, id desc)` 인덱스와 `(workspace_id, request_id)` 유일 제약을 둡니다. 공백만 있는 글과 제목 줄바꿈, 길이 초과를 서버와 DB에서 검증합니다.
  — `change_posts_ws_created_idx`·`change_posts_request_key`. 화면·액션은 `validateChangeInput`(코드 포인트 길이), RPC 는 JS `trim()` 공백 집합으로 다시 거부(RLS ② 경계 120·3,000자).
- [x] RLS를 켜고 세션 조회 시 현재 소속과 모듈 허용 여부를 검사합니다. 익명·타 공간 조회와 직접 쓰기를 막습니다. 등록은 서버에서 워크스페이스 관리자 권한을 재검증합니다. 보관·비활성 공간에 등록할 수 없습니다.
  — 소속은 RLS `is_ws_member`(보관 판정 포함), 모듈은 읽기·쓰기 액션과 페이지의 `requireModule` 관문(세션이 PostgREST 로 직접 읽는 길에는 모듈 판정이 없다 — 소속 검사만). 세션 insert·update·delete 42501, RPC 는 `actor_is_workspace_admin` 재판정, 보관 워크스페이스 42501(RLS ②·⑤), 모듈 꺼짐 → `ERR_MODULE_DISABLED`(액션 테스트)·「이 기능은 꺼져 있습니다」 화면(실제 화면).
- [x] 비공개 저장소에 change-files 경로를 추가합니다. 원본 파일명을 경로로 직접 사용하지 않고, 서버가 발급한 객체 키와 실제 업로드 정보를 검사합니다. 등록·수정 시 최종 첨부 수와 크기를 재검증합니다.
  — 비공개 버킷 `change-files`(50MiB 상한), 키 `ws/<ws>/p/_/change-files/<post>/<file>-<안전한 이름>`. 업로드는 관리자 가드 → 모듈 관문 → 검증 뒤 service_role 이 만든 서명 업로드 URL(INSERT 정책은 2차 방어). RPC 가 `storage.objects` 의 존재·크기와 최종 개수(10)를 다시 본다(RLS ③, 실제 Storage API ①~⑦). 서버 액션 재전송으로 50MB 초과·11개 업로드 준비 거부 확인.
- [x] 글과 파일 참조를 한 트랜잭션으로 반영하고 버전 충돌, 중복 요청, 미연결 객체 정리를 테스트합니다. 워크스페이스 간 파일 연결과 직접 다운로드를 차단합니다.
  — RPC 한 번(RLS ①·④, 충돌 P0001 이 PostgREST 에서 곧바로 돌아옴 — Storage API ⑥), 미연결 객체는 아무도 못 읽고 `change-files-gc` 잡이 24시간 뒤 지운다(`tests/jobs/change-files-gc.test.ts`). 복합 FK 로 타 공간 연결 23503, 다른 공간 관리자의 서명 URL 요청·저장소 직접 서명·내려받기 모두 실패(화면 확인).

## 2. 메뉴와 서버

- [x] `src/lib/modules/{defaults,registry,labels}.ts`에 changes를 workspace 전용으로 등록합니다. [내비 ID](../../../src/lib/nav/ids.ts), [아이콘](../../../src/components/app/navIcons.ts), 메뉴 허용 설정과 기존 저장 순서를 점검합니다.
  — `ws.changes`(ws.shared 25, `ScrollText`). 허용 전에는 메뉴가 없고, 허용 뒤 회의록 바로 아래에 보인다(화면 확인).
- [x] `src/app/(app)/w/[slug]/changes/page.tsx`에 `loadWorkspaceScope`와 `requireModulePage`를 적용합니다. 목록과 등록을 같은 페이지에서 처리합니다.
- [x] `src/lib/data/changes.ts`의 listChangePosts는 검색을 먼저 적용하고 정렬 키로 20개씩 반환합니다. 검색어는 앞뒤 공백 제거·NFC 정규화 후 영문 대소문자를 구분하지 않습니다. 검색 중 이전 응답이 새 결과를 덮지 않게 합니다.
  — 커서는 PostgREST 원문 µs 시각 + id. 화면에서 NFD 한글·앞뒤 공백·대소문자·`%`·`,`·`_`·괄호 검색, 검색 + 「더 보기」(20+1), 전체 25건 정렬이 DB 순서와 같음을 확인. 늦게 온 응답은 요청 순번으로 버린다.
- [x] `src/app/actions/changes.ts`에 createChangePost, updateChangePost, prepareChangeUpload, getChangeFileUrl을 추가하고 `tests/gates/manifest.ts`에 등록합니다. 서버가 슬러그로 실제 공간을 확인하고 세션에서 작성·수정자를 결정합니다. 등록·수정과 업로드는 관리자만, 첨부 열람은 글을 볼 수 있는 구성원만 허용합니다. 재전송은 동일 키와 동일 입력이면 최초 결과를 반환하고 다른 내용이면 거절합니다.
  — 더해 `fetchChangePosts`·`getChangePreviewUrls`. 멤버 쿠키로 등록·수정·업로드 준비 액션을 직접 보내면 「권한 없음」, 첨부 링크는 받음(화면 확인). 재전송 replayed·REQUEST_REUSED 는 RLS ④·액션 테스트.
- [x] 표시명과 첨부 메타데이터를 목록 단위로 일괄 로드합니다. 첨부가 없을 때는 저장소 호출을 생략합니다. 로딩 오류를 첨부 없음으로 처리하지 않습니다.
  — 쪽마다 파일 한 번·이름 한 번(이름은 adminFor 로 읽어 떠난 구성원 이름도 보임 — 화면 확인). 글 0건이면 files·profiles 미호출, 미리보기 URL 은 이미지가 있을 때만 쪽 단위 한 번. files 조회 오류는 `{ ok: false }`(`tests/data/changes.test.ts`).

## 3. 화면과 검증

- [x] 기존 PageFrame의 portal 폭, PageHeader, 공용 btn·app-input·app-textarea와 포털 색상·글자 크기·여백을 사용합니다. 시안의 빌드 CSS나 별도 셸을 앱에 복사하지 않습니다.
- [x] 작성 정보와 최종 수정 정보를 본문·첨부 아래에 표시합니다. 수정 전에는 작성 정보만 보이고 본문 또는 첨부만 바꿔도 최종 수정 정보를 갱신합니다. 수정 저장 시 기존 순서를 유지합니다.
- [x] 선택 첨부와 기존 파일을 같은 폼에서 확인·제거합니다. 이미지 확대와 닫기·키보드 포커스 복귀, 문서 내려받기, 긴 파일명, 10개/11개, 50MB/초과, 미리보기 실패와 전송 재시도를 확인합니다.
  — 모두 실제 Chrome 으로 확인(정확히 52,428,800바이트는 올라가고 1바이트 넘으면 거부, HTML 을 담은 `.png` 는 미리보기 없이 내려받기 단추). **단, 한글 파일명은 내려받으면 `%EA%B3%B5…` 처럼 퍼센트 인코딩된 이름으로 저장된다**(바이트는 원본과 같음) — supabase-js 2.108 `createSignedUrl` 이 `download` 이름을 두 번 인코딩하는 문제로, 회의록·이슈·산출물 첨부도 같은 호출을 쓴다. 「남은 일」 참조.
- [x] 수정 취소·변경 없는 저장·동시 수정·일부 업로드 실패·서명 만료·탈퇴 계정을 검증합니다. 원본 파일의 실제 삭제는 글 변경 성공 뒤에만 수행합니다.
  — 두 탭 동시 수정 → 충돌 안내 → 취소 뒤 새 버전으로 다시 고치기 성공, 일부 업로드 실패 → 실패한 파일만 다시 올림(새 글 `isNew`), 65초 뒤 확대·내려받기 성공, 지운 계정은 「삭제된 사용자」. 수정에서 뺀 PDF 객체는 RPC 성공 뒤 지워짐(화면 확인 뒤 객체 수 대조), 실패 시 지우지 않음은 `noRemoveOnRpcFailure` 액션 테스트.
- [x] `src/components/changes/ChangesView.tsx`에 제목·본문을 모두 표시하는 목록, 검색, 인라인 등록 폼을 구현합니다. 한국어 문구를 사전에 등록하고 도움말을 갱신합니다.
  — 사전 `src/lib/i18n/dict/changes.ts`, 매뉴얼 13장·길잡이 힌트 `ws.changes`.
- [x] 등록 성공 시 입력과 검색을 비우고 새 글을 맨 위에 둡니다. 취소하면 이전 검색을 유지합니다. 실패하면 작성 내용은 남깁니다. 엔터로 본문 줄바꿈이 가능해야 합니다.
- [x] 독자 계정에서 입력 버튼이 없는지, 직접 요청도 거절되는지 검사합니다. 다른 공간의 제목·검색 결과가 섞이면 출시를 중단합니다.
  — 멤버 화면에 등록·수정 버튼 0개, 직접 요청 거절. 같은 낱말을 가진 B 공간 글은 A 검색에 섞이지 않고, B 관리자의 `/w/<A>/changes` 는 404.
- [x] 21번째 글도 검색되는지, 특수문자를 포함한 내용이 안전한 일반 텍스트로 보이는지, 이중 클릭으로 중복 등록되지 않는지 확인합니다. 360px·데스크톱과 키보드로 전체 흐름을 점검합니다.
  — `<script>`·`<b>` 가 글자 그대로 보임, 이중 클릭 → 액션 1회·글 1건, 1440·360px 가로 스크롤 없음, 키보드만으로 등록(폼 열면 제목 포커스, 저장·취소 뒤 단추로 포커스 복귀).
- [x] 로컬 DB에서 격리·마이그레이션·롤백을 검증하고 게이트·메뉴·UI 테스트, lint, typecheck, test, build를 실행합니다. 문제가 발생하면 모듈을 비활성화하고 기존 글을 보존합니다.
  — 데이터 없는 DB 에서 롤백 → 0065 재적용(표·RPC·버킷·정책·`storage_ws` 왕복) PASS, 글이 있으면 롤백이 `CHANGE_POSTS_ROLLBACK_NOT_EMPTY` 로 멈춤(실측). 허용 목록에서 빼면 메뉴가 사라지고 페이지는 「이 기능은 꺼져 있습니다」, 글은 그대로.

## 남은 일

- **운영 적용** — 0065 를 운영 DB 에 먼저 적용(`db:apply … --target prod` + `schema_migrations` 행)한 뒤 코드 배포. 코드가 나가기 전에는 어느 워크스페이스의 허용 목록에도 `changes` 를 넣지 않는다(옛 코드는 모르는 id 를 손상으로 읽고 비core 모듈을 모두 닫는다).
- **기존 워크스페이스 허용 켜기** — 자동 이관 없음. 배포 뒤 플랫폼 관리자가 각 워크스페이스 설정의 허용 기능에서 켠다(새 워크스페이스는 기본으로 켜짐).
- **한글 첨부 파일명 퍼센트 인코딩**(변화관리 밖에도 걸림) — supabase-js `createSignedUrl({ download })` 이중 인코딩. 회의록·이슈·산출물 첨부와 함께 따로 고친다.
- 과제 7 재리뷰에서 미룬 사소한 것 셋(충돌 뒤 다시 읽는 동안의 수정 단추, 충돌 뒤 1쪽으로 돌아감, 확대 로딩 role=status 의 aria-label) — 최종 수정 묶음.
