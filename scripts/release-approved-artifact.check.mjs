import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import test from 'node:test';
import { compareReleaseVersions, verifyArtifactFiles, verifyOperationsDiff, verifyRun } from './release-approved-artifact.mjs';

const repository = 'robert19001-cmyk/mcp-lint';
const head = 'a'.repeat(40);
const run = {
  id: 42, path: '.github/workflows/release.yml', event: 'workflow_dispatch',
  head_branch: 'main', head_sha: head, repository: { full_name: repository },
  head_repository: { full_name: repository }, status: 'completed',
};
const jobs = { total_count: 1, jobs: [{ name: 'candidate', conclusion: 'success' }] };

test('compares versions numerically and rejects unsynchronized version shapes', () => {
  assert.equal(compareReleaseVersions('1.9.0', '1.10.0'), -1);
  assert.equal(compareReleaseVersions('1.1.0', '1.1.0'), 0);
  assert.equal(compareReleaseVersions('2.0.0', '1.1.0'), 1);
  assert.throws(() => compareReleaseVersions('1.1.0-alpha.1', '1.1.0'));
});

test('approved origin must match the exact main run and a successful candidate job', () => {
  verifyRun(run, jobs, '42', head);
  assert.throws(() => verifyRun({ ...run, event: 'pull_request' }, jobs, '42', head));
  assert.throws(() => verifyRun({ ...run, head_repository: { full_name: 'another/mcp-lint' } }, jobs, '42', head));
  assert.throws(() => verifyRun({ ...run, status: 'in_progress' }, jobs, '42', head));
  assert.throws(() => verifyRun(run, { ...jobs, total_count: 2 }, '42', head));
  assert.throws(() => verifyRun(run, { ...jobs, jobs: [{ name: 'candidate', conclusion: 'failure' }] }, '42', head));
  assert.throws(() => verifyRun(run, jobs, '42', 'b'.repeat(40)));
});

test('an operational descendant cannot recover artifacts over a product change', () => {
  verifyOperationsDiff([]);
  verifyOperationsDiff([
    '.github/workflows/release-resume.yml', 'scripts/release-vercel.mjs',
    'scripts/release-retry.test.mjs', 'RELEASE.md',
  ]);
  for (const path of ['src/recover/score.ts', 'site/index.html', 'release-facts.json', 'package.json',
    '.github/workflows/ci.yml', 'scripts/sync-version.mjs']) {
    assert.throws(() => verifyOperationsDiff([path]));
  }
});

test('rejects changed artifacts and conflicting release metadata before contacting the platforms', () => {
  const directory = mkdtempSync(join(tmpdir(), 'mcp-lint-artifact-integrity-'));
  try {
    const path = name => join(directory, name);
    const hash = data => createHash('sha256').update(data).digest('hex');
    writeFileSync(path('README.md'), 'Local release verification fixture.\n');
    const tar = execFileSync('tar', ['-cf', '-', '-C', directory, 'README.md']);
    const original = gzipSync(tar, { level: 1 });
    const recompressed = gzipSync(tar, { level: 9 });
    assert.notDeepEqual(original, recompressed);
    assert.deepEqual(gunzipSync(original), gunzipSync(recompressed));
    const version = '1.2.3', registryName = 'io.github.robert19001-cmyk/mcp-lint';
    const product = { commit: head, version, name: 'mcp-lint', registryName };
    const server = { name: registryName, version, packages: [{ registryType: 'npm', identifier: 'mcp-lint', version }] };
    const files = { 'package.tgz': original, 'release-notes.md': 'fixture', 'site-dist.tgz': original,
      'product-release.json': JSON.stringify(product), 'server.json': JSON.stringify(server) };
    for (const [file, bytes] of Object.entries(files)) writeFileSync(path(file), bytes);
    const manifest = { commit: head, version, mode: 'package',
      integrity: 'sha512-' + createHash('sha512').update(original).digest('base64'),
      hashes: Object.fromEntries(Object.entries(files).map(([file, bytes]) => [file, hash(bytes)])) };
    const serialized = JSON.stringify(manifest);
    writeFileSync(path('manifest.json'), serialized);
    writeFileSync(path('no-fetch.mjs'), 'globalThis.fetch = () => { throw Error("unexpected network"); };\n');
    const env = {
      GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: repository, GITHUB_REF: 'refs/heads/main',
      GITHUB_WORKFLOW_REF: repository + '/.github/workflows/release-resume.yml@refs/heads/main',
      GITHUB_SHA: head, ORIGINAL_SHA: head, ORIGINAL_RUN_ID: '42', GH_TOKEN: 'test-token',
      RELEASE_ENABLED: 'true', RELEASE_MODE: 'package', MANIFEST_SHA: hash(serialized),
      GITHUB_RUN_ID: '42', GITHUB_RUN_ATTEMPT: '1',
    };
    assert.deepEqual(verifyArtifactFiles(file => readFileSync(path(file)), manifest), server);
    function rejects(message, manifestBytes = serialized) {
      writeFileSync(path('manifest.json'), manifestBytes);
      for (const [script, input] of [['release-approved-artifact.mjs', path('proof.json')],
        ['release-journal.mjs', 'npm'], ['release-publish.mjs', 'preflight']]) {
        const command = fileURLToPath(new URL(script, import.meta.url));
        const run = spawnSync(process.execPath, ['--import', path('no-fetch.mjs'), command, directory, input],
          { env: { ...env, MANIFEST_SHA: hash(manifestBytes) }, encoding: 'utf8', timeout: 5000 });
        assert.ifError(run.error);
        assert.equal(run.status, 1, run.stderr);
        assert.ok(run.stderr.includes(message), run.stderr);
        assert.ok(!run.stderr.includes('unexpected network'));
      }
    }
    for (const [file, unapproved] of [['package.tgz', recompressed], ['site-dist.tgz', Buffer.from('incomplete')]]) {
      writeFileSync(path(file), unapproved);
      rejects(file + ' changed');
      writeFileSync(path(file), files[file]);
    }
    for (const [file, metadata, message] of [
      ['product-release.json', { ...product, commit: 'b'.repeat(40) }, 'Product manifest commit differs'],
      ['product-release.json', { ...product, version: '1.2.4' }, 'Product manifest version differs'],
      ['server.json', { ...server, version: '1.2.4' }, 'Registry manifest version differs'],
      ['server.json', { ...server, packages: [{ ...server.packages[0], version: '1.2.4' }] }, 'Registry manifest lacks'],
    ]) {
      const bytes = JSON.stringify(metadata);
      writeFileSync(path(file), bytes);
      rejects(message, JSON.stringify({ ...manifest, hashes: { ...manifest.hashes, [file]: hash(bytes) } }));
      writeFileSync(path(file), files[file]);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
