#!/usr/bin/env bash
# Deploy Spine to the studio machine over Tailscale and (re)start it under launchd.
#   ./deploy/deploy.sh            # default host: studio
#   SPINE_DEPLOY_HOST=other ./deploy/deploy.sh
# Writes the URL and token to ~/.config/spine/config.json on this machine.
# Deploys the last commit (HEAD), never the working tree: other sessions edit this
# checkout too, and their uncommitted work must not reach production. Commit first.
set -euo pipefail

HOST="${SPINE_DEPLOY_HOST:-studio}"
# Public hostname served through the studio Cloudflare tunnel (cf_register_domain).
PUBLIC_HOST="${SPINE_PUBLIC_HOST:-spine.btv.pw}"
APP='~/spine'
DATA='~/spine-data'
cd "$(dirname "$0")/.."
REPO=$(pwd)
COMMIT=$(git rev-parse HEAD)
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "note: uncommitted changes in $REPO are NOT deployed; deploying HEAD $(git log -1 --format='%h %s')" >&2
fi

# Build and ship from a clean checkout of HEAD, reusing this checkout's installed dependencies.
SRC=$(mktemp -d "${TMPDIR:-/tmp}/spine-deploy.XXXXXX")
cleanup() { git -C "$REPO" worktree remove --force "$SRC" >/dev/null 2>&1 || rm -rf "$SRC"; git -C "$REPO" worktree prune; }
trap cleanup EXIT
git worktree add -q --detach "$SRC" "$COMMIT"
ln -s "$REPO/node_modules" "$SRC/node_modules"
for d in "$REPO"/packages/*/node_modules; do
  if [ -d "$d" ]; then ln -s "$d" "$SRC/${d#"$REPO"/}"; fi
done
cd "$SRC"

npm run build
rsync -az --delete \
  --exclude node_modules --exclude .git --exclude .spine-data --exclude 'plugin/dist' \
  ./ "$HOST:spine/"
echo "deploying $(git log -1 --format='%h %s')"

ssh "$HOST" "PUBLIC_HOST=$PUBLIC_HOST bash -s" <<'REMOTE'
set -euo pipefail
export PATH=/opt/homebrew/bin:/usr/local/bin:$PATH
APP="$HOME/spine"; DATA="$HOME/spine-data"
mkdir -p "$DATA"
cd "$APP"
npm ci --omit=dev
[ -f "$DATA/token" ] || (openssl rand -hex 24 > "$DATA/token" && chmod 600 "$DATA/token")
# Read-only token for the /hud wall display (GET only).
[ -f "$DATA/view-token" ] || (openssl rand -hex 24 > "$DATA/view-token" && chmod 600 "$DATA/view-token")
TS=$(command -v tailscale || echo /Applications/Tailscale.app/Contents/MacOS/Tailscale)
BIND=$("$TS" ip -4 | head -1)
PLIST="$HOME/Library/LaunchAgents/com.spine.server.plist"
sed -e "s#__NODE__#$(command -v node)#" -e "s#__APP__#$APP#g" -e "s#__DATA__#$DATA#g" \
    -e "s#__BIND__#127.0.0.1,::1,$BIND#" -e "s#__TOKEN__#$(cat "$DATA/token")#" \
    -e "s#__VIEW_TOKEN__#$(cat "$DATA/view-token")#" \
    -e "s#__PUBLIC_URL__#https://$PUBLIC_HOST#" \
    deploy/com.spine.server.plist.template > "$PLIST"
chmod 600 "$PLIST"
launchctl bootout "gui/$(id -u)/com.spine.server" 2>/dev/null || true
# bootout returns before the job is gone; bootstrap fails if it races it.
for _ in $(seq 1 20); do
  launchctl print "gui/$(id -u)/com.spine.server" >/dev/null 2>&1 || break
  sleep 0.5
done
launchctl bootstrap "gui/$(id -u)" "$PLIST"
for _ in $(seq 1 20); do
  curl -sf "http://$BIND:7700/health" >/dev/null && break
  sleep 0.5
done
curl -sf "http://$BIND:7700/health" >/dev/null && echo "spine up on $BIND:7700" || { echo "❌ spine did not come up; see $DATA/server.log"; exit 1; }
# Route the public hostname through the tunnel (idempotent; also sets up DNS).
zsh -ic "cf_register_domain $PUBLIC_HOST 7700" 2>/dev/null
REMOTE

TOKEN=$(ssh "$HOST" 'cat ~/spine-data/token')
mkdir -p ~/.config/spine
umask 077
printf '{\n  "url": "https://%s",\n  "token": "%s"\n}\n' "$PUBLIC_HOST" "$TOKEN" > ~/.config/spine/config.json
echo "wrote ~/.config/spine/config.json -> https://$PUBLIC_HOST"
echo "dashboard: https://$PUBLIC_HOST/?token=<see config.json>"
echo "HUD (read-only): https://$PUBLIC_HOST/hud?token=<ssh $HOST cat ~/spine-data/view-token>"
