#!/bin/sh
set -eu

KIND="${1:?kind}"        # worker-kill | wal-disk-full | pg-stop-20s | rabbit-restart | noop
FAULT_TIME="${2:-30}"
STACK="${3:?stack}"

pick_service() {
  patterns="$1"
  docker compose -p "$STACK" ps --services 2>/dev/null | grep -E "$patterns" | head -n1 || true
}

detect_services() {
  WORKER_SERVICE="$(pick_service '^worker-wal$|^worker$|^worker-[a-z0-9-]+$')"
  API_SERVICE="$(pick_service '^api-wal$|^api$|^api-[a-z0-9-]+$')"
  PG_SERVICE="$(pick_service '^postgres-main$|^postgres$|^pg-main$|^pg$|^postgres-[a-z0-9-]+$|^pg-[a-z0-9-]+$')"
  RABBIT_SERVICE="$(pick_service '^rabbitmq$|^rabbit$|^rabbit-[a-z0-9-]+$')"

  echo "[fault:$STACK] detected services:"
  echo "  WORKER_SERVICE=${WORKER_SERVICE:-<none>}"
  echo "  API_SERVICE=${API_SERVICE:-<none>}"
  echo "  PG_SERVICE=${PG_SERVICE:-<none>}"
  echo "  RABBIT_SERVICE=${RABBIT_SERVICE:-<none>}"
}

require_service() {
  name="$1"; val="$2"
  if [ -z "$val" ]; then
    echo "ERROR: [$STACK] required service '$name' not found via 'docker compose -p $STACK ps --services'" >&2
    exit 2
  fi
}

cd "$(dirname "$0")/.." || exit 1

detect_services

case "$KIND" in
  noop)
    echo "[fault:$STACK] noop (test ok)"; exit 0
    ;;

  worker-kill)
    require_service WORKER_SERVICE "${WORKER_SERVICE:-}"
    echo "[fault:$STACK] SIGKILL ${WORKER_SERVICE}; sleep ${FAULT_TIME}; start again"
    docker compose -p "$STACK" kill -s SIGKILL "$WORKER_SERVICE" || true
    sleep "$FAULT_TIME"
    docker compose -p "$STACK" restart "$WORKER_SERVICE" || true
    ;;

  wal-disk-full)
    require_service API_SERVICE "${API_SERVICE:-}"
    docker compose -p "$STACK" exec -T "$API_SERVICE" sh -lc '
      set -eu
      f=/data/wal/.filler
      : > "$f"
      echo "[fault] filling WAL volume until ENOSPC…"
      i=0
      while dd if=/dev/zero bs=1M count=64 2>/dev/null >> "$f"; do
        i=$((i+64))
      done
      echo "[fault] wrote ${i} MiB; hold 15s…"
      sleep 15
      rm -f "$f" || true
    ' || true
    ;;

  pg-stop-20s)
    require_service PG_SERVICE "${PG_SERVICE:-}"
    echo "[fault:$STACK] pause ${PG_SERVICE} for ${FAULT_TIME}s"
    docker compose -p "$STACK" pause "$PG_SERVICE"
    sleep "$FAULT_TIME"
    docker compose -p "$STACK" unpause "$PG_SERVICE"
    ;;

  rabbit-restart)
    require_service RABBIT_SERVICE "${RABBIT_SERVICE:-}"
    echo "[fault:$STACK] restart ${RABBIT_SERVICE}"
    docker compose -p "$STACK" restart "$RABBIT_SERVICE"
    ;;

  *)
    echo "unknown kind: $KIND" >&2
    exit 2
    ;;
esac
