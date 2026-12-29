# 에이전트 오피스 인물 사진

인물 사진 한 장에서 화면이 쓰는 자료(평면 사진·입체 사진·지도·배경·좌표)를 만든다. 쓰는 법과 사진 만드는 법은
`build-live.py` 머리말에 있다. Python 환경과 모델(약 1GB)은 PC 마다 따로 준비한다 — 리포에 싣지 않는다.

## 진행 상태 (2026-12-30)

- 인물 풀 40명 모두 일하는 사진(`work`)과 손 흔드는 사진(`blocked`)이 있다. 마지막 두 명(`p06`·`bot`)을 이날 더했다.
- 12/23~24 에 자료를 뽑던 원래 스크립트는 어디에도 남지 않아 `build-live.py` 를 다시 만들었다. 기존 자료와 조금 다르게 나오므로
  새 사진에만 쓴다(`--check` 로 기존 사진과의 차이를 잴 수 있다).

## 남은 일 (하기로 정한 것은 아니다 — 사용자 결정 대기)

1. **기존 31장의 오른쪽 눈 좌표가 실제 눈에서 벗어나 있다** — 깜박이거나 졸 때 한쪽 눈만 감긴다(예: `p08-blocked`).
   `portraitLive.ts` 의 `eyes` 둘째 값만 새 스크립트의 눈 좌표로 바꾸면 된다(좌표 31줄, 파일은 그대로).
   대상: cat-relax, p06-relax, p06-work, p08-blocked, p08-relax, p08-work, p10-relax, p13-blocked, p17-blocked, p17-work,
   p18-blocked, p18-work, p19-blocked, p20-blocked, p22-blocked, p22-work, p26-blocked, p26-work, p28-blocked, p28-work,
   p29-blocked, p31-blocked, p32-blocked, p32-work, p34-blocked, p36-blocked, p36-work, p37-blocked, p38-blocked,
   p44-blocked, p44-work. 바꾼 뒤에는 눈을 감긴 화면을 실제로 그려 확인한다.
2. **`p12`~`p45` 34명은 휴식(`relax`)·무응답(`stale`) 사진이 없다**(68장). `bot`·`p06`·`p10`·`human_f` 는 `stale` 이 없다.
   없으면 일하는 사진으로 대신 보인다. 한 장에 생성 1분·자료 추출 30초쯤이고 이미지 생성 사용량이 그만큼 든다.
3. 새 사진의 3D 사무실 보기는 오려내기를 식대로 모의해 봤을 뿐 실제 화면으로는 보지 않았다.
