#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 kept contributors
#
# kept installer: clones the kept repos side by side and starts them with Docker Compose.
#
#   curl -fsSL https://raw.githubusercontent.com/keptsh/kept/main/site/install.sh | sh
#
# What it does, in order, printing each command before it runs it:
#   1. checks that git and Docker Compose are installed
#   2. clones kept, transcode, watch, flags, rules, button, inspect and send into $KEPT_DIR
#      (default ./keptsh), skipping any repo that is already cloned there
#   3. copies kept/.env.example to kept/.env if there is no .env yet (it never overwrites one)
#   4. runs `docker compose up -d --build` in kept/
#
# Settings (environment variables):
#   KEPT_DIR=path   where to clone (default: ./keptsh)
#   KEPT_NO_UP=1    clone and prepare only, do not start anything
#
# It needs no root, deletes nothing and sends nothing anywhere except to GitHub (git clone)
# and the registries Docker pulls base images from.

set -eu

REPOS="kept transcode watch flags rules button inspect send"
BASE="https://github.com/keptsh"
DIR="${KEPT_DIR:-keptsh}"

say() { printf '\033[1;34mkept\033[0m %s\n' "$*"; }
run() { printf '  $ %s\n' "$*"; "$@"; }
die() { printf '\033[1;31mkept\033[0m %s\n' "$*" >&2; exit 1; }

command -v git >/dev/null 2>&1 || die "git is not installed. Install git, then run this again."

COMPOSE=""
if [ "${KEPT_NO_UP:-}" != "1" ]; then
  command -v docker >/dev/null 2>&1 || die "Docker is not installed. Install Docker with Compose, or run with KEPT_NO_UP=1 to only clone."
  if docker compose version >/dev/null 2>&1; then
    COMPOSE="docker compose"
  elif command -v docker-compose >/dev/null 2>&1; then
    COMPOSE="docker-compose"
  else
    die "Docker Compose is not available. Install the Compose plugin, or run with KEPT_NO_UP=1 to only clone."
  fi
fi

say "Open source that doesn't get shut down."
say "Cloning into $DIR: $REPOS"

if [ -e "$DIR" ] && [ ! -d "$DIR" ]; then
  die "$DIR exists and is not a directory. Set KEPT_DIR to another path."
fi
run mkdir -p "$DIR"

for repo in $REPOS; do
  target="$DIR/$repo"
  if [ -d "$target/.git" ]; then
    say "$repo is already cloned, leaving it as it is"
  elif [ -e "$target" ]; then
    die "$target exists but is not a git clone. Move it away or set KEPT_DIR, then run this again."
  else
    run git clone --quiet "$BASE/$repo" "$target"
  fi
done

if [ -f "$DIR/kept/.env" ]; then
  say "Keeping your existing kept/.env"
elif [ -f "$DIR/kept/.env.example" ]; then
  run cp "$DIR/kept/.env.example" "$DIR/kept/.env"
  say "Wrote kept/.env from .env.example. Edit it to set KEPT_API_KEY, SMTP and webhooks."
fi

if [ "${KEPT_NO_UP:-}" = "1" ]; then
  say "KEPT_NO_UP=1, so nothing was started. To start: cd $DIR/kept && docker compose up -d --build"
  exit 0
fi

cd "$DIR/kept"
# shellcheck disable=SC2086 # COMPOSE is "docker compose" or "docker-compose" on purpose
run $COMPOSE up -d --build

port=8080
if [ -f .env ]; then
  p=$(sed -n 's/^KEPT_PORT=\([0-9][0-9]*\).*/\1/p' .env | tail -n 1)
  [ -n "$p" ] && port=$p
fi
say "Done. Open the app: http://localhost:$port"
say "No API key is set until you put one in $DIR/kept/.env. Set KEPT_API_KEY before others can reach it."
