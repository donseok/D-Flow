---
project: 팀 점심 룰렛 & 더치페이 웹앱
module: lunch-demo
start_date: 2026-12-11
levels:
  - { name: 단계, prefix: PH, progress: rollup }
  - { name: 묶음, prefix: WP, progress: rollup }
  - { name: 작업, prefix: TSK, progress: input }
credits:
  default: { 대기: 0, 설계: 20, 구현중: 50, 구현완료: 70, 테스트완료: 90, 검수완료: 100 }
---

# 팀 점심 룰렛 & 더치페이 웹앱 WBS

## PH-01: 팀 점심 룰렛 & 더치페이 웹앱 개발

### WP-01: 핵심 모듈 4종 병렬 개발

- [ ] TSK-01-01: 메뉴 데이터 및 조건 필터·추첨 엔진 개발   w:2
  - category: dev
  - domain: backend
  - priority: high
  - requirements: Node.js ES module(외부 라이브러리 없음)인 src/menu-engine.mjs에 named export로 DEFAULT_MENUS(16개 직장인 점심 메뉴 배열, 각 원소는 { id, name, category, price, tags } 형태이며 category는 한식·중식·일식·양식·분식 중 하나), filterMenus(menus, options), pickWeightedMenu(menus, options)를 구현한다. filterMenus는 options({ category, maxPrice, excludeIds })로 필터링한 새 배열을 반환하며 menus가 배열이 아니거나 maxPrice가 음수/비유한 숫자면 TypeError를 던진다. pickWeightedMenu는 빈 배열이면 null을 반환하고 options({ recentIds = [], random = Math.random })에서 recentIds에 포함된 메뉴는 가중치 0.25, 나머지는 1로 추첨해 선택된 메뉴 객체를 반환한다. tests/menu-engine.test.mjs에 node:test와 node:assert/strict로 테스트를 작성한다. 이 두 파일과 docs/tasks/TSK-01-01 기록만 변경하고 package.json 및 다른 작업 파일은 건드리지 않는다.
  - acceptance: DEFAULT_MENUS 16건 이상 / 카테고리·예산·제외 ID 필터 정확 동작 / recentIds 감점 가중치 추첨 검증 / 잘못된 입력 TypeError / npm test 전체 통과

- [ ] TSK-01-02: SVG 룰렛 휠 렌더링 및 각도·당첨 계산 개발   w:2
  - category: dev
  - domain: frontend
  - priority: high
  - requirements: Node.js·브라우저 공용 ES module(DOM API 미사용, 외부 라이브러리 없음)인 src/roulette-wheel.mjs에 named export로 buildWheelSlices(items), computeSpinResult(items, options), renderWheelSvg(slices, size = 320)를 구현한다. buildWheelSlices는 2개 이상의 문자열 또는 { id, name } 객체 배열을 받아 각 칸의 { index, label, startAngle, endAngle, color } 배열을 반환한다(2개 미만이면 RangeError). computeSpinResult는 options({ turns = 5, random = Math.random })로 12시 포인터 기준 최종 회전각(totalDegrees), targetIndex, winner, slices를 반환하며 최종 각도를 360으로 나눈 포인터 위치가 targetIndex 구간과 정확히 일치해야 한다. renderWheelSvg는 순수 SVG 문자열을 반환하며 라벨의 XML 특수문자(& < > " ')를 이스케이프한다. tests/roulette-wheel.test.mjs에 node:test와 node:assert/strict로 테스트를 작성한다. 이 두 파일과 docs/tasks/TSK-01-02 기록만 변경하고 package.json 및 다른 작업 파일은 건드리지 않는다.
  - acceptance: 2개 미만 입력 RangeError / 슬라이스 각도 합 360도 / 회전 최종각과 당첨 섹터 일치 / SVG 문자열 및 특수문자 이스케이프 검증 / npm test 전체 통과

- [ ] TSK-01-03: 더치페이 N빵 및 최소 송금 정산 계산기 개발   w:2
  - category: dev
  - domain: backend
  - priority: high
  - requirements: Node.js·브라우저 공용 ES module(외부 라이브러리 없음)인 src/split-bill.mjs에 named export로 splitBill(participants, totalAmount, options)와 settleTransfers(shares)를 구현한다. participants는 1명 이상의 { name, weight = 1, paid = 0 } 배열, totalAmount는 0 이상 유한 숫자, options.unit 기본값은 100이다(잘못된 배열·음수 금액·0 이하 가중치·0 이하 unit은 TypeError 또는 RangeError). splitBill은 가중치 비율로 unit 단위 반올림 부담액(share)을 계산하되 전체 share 합계가 totalAmount와 정확히 일치하도록 끝수 차액을 보정하고 각 원소 { name, share, paid, balance }를 반환한다(balance = paid - share). settleTransfers는 shares 배열을 받아 채권자·채무자를 그리디 매칭해 최소 횟수의 { from, to, amount }[] 송금 목록을 반환하며 송금 합계는 총 채무액과 일치해야 한다. tests/split-bill.test.mjs에 node:test와 node:assert/strict로 테스트를 작성한다. 이 두 파일과 docs/tasks/TSK-01-03 기록만 변경하고 package.json 및 다른 작업 파일은 건드리지 않는다.
  - acceptance: 균등·차등 가중치 정산 합계 오차 0원 / 잔액 보정 검증 / 다자 결제 최소 송금 목록 정확 계산 / 잘못된 입력 예외 검증 / npm test 전체 통과

- [ ] TSK-01-04: 점심 히스토리 저장소 및 통계 집계 개발   w:2
  - category: dev
  - domain: backend
  - priority: high
  - requirements: Node.js·브라우저 공용 ES module(외부 라이브러리 없음)인 src/history-store.mjs에 named export로 createHistoryStore(storage = null, storageKey = 'lunch-history-v1')를 구현한다. storage는 getItem/setItem 메서드를 가진 객체(예: localStorage)를 받으며 null이면 내부 메모리 저장소로 동작한다. 반환 객체는 addEntry({ menuId, menuName, category, totalAmount = 0, headcount = 1, date }), listEntries()(최신순 복사본), recentMenuIds(limit = 3)(중복 제거 최근 메뉴 ID 배열), topMenus(limit = 3)({ menuId, menuName, count }[] 횟수 내림차순), clear() 메서드를 제공한다. 저장소 JSON이 깨져 있어도 예외로 죽지 않고 빈 배열로 안전하게 복구한다. tests/history-store.test.mjs에 node:test와 node:assert/strict로 테스트를 작성한다. 이 두 파일과 docs/tasks/TSK-01-04 기록만 변경하고 package.json 및 다른 작업 파일은 건드리지 않는다.
  - acceptance: 메모리·모의 storage 양쪽 영속 동작 / 최신순 조회·중복 제거 recentMenuIds / topMenus 횟수 정렬 / 깨진 JSON 안전 복구 / npm test 전체 통과

### WP-02: 브라우저 웹앱 통합 및 실행기 조립

- [ ] TSK-02-01: 점심 룰렛 & 더치페이 웹앱 통합 조립 및 로컬 서버   w:2
  - category: dev
  - domain: frontend
  - priority: high
  - depends: TSK-01-01, TSK-01-02, TSK-01-03, TSK-01-04
  - requirements: WP-01에서 구현된 4개 모듈(src/menu-engine.mjs, src/roulette-wheel.mjs, src/split-bill.mjs, src/history-store.mjs)을 그대로 import하여 브라우저에서 바로 실행 가능한 웹앱을 완성한다. 루트 index.html과 src/app.mjs에 깔끔한 라이트 톤 2단 UI(왼쪽: 카테고리·예산 필터, SVG 룰렛 회전 애니메이션 및 당첨 결과, 히스토리 기록 버튼 / 오른쪽: 인원·가중치·결제자 입력, 더치페이 결과 및 송금 안내 / 하단: 최근 기록과 인기 TOP 3)를 구현한다. 또한 Node 내장 http/fs 모듈만으로 루트 정적 파일(.html·.mjs·.css)을 서빙하는 src/server.mjs를 작성하고 테스트 가능하도록 createStaticHandler(rootDir)를 named export하며 직접 실행 시 PORT(기본 3030)로 기동한다. tests/app.test.mjs에 4개 모듈 연동 E2E 흐름(필터→추첨→기록→정산→송금)과 createStaticHandler의 HTTP 200/404 및 경로 이탈 차단 테스트를 작성한다. package.json과 WP-01의 4개 모듈 파일은 수정하지 않는다.
  - acceptance: 4개 모듈 연동 통합 테스트 통과 / node src/server.mjs 기동 후 index.html·src/*.mjs 정상 서빙 / 경로 이탈(../) 403·404 차단 / 브라우저에서 룰렛·정산·이력 전체 동작 / npm test 전체 통과
