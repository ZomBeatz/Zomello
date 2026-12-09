#!/usr/bin/env bash
# Builds Zomello Server from this folder and puts it on your test server. Nothing goes to GitHub.
#   ./deploy/test-server/push.sh root@203.0.113.10 zomello-test.example.com
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
target="${1:-}"
site="${2:-}"
if [ -z "$target" ] || ! [[ "$site" =~ ^[A-Za-z0-9.-]+$ ]]; then
  echo "Usage: $0 <user@server> <web address>, for example $0 root@203.0.113.10 zomello-test.example.com" >&2
  exit 1
fi

echo "Building (a few minutes the first time)…"
docker build --platform linux/amd64 -t zomello-test "$here/../.."

echo "Sending it to $target…"
ssh "$target" 'command -v docker >/dev/null || { curl -fsSL https://get.docker.com | sh; }; mkdir -p zomello-test'
docker save zomello-test | gzip | ssh "$target" 'gunzip | docker load'
scp -q "$here/docker-compose.yml" "$target:zomello-test/"
ssh "$target" "cd zomello-test && echo 'SITE=$site' > .env && docker compose up -d zomello && docker image prune -f >/dev/null"

# Until the admin account exists, whoever opens the page first would get it: keep it off the internet.
session=""
for _ in $(seq 20); do
  session="$(ssh "$target" 'curl -fs http://127.0.0.1:7311/api/session' || true)"
  [ -n "$session" ] && break
  sleep 2
done
case "$session" in
  *'"setupNeeded":false'*)
    ssh "$target" 'cd zomello-test && docker compose up -d'
    echo "Done: https://$site"
    ;;
  *'"setupNeeded":true'*)
    echo
    echo "It's running, but not on the internet yet. Make your admin account first:"
    echo "  1. Run this in another terminal and leave it open:  ssh -N -L 7311:127.0.0.1:7311 $target"
    echo "  2. Open http://localhost:7311 and create the account."
    echo "  3. Run this script again. It then goes live at https://$site"
    ;;
  *)
    echo "Zomello didn't start. See what it says with:  ssh $target 'cd zomello-test && docker compose logs zomello'" >&2
    exit 1
    ;;
esac
