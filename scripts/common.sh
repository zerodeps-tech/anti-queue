#!/usr/bin/env bash
set -euo pipefail

banner() { echo -e "\n\033[1m==> $*\033[0m"; }

safe_kill() {
  local pid="${1:-}"
  [[ -n "$pid" ]] || return 0
  if kill -0 "$pid" 2>/dev/null; then
    kill -TERM "$pid" 2>/dev/null || true
  fi
}

run_bg_prefixed() {
  local prefix="$1"; shift
  ( set -e; "$@"; ) | sed -u "s/^/[${prefix}] /" &
  echo $!
}
