#!/bin/sh
# connect.sh — 이 PC 의 Claude Code 를 D'Flow 서버에 한 번에 연결한다.
# 쓰임(프로젝트 저장소 폴더 안에서):
#   curl -fsSL <서버>/api/kit/connect.sh | sh -s -- --server <서버> --project <프로젝트 ID> [--no-hooks] [--update-skills]
#   (파일로 받아 sh connect.sh --server … 로 돌려도 같다)
# 하는 일: 인자·자리·도구 검사 → 서버에서 킷 받기 → 연결 키 받기 → 스킬 설치(저장소에 이미 커밋돼 있으면 건너뜀)
#          → .env 의 DFLOW_ 세 키 → ~/.claude 훅 등록 → 서버 킷의 dflow.sh doctor --strict 로 점검.
# exit: 0 연결 준비 완료 / 1 설치는 됐지만 점검에 문제 / 2 사용법·환경(인자, 저장소 밖, 도구 없음, 키를 받을 길 없음 —
#       터미널·DFLOW_TOKEN 이 없고 .env 에 키도 없을 때, 키 형식, .env 가 git 추적 중, 키가 여럿인 .env 에 없는 키)
#       / 6 킷을 받거나 설치하지 못함(시간 초과·로컬 파일 쓰기 실패 포함)
# exit 2 로 끝나는 검사는 모두 저장소·홈의 파일을 하나도 바꾸기 전에 한다(킷은 임시 폴더에만 받는다).
#
# 연결 키(토큰)는 셸 변수와 내장 명령(printf·read·case·[)·권한 600 파일로만 다룬다 — 출력·명령줄 인자·파일 이름·로그에
# 내지 않고 외부 프로그램의 인자로도 넘기지 않는다. 형식이 틀려도 값을 되풀이하지 않는다.
# 표준입력은 이 스크립트 자신이다(curl … | sh). 그래서 사용자 입력은 터미널(/dev/tty)에서만 읽고 main 은 </dev/null 로 돈다.
# 내려받기가 중간에 끊겨도 반쪽만 실행되지 않게 모든 일은 함수 안에 두고 맨 끝 줄에서 main 을 부른다.
# DFLOW_CONNECT_TTY: 키를 물을 터미널 경로(기본 /dev/tty). 시험에서 진짜 터미널을 막으려고 둔다.

# Windows 의 네이티브 jq.exe(winget·choco)는 출력 줄끝을 CRLF 로 바꾼다 — $(jq -r …) 로 받은 값 끝에 CR 이 붙어 주소·비교·파일이 깨진다.
# -b(jq 1.6+) 로 그 변환을 끈다. 다른 OS 는 건드리지 않는다. jq 가 없으면 감싸지 않는다(도구 점검이 "없음"을 그대로 보게).
case "$(uname -s 2>/dev/null)" in
  MINGW*|MSYS*|CYGWIN*) if command -v jq >/dev/null 2>&1; then jq() { command jq -b "$@"; }; fi ;;
esac

# ---- 출력 --------------------------------------------------------------------
say()  { printf '%s\n' "$1"; }
ok()   { printf '  ✓ %s\n' "$1"; }
warn() { printf '  ⚠ %s\n' "$1" >&2; }
# fail <코드> <줄>… — 줄마다 표준오류에 찍고 끝낸다(임시 폴더·터미널은 EXIT trap 이 정리한다).
fail() {
  _f_code=$1; shift
  for _f_l in "$@"; do printf '%s\n' "$_f_l" >&2; done
  exit "$_f_code"
}

usage_text() {
  cat <<'EOF'
사용법: curl -fsSL <서버>/api/kit/connect.sh | sh -s -- --server <서버 주소> --project <프로젝트 ID> [--no-hooks] [--update-skills]
  --server <주소>    D'Flow 서버 주소(http:// 또는 https://)
  --project <ID>     이 저장소가 맡는 D'Flow 프로젝트 ID(UUID)
  --no-hooks         ~/.claude 의 실시간 신호 훅을 등록하지 않는다
  --update-skills    저장소에 커밋된 스킬도 서버의 킷으로 다시 설치한다(팀에서 한 사람이 갱신해 커밋할 때)
EOF
}

bad_usage() {
  printf '%s\n' "$1" >&2
  usage_text >&2
  printf '%s\n' '에이전트 화면의 「내 PC 연결」에서 명령을 복사해 그대로 붙여 넣으세요.' >&2
  exit 2
}

# 끝날 때 늘: 숨김 입력을 켰으면 터미널을 되돌리고, 키가 든 임시 파일·임시 폴더를 지운다.
cleanup() {
  if [ -n "${C_STTY_SAVED:-}" ]; then
    stty "$C_STTY_SAVED" <"$C_TTY" 2>/dev/null || stty echo <"$C_TTY" 2>/dev/null
    C_STTY_SAVED=''
  fi
  [ -z "${C_ENV_TMP:-}" ] || rm -f "$C_ENV_TMP"
  [ -z "${C_HOOK_TMP:-}" ] || rm -f "$C_HOOK_TMP"
  [ -z "${C_SET_TMP:-}" ] || rm -f "$C_SET_TMP"
  [ -z "${C_TMP:-}" ] || rm -rf "$C_TMP"
}

# ---- 1) 인자 -----------------------------------------------------------------
parse_args() {
  C_SERVER=''; C_PROJECT=''; C_NO_HOOKS=''; C_UPDATE=''
  while [ $# -gt 0 ]; do
    case "$1" in
      --server)  [ $# -ge 2 ] || bad_usage '--server 뒤에 서버 주소가 없습니다.'; C_SERVER=$2; shift 2 ;;
      --server=*) C_SERVER=${1#--server=}; shift ;;
      --project) [ $# -ge 2 ] || bad_usage '--project 뒤에 프로젝트 ID 가 없습니다.'; C_PROJECT=$2; shift 2 ;;
      --project=*) C_PROJECT=${1#--project=}; shift ;;
      --no-hooks) C_NO_HOOKS=1; shift ;;
      --update-skills) C_UPDATE=1; shift ;;
      -h|--help) usage_text; exit 0 ;;
      *)
        # 값을 되풀이하지 않는다 — 연결 키를 인자로 잘못 붙여 넣었을 수 있다(옵션 이름 꼴만 찍는다).
        case "$1" in
          dflow_pat_*) bad_usage '연결 키는 인자로 넘기지 않습니다(셸 기록에 남습니다) — 연결 명령이 물을 때 붙여 넣으세요.' ;;
          --[abcdefghijklmnopqrstuvwxyz]*)
            case "$1" in *[!abcdefghijklmnopqrstuvwxyz-]*) bad_usage '알 수 없는 인자가 있습니다.' ;; esac
            bad_usage "알 수 없는 옵션: $1" ;;
          *) bad_usage '알 수 없는 인자가 있습니다.' ;;
        esac ;;
    esac
  done
  [ -n "$C_SERVER" ] || bad_usage '--server(서버 주소)가 없습니다.'
  [ -n "$C_PROJECT" ] || bad_usage '--project(프로젝트 ID)가 없습니다.'
  # 끝의 / 를 모두 뗀다 — 뒤에 /api/… 를 붙이면 //api 가 된다.
  while :; do case "$C_SERVER" in */) C_SERVER=${C_SERVER%/} ;; *) break ;; esac; done
  case "$C_SERVER" in
    http://?*|https://?*) ;;
    *) bad_usage '--server 는 http:// 또는 https:// 로 시작하는 서버 주소여야 합니다.' ;;
  esac
  case "$C_SERVER" in
    *' '*|*"$C_TAB"*|*"$C_CR"*|*"$C_NL"*|*'"'*|*"'"*|*'\'*|*'`'*|*'$'*)
      bad_usage '--server 주소에 공백·줄바꿈·따옴표 같은 쓸 수 없는 글자가 있습니다.' ;;
  esac
  # 통째로 맞춰 보는 무늬라 줄바꿈·공백이 섞인 값은 여기서 걸린다(.env 에 줄이 끼어들지 않는다).
  _h='[0123456789abcdefABCDEF]'
  case "$C_PROJECT" in
    $_h$_h$_h$_h$_h$_h$_h$_h-$_h$_h$_h$_h-$_h$_h$_h$_h-$_h$_h$_h$_h-$_h$_h$_h$_h$_h$_h$_h$_h$_h$_h$_h$_h) ;;
    *) bad_usage '--project 는 프로젝트 ID(UUID, 예: 1a2b3c4d-…) 여야 합니다.' ;;
  esac
  # 서버는 소문자 UUID 로 비교한다(doctor 의 접근 가능 프로젝트 대조).
  C_PROJECT=$(printf '%s' "$C_PROJECT" | tr 'ABCDEF' 'abcdef')
}

# http:// 서버는 막지 않는다(사내망·시험 서버). 이 PC 자신(localhost·127.0.0.1·[::1])이 아니면 한 줄 알린다 —
# 연결 키와 내려받는 스크립트가 암호화 없이 네트워크를 지난다. 주소는 비밀이 아니다(키는 여기 오지 않는다).
warn_plain_http() {
  case "$C_SERVER" in http://*) ;; *) return 0 ;; esac
  _wh=${C_SERVER#http://}
  _wh=${_wh%%/*}; _wh=${_wh%%"?"*}; _wh=${_wh%%"#"*}   # 경로·질의·조각
  _wh=${_wh##*@}                                         # 사용자 정보
  case "$_wh" in
    \[*\]*) _wh="${_wh%%]*}]" ;;                         # [IPv6]:포트
    *) _wh=${_wh%%:*} ;;                                  # 호스트:포트
  esac
  case "$_wh" in
    [Ll][Oo][Cc][Aa][Ll][Hh][Oo][Ss][Tt]|127.0.0.1|'[::1]') return 0 ;;
  esac
  warn "--server 가 http:// 주소입니다 — 연결 키와 내려받는 스크립트가 암호화 없이 오갑니다. 서버가 https:// 를 지원하면 https:// 주소로 다시 실행하세요(연결은 계속합니다)."
}

# ---- 2) 자리 -----------------------------------------------------------------
locate_repo() {
  command -v git >/dev/null 2>&1 || check_tools   # git 이 없으면 저장소인지 볼 수 없다 — 도구 안내로 끝낸다
  if C_TOP=$(git rev-parse --show-toplevel 2>/dev/null) && [ -n "$C_TOP" ] && [ -d "$C_TOP" ]; then
    say "D'Flow 에이전트 연결 — 저장소: $C_TOP"
    return 0
  fi
  # 저장소가 아닌 것 말고 다른 이유로 git 이 거부했으면(소유자 불일치 등) 그 이유를 보여 준다 — "옮기세요"만으로는 풀 수 없다.
  # git 의 말은 언어 설정에 따라 달라지므로 영어로 받아 "저장소가 아니다"만 걸러 낸다.
  _lr_why=$(LC_ALL=C git rev-parse --show-toplevel 2>&1 >/dev/null | head -n 1)
  case "$_lr_why" in *'ot a git repository'*) _lr_why='' ;; esac
  [ -z "$_lr_why" ] || _lr_why="  git 이 알린 이유: $_lr_why"
  [ -z "${C_TOP:-}" ] || _lr_why="  git 이 알려 준 저장소 폴더를 이 셸에서 열 수 없습니다: $C_TOP"
  fail 2 "git 저장소 안이 아닙니다(지금 폴더: $PWD)." ${_lr_why:+"$_lr_why"} \
         '  프로젝트 저장소 폴더로 옮겨(cd) 연결 명령을 다시 실행하세요.'
}

# ---- 3) 도구 -----------------------------------------------------------------
check_tools() {
  _miss=''
  for _c in git curl jq tar; do command -v "$_c" >/dev/null 2>&1 || _miss="$_miss $_c"; done
  if [ -n "$_miss" ]; then
    case "$(uname -s 2>/dev/null)" in
      Darwin) _how="brew install$_miss" ;;
      MINGW*|MSYS*|CYGWIN*) _how="Git for Windows(Git Bash)에는 git·curl·tar 가 들어 있습니다. jq: winget install jqlang.jq (설치 뒤 Git Bash 를 새로 엽니다)" ;;
      *) _how="Debian·Ubuntu: sudo apt-get install -y$_miss  ·  Fedora: sudo dnf install -y$_miss" ;;
    esac
    fail 2 "필요한 도구가 없습니다:$_miss" "  설치: $_how" '  설치한 뒤 연결 명령을 다시 실행하세요.'
  fi
  ok '필요한 도구: git curl jq tar'
  command -v node >/dev/null 2>&1 || warn 'node 가 없습니다 — WBS 내보내기·N단 가져오기(dflow-export·dflow-wbs-nlevel)에 필요합니다(node 18.17 이상). 연결은 계속합니다.'
  command -v gh >/dev/null 2>&1 || warn 'gh 가 없습니다 — 완료 보고에 PR 링크를 자동으로 붙이는 기능(done --auto-links)에 필요합니다. 연결은 계속합니다.'
  command -v claude >/dev/null 2>&1 || warn 'claude(Claude Code)가 없습니다 — 연결한 뒤 이 폴더에서 claude 를 열어 /dflow-work 를 씁니다. 설치해 두세요.'
}

# ---- 4) 킷 받기(임시 폴더에만) ------------------------------------------------
fetch_kit() {
  _url="$C_SERVER/api/kit/dflow-kit.tgz"
  # 시간 제한 — 서버가 답하지 않거나 중간에 멈추면 영원히 기다리지 않고 아래 「받지 못했습니다」로 간다(curl 28).
  # curl 에는 파일 이름만 넘긴다(폴더로 옮겨 간 뒤) — Windows 의 curl 은 그 PC 의 코드 페이지로 못 적는 글자가 든 경로를 열지 못한다(임시 폴더는 사용자 이름 아래다).
  if ! (cd "$C_TMP" && curl -fsSL --connect-timeout 15 --max-time 300 -o dflow-kit.tgz "$_url") 2>"$C_TMP/curl.err"; then
    fail 6 "킷을 받지 못했습니다: $_url" "  $(head -n 3 "$C_TMP/curl.err" 2>/dev/null)" \
           '  서버 주소(--server)를 확인하세요. 주소가 맞는데도 안 되면 서버가 옛 판이거나 킷이 실리지 않은 것입니다 — 운영자에게 알리세요.'
  fi
  # 받은 것이 gzip 묶음인지 내용으로 본다 — 로그인 화면·오류 HTML 도 200 으로 올 수 있다.
  if ! tar tzf "$C_TMP/dflow-kit.tgz" >/dev/null 2>&1; then
    fail 6 "받은 것이 킷 묶음이 아닙니다(로그인 화면이나 오류 페이지인 것 같습니다): $_url" \
           '  서버 주소(--server)가 D'\''Flow 서버 주소인지 확인하세요. 서버가 옛 판이면 운영자에게 알리세요.'
  fi
  mkdir "$C_KIT" && tar xzf "$C_TMP/dflow-kit.tgz" -C "$C_KIT" 2>/dev/null \
    || fail 6 "킷 묶음을 풀지 못했습니다($_url) — 잠시 뒤 다시 실행하고, 되풀이되면 운영자에게 알리세요."
  for _f in install.sh hooks/heartbeat.sh skills/dflow-work/scripts/dflow.sh; do
    [ -f "$C_KIT/$_f" ] || fail 6 "킷에 $_f 가 없습니다 — 서버가 옛 판이거나 묶음이 깨졌습니다. 운영자에게 알리세요."
  done
  _ver=$(sed -n 's/^source: //p' "$C_KIT/VERSION" 2>/dev/null | head -n 1)
  ok "킷 받음: $C_SERVER${_ver:+ ($_ver)}"
}

# ---- 저장소의 공유 파일 상태(쓰기 전에 본다) ------------------------------------
check_repo_files() {
  _e="$C_TOP/.env"
  if git -C "$C_TOP" ls-files --error-unmatch .env >/dev/null 2>&1; then
    fail 2 '.env 가 git 에 올라가 있습니다 — 연결 키를 쓰면 저장소에 함께 올라가므로 키를 쓰지 않고 멈춥니다.' \
           "  저장소에서만 빼세요(파일은 남습니다): git rm --cached .env && git commit -m '.env 를 저장소에서 뺀다'" \
           '  그다음 연결 명령을 다시 실행하세요(.gitignore 에 .env 는 연결 명령이 넣습니다).'
  fi
  if [ -L "$_e" ] || { [ -e "$_e" ] && [ ! -f "$_e" ]; }; then
    fail 2 ".env 가 보통 파일이 아닙니다(심볼릭 링크·폴더): $_e" \
           '  링크 대상을 몰래 바꾸지 않으려고 멈춥니다. 보통 파일로 바꾸거나, DFLOW_API_BASE·DFLOW_PROJECT_ID·DFLOW_PATS 를 직접 넣으세요.'
  fi
  if [ -f "$_e" ] && [ ! -r "$_e" ]; then
    fail 2 ".env 를 읽을 수 없습니다(권한): $_e — 권한을 고친 뒤 다시 실행하세요."
  fi
  C_SKILLS_TRACKED=''
  git -C "$C_TOP" ls-files --error-unmatch .claude/skills/dflow-work/scripts/dflow.sh >/dev/null 2>&1 && C_SKILLS_TRACKED=1
  # 키가 든 임시 파일을 둘 곳 — git 디렉터리 안은 git 이 추적할 수 없다(trap 이 못 도는 종료에도 커밋될 길이 없다).
  # 워크트리·서브모듈은 .git 이 파일이라 rev-parse 로 실제 폴더를 절대경로로 얻는다.
  C_GITDIR=$(git -C "$C_TOP" rev-parse --absolute-git-dir 2>/dev/null) && [ -n "$C_GITDIR" ] || {
    C_GITDIR=$(git -C "$C_TOP" rev-parse --git-dir 2>/dev/null) || C_GITDIR=''
    case "$C_GITDIR" in ''|/*|[A-Za-z]:[/\\]*) ;; *) C_GITDIR="$C_TOP/$C_GITDIR" ;; esac
  }
  [ -n "$C_GITDIR" ] && [ -d "$C_GITDIR" ] || fail 2 "이 저장소의 git 폴더를 찾지 못했습니다($C_TOP) — 저장소가 온전한지 확인하세요(git status)."
  return 0
}

# ---- .env 읽기(dflow.sh 의 load_dflow_env 와 같은 값 규칙, 한 키만) ---------------
# C_EV 에 그 키의 값을 둔다(파일 안에서 뒤의 것이 이긴다. 없으면 빈 값). 값은 변수로만 다룬다.
read_env_value() { # $1=키 $2=파일
  C_EV=''
  [ -f "$2" ] && [ -r "$2" ] || return 0
  _rv_first=1
  while IFS= read -r _rv_l || [ -n "$_rv_l" ]; do
    if [ -n "$_rv_first" ]; then _rv_first=''; _rv_l=${_rv_l#"$C_BOM"}; fi
    _rv_l=${_rv_l%"$C_CR"}
    while :; do case "$_rv_l" in ' '*|"$C_TAB"*) _rv_l=${_rv_l#?} ;; *) break ;; esac; done
    case "$_rv_l" in
      "export "*|"export$C_TAB"*)
        _rv_l=${_rv_l#export}
        while :; do case "$_rv_l" in ' '*|"$C_TAB"*) _rv_l=${_rv_l#?} ;; *) break ;; esac; done ;;
    esac
    case "$_rv_l" in DFLOW_*=*) ;; *) continue ;; esac
    _rv_k=${_rv_l%%=*}; _rv_v=${_rv_l#*=}
    while :; do case "$_rv_k" in *' '|*"$C_TAB") _rv_k=${_rv_k%?} ;; *) break ;; esac; done
    [ "$_rv_k" = "$1" ] || continue
    _rv_t=$_rv_v; _rv_q=''; _rv_ok=''
    while :; do case "$_rv_t" in ' '*|"$C_TAB"*) _rv_t=${_rv_t#?} ;; *) break ;; esac; done
    case "$_rv_t" in \"*) _rv_q='"' ;; \'*) _rv_q="'" ;; esac
    if [ -n "$_rv_q" ]; then
      _rv_t=${_rv_t#?}
      case "$_rv_t" in
        *"$_rv_q"*)
          _rv_a=${_rv_t#*"$_rv_q"}
          case "$_rv_a" in
            '') _rv_ok=1 ;;
            ' '*|"$C_TAB"*)
              while :; do case "$_rv_a" in ' '*|"$C_TAB"*) _rv_a=${_rv_a#?} ;; *) break ;; esac; done
              case "$_rv_a" in ''|'#'*) _rv_ok=1 ;; esac ;;
          esac ;;
      esac
    fi
    if [ -n "$_rv_ok" ]; then
      _rv_v=${_rv_t%%"$_rv_q"*}
    else
      _rv_v=${_rv_v%%" #"*}; _rv_v=${_rv_v%%"$C_TAB#"*}
      while :; do case "$_rv_v" in ' '*|"$C_TAB"*) _rv_v=${_rv_v#?} ;; *) break ;; esac; done
      while :; do case "$_rv_v" in *' '|*"$C_TAB") _rv_v=${_rv_v%?} ;; *) break ;; esac; done
    fi
    C_EV=$_rv_v
  done < "$2"
  _rv_l=''; _rv_v=''; _rv_t=''; _rv_a=''
  return 0
}

# ---- 5) 연결 키 받기 -----------------------------------------------------------
# 앞뒤 공백·탭·CR·줄바꿈을 떼고, 따옴표 한 쌍으로 감쌌으면 벗긴 뒤 한 번 더 공백을 뗀다.
trim_token() {
  _tt_nl='
'
  _tt_pass=1
  while :; do
    while :; do case "$C_TOKEN" in ' '*|"$C_TAB"*|"$C_CR"*|"$_tt_nl"*) C_TOKEN=${C_TOKEN#?} ;; *) break ;; esac; done
    while :; do case "$C_TOKEN" in *' '|*"$C_TAB"|*"$C_CR"|*"$_tt_nl") C_TOKEN=${C_TOKEN%?} ;; *) break ;; esac; done
    [ "$_tt_pass" = 1 ] || break
    _tt_pass=2
    case "$C_TOKEN" in \"*\"|\'*\') C_TOKEN=${C_TOKEN#?}; C_TOKEN=${C_TOKEN%?} ;; *) break ;; esac
  done
}

# 연결 키 형식 — dflow_pat_<prefix>_<비밀>, 영문·숫자·_·- 만(.env 에 따옴표 없이 쓸 수 있는 글자).
# key_shape_ok 는 셸 함수라 인자로 받아도 외부 프로그램의 인자가 되지 않는다(case 만 쓴다).
key_shape_ok() { # $1=값
  case "$1" in dflow_pat_?*_?*) ;; *) return 1 ;; esac
  case "$1" in *[!ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-]*) return 1 ;; esac
  return 0
}
token_ok() { key_shape_ok "$C_TOKEN"; }

# 숨김 입력을 쓸 수 없다. 키를 화면에 보이게 받는 길은 어떤 경우에도 없다.
# .env 에 키가 이미 있으면 터미널에서 빈 입력으로 Enter 한 것과 같은 길 — 기존 키를 그대로 쓰고(C_TOKEN=C_OLD_TOKEN)
# 그 사실을 get_token 이 한 줄로 알린다(C_PROMPT_SKIPPED 의 말). 없으면 DFLOW_TOKEN 으로 넘기는 법을 알리고 2.
no_hidden_input() { # $1=까닭(멈출 때의 첫 줄) $2=기존 키로 이어 갈 때 알리는 말의 앞부분("…해 키를 묻지 않았습니다")
  if [ -n "$C_OLD_TOKEN" ]; then
    if [ -n "${C_STTY_SAVED:-}" ]; then
      stty "$C_STTY_SAVED" <"$C_TTY" 2>/dev/null || stty echo <"$C_TTY" 2>/dev/null
      C_STTY_SAVED=''
    fi
    C_TOKEN=$C_OLD_TOKEN
    C_PROMPT_SKIPPED=$2
    return 0
  fi
  fail 2 "$1 — 키를 화면에 보이게 받지 않습니다. 환경변수 DFLOW_TOKEN 으로 키를 넘기세요." \
         '  bash 라면: read -rs DFLOW_TOKEN && export DFLOW_TOKEN   (Enter 뒤 키를 붙여 넣고 다시 Enter — 화면에 보이지 않습니다)' \
         '  그다음 같은 창에서 연결 명령을 다시 실행하세요. 키를 명령줄에 직접 적지 마세요(셸 기록에 남습니다).' \
         '  연결이 끝나면 같은 창에서 unset DFLOW_TOKEN 을 실행하세요(키가 그 창에서 여는 claude 의 환경에 남지 않게).'
}

prompt_token() {
  C_TTY=${DFLOW_CONNECT_TTY:-/dev/tty}
  # 터미널을 열 수 있는지 — 열지 못하면(파이프·CI·터미널 없는 자식) 물을 길이 없다.
  # no_hidden_input 은 .env 에 키가 없으면 끝내고(2), 있으면 기존 키를 두고 돌아온다 — 그때는 묻지 않고 끝낸다.
  ( true <"$C_TTY" ) 2>/dev/null \
    || { no_hidden_input '연결 키를 물을 터미널이 없습니다' '터미널이 없어'; return 0; }
  command -v stty >/dev/null 2>&1 \
    || { no_hidden_input '이 터미널에는 stty 가 없어 키를 숨겨 입력받을 수 없습니다' '이 터미널에는 stty 가 없어'; return 0; }
  _pt_saved=$(stty -g <"$C_TTY" 2>/dev/null) && [ -n "$_pt_saved" ] \
    || { no_hidden_input '터미널 설정(stty)을 읽지 못해 키를 숨겨 입력받을 수 없습니다' '터미널 설정(stty)을 읽지 못해'; return 0; }
  C_STTY_SAVED=$_pt_saved    # 이제부터 끝날 때(중단 포함) cleanup 이 되돌린다
  stty -echo <"$C_TTY" 2>/dev/null \
    || { no_hidden_input '터미널의 화면 표시를 끄지 못해 키를 숨겨 입력받을 수 없습니다' '터미널의 화면 표시를 끄지 못해'; return 0; }
  _pt_try=0
  while [ "$_pt_try" -lt 3 ]; do
    _pt_try=$((_pt_try + 1))
    if [ -n "$C_OLD_TOKEN" ]; then
      printf '%s ' 'D'\''Flow 연결 키를 붙여 넣고 Enter (화면에 보이지 않습니다. 비워 두면 .env 의 키를 그대로 씁니다):' >"$C_TTY" 2>/dev/null
    else
      printf '%s ' 'D'\''Flow 연결 키를 붙여 넣고 Enter (화면에 보이지 않습니다):' >"$C_TTY" 2>/dev/null
    fi
    C_TOKEN=''
    IFS= read -r C_TOKEN <"$C_TTY" || :
    printf '\n' >"$C_TTY" 2>/dev/null
    trim_token
    if [ -z "$C_TOKEN" ] && [ -n "$C_OLD_TOKEN" ]; then C_TOKEN=$C_OLD_TOKEN; break; fi
    token_ok && break
    C_TOKEN=''
    if [ "$_pt_try" -lt 3 ]; then
      warn "연결 키 형식이 아닙니다 — 키는 dflow_pat_ 로 시작합니다(입력한 값은 찍지 않습니다). 다시 붙여 넣으세요($_pt_try/3)."
    fi
  done
  stty "$C_STTY_SAVED" <"$C_TTY" 2>/dev/null || stty echo <"$C_TTY" 2>/dev/null
  C_STTY_SAVED=''
  [ -n "$C_TOKEN" ] || fail 2 '연결 키를 세 번 받지 못했습니다 — 키는 dflow_pat_ 로 시작합니다.' \
                               '  에이전트 화면 「내 PC 연결」에서 키를 다시 복사해 연결 명령을 다시 실행하세요.'
}

get_token() {
  read_env_value DFLOW_PATS "$C_TOP/.env"; C_OLD_TOKEN=$C_EV
  read_env_value DFLOW_AS "$C_TOP/.env"; C_OLD_AS=$C_EV
  C_EV=''
  if [ -n "${DFLOW_TOKEN:-}" ]; then
    C_TOKEN=$DFLOW_TOKEN
    trim_token
    token_ok || fail 2 '환경변수 DFLOW_TOKEN 의 값이 연결 키 형식이 아닙니다 — 키는 dflow_pat_ 로 시작하고 공백이 없어야 합니다(값은 찍지 않았습니다).' \
                       '  에이전트 화면 「내 PC 연결」에서 복사한 키를 그대로 넣으세요.'
    _gt_from='환경변수 DFLOW_TOKEN'
    # 실행기(agent.mjs)가 자식 환경으로만 넘긴 키면 사용자 터미널에는 그 변수가 없다 — "unset 하세요" 안내만 끈다(키를 받는 동작은 같다)
    [ "${DFLOW_TOKEN_EPHEMERAL:-}" = 1 ] || C_TOKEN_FROM_ENV=1
  else
    prompt_token
    _gt_from='입력'
  fi
  unset DFLOW_TOKEN DFLOW_TOKEN_EPHEMERAL   # 뒤에 부르는 프로그램(설치·점검)의 환경에 남기지 않는다(사용자 창의 값은 끝에 지우라고 말한다)
  if [ "$C_TOKEN" = "$C_OLD_TOKEN" ]; then
    C_TOKEN_CHANGED=''
    if [ -n "$C_PROMPT_SKIPPED" ]; then
      say "  - 연결 키: ${C_PROMPT_SKIPPED} 키를 묻지 않았습니다 — .env 의 기존 키를 그대로 씁니다(키를 바꾸려면 DFLOW_TOKEN 으로 넘기세요)"
    else
      ok "연결 키: .env 의 키와 같습니다($_gt_from)"
    fi
    return 0
  fi
  count_old_keys
  if [ "$C_OLD_N" -ge 2 ] && [ -n "$C_OLD_HIT" ]; then
    # 키가 여럿인 .env(/dflow-team 의 구성)에서 그 가운데 하나를 다시 받았다 — 토큰 줄과 DFLOW_AS 는 손대지 않는다.
    C_TOKEN_CHANGED=''; C_KEEP_PATS=1
    ok "키가 여럿인 .env — 토큰 줄은 그대로 둡니다(받은 키는 그 가운데 하나입니다 · $_gt_from)"
  elif [ "$C_OLD_N" -ge 2 ]; then
    # 줄을 새 키 하나로 바꾸면 다른 키가 사라지고 되살릴 길이 없다(키는 한 번만 보인다). 아무것도 쓰기 전에 멈춘다.
    # 키 값은 어느 것도 찍지 않는다 — 개수만.
    _gt_l1=".env 의 DFLOW_PATS 에 연결 키가 ${C_OLD_N}개 있는데 받은 키는 그 어느 것과도 다릅니다 — 다른 키를 지우지 않으려고 아무것도 바꾸지 않고 멈춥니다(키 값은 찍지 않았습니다)."
    _gt_l2='  키를 바꾸려면: .env 의 DFLOW_PATS 에서 바꿀 키를 손으로 새 키로 바꾼 뒤(DFLOW_AS 가 그 키를 가리켰다면 새 키의 prefix 로) 연결 명령을 다시 실행하세요.'
    _gt_l3='  키를 그대로 두려면: 연결 명령을 다시 실행하고 키를 물을 때 입력을 비운 채 Enter 를 누르세요.'
    if [ -n "$C_TOKEN_FROM_ENV" ]; then
      fail 2 "$_gt_l1" "$_gt_l2" "$_gt_l3" '  환경변수 DFLOW_TOKEN 으로 키를 넘겼다면 먼저 이 터미널에서 unset DFLOW_TOKEN 을 실행하세요 — 그래야 연결 명령이 키를 묻습니다.'
    fi
    fail 2 "$_gt_l1" "$_gt_l2" "$_gt_l3"
  else
    C_TOKEN_CHANGED=1
    ok "연결 키 받음($_gt_from)"
  fi
}

# .env 의 DFLOW_PATS(dflow.sh 의 tokens() 가 읽는 값 — DFLOW_PAT 는 DFLOW_PATS 가 없을 때의 키 하나뿐이다)를 나눠
# 키 개수(C_OLD_N)와 받은 키가 그 가운데 있는지(C_OLD_HIT)를 본다. 나누는 규칙은 dflow.sh 가 실제로 키를 고르는 규칙과 같다:
# tokens() 가 쉼표를 줄바꿈으로 바꾸고 pick_token 이 그 목록을 셸의 기본 단어 나누기(공백·탭·줄바꿈)로 돈다 — 그래서
# 쉼표·공백·탭 어디서든 나뉜다(`a b` 도 키 둘이다). 세는 것은 키 모양(key_shape_ok)인 낱말뿐이다 — `Bearer <키>` 는 키
# 하나라 줄을 깨끗한 키로 바꾸는 길로 간다(doctor·매뉴얼이 이 경우에 연결 명령을 다시 실행하라고 한다). 지워질 수 있는
# 것은 키 모양이 아닌 낱말뿐이다. 나누기는 셸의 IFS 나누기(for), 비교는 case 로만 한다 — 키를 외부 프로그램의 인자로 넘기지 않는다.
count_old_keys() {
  C_OLD_N=0; C_OLD_HIT=''
  IFS=", $C_TAB"
  set -f
  for _ck_k in $C_OLD_TOKEN; do
    key_shape_ok "$_ck_k" || continue
    C_OLD_N=$((C_OLD_N + 1))
    case "$_ck_k" in "$C_TOKEN") C_OLD_HIT=1 ;; esac
  done
  set +f
  IFS=" $C_TAB$C_NL"   # 이 스크립트는 IFS 를 달리 쓰지 않는다 — 셸의 기본값으로 되돌린다
  _ck_k=''
}

# ---- 4 이어서) 스킬 설치·훅 파일 ------------------------------------------------
install_skills() {
  if [ -n "$C_SKILLS_TRACKED" ] && [ -z "$C_UPDATE" ]; then
    ok '스킬은 저장소에 있는 것을 씁니다(.claude/skills 가 이미 커밋돼 있어 공유 파일을 건드리지 않습니다)'
    if ! cmp -s "$C_TOP/.claude/skills/dflow-work/scripts/dflow.sh" "$C_KIT/skills/dflow-work/scripts/dflow.sh"; then
      warn '저장소의 스킬이 서버의 킷과 다른 판입니다(점검은 서버 킷으로 합니다) — 팀에서 한 사람이 이 연결 명령에 --update-skills 를 붙여 다시 실행하고 바뀐 파일을 커밋하세요.'
    fi
    C_INSTALLED=''
    return 0
  fi
  if ! sh "$C_KIT/install.sh" "$C_TOP" >"$C_TMP/install.log" 2>&1; then
    cat "$C_TMP/install.log" >&2
    fail 6 '스킬을 설치하지 못했습니다 — 위 메시지를 확인하고 연결 명령을 다시 실행하세요.'
  fi
  _is_n=0
  for _is_d in "$C_KIT"/skills/dflow-*; do [ -d "$_is_d" ] && _is_n=$((_is_n + 1)); done
  ok "스킬 설치: .claude/skills (dflow-work 외 $((_is_n - 1)))"
  C_INSTALLED=1
}

install_hook_file() {
  [ -z "$C_NO_HOOKS" ] || return 0
  _hf_dir="$HOME/.dflow/hooks"
  C_HOOK_TMP="$_hf_dir/.heartbeat.sh.dflow-tmp.$$"
  if mkdir -p "$_hf_dir" && cp "$C_KIT/hooks/heartbeat.sh" "$C_HOOK_TMP" && chmod 755 "$C_HOOK_TMP" \
     && mv -f "$C_HOOK_TMP" "$_hf_dir/heartbeat.sh"; then
    C_HOOK_TMP=''
    ok '실시간 신호 훅 파일: ~/.dflow/hooks/heartbeat.sh'
  else
    warn "훅 파일을 두지 못했습니다($_hf_dir) — 오피스에 실시간 상태가 보이지 않습니다. 권한을 확인하고 연결 명령을 다시 실행하세요."
  fi
}

# ---- 6) .gitignore · .env ------------------------------------------------------
# 먼저 git 에 묻는다 — 이미 무시되고 있으면(.env*·*.env 같은 다른 패턴 포함) 줄을 더하지 않는다. git 이 판정하지 못하면
# (check-ignore 의 0·1 이 아닌 코드) `.env`·`/.env` 줄이 있는지로 물러선다.
ensure_gitignore() {
  _g="$C_TOP/.gitignore"
  git -C "$C_TOP" check-ignore -q .env 2>/dev/null
  case $? in
    0) return 0 ;;
    1) _gi_git=1 ;;
    *) _gi_git='' ;;
  esac
  if [ -f "$_g" ] && tr -d '\r' <"$_g" | grep -qxE '/?\.env'; then :; else
    {
      if [ -s "$_g" ] && [ -n "$(tail -c 1 "$_g")" ]; then printf '\n'; fi
      printf '%s\n' '# D'\''Flow 에이전트 연결 키 — git 에 올리지 않는다' '.env'
    } >>"$_g" || fail 6 ".gitignore 에 .env 를 넣지 못했습니다($_g) — 연결 키를 쓰지 않고 멈춥니다. 권한을 확인하세요."
    ok '.gitignore 에 .env 추가'
  fi
  [ -n "$_gi_git" ] || return 0   # git 이 판정하지 못하는 자리에서는 아래 확인도 같은 이유로 틀린 경고가 된다
  git -C "$C_TOP" check-ignore -q .env 2>/dev/null \
    || warn '.env 가 git 에서 무시되지 않습니다(.gitignore 의 다른 규칙이 되살리는 것 같습니다) — git add 로 .env 를 올리지 않게 규칙을 확인하세요.'
}

# .env 를 한 줄씩 다시 써서 표준출력으로 낸다. DFLOW_API_BASE·DFLOW_PROJECT_ID·DFLOW_PATS 는 첫 줄만 새 값으로 바꾸고
# 같은 키가 또 나오면 버린다(앞의 공백·export·첫 줄 BOM·줄 끝 CR 은 지킨다). 키가 바뀌면 DFLOW_AS 줄의 값을 비운다.
# 키가 여럿인 .env 에서 그 가운데 하나를 받았으면(C_KEEP_PATS) DFLOW_PATS 줄은 모두 글자 그대로 둔다.
# 그 밖의 줄은 글자 그대로다. 마지막 줄에 줄바꿈이 없었으면 붙인다(뒤에 더하는 줄과 붙지 않게). 없던 키는 끝에 더한다.
# 쓰기가 하나라도 실패하면(디스크가 참 등) 1 — 반쪽 임시 파일로 .env 를 덮지 않게 write_env 가 멈춘다.
render_env() {
  _re_base=1; _re_proj=1; _re_pats=1
  [ -z "$C_KEEP_PATS" ] || _re_pats=''
  if [ -f "$C_TOP/.env" ]; then
    _re_first=1
    while IFS= read -r _re_raw || [ -n "$_re_raw" ]; do
      _re_l=$_re_raw; _re_bom=''; _re_cr=''
      if [ -n "$_re_first" ]; then
        _re_first=''
        case "$_re_l" in "$C_BOM"*) _re_bom=$C_BOM; _re_l=${_re_l#"$C_BOM"} ;; esac
      fi
      case "$_re_l" in *"$C_CR") _re_cr=$C_CR; _re_l=${_re_l%"$C_CR"} ;; esac
      _re_rest=$_re_l
      while :; do case "$_re_rest" in ' '*|"$C_TAB"*) _re_rest=${_re_rest#?} ;; *) break ;; esac; done
      case "$_re_rest" in
        "export "*|"export$C_TAB"*)
          _re_rest=${_re_rest#export}
          while :; do case "$_re_rest" in ' '*|"$C_TAB"*) _re_rest=${_re_rest#?} ;; *) break ;; esac; done ;;
      esac
      _re_pre=${_re_l%"$_re_rest"}
      _re_k=''
      case "$_re_rest" in
        DFLOW_*=*)
          _re_k=${_re_rest%%=*}
          while :; do case "$_re_k" in *' '|*"$C_TAB") _re_k=${_re_k%?} ;; *) break ;; esac; done ;;
      esac
      case "$_re_k" in
        DFLOW_API_BASE)
          [ -n "$_re_base" ] || continue
          _re_base=''; printf '%s%sDFLOW_API_BASE=%s%s\n' "$_re_bom" "$_re_pre" "$C_SERVER" "$_re_cr" || return 1 ;;
        DFLOW_PROJECT_ID)
          [ -n "$_re_proj" ] || continue
          _re_proj=''; printf '%s%sDFLOW_PROJECT_ID=%s%s\n' "$_re_bom" "$_re_pre" "$C_PROJECT" "$_re_cr" || return 1 ;;
        DFLOW_PATS)
          if [ -n "$C_KEEP_PATS" ]; then printf '%s\n' "$_re_raw" || return 1; continue; fi
          [ -n "$_re_pats" ] || continue
          _re_pats=''; printf '%s%sDFLOW_PATS=%s%s\n' "$_re_bom" "$_re_pre" "$C_TOKEN" "$_re_cr" || return 1 ;;
        DFLOW_AS)
          if [ -n "$C_TOKEN_CHANGED" ]; then printf '%s%sDFLOW_AS=%s\n' "$_re_bom" "$_re_pre" "$_re_cr" || return 1
          else printf '%s\n' "$_re_raw" || return 1; fi ;;
        *) printf '%s\n' "$_re_raw" || return 1 ;;
      esac
    done < "$C_TOP/.env"
  fi
  if [ -n "$_re_base$_re_proj$_re_pats" ]; then
    printf '%s\n' '# D'\''Flow 에이전트 연결(connect.sh) — 이 파일은 git 에 올리지 않는다' || return 1
    if [ -n "$_re_base" ]; then printf 'DFLOW_API_BASE=%s\n' "$C_SERVER" || return 1; fi
    if [ -n "$_re_proj" ]; then printf 'DFLOW_PROJECT_ID=%s\n' "$C_PROJECT" || return 1; fi
    if [ -n "$_re_pats" ]; then printf 'DFLOW_PATS=%s\n' "$C_TOKEN" || return 1; fi
  fi
  return 0
}

write_env() {
  # git 디렉터리 안의 임시 파일(권한 600)에 다 쓴 뒤 mv — 쓰다 죽어도 반쪽 .env 가 남지 않고, 키가 든 임시 파일이
  # 작업 폴더(커밋될 수 있는 자리)에 놓이지 않는다. 쓰기가 실패하면 원래 .env 는 그대로 두고 임시 파일을 지운다.
  C_ENV_TMP="$C_GITDIR/dflow-env.tmp.$$"
  if ( umask 077 && render_env >"$C_ENV_TMP" ) 2>/dev/null \
     && chmod 600 "$C_ENV_TMP" && mv -f "$C_ENV_TMP" "$C_TOP/.env"; then
    C_ENV_TMP=''
  else
    rm -f "$C_ENV_TMP"; C_ENV_TMP=''
    fail 6 ".env 를 쓰지 못했습니다($C_TOP/.env 는 바꾸지 않았습니다) — 권한·디스크 여유를 확인하고 연결 명령을 다시 실행하세요."
  fi
  chmod 600 "$C_TOP/.env" 2>/dev/null || :
  _we_note=''
  if [ -n "$C_TOKEN_CHANGED" ] && [ -n "$C_OLD_AS" ]; then _we_note=' · 새 키라 DFLOW_AS 를 비움'; fi
  if [ -n "$C_KEEP_PATS" ]; then ok '.env 작성 (DFLOW_API_BASE · DFLOW_PROJECT_ID — 토큰 줄은 그대로)'
  else ok ".env 작성 (DFLOW_API_BASE · DFLOW_PROJECT_ID · DFLOW_PATS$_we_note)"; fi
}

# ---- 7) 훅 등록 ----------------------------------------------------------------
hook_manual() { # $1=까닭
  warn "$1 — 실시간 신호 훅은 손으로 등록하세요: ~/.claude/settings.json 의 hooks.PostToolUse 배열에 아래 원소를 더합니다."
  printf '    %s\n' "$C_HOOK_EL" >&2
}

# 다 쓴 settings 임시 파일이 온전한지 — JSON 으로 끝까지 읽히고 heartbeat 원소가 들어 있어야 원본과 바꾼다(jq·쓰기 실패 방어).
settings_ok() { # $1=파일
  jq -e 'type == "object" and ([.hooks.PostToolUse[]? | .hooks[]? | .command? | strings | select(contains(".dflow/hooks/heartbeat.sh"))] | length > 0)' \
    "$1" >/dev/null 2>&1
}

register_hook() {
  if [ -n "$C_NO_HOOKS" ]; then
    say '  - 실시간 신호 훅: --no-hooks 라 ~/.claude·~/.dflow 는 건드리지 않았습니다'
    return 0
  fi
  _rh_s="$HOME/.claude/settings.json"
  C_HOOK_EL=$(jq -nc --arg c "$C_HOOK_CMD" '{matcher: "*", hooks: [{type: "command", timeout: 5, command: $c}]}') \
    || { warn '훅 원소를 만들지 못했습니다(jq) — 연결 명령을 다시 실행하세요.'; return 0; }
  C_SET_TMP="$HOME/.claude/.settings.json.dflow-tmp.$$"
  if [ -L "$_rh_s" ]; then
    hook_manual '~/.claude/settings.json 이 심볼릭 링크라 고쳐 쓰지 않았습니다'; return 0
  fi
  if [ ! -e "$_rh_s" ]; then
    # 새로 만드는 파일은 600 — settings.json 의 env 블록에 비밀을 두는 사람이 있다.
    if mkdir -p "$HOME/.claude" \
       && ( umask 077 && jq -n --argjson el "$C_HOOK_EL" '{hooks: {PostToolUse: [$el]}}' >"$C_SET_TMP" ) 2>/dev/null \
       && chmod 600 "$C_SET_TMP" && settings_ok "$C_SET_TMP" && mv -f "$C_SET_TMP" "$_rh_s"; then
      C_SET_TMP=''
      ok '실시간 신호 훅 등록: ~/.claude/settings.json (새로 만듦)'
    else
      rm -f "$C_SET_TMP"; C_SET_TMP=''
      hook_manual '~/.claude/settings.json 을 만들지 못했습니다'
    fi
    return 0
  fi
  if ! jq -e 'type == "object" and ((.hooks // {}) | type) == "object" and ((.hooks.PostToolUse // []) | type) == "array"' \
       "$_rh_s" >/dev/null 2>&1; then
    hook_manual '~/.claude/settings.json 을 읽을 수 없어(JSON 이 아니거나 hooks 모양이 다름) 손대지 않았습니다'; return 0
  fi
  if jq -e '[.hooks.PostToolUse[]? | .hooks[]? | .command? | strings | select(contains(".dflow/hooks/heartbeat.sh"))] | length > 0' \
       "$_rh_s" >/dev/null 2>&1; then
    ok '실시간 신호 훅: ~/.claude/settings.json 에 이미 등록돼 있습니다'; return 0
  fi
  if [ ! -e "$_rh_s.dflow-bak" ]; then
    cp -p "$_rh_s" "$_rh_s.dflow-bak" || { hook_manual '~/.claude/settings.json 의 백업을 만들지 못해 손대지 않았습니다'; return 0; }
  fi
  # 있던 파일의 모드를 지킨다: 원본을 cp -p 로 임시 파일에 복사해 모드를 옮긴 뒤 > 로 내용만 덮는다(> 는 모드를 바꾸지 않는다).
  # jq 가 실패하거나 쓰다 끊겨 결과가 온전하지 않으면 원본과 바꾸지 않는다.
  if cp -p "$_rh_s" "$C_SET_TMP" \
     && jq --argjson el "$C_HOOK_EL" '.hooks = ((.hooks // {}) | .PostToolUse = ((.PostToolUse // []) + [$el]))' "$_rh_s" >"$C_SET_TMP" \
     && settings_ok "$C_SET_TMP" && mv -f "$C_SET_TMP" "$_rh_s"; then
    C_SET_TMP=''
    ok '실시간 신호 훅 등록: ~/.claude/settings.json (백업: settings.json.dflow-bak)'
  else
    rm -f "$C_SET_TMP"; C_SET_TMP=''
    hook_manual '~/.claude/settings.json 을 고쳐 쓰지 못했습니다(원본은 그대로입니다)'
  fi
}

# ---- 8) 점검 -------------------------------------------------------------------
# 서버에서 방금 받은 킷의 dflow.sh 로 본다 — 저장소에 커밋된 스킬이 옛 판이면 --strict 를 모르거나 덜 봐서 거짓으로 통과한다.
# dflow.sh 는 자기 위치가 아니라 현재 폴더(.env·.claude/skills)와 HOME 을 보므로 저장소 최상위에서 돌린다.
# 셸 환경의 DFLOW_ 값은 .env 보다 먼저 읽히므로 점검에서는 빼고(방금 쓴 .env 를 본다), 있으면 알린다.
run_doctor() {
  _rd_env=''
  for _rd_v in DFLOW_PATS DFLOW_PAT DFLOW_API_BASE DFLOW_PROJECT_ID DFLOW_AS DFLOW_ENV_FILE; do
    eval "_rd_set=\${$_rd_v+1}"
    [ -z "$_rd_set" ] || _rd_env="$_rd_env $_rd_v"
  done
  if [ -n "$_rd_env" ]; then
    warn "셸 환경에$_rd_env 가 있습니다 — dflow.sh 는 .env 보다 그 값을 먼저 씁니다. 방금 쓴 .env 를 쓰려면 셸 설정에서 지우세요(unset$_rd_env)."
  fi
  say '점검(dflow.sh doctor):'
  ( cd "$C_TOP" || exit 2
    unset DFLOW_PATS DFLOW_PAT DFLOW_API_BASE DFLOW_PROJECT_ID DFLOW_PROJECT_MAP DFLOW_AS DFLOW_ENV_FILE DFLOW_TOKEN_EPHEMERAL
    sh "$C_KIT/skills/dflow-work/scripts/dflow.sh" doctor --strict ) >"$C_TMP/doctor.out"
  _rd_rc=$?
  cat "$C_TMP/doctor.out"
  if [ "$_rd_rc" -ne 0 ]; then
    if [ -n "$C_TOKEN_FROM_ENV" ]; then
      fail 1 '점검에서 문제가 나왔습니다 — 위 ✗ 줄의 할 일을 한 뒤 연결 명령을 다시 실행하세요(설치·.env·훅은 이미 마쳤습니다).' \
             "  $C_UNSET_NOTE"
    fi
    fail 1 '점검에서 문제가 나왔습니다 — 위 ✗ 줄의 할 일을 한 뒤 연결 명령을 다시 실행하세요(설치·.env·훅은 이미 마쳤습니다).'
  fi
  _rd_last=$(tail -n 1 "$C_TMP/doctor.out")
  [ "$_rd_last" = '연결 준비 완료' ] || say '연결 준비 완료 — 경고(⚠)는 지금 연결을 막지 않습니다. 위의 할 일을 확인하세요.'
  # connect.sh 의 unset 은 자기 프로세스에만 듣는다 — 사용자 창에 남은 키는 그 창에서 여는 claude 에 넘어간다.
  [ -z "$C_TOKEN_FROM_ENV" ] || say "$C_UNSET_NOTE"
  if [ -n "$C_INSTALLED" ]; then
    say '다음: ① 바뀐 파일(.claude/skills · .claude/settings.json · .gitignore · .gitattributes)을 커밋해 팀과 공유합니다 ② 이 폴더에서 claude 를 열고 /dflow-work 를 입력합니다'
  else
    say '다음: 이 폴더에서 claude 를 열고 /dflow-work 를 입력합니다'
  fi
}

# ---- main ----------------------------------------------------------------------
main() {
  set -u
  C_TAB=$(printf '\t'); C_CR=$(printf '\r'); C_BOM=$(printf '\357\273\277'); C_NL='
'
  C_TMP=''; C_KIT=''; C_GITDIR=''; C_ENV_TMP=''; C_HOOK_TMP=''; C_SET_TMP=''; C_STTY_SAVED=''; C_TTY=/dev/tty
  C_TOKEN=''; C_OLD_TOKEN=''; C_OLD_AS=''; C_TOKEN_CHANGED=''; C_INSTALLED=''; C_SKILLS_TRACKED=''; C_EV=''
  C_TOKEN_FROM_ENV=''; C_KEEP_PATS=''; C_OLD_N=0; C_OLD_HIT=''; C_PROMPT_SKIPPED=''
  C_UNSET_NOTE='이 터미널에서 unset DFLOW_TOKEN 을 실행하세요 — 키가 이 창의 환경에 남아 있으면 여기서 여는 claude 에 그대로 넘어갑니다(키는 .env 에 들어갔습니다).'
  # 훅 원소의 명령 — 글자 그대로(작은따옴표). 훅 파일이 없거나 지워져도 Claude Code 를 멈추지 않는다.
  C_HOOK_CMD='if [ -x "${HOME-}/.dflow/hooks/heartbeat.sh" ]; then /bin/sh "${HOME-}/.dflow/hooks/heartbeat.sh"; else cat >/dev/null 2>&1 || :; fi'
  C_HOOK_EL=''
  trap cleanup EXIT
  trap 'exit 129' HUP
  trap 'exit 130' INT
  trap 'exit 143' TERM

  parse_args "$@"                 # 1
  locate_repo                     # 2
  warn_plain_http                 # 1 이어서 — 막지 않고 알리기만(쓰는 것 없음)
  check_tools                     # 3
  C_TMP=$(mktemp -d 2>/dev/null) && [ -d "$C_TMP" ] || fail 2 '임시 폴더를 만들지 못했습니다(mktemp -d) — TMPDIR 을 확인하세요.'
  C_KIT="$C_TMP/kit"
  fetch_kit                       # 4 — 임시 폴더에만 받는다(6)
  check_repo_files                # 6 의 멈춤(.env 추적 중)은 어떤 쓰기보다 먼저(2)
  get_token                       # 5 — 키를 받을 길·형식·키가 여럿인 .env 에 없는 키(2)
  install_skills                  # 4 — 여기서부터 저장소·홈에 쓴다
  install_hook_file               # 4 — 훅 파일은 사용자 PC 의 것이라 늘 킷의 것으로
  ensure_gitignore                # 6 — 키를 쓰기 전에 .env 를 무시하게
  write_env                       # 6
  register_hook                   # 7
  run_doctor                      # 8
  exit 0                          # 9 — 키는 어디에도 찍지 않았고 임시 폴더는 cleanup 이 지운다
}

main "$@" </dev/null
