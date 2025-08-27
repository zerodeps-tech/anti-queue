#!/usr/bin/env bash
set -euo pipefail

declare -Ag FAULT_PIDS=${FAULT_PIDS-()}

inject_fault() {
  local stack="$1"

  if [ "${FAULT_KIND:-none}" != "none" ]; then
    echo "[fault:$stack] scheduling '$FAULT_KIND' at ${FAULT_AT}s …"
    (
      sleep "$FAULT_AT"
      echo "[fault:$stack] injecting: $FAULT_KIND (for ${FAULT_TIME}s)"
      sh ./scripts/inject-fault.sh "$FAULT_KIND" "$FAULT_TIME" "$stack" \
        || echo "[fault:$stack] injector exited with non-zero"
    ) &
    local pid=$!
    FAULT_PIDS["$pid"]="$stack"
    echo "[fault:$stack] injector pid=$pid"
  fi
}

kill_all_faults() {
  for pid in "${!FAULT_PIDS[@]}"; do
    local stack="${FAULT_PIDS[$pid]}"
    if kill -0 "$pid" 2>/dev/null; then
      echo "[fault:$stack] killing injector (pid=$pid)…"
      kill -TERM "$pid" 2>/dev/null || true
    fi
  done
}
