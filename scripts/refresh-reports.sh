#!/usr/bin/env sh
# Fetches the condition reports (gipfelbuch.ch, Skitour.fr) into a folder of your choice: for a
# server that keeps its own copy instead of waiting for the GitHub workflows. Needs Node 18+ and
# nothing else, so it runs as well in a bare `node` container as on a host.
#
# Usage: [SKITOUR_API_KEY=…] sh refresh-reports.sh <out-dir> [seed-dir]
#   out-dir   gets gipfelbuch.json and skitour.json (Skitour.fr only with the key)
#   seed-dir  another copy of the two files (e.g. the published page's data folder): taken as the
#             starting point when it is newer, so only reports not seen before are looked up
#
# A fetch that fails leaves the file as it was; the exit code is then 1.
set -u
here=$(cd "$(dirname "$0")" && pwd)
out=${1:?usage: refresh-reports.sh <out-dir> [seed-dir]}
seed=${2:-}
mkdir -p "$out" || exit 2

# Copies the seed file over ours when ours is missing, unreadable, or older.
take_newer() {
  [ -n "$seed" ] && [ -f "$seed/$1" ] || return 0
  node -e '
    const { copyFileSync, readFileSync } = require("node:fs");
    const [from, to] = process.argv.slice(1);
    const updated = (file) => { try { return JSON.parse(readFileSync(file, "utf8")).updated ?? ""; } catch { return null; } };
    const theirs = updated(from), ours = updated(to);
    if (theirs !== null && (ours === null || theirs > ours)) { copyFileSync(from, `${to}.tmp`); require("node:fs").renameSync(`${to}.tmp`, to); }
  ' "$seed/$1" "$out/$1"
}

failed=0
run() { # name, days
  take_newer "$1.json"
  echo "$(date -u +%FT%TZ) $1"
  # From the folder above the scripts: the fetch scripts' own default paths then still make sense.
  if ! (cd "$here/.." && DATA_DIR="$out" node "$here/fetch-$1.mjs" "$2"); then
    echo "$(date -u +%FT%TZ) $1 failed: file left as it was" >&2
    rm -f "$out/$1.json.tmp"
    failed=1
  fi
}

run gipfelbuch 30
if [ -n "${SKITOUR_API_KEY:-}" ]; then run skitour 14; else echo "no SKITOUR_API_KEY: Skitour.fr skipped"; fi
exit $failed
