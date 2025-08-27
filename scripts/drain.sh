#!/usr/bin/env bash
set -euo pipefail

declare -p DRAIN_PIDS >/dev/null 2>&1 || declare -Ag DRAIN_PIDS=()
declare -p DRAIN_STACK_BY_PID >/dev/null 2>&1 || declare -Ag DRAIN_STACK_BY_PID=()

pick_worker_service() {
  local stack="$1"
  docker compose -p "$stack" ps --services \
    | grep -E '^worker(-[a-z0-9-]+)?$' \
    | head -n1 || true
}

get_backlog_count() {
  local stack="$1"
  local svc
  svc="$(pick_worker_service "$stack")"

  if [ -z "$svc" ]; then
    echo "[drain:$stack] worker service not found" >&2
    return 1
  fi

  docker compose -p "$stack" exec -T "$svc" sh -lc \
    "tail -n1 /data/logs/${stack}_backlog.json 2>/dev/null || true" \
    | jq -r '.backlog // empty'
}

drain_phase_one() {
  local stack="$1"
  local timeout="${DRAIN_TIMEOUT:-600}"

  echo "[drain:$stack] Waiting for backlog to drain (timeout ${timeout}s)…"

  local start_ts deadline now_ts
  start_ts="$(date +%s)"
  deadline="$(( start_ts + timeout ))"

  local last_count="" count=""

  while : ; do
    count="$(get_backlog_count "$stack" || true)"

    if [ -n "$count" ] && [ "$count" -eq 0 ] 2>/dev/null; then
      echo "[drain:$stack] Backlog drained (count=0)"
      break
    fi

    now_ts="$(date +%s)"
    if [ "$now_ts" -ge "$deadline" ]; then
      echo "[drain:$stack] WARN: backlog drain timeout, last=${count:-${last_count:-unknown}}"
      local svc
      svc="$(pick_worker_service "$stack")"
      if [ -n "$svc" ]; then
        echo "[drain:$stack] INFO: ${svc} last 20 log lines:"
        docker compose -p "$stack" logs --tail=20 "$svc" || true
      else
        echo "[drain:$stack] INFO: worker service unknown, skip logs"
      fi
      break
    fi

    last_count="${count:-$last_count}"
    sleep 2
  done
}

drain_async() {
  local stack="$1"
  (
    set -e
    drain_phase_one "$stack"
  ) | sed -u "s/^/[${stack}] /" &
  local pid=$!
  DRAIN_PIDS["$pid"]=1
  DRAIN_STACK_BY_PID["$pid"]="$stack"
  echo "[drain:$stack] pid=$pid"
}

wait_all_drains() {
  local status=0
  for pid in "${!DRAIN_PIDS[@]}"; do
    local stack="${DRAIN_STACK_BY_PID[$pid]}"
    if wait "$pid"; then
      echo "[drain:$stack] completed"
    else
      local rc=$?
      echo "[drain:$stack] FAILED (exit $rc)"
      status=$rc
    fi
  done
  return "$status"
}

drain_kill_all() {
  for pid in "${!DRAIN_PIDS[@]}"; do
    kill -TERM "$pid" 2>/dev/null || true
  done
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  if [[ "$#" -lt 1 ]]; then
    echo "Usage: $0 <stack> [stack2 ...]" >&2
    exit 2
  fi
  for s in "$@"; do
    drain_phase_one "$s"
  done
fi
