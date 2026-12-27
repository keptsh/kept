#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 kept contributors
#
# Runs the gateway and every service in one container. Used by Dockerfile.all.
set -eu
BIN=${KEPT_BIN:-/opt/kept}
DATA=${KEPT_DATA:-/data}
PUBLIC=${KEPT_PUBLIC_URL:-${RENDER_EXTERNAL_URL:-http://localhost:${PORT:-8080}}}

if [ -z "${KEPT_API_KEY:-}" ]; then
  echo "Set KEPT_API_KEY first. Without it, anyone with the address could use this." >&2
  exit 1
fi

# The services sit on ports 18081 to 18087, away from the one the host gives the gateway.
export KEPT_TRANSCODE_URL=http://127.0.0.1:18081 KEPT_WATCH_URL=http://127.0.0.1:18082 \
  KEPT_FLAGS_URL=http://127.0.0.1:18083 KEPT_RULES_URL=http://127.0.0.1:18084 \
  KEPT_BUTTON_URL=http://127.0.0.1:18085 KEPT_INSPECT_URL=http://127.0.0.1:18086 \
  KEPT_SEND_URL=http://127.0.0.1:18087

# Restart a service if it stops, so one failure does not take the rest down.
keep() {
  name=$1 port=$2
  mkdir -p "$DATA/$name"
  while :; do
    PORT=$port KEPT_DATA="$DATA/$name" KEPT_PUBLIC_URL="$PUBLIC/$name" "$BIN/$name" || true
    echo "$name stopped, starting it again" >&2
    sleep 2
  done
}
port=18081
for name in transcode watch flags rules button inspect send; do
  keep "$name" "$port" &
  port=$((port + 1))
done

# The gateway takes over this process: when it stops, the container stops.
exec "$BIN/kept"
