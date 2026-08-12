#!/usr/bin/env bash
set -euo pipefail

admin_key_file=/convex-config/admin-key

if [[ ! -s "$admin_key_file" ]]; then
  echo "Convex admin key was not initialized." >&2
  exit 1
fi

export CONVEX_SELF_HOSTED_ADMIN_KEY
CONVEX_SELF_HOSTED_ADMIN_KEY="$(tr -d '\r\n' < "$admin_key_file")"
: "${DAO_SERVICE_TOKEN:?DAO_SERVICE_TOKEN is required}"
mkdir -p "${CONVEX_TMPDIR:-/tmp}"

echo "Configuring Convex service authentication..."
npx convex env set DAO_SERVICE_TOKEN "$DAO_SERVICE_TOKEN"

cleanup() {
  if [[ -n "${convex_pid:-}" ]]; then
    kill "$convex_pid" 2>/dev/null || true
  fi
}
trap cleanup EXIT INT TERM

echo "Starting Convex function watcher..."
npx convex dev \
  --url "$CONVEX_SELF_HOSTED_URL" \
  --admin-key "$CONVEX_SELF_HOSTED_ADMIN_KEY" &
convex_pid=$!

echo "Starting Vite at http://localhost:5475..."
npm run dev -- --host 0.0.0.0
