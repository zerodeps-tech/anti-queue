#!/usr/bin/env bash
set -euo pipefail

name="${1:?container name}"
timeout="${2:-60}"

for _ in $(seq 1 "$timeout"); do
  if docker inspect "$name" --format '{{json .State.Health }}' | grep -q '"Status":"healthy"'; then
    echo "$name healthy"
    sleep 10
    exit 0
  fi
  sleep 1
done

echo "timeout waiting for $name" >&2
exit 1
