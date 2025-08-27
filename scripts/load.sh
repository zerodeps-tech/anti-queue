#!/usr/bin/env bash
set -euo pipefail

declare -Ag PID2STACK=${PID2STACK-()}

start_load() {
  local stack="$1"
  echo "[load:$stack] starting load generator…"
  echo "[load:$stack] RPS=${RPS} DURATION=${DURATION} TARGET=${TARGET}"

  docker compose -p "$stack" --profile load run -T --rm \
    -e TARGET="${TARGET}" \
    -e RPS="$RPS" \
    -e DURATION="$DURATION" \
    -e WARM="${WARM:-0}" \
    -e COOLDOWN="${COOLDOWN:-0}" \
    loadgen
}

start_load_async() {
  local stack="$1"
  (
    set -e
    start_load "$stack"
  ) | sed -u "s/^/[${stack}] /" &
  local pid=$!
  PID2STACK["$pid"]="$stack"
  echo "[load:$stack] pid=$pid"
}

wait_all_loads() {
  local status=0
  for pid in "${!PID2STACK[@]}"; do
    local stack="${PID2STACK[$pid]}"
    if wait "$pid"; then
      echo "[load:$stack] completed successfully"
    else
      local rc=$?
      echo "[load:$stack] FAILED (exit $rc)"
      status=$rc
    fi
  done
  return "$status"
}

kill_all_loads() {
  for p in "${!PID2STACK[@]}"; do
    kill -TERM "$p" 2>/dev/null || true
  done
}
