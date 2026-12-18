#!/usr/bin/env bash
set -euo pipefail

image=${1:?Usage: bash scripts/smoke-standalone-image.sh IMAGE}
engine=${CONTAINER_ENGINE:-docker}
container=$("$engine" run --detach --pull=never --publish 127.0.0.1::3000 "$image")

cleanup() {
  if (( $1 != 0 )); then
    "$engine" logs "$container" >&2 || true
  fi
  "$engine" rm --force "$container" >/dev/null
}
trap 'cleanup "$?"' EXIT

base_url="http://$("$engine" port "$container" 3000/tcp)"
# The published port can accept connections before Next.js is ready.
if page=$(curl --fail --silent --max-time 5 --retry 10 \
  --retry-all-errors --retry-delay 1 --retry-max-time 30 "$base_url/"); then
  echo 'Standalone server responded to the readiness probe'
else
  status=$?
  echo "Standalone server did not become ready (curl exit $status)" >&2
  exit "$status"
fi

# Use a bundle referenced by the page because Next.js fingerprints its filenames.
if [[ ! $page =~ src=\"(/_next/static/[^\"]+\.js)\" ]]; then
  echo 'Expected the home page to reference a Next.js JavaScript bundle' >&2
  exit 1
fi
asset=${BASH_REMATCH[1]}
asset_status=$(curl --silent --show-error --max-time 5 --output /dev/null \
  --write-out '%{http_code}' "$base_url$asset")
if [[ $asset_status != 200 ]]; then
  echo "Expected the JavaScript bundle to return 200, got $asset_status" >&2
  exit 1
fi

curl --fail --silent --show-error --max-time 5 "$base_url/api/auth/me" |
  jq -e '. == {"user": null}' >/dev/null

qa_status=$(curl --silent --show-error --max-time 5 --output /dev/null --write-out '%{http_code}' \
  --header 'Content-Type: application/json' \
  --data '{"owner":"example","repo":"example","number":1,"question":"Summarize this PR"}' \
  "$base_url/api/qa")
if [[ $qa_status != 401 ]]; then
  echo "Expected unauthenticated Q&A to return 401, got $qa_status" >&2
  exit 1
fi

echo 'Standalone image smoke passed: JavaScript bundle, anonymous session, and Q&A authentication'
