#!/bin/sh
# OneCLI plugin for Herdr. One script, four ways to call it:
#
#   onecli.sh claude   action: start Claude Code through OneCLI in a new pane
#   onecli.sh codex    action: start Codex through OneCLI in a new pane
#   onecli.sh status   action: show whether OneCLI is installed, signed in and ready
#   onecli.sh show     the small window the three actions show their words in
#
# What this script runs, and nothing else:
#   onecli whoami --fields email            is this computer signed in
#   onecli run --dry-run -- <program>       would a run start (starts nothing)
#   herdr pane split, pane read, pane run, pane process-info,
#   plugin pane open, plugin pane close, notification show
# It holds no key, makes no network call of its own and never opens the
# folders where onecli keeps its keys. POSIX sh only: no bash, no jq, no Node.
# It keeps one file, in the state folder Herdr gives the plugin: the id of the
# message pane it last opened, so that pane can be closed before the next one.
# The answer of `onecli whoami` passes through a private temporary folder that
# is removed before the script ends.
#
# Four settings exist for the tests and are not needed otherwise. They are
# read from the environment of Herdr's server:
#   ONECLI_HERDR_FOLDERS    folders to look in after PATH, separated by ":"
#   ONECLI_HERDR_PLACEMENT  how the message window opens (default: popup)
#   ONECLI_HERDR_TIMEOUT    seconds one onecli call may take (default: 10)
#   ONECLI_HERDR_STEP       seconds between two looks at the new pane (default: 0.2)

set -u

HERDR=${HERDR_BIN_PATH:-herdr}
PLUGIN_ID=${HERDR_PLUGIN_ID:-onecli}
INSTALL_URL='https://onecli.sh/docs/cli/onecli-cli#install'
TIMEOUT=${ONECLI_HERDR_TIMEOUT:-10}
STEP=${ONECLI_HERDR_STEP:-0.2}

pause() {
  [ "$STEP" = 0 ] && return 0
  sleep "$STEP" 2>/dev/null || sleep 1
}

# ---------------------------------------------------------------------------
# Finding programs
# ---------------------------------------------------------------------------

is_program() {
  [ -f "$1" ] && [ -x "$1" ]
}

# Prints the full path of program $1 from the folders in $2 (":" between them).
find_in() {
  find_old_ifs=$IFS
  IFS=:
  set -f
  for find_dir in $2; do
    case $find_dir in
      /*)
        if is_program "$find_dir/$1"; then
          set +f
          IFS=$find_old_ifs
          printf '%s\n' "$find_dir/$1"
          return 0
        fi
        ;;
    esac
  done
  set +f
  IFS=$find_old_ifs
  return 1
}

# Where a program usually is when it is not on PATH. Herdr's server may have
# been started with a short PATH that leaves these out.
usual_folders() {
  if [ -n "${ONECLI_HERDR_FOLDERS+set}" ]; then
    printf '%s\n' "$ONECLI_HERDR_FOLDERS"
    return
  fi
  case ${HOME:-} in
    /*) printf '%s\n' "$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin" ;;
    *) printf '%s\n' "/opt/homebrew/bin:/usr/local/bin" ;;
  esac
}

# Sets FOUND_PATH to the full path of program $1, or to nothing.
locate() {
  FOUND_PATH=$(find_in "$1" "${PATH:-}") && return 0
  FOUND_PATH=$(find_in "$1" "$(usual_folders)") && return 0
  FOUND_PATH=
  return 1
}

# A path as one word that zsh, bash, fish and nu all read the same way. A path
# made of plain characters is typed as it is: nu does not run a quoted word as
# a command. Any other path is put in single quotes.
shell_word() {
  case $1 in
    *[!A-Za-z0-9/._+-]*)
      printf "'%s'\n" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")"
      ;;
    *) printf '%s\n' "$1" ;;
  esac
}

# ---------------------------------------------------------------------------
# Asking onecli
# ---------------------------------------------------------------------------

# Runs a command with a time limit. Its exit code, or 137 when it was stopped.
# The watcher stops its own `sleep` when it is told to end, so nothing is left
# running, and the shell's "Terminated" and "Killed" notes are thrown away.
limited() {
  NO_COLOR=1 "$@" 2>/dev/null &
  limited_pid=$!
  (
    watch_sleep=
    trap 'kill "$watch_sleep" 2>/dev/null; exit 0' TERM
    sleep "$TIMEOUT" &
    watch_sleep=$!
    wait "$watch_sleep" && kill -9 "$limited_pid"
  ) >/dev/null 2>&1 &
  limited_watch=$!
  {
    wait "$limited_pid"
    limited_code=$?
    kill "$limited_watch"
    wait "$limited_watch"
  } 2>/dev/null
  return "$limited_code"
}

# The private temporary folder of this run, removed on every way out.
WORK_DIR=
clean_up() {
  [ -n "$WORK_DIR" ] && rm -rf "$WORK_DIR"
  WORK_DIR=
}
trap clean_up EXIT
trap 'exit 1' HUP INT TERM

# Signed in (0): `onecli whoami` ended with 0 and printed a JSON object.
# Not signed in (1): it ended with 2, the code onecli gives for that.
# No clear answer (2): anything else, a time-out among them.
# Sets ACCOUNT to the email of the account when onecli gives one.
# The answer is read from a file and not from a pipe: a pipe stays open while
# any program onecli started still runs, and the time limit would not hold.
signed_in() {
  ACCOUNT=
  WORK_DIR=$(mktemp -d "${TMPDIR:-/tmp}/onecli-herdr.XXXXXX" 2>/dev/null) || {
    WORK_DIR=
    return 2
  }
  limited "$1" whoami --fields email >"$WORK_DIR/answer"
  whoami_code=$?
  whoami_out=$(cat "$WORK_DIR/answer" 2>/dev/null)
  clean_up
  case $whoami_code in
    0) ;;
    2) return 1 ;;
    *) return 2 ;;
  esac
  case $whoami_out in
    *'{'*) ;;
    *) return 2 ;;
  esac
  whoami_email=$(printf '%s' "$whoami_out" | sed -n 's/.*"email"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | sed -n 1p)
  case $whoami_email in
    *[!A-Za-z0-9@._+-]* | '') ;;
    ?*@?*) ACCOUNT=$whoami_email ;;
  esac
  return 0
}

# Ready: a run would start. With --dry-run onecli checks the sign-in and the
# vault, prints what it would do and stops. It starts no program.
would_start() {
  limited "$1" run --dry-run -- "$2" >/dev/null
}

# ---------------------------------------------------------------------------
# Does Herdr already run under OneCLI?
# The same rule as `alreadyUnderOneCli` in plugins/orca/worker/launch.ts and
# `gatewayActive` in src/shared/runtime.mts of this repository. Herdr installs
# only plugins/herdr/, so the rule is written out again here, and it agrees
# with every case in plugins/orca/tests/worker/launch.test.mjs. Not the same
# for odd spellings no proxy uses: names with %XX in them are not decoded, and
# short or numeric forms of 127.0.0.1 are not read. The proxy address is never
# printed.
# ---------------------------------------------------------------------------

is_loopback() {
  case $1 in
    localhost | '[::1]') return 0 ;;
    '[::ffff:'*.*']')
      loop_tail=${1#'[::ffff:'}
      is_loopback "${loop_tail%']'}"
      return
      ;;
    '[::ffff:7f'[0-9a-f][0-9a-f]:*']')
      loop_tail=${1#'[::ffff:7f'??:}
      loop_tail=${loop_tail%']'}
      case $loop_tail in
        '' | ?????* | *[!0-9a-f]*) return 1 ;;
      esac
      return 0
      ;;
    *[!0-9.]* | *.*.*.*.* | .* | *. | *..*) return 1 ;;
    127.*.*.*) return 0 ;;
  esac
  return 1
}

is_gateway_proxy() {
  case $1 in
    *://*@*) ;;
    *) return 1 ;;
  esac
  proxy_rest=${1#*://}
  proxy_authority=${proxy_rest%%[/?#]*}
  case $proxy_authority in
    *@*) ;;
    *) return 1 ;;
  esac
  proxy_userinfo=${proxy_authority%@*}
  proxy_host=$(printf '%s' "${proxy_authority##*@}" | tr 'A-Z' 'a-z')
  proxy_user=${proxy_userinfo%%:*}
  case $proxy_userinfo in
    *:*) proxy_password=${proxy_userinfo#*:} ;;
    *) proxy_password= ;;
  esac
  case $proxy_user in oc_agent_*) return 0 ;; esac
  case $proxy_password in oc_agent_*) return 0 ;; esac
  case $proxy_user in
    onecli) ;;
    service-?*)
      proxy_name=${proxy_user#service-}
      [ "${#proxy_name}" -le 128 ] || return 1
      case $proxy_name in *[!A-Za-z0-9_-]*) return 1 ;; esac
      ;;
    *) return 1 ;;
  esac
  case $proxy_host in
    '['*) proxy_host=${proxy_host%%']'*}']' ;;
    *) proxy_host=${proxy_host%%:*} ;;
  esac
  is_loopback "$proxy_host"
}

already_under_onecli() {
  [ -n "${ONECLI_RUN_SESSION:-}" ] && return 0
  [ "${ONECLI_GATEWAY:-}" = true ] && return 0
  is_gateway_proxy "${HTTPS_PROXY:-}" && return 0
  is_gateway_proxy "${https_proxy:-}" && return 0
  return 1
}

# ---------------------------------------------------------------------------
# Telling the person something
# ---------------------------------------------------------------------------

# Opens the small window (a popup) with up to four lines.
open_popup() {
  "$HERDR" plugin pane open --plugin "$PLUGIN_ID" --entrypoint message \
    --placement popup \
    --env "ONECLI_HERDR_LINE_1=${1:-}" \
    --env "ONECLI_HERDR_LINE_2=${2:-}" \
    --env "ONECLI_HERDR_LINE_3=${3:-}" \
    --env "ONECLI_HERDR_LINE_4=${4:-}" >/dev/null 2>&1
}

# Where the id of the message pane is kept. Empty when Herdr gave no folder.
# One file for each Herdr session, so two sessions never close or lose each
# other's pane. Herdr gives the action the session's socket in
# HERDR_SOCKET_PATH. The file name ends in a number made from that path
# (cksum), so it holds only digits whatever the path is.
message_file() {
  [ -n "${HERDR_PLUGIN_STATE_DIR:-}" ] || return 1
  mkdir -p "$HERDR_PLUGIN_STATE_DIR" 2>/dev/null
  [ -d "$HERDR_PLUGIN_STATE_DIR" ] || return 1
  message_key=$(printf '%s' "${HERDR_SOCKET_PATH:-${HERDR_SESSION:-default}}" | cksum 2>/dev/null)
  message_key=${message_key%% *}
  case $message_key in
    '' | *[!0-9]*) return 1 ;;
  esac
  printf '%s\n' "$HERDR_PLUGIN_STATE_DIR/message-pane.$message_key"
}

# Closes the message pane this plugin opened before, so there is one at most.
# A pane is closed only when it still runs this plugin's own `onecli.sh show`:
# Herdr may have given the same id to another pane since.
close_message_pane() {
  message_path=$(message_file) || return 0
  message_old=$(sed -n 1p "$message_path" 2>/dev/null)
  rm -f "$message_path"
  case $message_old in
    '' | *[!A-Za-z0-9:_-]*) return 0 ;;
  esac
  if "$HERDR" pane process-info --pane "$message_old" 2>/dev/null | grep 'onecli\.sh show"' >/dev/null; then
    "$HERDR" plugin pane close "$message_old" >/dev/null 2>&1
  fi
  return 0
}

# Shows the lines in a pane split from the pane the person is in, in that
# pane's folder, without taking the focus away from the person's pane.
open_message_pane() {
  close_message_pane
  message_1=${1:-}
  message_2=${2:-}
  message_3=${3:-}
  message_4=${4:-}
  message_target=$(context_value focused_pane_id)
  [ -n "$message_target" ] || message_target=${HERDR_PANE_ID:-}
  case $message_target in *[!A-Za-z0-9:_-]*) message_target= ;; esac
  message_folder=$(context_value focused_pane_cwd)
  set -- plugin pane open --plugin "$PLUGIN_ID" --entrypoint message --placement split --no-focus
  [ -n "$message_target" ] && set -- "$@" --target-pane "$message_target"
  [ -n "$message_folder" ] && [ -d "$message_folder" ] && set -- "$@" --cwd "$message_folder"
  message_out=$("$HERDR" "$@" \
    --env "ONECLI_HERDR_LINE_1=$message_1" \
    --env "ONECLI_HERDR_LINE_2=$message_2" \
    --env "ONECLI_HERDR_LINE_3=$message_3" \
    --env "ONECLI_HERDR_LINE_4=$message_4" 2>/dev/null) || return 1
  message_new=$(printf '%s' "$message_out" | sed -n 's/.*"pane_id":"\([^"]*\)".*/\1/p' | sed -n 1p)
  case $message_new in
    '' | *[!A-Za-z0-9:_-]*) return 0 ;;
  esac
  message_path=$(message_file) && printf '%s\n' "$message_new" >"$message_path"
  return 0
}

# Asks Herdr for a notification. True only when Herdr says it was shown.
notify() {
  notify_out=$("$HERDR" notification show "$1" --body "${2:-}" 2>/dev/null)
  case $notify_out in
    *'"shown":true'*) return 0 ;;
  esac
  return 1
}

# Shows up to four lines. The lines also go to this command's output, which
# Herdr keeps in `herdr plugin log list`. Three tries, in this order:
#   1. the small window (a popup). Herdr's own notifications are off unless
#      the person turned them on, so the window is the way that always works.
#   2. a notification, when Herdr cannot open the window now (one window is
#      open already, or Settings is).
#   3. the same words in a pane next to the one the person is in, when Herdr
#      says the notification was not shown either. One such pane at most.
tell() {
  for tell_line in "$@"; do
    printf '%s\n' "$tell_line"
  done
  if [ "${ONECLI_HERDR_PLACEMENT:-popup}" != split ]; then
    open_popup "$@" && return 0
    notify "$@" && return 0
  fi
  open_message_pane "$@"
  return 0
}

# A note that must not get in the way: a notification, and the small window
# only when Herdr says the notification was not shown.
note() {
  if notify "$1" "$2"; then
    printf '%s\n%s\n' "$1" "$2"
  else
    tell "$1" "$2"
  fi
}

# The `show` command: what runs inside the small window.
show() {
  printf '\n'
  for show_line in "${ONECLI_HERDR_LINE_1:-}" "${ONECLI_HERDR_LINE_2:-}" \
    "${ONECLI_HERDR_LINE_3:-}" "${ONECLI_HERDR_LINE_4:-}"; do
    [ -n "$show_line" ] && printf '  %s\n' "$show_line"
  done
  printf '\n  Press Enter to close. '
  read -r show_answer || true
}

# ---------------------------------------------------------------------------
# The pane the person is in, and the new one
# ---------------------------------------------------------------------------

# One text value from HERDR_PLUGIN_CONTEXT_JSON. A value with a backslash in
# it (a quote, a tab or a \uXXXX letter in JSON) is not read: empty instead.
context_value() {
  context_found=$(printf '%s' "${HERDR_PLUGIN_CONTEXT_JSON:-}" | sed -n 's/.*"'"$1"'":"\([^"]*\)".*/\1/p' | sed -n 1p)
  case $context_found in
    *\\*) printf '\n' ;;
    *) printf '%s\n' "$context_found" ;;
  esac
}

# Sets FRONT_KIND to what one command line is: `agent` when the program is the
# agent $2, `onecli` when it is `onecli run`, `other` for anything else.
# The program is the first word, or, when the first word is a program that
# runs scripts (sh, node and the like), the first later word that does not
# start with "-". It is the agent only when that word is the agent's name or
# a path that ends in "/" and the name. A program named claude-helper, a file
# under ~/.claude/ and a folder named claude are not the agent.
front_kind() {
  front_agent=$2
  set -f
  # shellcheck disable=SC2086
  set -- $1
  set +f
  case ${1:-} in
    sh | bash | dash | zsh | node | bun | deno | env | */sh | */bash | */dash | */zsh | */node | */bun | */deno | */env)
      shift
      while [ "$#" -gt 0 ]; do
        case $1 in
          -*) shift ;;
          *) break ;;
        esac
      done
      ;;
  esac
  case ${1:-} in
    "$front_agent" | */"$front_agent") FRONT_KIND=agent ;;
    onecli | */onecli)
      if [ "${2:-}" = run ]; then FRONT_KIND=onecli; else FRONT_KIND=other; fi
      ;;
    *) FRONT_KIND=other ;;
  esac
}

# What is in front in pane $1, from the programs Herdr lists there:
#   agent   the agent $2 runs there
#   onecli  `onecli run` is there and has not become the agent yet
#   other   neither: the shell alone, a question, another program
front_state() {
  "$HERDR" pane process-info --pane "$1" 2>/dev/null |
    tr '{' '\n' |
    sed -n 's/.*"cmdline":"\([^"]*\)".*/\1/p' | {
    front_found=other
    while IFS= read -r front_line; do
      front_kind "$front_line" "$2"
      case $FRONT_KIND in
        agent)
          front_found=agent
          break
          ;;
        onecli) front_found=onecli ;;
      esac
    done
    printf '%s\n' "$front_found"
  }
}

# Opens a pane to the right of the one the person is in, in the folder Herdr
# has for that pane, types the line $1 there and checks that agent $2 started.
#   0  the agent took over the new pane
#   1  Herdr did not open a pane
#   2  a pane was opened, and the agent is not running in it
#   3  the line was typed, and `onecli run` was still in front at the end
start_in_new_pane() {
  pane_line=$1
  pane_agent=$2
  pane_target=$(context_value focused_pane_id)
  [ -n "$pane_target" ] || pane_target=${HERDR_PANE_ID:-}
  case $pane_target in *[!A-Za-z0-9:_-]*) pane_target= ;; esac
  pane_folder=$(context_value focused_pane_cwd)

  set -- pane split
  [ -n "$pane_target" ] && set -- "$@" "$pane_target"
  set -- "$@" --direction right --focus
  # Without --cwd Herdr picks the folder by its own setting, which follows
  # the pane being split unless the person changed it.
  [ -n "$pane_folder" ] && [ -d "$pane_folder" ] && set -- "$@" --cwd "$pane_folder"
  pane_out=$("$HERDR" "$@" 2>/dev/null) || return 1
  pane_new=$(printf '%s' "$pane_out" | sed -n 's/.*"pane_id":"\([^"]*\)".*/\1/p' | sed -n 1p)
  case $pane_new in
    '' | *[!A-Za-z0-9:_-]*) return 2 ;;
  esac

  # Wait until the new shell has drawn something and stopped drawing: two
  # looks in a row that show the same text. Three seconds at most.
  pane_tries=0
  pane_before=
  while [ "$pane_tries" -lt 15 ]; do
    pane_seen=$("$HERDR" pane read "$pane_new" --source visible 2>/dev/null | tr -d '[:space:]')
    [ -n "$pane_seen" ] && [ "$pane_seen" = "$pane_before" ] && break
    pane_before=$pane_seen
    pane_tries=$((pane_tries + 1))
    pause
  done

  # Eight spaces go in front of the line. A start file that asks one-key
  # questions (eight at most) takes spaces and not the first letters of the
  # command, and a shell reads the line the same with or without them.
  "$HERDR" pane run "$pane_new" "        $pane_line" >/dev/null 2>&1 || return 2

  # Look until the agent is the program in front. About 5 seconds (20 looks)
  # when something else is there. While `onecli run` is there it is getting
  # ready, which is not a failure: about 30 seconds in all (120 looks).
  pane_tries=0
  while :; do
    case $(front_state "$pane_new" "$pane_agent") in
      agent) return 0 ;;
      onecli) pane_limit=120; pane_end=3 ;;
      *) pane_limit=20; pane_end=2 ;;
    esac
    pane_tries=$((pane_tries + 1))
    [ "$pane_tries" -ge "$pane_limit" ] && return "$pane_end"
    pause
  done
}

# ---------------------------------------------------------------------------
# The three actions
# ---------------------------------------------------------------------------

# $1: the command (claude or codex). $2: its name in words.
start_agent() {
  if ! locate onecli; then
    tell 'OneCLI is not installed' "Install it from $INSTALL_URL, then try again."
    return 0
  fi
  cli_path=$FOUND_PATH

  signed_in "$cli_path"
  case $? in
    0) ;;
    1)
      tell 'Sign in needed' 'Run onecli login in a terminal, then try again.'
      return 0
      ;;
    *)
      tell 'OneCLI did not answer' 'Check your connection, then try again.'
      return 0
      ;;
  esac

  agent_path=
  locate "$1" && agent_path=$FOUND_PATH

  # The program named after `--` only has to exist: a dry run never starts it.
  if ! would_start "$cli_path" "${agent_path:-$cli_path}"; then
    tell 'OneCLI is not ready' "OneCLI could not start. Run onecli run --dry-run -- $1 in a terminal to see why."
    return 0
  fi

  if [ -z "$agent_path" ]; then
    tell "$2 is not installed" "Install $2 on this computer, then try again."
    return 0
  fi

  # The onecli that passed the checks is the one that runs: its full path is
  # typed, never the bare word, which the pane's shell could read differently.
  start_inside=no
  start_line="$(shell_word "$cli_path") run -- $1"
  if already_under_onecli; then
    start_inside=yes
    start_line=$1
  fi

  start_in_new_pane "$start_line" "$1"
  case $? in
    0)
      if [ "$start_inside" = yes ]; then
        note "$2 already runs through OneCLI" 'Herdr was started inside OneCLI, so the agent started without a second one.'
      else
        printf '%s\n' "Started $2 through OneCLI."
      fi
      ;;
    1) tell 'No pane was opened' 'Herdr could not open a new pane. Open a workspace, then try again.' ;;
    3) tell "$2 is taking a long time to start" "Look at the new pane. If it does not start there, type $start_line" ;;
    *) tell "$2 is not running" "Look at the new pane. If it has not started there, type $start_line" ;;
  esac
  return 0
}

# Sets AGENTS_LINE, and AGENTS_ANY to yes when at least one agent is installed.
read_agents() {
  agents_claude='not installed'
  agents_codex='not installed'
  AGENTS_ANY=no
  locate claude && agents_claude=installed && AGENTS_ANY=yes
  locate codex && agents_codex=installed && AGENTS_ANY=yes
  AGENTS_LINE="Claude Code: $agents_claude. Codex: $agents_codex."
}

status() {
  read_agents
  if ! locate onecli; then
    tell 'OneCLI is not installed' "Install it from $INSTALL_URL" "$AGENTS_LINE"
    return 0
  fi
  cli_path=$FOUND_PATH
  signed_in "$cli_path"
  case $? in
    0) ;;
    1)
      tell 'Sign in needed' 'Run onecli login in a terminal.' "$AGENTS_LINE"
      return 0
      ;;
    *)
      tell 'OneCLI did not answer' 'Check your connection, then try again.' "$AGENTS_LINE"
      return 0
      ;;
  esac
  if ! would_start "$cli_path" "$cli_path"; then
    tell 'OneCLI is not ready' 'OneCLI could not start. Run onecli run --dry-run -- claude in a terminal to see why.' "$AGENTS_LINE"
    return 0
  fi
  if [ "$AGENTS_ANY" = no ]; then
    tell 'Ready' 'Install Claude Code or Codex to start an agent.' "$AGENTS_LINE"
  elif [ -n "$ACCOUNT" ]; then
    tell 'Ready' "Signed in as $ACCOUNT. Start an agent with one of the two OneCLI actions." "$AGENTS_LINE"
  else
    tell 'Ready' 'Start an agent with one of the two OneCLI actions.' "$AGENTS_LINE"
  fi
  return 0
}

case ${1:-} in
  claude) start_agent claude 'Claude Code' ;;
  codex) start_agent codex 'Codex' ;;
  status) status ;;
  show) show ;;
  *)
    printf '%s\n' 'Usage: onecli.sh claude|codex|status|show' >&2
    exit 2
    ;;
esac
