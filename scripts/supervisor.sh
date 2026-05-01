#!/usr/bin/env bash
# Supervisor: starts the scan2buy bridge server, waits for it to be healthy,
# then runs the trycloudflare tunnel in a restart loop.
# Each tunnel restart gets a new URL → _redirects updated → pushed to GitHub.
# launchd(KeepAlive) restarts this whole script if it exits.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(dirname "$SCRIPT_DIR")"
SERVER_DIR="$REPO_ROOT/server"
NODE="/opt/homebrew/bin/node"
PORT=8788
HEALTH_URL="http://127.0.0.1:${PORT}/health"
TUNNEL_RESTART_DELAY=5

log() { echo "[scan2buy-supervisor] $(date '+%H:%M:%S') $*"; }

# --- Process state ---
SERVER_PID=""

# --- Start server ---
log "Starting server..."
cd "$SERVER_DIR"
"$NODE" --env-file=.env server.mjs &
SERVER_PID=$!
log "Server pid: $SERVER_PID"

# --- Wait for health ---
log "Waiting for server to become healthy (up to 30s)..."
for i in $(seq 1 30); do
  if curl -sf "$HEALTH_URL" >/dev/null 2>&1; then
    log "Server healthy."
    break
  fi
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then
    log "Server exited during startup — aborting."
    exit 1
  fi
  sleep 1
done

if ! curl -sf "$HEALTH_URL" >/dev/null 2>&1; then
  log "Server not healthy after 30s — aborting."
  exit 1
fi

# --- Tunnel restart loop ---
# Tunnel runs in the background so we can monitor server health concurrently.
# Server dies  → kill tunnel → exit → launchd restarts everything.
# Tunnel exits → restart tunnel → new URL → new redirect → git push.
TUNNEL_PID=""
cleanup() {
  if [[ -n "${SERVER_PID:-}" ]]; then
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
  if [[ -n "${TUNNEL_PID:-}" ]]; then
    kill "$TUNNEL_PID" 2>/dev/null || true
    wait "$TUNNEL_PID" 2>/dev/null || true
  fi
}
trap cleanup EXIT INT TERM

while true; do
  log "Starting trycloudflare tunnel..."
  cd "$REPO_ROOT"
  "$NODE" scripts/cloudflared-tunnel-redirects.mjs --git-push &
  TUNNEL_PID=$!

  # Monitor both processes; exit inner loop when either one dies.
  while kill -0 "$SERVER_PID" 2>/dev/null && kill -0 "$TUNNEL_PID" 2>/dev/null; do
    sleep 2
  done

  if ! kill -0 "$SERVER_PID" 2>/dev/null; then
    log "Server (pid $SERVER_PID) died — killing tunnel and exiting so launchd restarts."
    kill "$TUNNEL_PID" 2>/dev/null || true
    wait "$TUNNEL_PID" 2>/dev/null || true
    TUNNEL_PID=""
    exit 1
  fi

  # Tunnel exited but server is still alive — restart tunnel only.
  wait "$TUNNEL_PID" 2>/dev/null || true
  TUNNEL_PID=""
  log "Tunnel exited. Restarting in ${TUNNEL_RESTART_DELAY}s..."
  sleep "$TUNNEL_RESTART_DELAY"
done
