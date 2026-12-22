#!/bin/sh
# install.sh — dflow-kit 을 대상 리포에 심는다.
# 사용법: ./install.sh <대상 리포 경로> [--hooks]   (--hooks 는 어느 자리에 써도 된다)
# 하는 일: 의존 명령 점검 → .claude/skills/dflow-* 복사(갱신) → .env 초안·.gitignore 보강 → 다음 단계 안내
# 하지 않는 일: 토큰 발급·.env 값 기입(사람 몫), git commit.
set -eu

KIT_DIR=$(cd "$(dirname "$0")" && pwd)
# 인자: <대상 리포 경로>(하나)와 --hooks — --hooks 는 어느 자리에 써도 받는다.
TARGET=""; HOOKS=0
for a in "$@"; do
  case "$a" in
    --hooks) HOOKS=1 ;;
    -*) echo "알 수 없는 옵션: $a" >&2; echo "사용법: install.sh <대상 리포 경로> [--hooks]" >&2; exit 2 ;;
    *) [ -z "$TARGET" ] || { echo "대상 리포 경로는 하나만 쓴다: $TARGET, $a" >&2; exit 2; }; TARGET="$a" ;;
  esac
done
[ -n "$TARGET" ] || { echo "사용법: install.sh <대상 리포 경로> [--hooks]" >&2; exit 2; }
[ -d "$TARGET" ] || { echo "대상 폴더 없음: $TARGET" >&2; exit 2; }
TARGET=$(cd "$TARGET" && pwd)
[ -d "$TARGET/.git" ] || echo "경고: $TARGET 은 git 리포가 아니다 — dflow-dev 는 git 리포 루트에서만 동작한다." >&2

# Windows 의 네이티브 jq.exe(winget·choco)는 출력 줄끝을 CRLF 로 바꾼다 — $(jq -r …) 로 받은 값 끝에 CR 이 붙어 주소·비교·파일이 깨진다.
# -b(jq 1.6+) 로 그 변환을 끈다. 다른 OS 는 건드리지 않는다. jq 가 없으면 감싸지 않는다(도구 점검이 "없음"을 그대로 보게).
case "$(uname -s 2>/dev/null)" in
  MINGW*|MSYS*|CYGWIN*) if command -v jq >/dev/null 2>&1; then jq() { command jq -b "$@"; }; fi ;;
esac

# 1) 의존 점검 — 필수: git·curl·jq (dflow.sh 는 curl·jq, poll.sh 는 jq). gh·node 는 일부 기능에만 쓰므로 없어도 설치하고 경고만 한다.
#    Windows 는 Git Bash(Git for Windows) 에서 실행한다. dflow-team 은 powershell.exe 도 쓴다(프로세스 시작 시각).
missing=""
for c in git curl jq; do command -v "$c" >/dev/null 2>&1 || missing="$missing $c"; done
if [ -n "$missing" ]; then
  echo "필요한 명령이 없다:$missing" >&2
  echo "  macOS: brew install${missing}" >&2
  echo "  Windows(Git Bash): winget 또는 scoop 으로 설치${missing}" >&2
  exit 2
fi
command -v gh >/dev/null 2>&1 || echo "경고: gh 가 없다 — dflow.sh done --auto-links(PR 링크 자동 첨부)가 동작하지 않는다. 필요하면 설치한다." >&2
command -v node >/dev/null 2>&1 || echo "경고: node 가 없다 — dflow-export·dflow-wbs-nlevel(WBS 내보내기·N단 가져오기) 스크립트가 동작하지 않는다(node 18.17 이상)." >&2

# 2) 스킬 복사 — 스킬 폴더 단위로 통째 갱신(사본에서 고친 것은 덮인다 — 정본은 킷)
mkdir -p "$TARGET/.claude/skills"
for s in "$KIT_DIR"/skills/dflow-*; do
  name=$(basename "$s")
  rm -rf "$TARGET/.claude/skills/$name"
  cp -R "$s" "$TARGET/.claude/skills/$name"
done
# 공용 node 헬퍼·문체 가이드 — dflow-export·dflow-wbs-nlevel 스크립트가 쓴다(스킬 폴더와 같은 규칙으로 통째 갱신)
if [ -d "$KIT_DIR/skills/_shared" ]; then
  mkdir -p "$TARGET/.claude/skills/_shared"
  for d in "$KIT_DIR"/skills/_shared/*; do
    name=$(basename "$d")
    rm -rf "$TARGET/.claude/skills/_shared/$name"
    cp -R "$d" "$TARGET/.claude/skills/_shared/$name"
  done
fi
chmod +x "$TARGET"/.claude/skills/dflow-work/scripts/dflow.sh "$TARGET"/.claude/skills/dflow-poll/scripts/poll.sh

# 3) .env 초안 + .gitignore
if [ ! -f "$TARGET/.env" ]; then
  cp "$KIT_DIR/.env.example" "$TARGET/.env"
  echo ".env 초안 생성 — 값을 채워야 한다: $TARGET/.env"
else
  echo ".env 이미 있음 — DFLOW_API_BASE / DFLOW_PATS / DFLOW_PROJECT_ID 세 키가 있는지 확인할 것"
fi
touch "$TARGET/.gitignore"
# 먼저 git 에 묻는다 — 이미 무시되고 있으면(.env*·*.env 같은 다른 패턴 포함) 줄을 더하지 않는다.
# git 이 판정하지 못하거나(리포가 아님 등) 무시되지 않으면 `.env` 줄이 있는지로 본다.
if git -C "$TARGET" check-ignore -q .env 2>/dev/null; then :
else grep -qx '\.env' "$TARGET/.gitignore" || printf '\n# dflow-kit — 토큰 파일\n.env\n' >> "$TARGET/.gitignore"
fi

# 3-c) 줄끝 고정: Windows 의 core.autocrlf=true 클론에서 스킬 스크립트가 CRLF 로 바뀌면 sh 가 `\r` 에서 죽는다.
touch "$TARGET/.gitattributes"
grep -qxF '.claude/skills/** text eol=lf' "$TARGET/.gitattributes" || printf '\n# dflow-kit — 스킬 스크립트 줄끝 고정\n.claude/skills/** text eol=lf\n' >> "$TARGET/.gitattributes"

# 3-b) 좌석표 heartbeat 훅 — --hooks 를 줬을 때만 ~/.dflow/hooks 에 복사한다. settings.json 은 건드리지 않는다(안내만).
if [ "$HOOKS" = 1 ]; then
  mkdir -p "$HOME/.dflow/hooks"
  cp "$KIT_DIR/hooks/heartbeat.sh" "$HOME/.dflow/hooks/heartbeat.sh" && chmod +x "$HOME/.dflow/hooks/heartbeat.sh"
  echo "훅 복사: $HOME/.dflow/hooks/heartbeat.sh — ~/.claude/settings.json 등록은 README 「좌석표 heartbeat 훅」 참조"
fi

# 3-2) 워커 권한 준비: dflow-team 의 프로세스 백엔드 팀원(claude -p)은 비대화형이라 권한 확인이
#      필요한 명령이 거부되면 failed permission 으로 끝난다. 워커는 git 을 절대경로로 부르므로 허용
#      규칙도 절대경로 형태로 넣는다. 이미 있는 항목과 settings.json 의 다른 키는 보존한다.
GIT_ABS=$(command -v git)
SETTINGS="$TARGET/.claude/settings.json"
[ -f "$SETTINGS" ] || printf '{}\n' > "$SETTINGS"
jq --arg git "Bash($GIT_ABS *)" --slurpfile add "$KIT_DIR/worker-allow.json" \
  '.permissions.allow = (((.permissions.allow // []) + [$git] + $add[0].allow) | unique)' \
  "$SETTINGS" > "$SETTINGS.tmp" && mv "$SETTINGS.tmp" "$SETTINGS"
echo "권한 준비: $SETTINGS 의 permissions.allow 에 워커 허용 목록을 합쳤다 (Bash($GIT_ABS *) 는 이 PC 의 git 경로다. 다른 PC 에서 설치하면 그 경로의 규칙이 하나 더 붙는다)"

# 4) 버전 표식
cp "$KIT_DIR/VERSION" "$TARGET/.claude/skills/DFLOW_KIT_VERSION" 2>/dev/null || true

cat <<EOF

설치 완료: $TARGET/.claude/skills/ (dflow-work · dflow-dev · dflow-poll · dflow-merge · dflow-team · dflow-export · dflow-wbs-nlevel)

다음 단계
  1. D-Flow 웹 → 우상단 계정 → 「개인 액세스 토큰(PAT)」 에서 발급한다(조회·claim 두 칸 모두).
  2. $TARGET/.env 에 DFLOW_API_BASE · DFLOW_PATS · DFLOW_PROJECT_ID 를 기입한다(토큰은 다른 곳에 붙여넣지 말 것).
  3. cd "$TARGET" && sh .claude/skills/dflow-work/scripts/dflow.sh doctor   (.env 는 dflow.sh 가 직접 읽는다)
  4. Claude Code 를 $TARGET 에서 열고 /dflow-work 를 쓴다. 스킬 킷은 리포에 커밋해 팀과 공유한다.
  5. 한 줄로 하려면: D-Flow 프로젝트의 에이전트 화면 「내 PC 연결」 에 나오는 명령을 그대로 붙여 넣는다.
  참고(Windows·Git Bash): .gitattributes 로 스킬 줄끝을 LF 로 고정했다. 이미 CRLF 로 받은 클론이면 git add --renormalize . 뒤 커밋한다.
  참고(좌석표 heartbeat 훅): ./install.sh <리포> --hooks 뒤 README 「좌석표 heartbeat 훅」 대로 settings.json 에 등록한다.
EOF
