#!/usr/bin/env bash
# Unified runner for all scenario scenarios
# Usage:
#   ./run-all.sh [FAULT_KIND]
# Env:
#   RPS (500) DURATION (300) WARM (30) COOLDOWN (30) FAULT_AT (180) FAULT_TIME (30) DRAIN_TIMEOUT (600)
#   RUN_ID KEEP_UP (0) EXPORT_LOGS (1)

set -euo pipefail

source "./scripts/common.sh"
source "./scripts/env.sh"
source "./scripts/wait-ready.sh"
source "./scripts/load.sh"
source "./scripts/faults.sh"
source "./scripts/drain.sh"

trap 'cleanup_all; exit 130' INT TERM

cleanup_all() {
  echo
  echo "[cleanup] stopping load and fault injectors…"
  kill_all_loads
  kill_all_faults
  drain_kill_all
  wait || true
}

banner "=== Scenario start ==="
echo "FAULT_KIND=${FAULT_KIND} FAULT_AT=${FAULT_AT} FAULT_TIME=${FAULT_TIME}"
echo "RPS=${RPS} WARM=${WARM} DURATION=${DURATION} COOLDOWN=${COOLDOWN}"
echo "DRAIN_TIMEOUT=${DRAIN_TIMEOUT} TARGET=${TARGET} RUN_ID=${RUN_ID}"
echo

banner "Down all containers"
$MAKE -s down-all

banner "Bringing up all scenarios in parallel"
$MAKE -s up-all

banner "Waiting healthy"
for s in "${SCENARIOS[@]}"; do
  wait_stack_ready "$s"
done

banner "Inject fault"
for s in "${SCENARIOS[@]}"; do
  inject_fault "$s"
done

banner "Start load"
for s in "${SCENARIOS[@]}"; do
  start_load_async "$s"
done

echo "[load] awaiting all stacks to finish…"
wait_all_loads
echo "[load] all done."

banner "Waiting for backlog to drain"
for s in "${SCENARIOS[@]}"; do
  drain_async "$s"
done

echo "[drain] awaiting all stacks to drain…"
wait_all_drains

if [ "${EXPORT_LOGS}" = "1" ]; then
  banner "Exporting logs"
  ./scripts/export-logs.sh "${RUN_ID}" || true
fi

banner "=== Scenario finished ==="
echo "Run artifacts in artifacts/${RUN_ID}"

if [ "${KEEP_UP}" = "0" ]; then
  banner "=== DOWN ALL ==="
  $MAKE -s down-all
fi
