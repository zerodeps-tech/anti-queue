#!/usr/bin/env bash
set -euo pipefail

# Usage:
#   ./scripts/export-logs.sh [RUN_ID]
# Env:
#   SCENARIOS="wal ingest rabbit valkey"
#   EXCLUDE_REGEX="^(telegraf)$"
#   DOCKER_LOG_OPTS="--no-color"
#   COPY_DATA_LOGS=1


RUN_ID="${1:-run-$(date -u +'%Y%m%d_%H%M%SZ')}"
ART="artifacts/${RUN_ID}"
mkdir -p "${ART}"

SCENARIOS_STR="${SCENARIOS:-wal ingest rabbit valkey}"
read -r -a SCENARIOS_ARR <<< "$SCENARIOS_STR"

EXCLUDE_REGEX="${EXCLUDE_REGEX:-^(telegraf)$}"
DOCKER_LOG_OPTS="${DOCKER_LOG_OPTS:---no-color}"
COPY_DATA_LOGS="${COPY_DATA_LOGS:-1}"

banner() { echo -e "\n\033[1m==> $*\033[0m"; }

list_services() { docker compose -p "$1" ps --services 2>/dev/null | sort || true; }
list_container_ids() { docker compose -p "$1" ps -q "$2" 2>/dev/null || true; }
container_name() { docker inspect --format '{{.Name}}' "$1" 2>/dev/null | sed 's#^/##' || true; }

copy_stack_logs_once() {
  local stack="$1"
  [ "$COPY_DATA_LOGS" = "1" ] || return 0

  local src_svc=""
  src_svc="$(docker compose -p "$stack" ps --services | grep -E '^api(-|$)|^worker(-|$)' | head -n1 || true)"
  [ -n "$src_svc" ] || return 0

  local cid
  cid="$(docker compose -p "$stack" ps -q "$src_svc" | head -n1 || true)"
  [ -n "$cid" ] || return 0

  if docker exec "$cid" sh -lc 'test -d /data/logs' 2>/dev/null; then
    mkdir -p "${ART}/${stack}"
    docker cp "${cid}:/data/logs" "${ART}/${stack}/" 2>/dev/null || true
  fi
}


cp_logs_service() {
  local stack="$1" svc="$2"
  local dest_dir="${ART}/${stack}/${svc}"
  mkdir -p "$dest_dir"

  docker compose -p "$stack" logs $DOCKER_LOG_OPTS "$svc" > "${dest_dir}/${svc}.stdout.log" 2>&1 || true
}

export_stack_services() {
  local stack="$1"
  local services; services="$(list_services "$stack")"
  [ -n "$services" ] || return 0

  local include_regex='^(api|worker|postgres(-main)?|pg(-main)?|rabbitmq|rabbit|valkey)(-.+)?$'

  echo "$services" | grep -E "$include_regex" | grep -Ev "$EXCLUDE_REGEX" || true
}

for stack in "${SCENARIOS_ARR[@]}"; do
  banner "Export logs: stack=${stack}"
  mkdir -p "${ART}/${stack}"

  copy_stack_logs_once "$stack"

  mapfile -t SVC_LIST < <(export_stack_services "$stack" | awk 'NF' | uniq)
  for svc in "${SVC_LIST[@]:-}"; do
    echo "[export:${stack}] service: ${svc}"
    cp_logs_service "$stack" "$svc"
  done
done

{
  echo "run_id=$RUN_ID"
  echo "date=$(date -u +"%Y-%m-%dT%H:%M:%SZ")"
  echo "scenarios=${SCENARIOS_STR}"
  echo "docker_version=$(docker --version 2>/dev/null || echo unknown)"
  echo "compose_version=$(docker compose version 2>/dev/null || echo unknown)"
} > "${ART}/meta.txt"

echo
echo "Exported logs to ${ART}"
