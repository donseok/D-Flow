#!/bin/sh
# heartbeat.sh — Claude Code PostToolUse 훅. 진행 중인 D'Flow 작업의 "살아 있음"을 서버에 남긴다.
# 설치: ~/.dflow/hooks/heartbeat.sh (kit/install.sh --hooks). 등록: ~/.claude/settings.json hooks.PostToolUse.
# 규칙(좌석표 v1 스펙 §4-2): 조건이 하나라도 안 맞으면 조용히 exit 0. 출력 없음. 실패 무시. 60초에 1회.
# 예외 하나(2026-09-19 중단 설계 §3): 사람이 D'Flow 에서 작업을 중단하면(서버 409 code=cancelled) 표식 파일
# ~/.dflow/hb/<order>.cancelled 를 남기고 {"continue":false,"stopReason":…} 를 출력해 세션을 세운다. 표식이 있는 동안은
# 절제와 무관하게 매 호출 다시 세운다 — 서브에이전트 안의 continue:false 가 부모 세션까지 멈춘다는 보장이 없어서다.
# 그 밖의 결과(네트워크 실패·다른 409·5xx)는 지금처럼 무시한다(fail-open). 확실한 중단 신호일 때만 세운다.
# dflow.sh 를 거치지 않는 이유: api_raw 는 타임아웃이 없고 비-2xx 마다 exit 하며 임시파일을 쓴다.
set -u
GIT=$(command -v git 2>/dev/null) || exit 0
CURL="${CURL:-$(command -v curl 2>/dev/null)}"; [ -n "$CURL" ] || exit 0
JQ=$(command -v jq 2>/dev/null) || exit 0
# Windows 의 네이티브 jq.exe 는 출력 줄끝을 CRLF 로 바꾼다 — 받은 order·phase 끝에 CR 이 붙으면 주소가 깨져 신호가 조용히 사라진다. -b 로 끈다.
JQB=''; case "$(uname -s 2>/dev/null)" in MINGW*|MSYS*|CYGWIN*) JQB=-b ;; esac

# 1) cwd: 훅 입력 JSON 의 cwd, 없으면 $PWD. stdin 은 반드시 배수한다.
_in=$(cat 2>/dev/null || :)
_cwd=$(printf '%s' "$_in" | "$JQ" $JQB -r '.cwd // empty' 2>/dev/null || :)
[ -n "$_cwd" ] && [ -d "$_cwd" ] || _cwd="$PWD"
_top=$("$GIT" -C "$_cwd" rev-parse --show-toplevel 2>/dev/null) || exit 0

# 2) AGENT_ID: .dflow-agent 첫 줄. parked 면 침묵. 없으면 agent/ 브랜치일 때만 claude-<host>.
if [ -f "$_top/.dflow-agent" ]; then
  _agent=$(head -n 1 "$_top/.dflow-agent" 2>/dev/null | tr -d '\r')
  [ -n "$_agent" ] || exit 0
  case "$_agent" in */parked) exit 0 ;; esac
else
  _branch=$("$GIT" -C "$_top" rev-parse --abbrev-ref HEAD 2>/dev/null) || exit 0
  case "$_branch" in agent/*) ;; *) exit 0 ;; esac
  _agent="claude-$(hostname 2>/dev/null | cut -d. -f1 | tr '[:upper:]' '[:lower:]' | sed 's/[^a-z0-9-]/-/g')"   # hostname -s 는 Windows 에 없다
fi

# 3) 대상 작업: 진행 중 phase 의 state.json 중 최신. 브랜치 이름에서 TSK 를 뽑지 않는다.
#    중단 표식 검사(_mark)는 cancelled 도 포함한 최신 state.json 으로 한다 — 이미 cancelled 로 바꾼 작업도
#    표식이 남아 있으면 부모 세션이 다음 도구를 부르는 즉시 다시 세워야 하기 때문이다.
#    목록은 줄 단위로만 쪼갠다 — 공백으로 쪼개면 경로에 공백이 있는 저장소(Windows 사용자 폴더에 흔하다)에서 파일을 하나도 찾지 못해 신호가 나가지 않는다.
_state=''; _mark=''
_oifs=$IFS; IFS='
'
for _f in $(ls -t "$_top"/docs/tasks/*/state.json 2>/dev/null); do
  _ph=$("$JQ" $JQB -r '.phase // empty' "$_f" 2>/dev/null || :)
  case "$_ph" in
    design|build|verify|refactor|rejected) [ -n "$_mark" ] || _mark="$_f"; _state="$_f"; break ;;
    cancelled) [ -n "$_mark" ] || _mark="$_f" ;;
  esac
done
IFS=$_oifs
_hbdir="${HOME:-/tmp}/.dflow/hb"

# 중단: state.json 을 phase=cancelled 로 바꾸고(이미면 그대로) 세우는 JSON 을 쓴 뒤 끝낸다. $1=state.json $2=order
stop_now() {
  _sp=$("$JQ" $JQB -r '.phase // empty' "$1" 2>/dev/null || :)
  if [ "$_sp" != cancelled ]; then
    _tmp="$1.tmp.$$"
    if "$JQ" $JQB '.phase = "cancelled"' "$1" > "$_tmp" 2>/dev/null; then mv -f "$_tmp" "$1" 2>/dev/null || rm -f "$_tmp"; else rm -f "$_tmp"; fi
  fi
  _id8=$(printf '%s' "$2" | cut -c1-8)
  "$JQ" $JQB -nc --arg r "D'Flow 에서 이 작업이 중단되었습니다($_id8). 더 진행하지 말고 멈추세요." '{continue:false, stopReason:$r}'
  exit 0
}

# 3-b) 중단 표식: 절제 판정 전에 본다. 표식은 order UUID 로 찾는다.
if [ -n "$_mark" ]; then
  _mo=$("$JQ" $JQB -r '.order // empty' "$_mark" 2>/dev/null || :)
  case "$_mo" in
    ????????-????-????-????-????????????) [ -f "$_hbdir/$_mo.cancelled" ] && stop_now "$_mark" "$_mo" ;;
  esac
fi
[ -n "$_state" ] || exit 0
_order=$("$JQ" $JQB -r '.order // empty' "$_state" 2>/dev/null || :)
_phase=$("$JQ" $JQB -r '.phase // empty' "$_state" 2>/dev/null || :)
# 실행 모델(0100) — dflow-dev 가 Phase 서브에이전트를 띄울 때 state.json 에 적는다. 없으면 싣지 않는다.
_model=$("$JQ" $JQB -r '.model // empty' "$_state" 2>/dev/null | tr -d '\r' || :)
case "$_order" in ????????-????-????-????-????????????) ;; *) exit 0 ;; esac

# 4) 절제: ~/.dflow/hb/<order> mtime 이 60초 안이면 종료.
mkdir -p "$_hbdir" 2>/dev/null || exit 0
_stamp="$_hbdir/$_order"
if [ -f "$_stamp" ]; then
  _now=$(date +%s); _mt=$(stat -c %Y "$_stamp" 2>/dev/null || stat -f %m "$_stamp" 2>/dev/null || echo 0)
  [ $((_now - _mt)) -ge 60 ] || exit 0
fi
: > "$_stamp"

# >>> load_dflow_env
# .env 를 셸로 실행하지 않고 읽는다. dflow.sh·poll.sh·heartbeat.sh 는 따로 배포되므로(훅은 ~/.dflow/hooks)
# 이 블록을 세 곳에 같은 글자로 둔다 — 테스트가 세 블록을 비교한다. 저장소의 .env 에는 앱 설정도 있어서
# `. 파일` 로 실행하면 그 줄이 명령으로 돌고, 공백이 섞인 토큰 줄은 토큰을 명령 이름 삼아 오류 문구로 찍는다.
# 그래서 키가 DFLOW_[A-Z0-9_]* 인 `KEY=값`·`export KEY=값` 줄만 받고 나머지 줄은 읽지도 실행하지도 않는다.
# 값은 맨 앞 BOM·줄 끝 CR·앞뒤 공백을 뗀다. 줄 끝 주석은 셸로 읽을 때처럼 버린다 — 따옴표 없는 값은 공백·탭 뒤의
# # 부터, 따옴표 값은 닫는 따옴표 뒤의 공백·주석을. 따옴표 안과 공백 없이 붙은 # 은 글자다. $·백틱·; 는 글자 그대로다.
# 환경에 이미 값이 있는 키는 덮지 않는다 — 키마다 판단한다(환경의 토큰이 .env 의 프로젝트 ID 를 막지 않게).
# 파일 안에서 같은 키가 다시 나오면 셸로 읽을 때처럼 뒤의 것이 이긴다. 읽은 값은 export 한다.
load_dflow_env() { # $1=파일. 읽을 수 없으면 1
  [ -f "$1" ] && [ -r "$1" ] || return 1
  _le_cr=$(printf '\r'); _le_tab=$(printf '\t'); _le_bom=$(printf '\357\273\277')
  _le_first=1; _le_own=' '
  while IFS= read -r _le_l || [ -n "$_le_l" ]; do
    if [ -n "$_le_first" ]; then _le_first=''; _le_l=${_le_l#"$_le_bom"}; fi
    _le_l=${_le_l%"$_le_cr"}
    while :; do case "$_le_l" in ' '*|"$_le_tab"*) _le_l=${_le_l#?} ;; *) break ;; esac; done
    case "$_le_l" in
      "export "*|"export$_le_tab"*)
        _le_l=${_le_l#export}
        while :; do case "$_le_l" in ' '*|"$_le_tab"*) _le_l=${_le_l#?} ;; *) break ;; esac; done ;;
    esac
    case "$_le_l" in DFLOW_*=*) ;; *) continue ;; esac
    _le_k=${_le_l%%=*}; _le_v=${_le_l#*=}
    while :; do case "$_le_k" in *' '|*"$_le_tab") _le_k=${_le_k%?} ;; *) break ;; esac; done
    case "$_le_k" in *[!ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_]*) continue ;; esac
    # 따옴표 값: 여는 따옴표 다음의 같은 따옴표까지가 값이다. 닫은 뒤에는 아무것도 없거나 공백(·주석)만 와야 한다.
    _le_t=$_le_v; _le_q=''; _le_ok=''
    while :; do case "$_le_t" in ' '*|"$_le_tab"*) _le_t=${_le_t#?} ;; *) break ;; esac; done
    case "$_le_t" in \"*) _le_q='"' ;; \'*) _le_q="'" ;; esac
    if [ -n "$_le_q" ]; then
      _le_t=${_le_t#?}
      case "$_le_t" in
        *"$_le_q"*)
          _le_a=${_le_t#*"$_le_q"}
          case "$_le_a" in
            '') _le_ok=1 ;;
            ' '*|"$_le_tab"*)
              while :; do case "$_le_a" in ' '*|"$_le_tab"*) _le_a=${_le_a#?} ;; *) break ;; esac; done
              case "$_le_a" in ''|'#'*) _le_ok=1 ;; esac ;;
          esac ;;
      esac
    fi
    if [ -n "$_le_ok" ]; then
      _le_v=${_le_t%%"$_le_q"*}
    else
      # 따옴표 없는 값(닫는 따옴표 뒤에 다른 글자가 온 값도): 공백·탭 뒤의 # 부터 줄 끝까지 버린다.
      _le_v=${_le_v%%" #"*}; _le_v=${_le_v%%"$_le_tab#"*}
      while :; do case "$_le_v" in ' '*|"$_le_tab"*) _le_v=${_le_v#?} ;; *) break ;; esac; done
      while :; do case "$_le_v" in *' '|*"$_le_tab") _le_v=${_le_v%?} ;; *) break ;; esac; done
    fi
    # 키는 위에서 [A-Z0-9_] 로 걸렀고 값은 변수로만 넘긴다 — eval 이 값을 해석하지 않는다.
    case "$_le_own" in
      *" $_le_k "*) ;;
      *) eval "_le_cur=\${$_le_k:-}"; [ -z "$_le_cur" ] || continue; _le_own="$_le_own$_le_k " ;;
    esac
    eval "$_le_k=\$_le_v"; export "$_le_k"
  done < "$1"
  unset _le_cr _le_tab _le_bom _le_first _le_own _le_l _le_k _le_v _le_cur _le_t _le_q _le_ok _le_a
  return 0
}
# <<< load_dflow_env

# 5) 인증: 루트 .env (팀원 워크트리에는 심링크가 있다). 토큰은 env 로만 다룬다 — 출력·기록 금지.
[ -f "$_top/.env" ] || exit 0
load_dflow_env "$_top/.env" 2>/dev/null || exit 0
_base="${DFLOW_API_BASE:-}"; [ -n "$_base" ] || exit 0
_all="${DFLOW_PATS:-}"; [ -n "$_all" ] || _all="${DFLOW_PAT:-}"; [ -n "$_all" ] || exit 0
_base=$(printf '%s' "$_base" | tr -d '\r'); _all=$(printf '%s' "$_all" | tr -d '\r')
_as=$(printf '%s' "${DFLOW_AS:-}" | tr -d '\r')
# 키 선택: DFLOW_AS(prefix = 토큰의 셋째 '_' 칸)가 있으면 그 토큰만 쓴다. dflow.sh 의 pick_token 과 같은 규칙이다.
# 맞는 토큰이 없으면 보내지 않는다 — 첫 토큰으로 물러서면 다른 신원의 좌석에 heartbeat 가 찍힌다(fail-closed).
if [ -n "$_as" ]; then
  _tok=''; _rest="$_all,"
  while [ -n "$_rest" ]; do
    _c="${_rest%%,*}"; _rest="${_rest#*,}"
    [ "$(printf '%s' "$_c" | cut -d_ -f3)" = "$_as" ] && { _tok="$_c"; break; }
  done
  [ -n "$_tok" ] || exit 0
else
  _tok="${_all%%,*}"
fi

# 6) 동기 전송(--max-time 1.5, 훅 timeout 5초 안). 응답은 중단 신호만 본다 — 409 이고 바디 code 가 cancelled 일 때만.
#    본문과 코드를 한 번에 받는다(-w 로 끝 줄에 코드). 임시파일을 쓰지 않는다. 그 밖의 결과·실패는 무시(fail-open).
_json=$("$JQ" $JQB -nc --arg a "$_agent" --arg p "$_phase" --arg m "$_model" '{agent:$a, phase:$p} + (if $m == "" then {} else {model:$m} end)')
_out=$("$CURL" -s --max-time 1.5 -w '\n%{http_code}' -X POST \
  -H "Authorization: Bearer $_tok" -H 'Content-Type: application/json' \
  --data "$_json" "${_base%/}/api/v1/agent/work/$_order/heartbeat" 2>/dev/null) || exit 0
_code=$(printf '%s\n' "$_out" | tail -n 1 | tr -d '\r')
[ "$_code" = 409 ] || exit 0
_code=$(printf '%s\n' "$_out" | sed '$d' | "$JQ" $JQB -r '.code // empty' 2>/dev/null || :)
[ "$_code" = cancelled ] || exit 0
: > "$_hbdir/$_order.cancelled" 2>/dev/null || :
stop_now "$_state" "$_order"
