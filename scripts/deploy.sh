#!/usr/bin/env sh
# Builds the app (one page plus its data files) and publishes it to the gh-pages branch (GitHub Pages).
# Usage: npm run deploy
set -eu
cd "$(dirname "$0")/.."
remote=$(git remote get-url origin)
revision=$(git rev-parse --short HEAD)
npm test
npm run build
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cp -R dist/. "$tmp/" # the page and the data files stored next to it
# Keep the scheduled workflows' refreshed condition reports if gh-pages has a newer copy.
if git fetch -q origin gh-pages 2>/dev/null; then
  for f in data/gipfelbuch.json data/skitour.json; do
    if git cat-file -e "origin/gh-pages:$f" 2>/dev/null; then
      node -e '
        const { execFileSync } = require("node:child_process");
        const { existsSync, mkdirSync, readFileSync, writeFileSync } = require("node:fs");
        const { dirname } = require("node:path");
        const [dest, ref] = process.argv.slice(1);
        const remote = execFileSync("git", ["show", ref], { encoding: "utf8" });
        const local = existsSync(dest) ? readFileSync(dest, "utf8") : "{}";
        if ((JSON.parse(remote).updated ?? "") >= (JSON.parse(local).updated ?? "")) {
          mkdirSync(dirname(dest), { recursive: true });
          writeFileSync(dest, remote);
        }
      ' "$tmp/$f" "origin/gh-pages:$f" 2>/dev/null || true
    fi
  done
fi
touch "$tmp/.nojekyll"
cd "$tmp"
git init -q -b gh-pages
git add -A
git -c user.name="$(git -C "$OLDPWD" config user.name)" -c user.email="$(git -C "$OLDPWD" config user.email)" \
  commit -q -m "Deploy $revision"
git push -q --force "$remote" gh-pages
echo "Published $revision to gh-pages"
