import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const [path, stage, publisher] = process.argv.slice(2);
const repository = 'robert19001-cmyk/mcp-lint';
const packageName = 'mcp-lint';
const serverName = 'io.github.robert19001-cmyk/mcp-lint';
const npmUrl = 'https://registry.npmjs.org/mcp-lint';
const githubUrl = 'https://api.github.com/repos/' + repository;
const directory = resolve(path);
const g = process.env;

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

async function get(url, { allowMissing = false, headers } = {}) {
  const response = await fetch(url, {
    headers: { ...headers, 'Cache-Control': 'no-cache' },
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  });
  if (allowMissing && response.status === 404) return null;
  assert.ok(response.ok, new URL(url).hostname + ' GET HTTP ' + response.status);
  return response.json();
}

function getGit(route, allowMissing = false) {
  assert.ok(g.GH_TOKEN, 'GitHub token missing');
  return get(githubUrl + route, { allowMissing, headers: gitHeaders });
}

async function gitTagTarget() {
  const ref = await getGit('/git/ref/tags/' + tag, true);
  if (!ref) return null;
  const { object } = ref;
  if (object.type === 'commit') return object.sha;
  assert.equal(object.type, 'tag');
  const annotated = await getGit('/git/tags/' + object.sha);
  assert.equal(annotated.object.type, 'commit');
  return annotated.object.sha;
}

async function waitFor(check, description) {
  for (let attempt = 0; attempt < 24; attempt++) {
    const data = await check();
    if (data) return data;
    await delay(5_000);
  }
  throw new Error(description + ' does not resolve after propagation window');
}

function exec(command, args, cwd = directory) {
  execFileSync(command, args, { cwd, stdio: 'inherit' });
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

function getNpm() {
  return get(npmUrl + '/' + version, { allowMissing: true });
}

async function verifyRegistry() {
  const record = await get(registryUrl, { allowMissing: true });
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

const [head, latest, npm] = await Promise.all([
  getGit('/git/ref/heads/main'),
  get(npmUrl + '/latest'),
  getNpm(),
]);
assert.equal(head.object.sha, commit, 'Main advanced after candidate selection');
assert.match(latest.version, /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/);

if (mode === 'site-only') {
  assert.equal(stage, 'preflight');
  assert.equal(latest.version, version, 'Site must match npm latest');
  assert.ok(verifyNpm(npm), 'Matching package version is missing from npm');
  assert.ok(await verifyRegistry(), 'Matching Registry version is missing');
  report('Site candidate matches public npm and MCP Registry ' + version);
} else {
  const [existingTag, release, registry] = await Promise.all([
    gitTagTarget(),
    getGit('/releases/tags/' + tag, true),
    verifyRegistry(),
  ]);
  const existing = verifyNpm(npm);
  assert.ok(compareVersions(version, latest.version) >= 0, 'Candidate is older than npm latest');
  if (existingTag) assert.equal(existingTag, commit, 'Version tag already points to another commit');
  if (release) {
    assert.equal(release.tag_name, tag);
    assert.equal(release.draft, false);
    assert.ok(release.body?.includes(releaseLine), 'GitHub Release belongs to another candidate');
    assert.ok(existingTag && existing, 'GitHub Release exists without matching tag and npm artifact');
  }
  if (registry) assert.ok(existing, 'Registry entry exists without matching npm artifact');

  if (stage === 'preflight') {
    report('Verified release state for ' + version + ' at ' + commit);
  }

  if (stage === 'npm') {
    if (!existing) exec('npm', ['publish', join(directory, 'package.tgz'), '--access', 'public', '--ignore-scripts',
      '--provenance', '--registry', 'https://registry.npmjs.org/']);
    const available = await waitFor(async () => verifyNpm(await getNpm()), 'npm ' + version);
    assert.ok(available.dist.attestations?.url, 'npm provenance missing');
    report('npm ' + version + ' verified against the candidate SHA-512');
    const releaseNotes = join(directory, 'github-release-notes.md');
    if (!release) {
      writeFileSync(releaseNotes, read('release-notes.md').toString() + '\n\n' + releaseLine +
        '\n\nnpm: https://www.npmjs.com/package/mcp-lint/v/' + version + '\n');
      const tagArgs = existingTag ? ['--verify-tag'] : ['--target', commit];
      exec('gh', ['release', 'create', tag, '--repo', repository, '--title', tag, '--notes-file', releaseNotes, ...tagArgs]);
    }
    assert.equal(await gitTagTarget(), commit);
    const current = await getGit('/releases/tags/' + tag);
    assert.ok(current.body?.includes(releaseLine));
    const manifestAsset = current.assets.find((asset) => asset.name === 'manifest.json');
    if (!manifestAsset) {
      exec('gh', ['release', 'upload', tag, join(directory, 'manifest.json'), '--repo', repository]);
    }
    const verified = await getGit('/releases/tags/' + tag);
    assert.equal(verified.assets.find((asset) => asset.name === 'manifest.json')?.digest, 'sha256:' + g.MANIFEST_SHA);
    report('Git tag and GitHub Release ' + tag + ' verified');
  }

  if (stage === 'registry') {
    assert.ok(existing && existingTag && release, 'Publish and verify npm and GitHub first');
    if (!registry) {
      assert.ok(publisher, 'Verified MCP publisher is required');
      exec(publisher, ['login', 'github-oidc']);
      exec(publisher, ['publish']);
    }
    await waitFor(verifyRegistry, 'Registry ' + version);
    report('MCP Registry ' + version + ' verified');
  }
}
