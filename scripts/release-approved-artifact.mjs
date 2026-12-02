import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { fetchReleaseJson, retryReleaseRead } from './release-retry.mjs';
import { verifyPublishedMetadata, verifyPublishedReleaseNotes } from './product-sync.mjs';

const repository = 'robert19001-cmyk/mcp-lint';
const serverName = 'io.github.robert19001-cmyk/mcp-lint';
const shaPattern = /^[a-f0-9]{40}$/;
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const sha256 = data => createHash('sha256').update(data).digest('hex');
const approvedFiles = ['package.tgz', 'server.json', 'release-notes.md', 'product-release.json', 'site-dist.tgz'];
const operationsPaths = /^(?:\.github\/workflows\/release(?:-resume)?\.yml|RELEASE\.md|scripts\/release-(?:approved-artifact|journal|publish|retry|vercel)\.mjs|(?:tests\/|scripts\/)release-(?:approved-artifact|journal|publish(?:-resume)?|retry|vercel)\.(?:test|check)\.mjs)$/;

export function verifyArtifactFiles(read, { hashes, integrity, commit, version }) {
  const metadata = {};
  for (const file of approvedFiles) {
    const bytes = read(file);
    assert.equal(sha256(bytes), hashes[file], file + ' changed');
    if (file === 'package.tgz') {
      assert.equal('sha512-' + createHash('sha512').update(bytes).digest('base64'), integrity, 'RC tarball changed');
    }
    if (file === 'product-release.json' || file === 'server.json') {
      metadata[file] = JSON.parse(bytes);
    }
  }
  const product = metadata['product-release.json'];
  assert.equal(product.commit, commit, 'Product manifest commit differs from approved candidate');
  assert.equal(product.version, version, 'Product manifest version differs from approved candidate');
  assert.equal(product.name, 'mcp-lint', 'Product manifest names a different package');
  assert.equal(product.registryName, serverName, 'Product manifest names a different Registry entry');
  const server = metadata['server.json'];
  assert.equal(server.name, serverName, 'Registry manifest names a different server');
  assert.equal(server.version, version, 'Registry manifest version differs from approved candidate');
  assert.ok(Array.isArray(server.packages) && server.packages.some(item => item.registryType === 'npm' &&
    item.identifier === product.name && item.version === version), 'Registry manifest lacks the approved npm package');
  return server;
}

export function verifyOperationsDiff(paths) {
  assert.ok(paths.every(path => operationsPaths.test(path)), 'Main contains product changes after the release commit.');
}

export function verifyGitHubRelease(release, { version, commit, integrity }, manifestSha, product) {
  assert.equal(release.tag_name, 'v' + version, 'GitHub Release tag differs from approved release');
  assert.equal(release.draft, false, 'GitHub Release is a draft');
  assert.equal(release.prerelease, false, 'GitHub Release is a prerelease');
  assert.ok(release.body?.includes('Candidate: ' + commit + ' (' + integrity + ')'),
    'GitHub Release belongs to another candidate');
  assert.equal(release.assets?.find(asset => asset.name === 'manifest.json')?.digest, 'sha256:' + manifestSha,
    'GitHub Release manifest digest differs from approved release');
  verifyPublishedReleaseNotes(product, release.body);
}

export function verifyRun(run, jobsPage, id, expectedSha) {
  assert.equal(String(run.id), id);
  assert.equal(run.path, '.github/workflows/release.yml');
  assert.ok(['push', 'workflow_dispatch'].includes(run.event));
  assert.equal(run.head_branch, 'main');
  assert.equal(run.head_sha, expectedSha);
  assert.equal(run.repository?.full_name, repository);
  assert.equal(run.head_repository?.full_name, repository);
  assert.equal(run.status, 'completed');
  assert.ok(jobsPage.total_count <= jobsPage.jobs.length, 'Original jobs could not be fully verified.');
  assert.ok(jobsPage.jobs.some(job => job.name === 'candidate' && job.conclusion === 'success'),
    'Original candidate job did not pass.');
}

async function readJson(url, headers) {
  return retryReleaseRead(
    timeoutMs => fetchReleaseJson(url, { headers, timeoutMs }),
    'Approval metadata from ' + new URL(url).hostname,
    { budgetMs: 90_000, maxAttempts: 8 },
  );
}

export function compareReleaseVersions(left, right) {
  assert.match(left, versionPattern);
  assert.match(right, versionPattern);
  const a = left.split('.').map(BigInt);
  const b = right.split('.').map(BigInt);
  for (let index = 0; index < a.length; index++) {
    if (a[index] !== b[index]) return a[index] < b[index] ? -1 : 1;
  }
  return 0;
}

function awaitLatest(url, version, extractVersion) {
  return retryReleaseRead(async timeoutMs => {
    const value = await fetchReleaseJson(url, { allowMissing: true, timeoutMs });
    if (!value) return null;
    const order = compareReleaseVersions(extractVersion(value), version);
    assert.ok(order <= 0, 'A newer release is already public; refusing older website recovery.');
    return order === 0 ? value : null;
  }, 'Published version from ' + new URL(url).hostname,
  { waitForVisibility: true, budgetMs: 120_000, maxAttempts: 10 });
}

async function main(g) {
  const [, , directory, proofPath] = process.argv;
  assert.ok(directory && proofPath);
  assert.equal(g.GITHUB_ACTIONS, 'true');
  assert.equal(g.GITHUB_REPOSITORY, repository);
  assert.equal(g.GITHUB_REF, 'refs/heads/main');
  assert.equal(g.GITHUB_WORKFLOW_REF, repository + '/.github/workflows/release-resume.yml@refs/heads/main');
  assert.equal(g.RELEASE_ENABLED, 'true');
  assert.ok(g.GH_TOKEN);
  assert.match(g.GITHUB_SHA, shaPattern);
  assert.match(g.ORIGINAL_SHA, shaPattern);
  assert.match(g.ORIGINAL_RUN_ID, /^\d+$/);
  const artifact = resolve(directory);
  const read = name => readFileSync(join(artifact, name));
  const rawManifest = read('manifest.json');
  const manifestSha = sha256(rawManifest);
  const parsed = JSON.parse(rawManifest);
  const { commit, version, mode, integrity } = parsed;
  assert.equal(commit, g.ORIGINAL_SHA);
  assert.equal(mode, 'package');
  assert.match(version, versionPattern);
  const approvedServer = verifyArtifactFiles(read, parsed);
  const product = JSON.parse(read('product-release.json'));

  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
  assert.equal(git('rev-parse', 'HEAD').trim(), g.GITHUB_SHA);
  git('merge-base', '--is-ancestor', commit, g.GITHUB_SHA);
  verifyOperationsDiff(git('diff', '--name-only', '--no-renames', '-z', commit, g.GITHUB_SHA).split('\0').filter(Boolean));

  const api = 'https://api.github.com/repos/' + repository;
  const ghHeaders = { Authorization: 'Bearer ' + g.GH_TOKEN, Accept: 'application/vnd.github+json' };
  const gh = route => readJson(api + route, ghHeaders);
  const tag = 'v' + version;
  const [head, run, jobs, ref, release, npm, registry] = await Promise.all([
    gh('/git/ref/heads/main'), gh('/actions/runs/' + g.ORIGINAL_RUN_ID),
    gh('/actions/runs/' + g.ORIGINAL_RUN_ID + '/jobs?filter=all&per_page=100'),
    gh('/git/ref/tags/' + tag), gh('/releases/tags/' + tag),
    awaitLatest('https://registry.npmjs.org/mcp-lint/latest', version, data => data.version),
    awaitLatest('https://registry.modelcontextprotocol.io/v0.1/servers/' + encodeURIComponent(serverName) + '/versions/latest',
      version, data => data.server?.version),
  ]);
  assert.equal(head.object.sha, g.GITHUB_SHA);
  verifyRun(run, jobs, g.ORIGINAL_RUN_ID, commit);
  const tagged = ref.object.type === 'tag' ? (await gh('/git/tags/' + ref.object.sha)).object : ref.object;
  assert.equal(tagged.type, 'commit');
  assert.equal(tagged.sha, commit);
  verifyGitHubRelease(release, parsed, manifestSha, product);
  assert.equal(npm.name, 'mcp-lint');
  assert.equal(npm.version, version);
  assert.equal(npm.dist.integrity, integrity);
  assert.ok(npm.dist.attestations?.url, 'Missing npm provenance.');
  assert.equal(registry.server.name, serverName);
  assert.equal(registry.server.version, version);
  assert.ok(registry.server.packages?.some(pkg => pkg.registryType === 'npm' &&
    pkg.identifier === 'mcp-lint' && pkg.version === version));
  assert.equal(registry._meta?.['io.modelcontextprotocol.registry/official']?.status, 'active');
  verifyPublishedMetadata(product, npm, registry, approvedServer);
  writeFileSync(proofPath, JSON.stringify({
    commit, workflowSha: g.GITHUB_SHA, manifestSha, version, runId: g.ORIGINAL_RUN_ID,
  }) + '\n', { flag: 'wx', mode: 0o600 });
  console.log('Verified exact published release and original artifact for ' + tag + '.');
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main(process.env).catch(error => { console.error(error.message); process.exitCode = 1; });
}
