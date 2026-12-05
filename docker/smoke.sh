#!/usr/bin/env bash
# Checks a running Daymark end to end: health, sign-up, an image upload through its storage and
# the image coming back. Used by CI against `docker compose up`; any server works:
#   docker/smoke.sh http://localhost:3000
set -euo pipefail

base="${1:-http://localhost:3000}"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

for _ in $(seq 1 30); do
  curl -fsS "$base/api/health" >/dev/null 2>&1 && break
  sleep 2
done
curl -fsS "$base/api/health"
echo

curl -fsS -c "$work/jar" -H 'content-type: application/json' \
  -d '{"name":"Smoke Test","email":"smoke@example.com","password":"a long smoke password"}' \
  "$base/api/auth/sign-up/email" >/dev/null

# A 1×1 PNG.
printf 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==' \
  | base64 -d >"$work/dot.png"
upload="$(curl -fsS -b "$work/jar" -F "file=@$work/dot.png;type=image/png" "$base/api/images")"
key="$(printf '%s' "$upload" | sed -E 's/.*"key":"([^"]+)".*/\1/')"
echo "uploaded $key"

type="$(curl -fsS -o /dev/null -w '%{content_type}' "$base/media/$key?w=640")"
[ "$type" = "image/webp" ] || { echo "expected image/webp, got $type"; exit 1; }

# The image ships ffmpeg for video backgrounds (M27); EXPECT_VIDEO=1 checks the server found it.
if [ "${EXPECT_VIDEO:-0}" = "1" ]; then
  curl -fsS "$base/api/instance" | grep -q '"video":true' \
    || { echo "expected video backgrounds to be on"; exit 1; }
  echo "video backgrounds are on"
fi
echo "smoke test passed"
