#!/bin/bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 kept contributors
#
# Sets up kept on a new Ubuntu server, with https and an API key. Run it as root:
#
#   curl -fsSL https://keptsh.vercel.app/cloud.sh | bash
#
# What it does, in order:
#   1. adds 2 GB of swap, so building the images does not run out of memory
#   2. installs git and Docker if they are missing (Docker from get.docker.com)
#   3. clones the kept repos into /opt/keptsh
#   4. makes an API key and saves it with the app's address in /root/kept-login.txt
#   5. builds and starts every service, reachable only from the server itself
#   6. starts Caddy, which serves the app over https on ports 80 and 443
#
# The address is the server's IP under sslip.io, a free DNS service, such as
# https://203-0-113-5.sslip.io. To use your own domain, point it at the server and set
# KEPT_DOMAIN: curl ... | KEPT_DOMAIN=kept.example.com bash
#
# Safe to run again: it keeps your key, settings and data.
main() {
  set -euxo pipefail
  [ "$(id -u)" = 0 ] || { echo "Run this as root."; exit 1; }
  export HOME=/root DEBIAN_FRONTEND=noninteractive
  [ -f /swapfile ] || { fallocate -l 2G /swapfile; chmod 600 /swapfile; mkswap /swapfile; swapon /swapfile; echo '/swapfile none swap sw 0 0' >> /etc/fstab; }
  command -v git >/dev/null || { apt-get update; apt-get install -y git curl openssl; }
  command -v docker >/dev/null || curl -fsSL https://get.docker.com | sh
  curl -fsSL https://raw.githubusercontent.com/keptsh/kept/main/site/install.sh -o /root/kept-install.sh
  KEPT_DIR=/opt/keptsh KEPT_NO_UP=1 sh /root/kept-install.sh
  cd /opt/keptsh/kept
  set +x
  KEY=$(sed -n 's/^KEPT_API_KEY=//p' .env)
  [ -n "$KEY" ] || KEY=$(openssl rand -hex 24)
  SITE=${KEPT_DOMAIN:-$(sed -n 's|^KEPT_PUBLIC_URL=https://||p' .env)}
  if [ -z "$SITE" ]; then
    IP=$(curl -4fsS https://api.ipify.org)
    SITE="${IP//./-}.sslip.io"
  fi
  sed -i "s|^KEPT_API_KEY=.*|KEPT_API_KEY=$KEY|; s|^KEPT_PORT=.*|KEPT_PORT=127.0.0.1:8080|; s|^KEPT_PUBLIC_URL=.*|KEPT_PUBLIC_URL=https://$SITE|" .env
  chmod 600 .env
  (umask 077; printf 'App: https://%s\nKey: %s\n' "$SITE" "$KEY" > /root/kept-login.txt)
  set -x
  COMPOSE_PARALLEL_LIMIT=1 docker compose up -d --build
  docker rm -f kept-https 2>/dev/null || true
  docker run -d --name kept-https --restart unless-stopped --network host -v kept-https:/data caddy:2 caddy reverse-proxy --from "$SITE" --to 127.0.0.1:8080
  echo "KEPT SETUP FINISHED: https://$SITE"
}

# In a function, and without the pipe as input, so no command can swallow the rest of the script.
main "$@" </dev/null
