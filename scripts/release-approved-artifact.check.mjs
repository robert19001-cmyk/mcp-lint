import assert from 'node:assert/strict';
import test from 'node:test';
import { compareReleaseVersions, verifyOperationsDiff, verifyRun } from './release-approved-artifact.mjs';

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
