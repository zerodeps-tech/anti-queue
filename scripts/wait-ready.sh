#!/usr/bin/env bash
set -euo pipefail

wait_stack_ready() {
  local stack="$1"
  echo "[wait:$stack] waiting for postgres to be healthy…"

  local svc=""
  for cand in ${POSTGRES_CANDIDATES:-postgres-main pg-main postgres pg}; do
    if docker compose -p "$stack" ps --services | grep -qx "$cand"; then
      svc="$cand"; break
    fi
  done

  if [ -z "$svc" ]; then
    echo "ERROR: [$stack] postgres service not found in compose project" >&2
    exit 1
  fi

  local cid
  cid="$(docker compose -p "$stack" ps -q "$svc" || true)"
  if [ -z "$cid" ]; then
    echo "ERROR: [$stack] container id for service '$svc' is empty" >&2
    exit 1
  fi

  echo "[wait:$stack] Waiting for $svc ($cid) via scripts/wait-for-healthy.sh …"
  ./scripts/wait-for-healthy.sh "$cid" 60
  sleep 5
}
