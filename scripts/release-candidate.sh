#!/usr/bin/env bash
set -euo pipefail

output="${1:?candidate output directory required}"
commit="${2:?full commit SHA required}"
mode="${3:-package}"
[[ "$commit" =~ ^[0-9a-f]{40}$ ]]
test "$(git rev-parse HEAD)" = "$commit"
case "$mode" in
  baseline|package|site-only) ;;
  *) printf '%s\n' 'Unknown candidate mode.' >&2; exit 1 ;;
esac
if [[ "$mode" != "baseline" ]]; then
  if ! git cat-file -e "$commit:release-facts.json" 2>/dev/null; then
    printf '%s\n' 'Release candidate requires committed release-facts.json from the audit.' >&2
    exit 1
  fi
  git diff --quiet HEAD --
  private_inputs="$(git ls-tree -r --name-only "$commit" -- 'tests/fixtures/recovery-calibration' |
    awk -F/ 'tolower($4) ~ /^holdout/')"
  if [[ -n "$private_inputs" ]]; then
    printf '%s\n' 'Release commit contains tracked recovery holdout inputs.' >&2
    exit 1
  fi
fi
mkdir -p "$output"
output="$(cd "$output" && pwd)"
version="$(node -p "require('./package.json').version")"
[[ "$version" =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]]

npm ci --ignore-scripts --no-audit --no-fund
npm run version:check
npx --no-install tsc --noEmit
npm run build
npm test
scratch="$(mktemp -d)"
trap 'rm -rf "$scratch"' EXIT
node dist/index.js check tests/fixtures/valid/minimal-tool.json --format terminal
node dist/index.js report tests/fixtures/valid/minimal-tool.json --baseline tests/fixtures/audit/minimal-tool.baseline.json
if [[ "$mode" != "baseline" ]]; then
  # Publication facts are generated from the approved private integration before
  # the one clean commit. The writer emits only positive, distributable evidence.
  node --input-type=module - "$commit" "$output" <<'JS'
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const [commit, output] = process.argv.slice(2);
const evidence = JSON.parse(readFileSync('release-facts.json', 'utf8'));
assert.equal(evidence.mode, 'candidate');
writeFileSync(join(output, 'product-evidence.json'), JSON.stringify({...evidence, commit}) + '\n');
JS
  node scripts/product-sync.mjs stage "$output" "$output/product-evidence.json"
  git diff --exit-code -- README.md
fi
SITE_PUBLISHED_VERSION="$version" npm run site:build
rm -f "$output/product-evidence.json"

if [[ "$mode" != "baseline" ]]; then
  node scripts/product-sync.mjs verify-build "$output/product-release.json"
  node --input-type=module - "$commit" "$version" <<'JS'
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const [commit, version] = process.argv.slice(2);
const manifest = JSON.parse(readFileSync('site/dist/release.json', 'utf8'));
assert.equal(manifest.version, version);
assert.equal(manifest.commit, commit);
JS
  node scripts/check-release-site.mjs "$scratch/site-qa"
  if [[ "$mode" == "site-only" ]]; then
    published_commit="$(git rev-parse "refs/tags/v$version^{commit}")"
    git merge-base --is-ancestor "$published_commit" "$commit"
    git diff --exit-code "$published_commit" "$commit" -- src server.json tsconfig.json
    node --input-type=module - "$published_commit" <<'JS'
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
const [commit] = process.argv.slice(2);
const parse = (path, old) => JSON.parse(old ? execFileSync('git', ['show', commit + ':' + path]) : readFileSync(path));
const before = parse('package.json', true);
const after = parse('package.json', false);
for (const key of ['name', 'version', 'mcpName', 'type', 'main', 'types', 'bin', 'files', 'exports', 'engines',
  'dependencies', 'peerDependencies', 'optionalDependencies']) {
  assert.deepEqual(after[key], before[key], 'site-only changed package field ' + key);
}
assert.equal(after.scripts.build, before.scripts.build, 'site-only changed engine build');
const runtime = (lock) => Object.fromEntries(Object.entries(lock.packages).filter(([name, item]) => name && !item.dev));
assert.deepEqual(runtime(parse('package-lock.json', false)), runtime(parse('package-lock.json', true)),
  'site-only changed the npm runtime dependency graph');
JS
  fi
fi

if [[ "$mode" != "baseline" ]]; then
  # Drop generated maps from the isolated output only.
  node scripts/product-sync.mjs strip-maps
  test -z "$(find site/dist dist -type l -print -quit)"
fi

npm pack --dry-run --ignore-scripts
npm pack --ignore-scripts --pack-destination "$output"
mv "$output/mcp-lint-$version.tgz" "$output/package.tgz"
cp server.json "$output/server.json"

smoke_dir="$scratch/package-smoke"
mkdir "$smoke_dir"
(
  cd "$smoke_dir"
  printf '%s\n' '{"private":true}' > package.json
  npm install --no-audit --no-fund --ignore-scripts --package-lock=false "$output/package.tgz"
  test "$(node_modules/.bin/mcp-lint --version)" = "$version"
  node --input-type=module -e '
    import assert from "node:assert/strict";
    for (const entry of ["mcp-lint", "mcp-lint/preflight", "mcp-lint/recover", "mcp-lint/rules", "mcp-lint/loaders", "mcp-lint/fixer", "mcp-lint/mcp-server", "mcp-lint/audit"]) {
      assert.ok(Object.keys(await import(entry)).length, entry);
    }
  '
)

if [[ "$mode" == "baseline" ]]; then
  printf '%s\n' "Baseline checks passed for $version at $commit"
  exit
fi

npm audit --audit-level=high

# Scan only tracked source and then the final package bytes after extraction.
mkdir "$smoke_dir/source" "$smoke_dir/packed"
git archive "$commit" | tar -x -C "$smoke_dir/source"
gitleaks dir --redact --no-banner "$smoke_dir/source"
tar -xzf "$output/package.tgz" -C "$smoke_dir/packed"
gitleaks dir --redact --no-banner "$smoke_dir/packed"
gitleaks dir --redact --no-banner site/dist
tar -czf "$output/site-dist.tgz" -C site/dist .

if [[ "$mode" == "package" ]]; then
  grep -Fq "## [$version] " CHANGELOG.md
  node scripts/release-notes.mjs "$version" "$output/product-release.json" > "$output/release-notes.md"
  test -s "$output/release-notes.md"
else
  printf '%s\n' "Site update at $commit" > "$output/release-notes.md"
fi

node --input-type=module - "$output" "$commit" "$version" "$mode" <<'JS'
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const [directory, commit, version, mode] = process.argv.slice(2);
const hashes = {};
for (const name of ['package.tgz', 'server.json', 'release-notes.md', 'product-release.json', 'site-dist.tgz']) {
  const file = readFileSync(join(directory, name));
  hashes[name] = createHash('sha256').update(file).digest('hex');
}
const integrity = 'sha512-' + createHash('sha512').update(readFileSync(join(directory, 'package.tgz'))).digest('base64');
writeFileSync(join(directory, 'manifest.json'), JSON.stringify({ commit, version, mode, integrity, hashes }, null, 2) + '\n');
JS
