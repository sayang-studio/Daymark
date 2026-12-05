#!/usr/bin/env bash
# Writes the -linux snapshots CI compares against, in the Playwright image of the pinned
# version, on a copy of the committed checkout (HEAD): commit the change to the deck's look first.
# Needs Docker. Usage: e2e/linux-snapshots.sh
set -euo pipefail

root=$(git rev-parse --show-toplevel)
version=$(node -p "require('$root/e2e/package.json').devDependencies['@playwright/test']")
node_version=$(cat "$root/.nvmrc" | tr -d 'v[:space:]')
case $(uname -m) in arm64 | aarch64) arch=arm64 ;; *) arch=x64 ;; esac
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

git -C "$root" archive HEAD | tar -x -C "$work"
# Native, not emulated: under emulation the browsers are too slow to trust.
docker run --rm --ipc=host -v "$work:/work" -w /work -e CI=1 -e SKIP_INSTALL_SIMPLE_GIT_HOOKS=1 \
  "mcr.microsoft.com/playwright:v$version-noble" bash -c "
    set -e
    curl -fsSL https://nodejs.org/dist/latest-v$node_version.x/ | grep -o 'node-v[0-9.]*-linux-$arch.tar.gz' | head -1 > /tmp/node
    curl -fsSL https://nodejs.org/dist/latest-v$node_version.x/\$(cat /tmp/node) | tar -xz -C /opt
    export PATH=\$(echo /opt/node-v*/bin):\$PATH
    corepack enable
    pnpm install --frozen-lockfile
    pnpm build
    pnpm --filter @daymark/e2e exec playwright test tests/visual.spec.ts --update-snapshots=all
  "
cp "$work"/e2e/tests/visual.spec.ts-snapshots/*-linux.png "$root/e2e/tests/visual.spec.ts-snapshots/"
echo "Updated the -linux snapshots in e2e/tests/visual.spec.ts-snapshots."
