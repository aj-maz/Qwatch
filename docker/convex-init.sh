#!/usr/bin/env bash
set -euo pipefail

admin_key_file=/convex-config/admin-key

if [[ ! -s "$admin_key_file" ]]; then
  echo "Convex admin key was not initialized." >&2
  exit 1
fi

export CONVEX_SELF_HOSTED_ADMIN_KEY
CONVEX_SELF_HOSTED_ADMIN_KEY="$(tr -d '\r\n' < "$admin_key_file")"
: "${CONVEX_SELF_HOSTED_URL:?CONVEX_SELF_HOSTED_URL is required}"
: "${DAO_SERVICE_TOKEN:?DAO_SERVICE_TOKEN is required}"
mkdir -p "${CONVEX_TMPDIR:-/tmp}"

echo "Deploying Convex functions into the initialized backend..."
npx convex dev --once \
  --url "$CONVEX_SELF_HOSTED_URL" \
  --admin-key "$CONVEX_SELF_HOSTED_ADMIN_KEY"

echo "Configuring Convex service authentication..."
npx convex env set DAO_SERVICE_TOKEN "$DAO_SERVICE_TOKEN"
