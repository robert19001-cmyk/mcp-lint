import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  fetchReleaseJson, ReleaseReadExhausted, retryReleaseRead, TemporaryReleaseReadError,
} from './release-retry.mjs';

const [path, stage, publisher] = process.argv.slice(2);
const repository = 'robert19001-cmyk/mcp-lint';
const packageName = 'mcp-lint';
const serverName = 'io.github.robert19001-cmyk/mcp-lint';
const npmUrl = 'https://registry.npmjs.org/mcp-lint';
const githubUrl = 'https://api.github.com/repos/' + repository;
const directory = resolve(path);
const g = process.env;
const resumeOnly = g.RELEASE_RESUME_ONLY === 'true' || Number(g.GITHUB_RUN_ATTEMPT ?? '1') > 1;
const visibilityBudgetMs = 8 * 60_000;

assert.ok(['preflight', 'npm', 'registry'].includes(stage));
assert.equal(g.GITHUB_ACTIONS, 'true');
assert.equal(g.GITHUB_REPOSITORY, repository);
assert.equal(g.GITHUB_REF, 'refs/heads/main');
if (stage !== 'preflight') assert.equal(g.RELEASE_ENABLED, 'true', 'Publication switch is disabled');

function read(name) {
  return readFileSync(join(directory, name));
}

function digest(buffer, algorithm, encoding) {
  return createHash(algorithm).update(buffer).digest(encoding);
}

function report(message) {
  console.log(message);
  if (g.GITHUB_STEP_SUMMARY) appendFileSync(g.GITHUB_STEP_SUMMARY, '- ' + message + '\n');
}

assert.equal(digest(read('manifest.json'), 'sha256', 'hex'), g.MANIFEST_SHA, 'RC manifest changed');
const { commit, version, mode, integrity, hashes } = JSON.parse(read('manifest.json'));
assert.equal(commit, g.GITHUB_SHA);
assert.equal(mode, g.RELEASE_MODE);
assert.match(commit, /^[0-9a-f]{40}$/);
assert.match(version, /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/);
assert.ok(['package', 'site-only'].includes(mode));
for (const file of ['package.tgz', 'server.json', 'release-notes.md', 'product-release.json', 'site-dist.tgz']) {
  assert.equal(digest(read(file), 'sha256', 'hex'), hashes[file], file + ' changed');
}
assert.equal('sha512-' + digest(read('package.tgz'), 'sha512', 'base64'), integrity, 'RC tarball changed');
const server = JSON.parse(read('server.json'));
assert.equal(server.name, serverName);
assert.equal(server.version, version);
assert.ok(server.packages?.some((item) => item.registryType === 'npm' &&
  item.identifier === packageName && item.version === version));

const registryUrl = 'https://registry.modelcontextprotocol.io/v0.1/servers/' +
  encodeURIComponent(serverName) + '/versions/' + version;
const tag = 'v' + version;
const releaseLine = 'Candidate: ' + commit + ' (' + integrity + ')';
const gitHeaders = {
  Authorization: 'Bearer ' + g.GH_TOKEN,
  Accept: 'application/vnd.github+json',
};

function getGit(route, timeoutMs, allowMissing = false) {
  assert.ok(g.GH_TOKEN, 'GitHub token missing');
  return fetchReleaseJson(githubUrl + route, { allowMissing, headers: gitHeaders, timeoutMs });
}

async function gitTagTarget(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  const ref = await getGit('/git/ref/tags/' + tag, timeoutMs, true);
  if (!ref) return null;
  const { object } = ref;
  if (object.type === 'commit') return object.sha;
  assert.equal(object.type, 'tag');
  const remaining = deadline - Date.now();
  if (remaining < 1) throw new TemporaryReleaseReadError('GitHub tag read timed out');
  const annotated = await getGit('/git/tags/' + object.sha, remaining, true);
  if (!annotated) throw new TemporaryReleaseReadError('GitHub annotated tag is not visible yet');
  assert.equal(annotated.object.type, 'commit');
  return annotated.object.sha;
}

function waitFor(check, description) {
  return retryReleaseRead(check, description, {
    waitForVisibility: true,
    budgetMs: visibilityBudgetMs,
    onRetry: ({ wait, reason }) => console.log(description + ': ' + reason + '; read again in ' +
      Math.ceil(wait / 1_000) + 's'),
  });
}

async function verifyMain() {
  const head = await retryReleaseRead(
    timeoutMs => getGit('/git/ref/heads/main', timeoutMs), 'GitHub main');
  assert.equal(head.object.sha, commit, 'Main advanced after candidate selection');
}

function exec(command, args, cwd = directory) {
  execFileSync(command, args, { cwd, stdio: 'inherit', timeout: 120_000 });
}

function submit(label, command, args) {
  try {
    exec(command, args);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'EACCES') throw error;
    report(label + ' did not return success; checking the platform before continuing.');
    return false;
  }
}

function verifyNpm(record) {
  if (record) {
    assert.equal(record.name, packageName);
    assert.equal(record.version, version);
    if (mode === 'package') assert.equal(record.dist.integrity, integrity, 'Same npm version has different bytes');
  }
  return record;
}

function compareVersions(left, right) {
  const a = left.split('.').map(BigInt);
  const b = right.split('.').map(BigInt);
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  }
  return 0;
}

function getNpm(timeoutMs) {
  return fetchReleaseJson(npmUrl + '/' + version, { allowMissing: true, timeoutMs });
}

function getLatestNpm(timeoutMs) {
  return fetchReleaseJson(npmUrl + '/latest', { timeoutMs });
}

async function waitForNpm() {
  return waitFor(async timeoutMs => {
    const [record, latest] = await Promise.all([getNpm(timeoutMs), getLatestNpm(timeoutMs)]);
    assert.match(latest.version, /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/);
    assert.ok(compareVersions(version, latest.version) >= 0, 'Candidate is older than npm latest');
    const published = verifyNpm(record);
    const url = published?.dist.attestations?.url;
    if (url != null) assert.equal(new URL(url).origin, 'https://registry.npmjs.org', 'Unexpected npm provenance origin');
    return url != null && latest.version === version ? published : null;
  }, 'npm ' + version + ' metadata, latest and provenance');
}

async function verifyRegistry(timeoutMs) {
  const record = await fetchReleaseJson(registryUrl, { allowMissing: true, timeoutMs });
  if (!record) return null;
  for (const field of ['name', 'version', 'description', 'websiteUrl']) {
    assert.equal(record.server[field], server[field], 'Registry ' + field + ' mismatch');
  }
  assert.equal(record.server.repository?.url, server.repository?.url, 'Registry repository mismatch');
  assert.ok(record.server.packages?.some((item) => item.registryType === 'npm' &&
    item.identifier === packageName && item.version === version && item.transport?.type === 'stdio'),
  'Registry package differs');
  assert.equal(record._meta?.['io.modelcontextprotocol.registry/official']?.status, 'active');
  return record;
}

async function githubReleaseState(timeoutMs) {
  const [target, release] = await Promise.all([
    gitTagTarget(timeoutMs),
    getGit('/releases/tags/' + tag, timeoutMs, true),
  ]);
  if (target) assert.equal(target, commit, 'Version tag already points to another commit');
  if (release) {
    assert.equal(release.tag_name, tag);
    assert.equal(release.draft, false);
    assert.ok(release.body?.includes(releaseLine), 'GitHub Release belongs to another candidate');
    if (!target) throw new TemporaryReleaseReadError('GitHub Release tag is not visible yet');
  }
  return { target, release };
}

function verifyManifestAsset(release) {
  const asset = release?.assets.find(item => item.name === 'manifest.json');
  if (asset?.digest != null) assert.equal(asset.digest, 'sha256:' + g.MANIFEST_SHA,
    'GitHub Release manifest belongs to another candidate');
  return asset;
}

async function publishGitHub() {
  const state = await retryReleaseRead(githubReleaseState, 'GitHub tag and Release');
  verifyManifestAsset(state.release);
  if (!state.release) {
    const notes = join(directory, 'github-release-notes.md');
    writeFileSync(notes, read('release-notes.md').toString() + '\n\n' + releaseLine +
      '\n\nnpm: https://www.npmjs.com/package/mcp-lint/v/' + version + '\n');
    const tagArgs = state.target ? ['--verify-tag'] : ['--target', commit];
    await verifyMain();
    submit('GitHub Release creation', 'gh',
      ['release', 'create', tag, '--repo', repository, '--title', tag, '--notes-file', notes, ...tagArgs]);
  }
  const current = await waitFor(async timeoutMs => (await githubReleaseState(timeoutMs)).release,
    'GitHub Release tag and notes');
  const asset = verifyManifestAsset(current);
  if (!asset) {
    await verifyMain();
    submit('GitHub Release manifest upload', 'gh',
      ['release', 'upload', tag, join(directory, 'manifest.json'), '--repo', repository]);
  }
  await waitFor(async timeoutMs => {
    const { release } = await githubReleaseState(timeoutMs);
    const verifiedAsset = verifyManifestAsset(release);
    return verifiedAsset?.digest ? verifiedAsset : null;
  }, 'GitHub Release manifest digest');
  report('Git tag and GitHub Release ' + tag + ' verified');
}

async function main() {
  await verifyMain();
  const [latest, initialNpm, state, registry] = await Promise.all([
    retryReleaseRead(getLatestNpm, 'npm latest'),
    retryReleaseRead(getNpm, 'npm candidate version'),
    retryReleaseRead(githubReleaseState, 'GitHub tag and Release'),
    retryReleaseRead(verifyRegistry, 'MCP Registry candidate'),
  ]);
  assert.match(latest.version, /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/);
  const existing = verifyNpm(initialNpm);

  if (mode === 'site-only') {
    assert.equal(stage, 'preflight');
    assert.equal(latest.version, version, 'Site must match npm latest');
    assert.ok(existing, 'Matching package version is missing from npm');
    assert.ok(registry, 'Matching Registry version is missing');
    report('Site candidate matches public npm and MCP Registry ' + version);
    return;
  }

  assert.ok(compareVersions(version, latest.version) >= 0, 'Candidate is older than npm latest');
  verifyManifestAsset(state.release);
  const subsequentState = Boolean(existing || state.target || state.release || registry || latest.version === version);
  if (stage === 'preflight') {
    report('Verified release state for ' + version + ' at ' + commit);
  }

  if (stage === 'npm') {
    if (!resumeOnly && !subsequentState) {
      await verifyMain();
      if (submit('npm publication', 'npm', ['publish', join(directory, 'package.tgz'), '--access', 'public',
        '--ignore-scripts', '--provenance', '--registry', 'https://registry.npmjs.org/'])) {
        report('npm accepted ' + version + '; waiting for registry visibility');
      }
    } else {
      report('Resuming ' + version + ' with npm writes disabled for this run');
    }
    await waitForNpm();
    report('npm ' + version + ' verified against the candidate SHA-512');
    await publishGitHub();
  }

  if (stage === 'registry') {
    await waitForNpm();
    assert.ok(state.target && state.release && verifyManifestAsset(state.release)?.digest,
      'Publish and verify npm and the GitHub Release artifact first');
    const currentRegistry = registry ?? await retryReleaseRead(verifyRegistry, 'MCP Registry candidate');
    if (!currentRegistry && g.RELEASE_RESUME_ONLY !== 'true') {
      assert.ok(publisher, 'Verified MCP publisher is required');
      await verifyMain();
      exec(publisher, ['login', 'github-oidc']);
      submit('MCP Registry publication', publisher, ['publish']);
    } else if (!currentRegistry) {
      report('Resuming ' + version + ' with MCP Registry writes disabled for this run');
    }
    await waitFor(verifyRegistry, 'Registry ' + version);
    report('MCP Registry ' + version + ' verified');
  }
}

try {
  await main();
} catch (error) {
  if (!(error instanceof ReleaseReadExhausted)) throw error;
  console.error(error.message);
  process.exitCode = 75;
}
