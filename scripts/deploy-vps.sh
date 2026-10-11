#!/usr/bin/env bash
set -euo pipefail

VPS="ubuntu@100.99.0.10"
KANNA_HOME="/home/kanna/freeze-kanna"
DIST_SRC="$(cd "$(dirname "$0")/.." && pwd)/dist"

cd "$(dirname "$0")/.."

echo "==> build"
bun run build

echo "==> rsync dist + package.json to VPS"
rsync -az --delete --rsync-path="sudo rsync" "$DIST_SRC/" "$VPS:$KANNA_HOME/dist/"
rsync -az --rsync-path="sudo rsync" package.json bun.lock assets/ "$VPS:$KANNA_HOME/"

echo "==> install production dependencies on VPS"
ssh "$VPS" "sudo bash -c 'cd $KANNA_HOME && /usr/local/bin/bun install --production' 2>&1"

echo "==> restart kanna (tmux)"
ssh "$VPS" "tmux kill-session -t kanna 2>/dev/null || true; tmux new-session -d -s kanna 'bash /tmp/kanna-start.sh'" || true
sleep 5
ssh "$VPS" "tmux capture-pane -t kanna -p 2>/dev/null || echo 'WARN: session exited'"

echo "==> done"
