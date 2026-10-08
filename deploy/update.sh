#!/usr/bin/env bash
# Auto-update, run every minute by the fight-update systemd timer (installed
# by setup.sh). If the tracked branch moved on GitHub:
#  - client-only changes (client/, assets, html, css): nothing else to do,
#    the files are served from disk, players just refresh the page
#  - server-side changes (server/, shared/, package*.json): reinstall
#    dependencies if needed and restart the game server
set -euo pipefail

DIR="$(cd "$(dirname "$0")/.." && pwd)"
BRANCH="${BRANCH:-master}"
cd "$DIR"

git fetch -q origin "$BRANCH"
old=$(git rev-parse HEAD)
new=$(git rev-parse "origin/$BRANCH")
[ "$old" = "$new" ] && exit 0

changed=$(git diff --name-only "$old" "$new")
git reset -q --hard "$new"
echo "updated $old -> $new"

if grep -qE '^package(-lock)?\.json$' <<<"$changed"; then
  npm ci --omit=dev --no-audit --no-fund
fi
if grep -qE '^(server/|shared/|package(-lock)?\.json$)' <<<"$changed"; then
  sudo systemctl restart fight
  echo "server restarted"
fi
