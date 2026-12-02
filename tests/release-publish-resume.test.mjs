import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const command = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ execFileSync: command }));
vi.mock('node:timers/promises', () => ({ setTimeout: async () => undefined }));

const version = '1.1.0';
const commit = 'a'.repeat(40);
const repository = 'robert19001-cmyk/mcp-lint';
const limitation = 'The fixture measures conformance only.';
const releaseNotes = 'Notes\n\n## Limitations\n\n- ' + limitation + '\n';
const server = {
  name: 'io.github.robert19001-cmyk/mcp-lint', version, description: 'Fixture',
  websiteUrl: 'https://fixture.invalid/', repository: { url: 'https://fixture.invalid/source' },
  packages: [{ registryType: 'npm', identifier: 'mcp-lint', version, transport: { type: 'stdio' } }],
};
const hash = (bytes, algorithm = 'sha256', encoding = 'hex') =>
  createHash(algorithm).update(bytes).digest(encoding);
const missing = () => new Response('', { status: 404 });

let round;
let argv;
let exitCode;

// Isolation: each case's dynamic import is tracked and drained BEFORE teardown, so a
// timed-out evaluation cannot keep running and hit the next case's shared `command`/fetch.
// The drain bound stays below Vitest's default 10s hook timeout; test timeouts are unchanged.
const DRAIN_MS = 8_000;
let outstanding;
let poisoned;

function load() {
  const evaluation = import('../scripts/release-publish.mjs');
  outstanding = evaluation.then(() => undefined, () => undefined);
  return evaluation;
}

async function drain() {
  const pending = outstanding;
  outstanding = undefined;
  if (!pending) return true;
  let timer;
  const settled = await Promise.race([
    pending.then(() => true),
    new Promise(resolve => { timer = globalThis.setTimeout(() => resolve(false), DRAIN_MS); }),
  ]);
  globalThis.clearTimeout(timer);
  return settled;
}

afterEach(async () => {
  const drained = await drain();
  if (round) rmSync(round, { recursive: true, force: true });
  if (argv) process.argv = argv;
  process.exitCode = exitCode;
  vi.resetModules();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  command.mockReset();
  if (!drained) {
    poisoned = 'A previous case left release-publish.mjs evaluating after teardown; later results would be cross-contaminated';
  }
  if (poisoned) {
    // Fail closed (re-applied after every later teardown): a still-running import must never
    // reach real fetch or real writes.
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('Leaked release-publish import after teardown'); }));
    command.mockImplementation(() => { throw new Error('Leaked release-publish import after teardown'); });
  }
  if (!drained) throw new Error(poisoned);
});

function fixture(stage, resume, attempt = '1') {
  if (poisoned) throw new Error(poisoned);
  round = mkdtempSync(join(tmpdir(), 'release-publish-'));
  argv = process.argv;
  exitCode = process.exitCode;
  process.argv = ['node', 'release-publish.mjs', round, stage, '/fixture/mcp-publisher'];
  const files = {
    'package.tgz': 'test tarball',
    'server.json': JSON.stringify(server),
    'release-notes.md': releaseNotes,
    'product-release.json': JSON.stringify({ commit, version, name: server.packages[0].identifier, registryName: server.name,
      limitations: [limitation] }),
    'site-dist.tgz': 'test site archive',
  };
  const integrity = 'sha512-' + hash(files['package.tgz'], 'sha512', 'base64');
  const manifest = JSON.stringify({
    commit, version, integrity, mode: 'package',
    hashes: Object.fromEntries(Object.entries(files).map(([name, bytes]) => [name, hash(bytes)])),
  });
  for (const [name, bytes] of Object.entries({ ...files, 'manifest.json': manifest })) {
    writeFileSync(join(round, name), bytes);
  }
  for (const [key, value] of Object.entries({
    GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: repository, GITHUB_REF: 'refs/heads/main',
    GITHUB_SHA: commit, GITHUB_RUN_ATTEMPT: attempt, RELEASE_ENABLED: 'true',
    RELEASE_MODE: 'package', RELEASE_RESUME_ONLY: resume, GITHUB_STEP_SUMMARY: '',
    MANIFEST_SHA: hash(manifest), GH_TOKEN: 'test fixture',
  })) vi.stubEnv(key, value);
  return { integrity, manifestDigest: 'sha256:' + hash(manifest) };
}

function mockPlatforms({ integrity, manifestDigest }, {
  npmVisibleOn = 3, initialGitHub = false, registryVisibleOn = Infinity, latestVersion = version,
  ambiguousNpm = false, missingLimitations = false,
} = {}) {
  let npmReads = 0;
  let registryReads = 0;
  let githubCreated = initialGitHub;
  let manifestUploaded = initialGitHub;
  let body = (missingLimitations ? '' : releaseNotes + '\n') + 'Candidate: ' + commit + ' (' + integrity + ')';
  const release = () => ({
    tag_name: 'v' + version, draft: false,
    body,
    assets: manifestUploaded ? [{ name: 'manifest.json', digest: manifestDigest }] : [],
  });
  vi.stubGlobal('fetch', vi.fn(async url => {
    const { hostname, pathname } = url;
    if (hostname === 'registry.npmjs.org') {
      if (pathname.endsWith('/latest')) return Response.json({
        version: npmReads >= npmVisibleOn ? latestVersion : '1.0.4',
      });
      npmReads += 1;
      if (npmReads < npmVisibleOn) return missing();
      const dist = { integrity };
      if (npmReads > npmVisibleOn) dist.attestations = { url: 'https://registry.npmjs.org/attestations' };
      return Response.json({ name: 'mcp-lint', version, dist });
    }
    if (hostname === 'registry.modelcontextprotocol.io') {
      registryReads += 1;
      return registryReads >= registryVisibleOn
        ? Response.json({ server, _meta: { 'io.modelcontextprotocol.registry/official': { status: 'active' } } })
        : missing();
    }
    if (pathname.endsWith('/git/ref/heads/main')) return Response.json({ object: { sha: commit } });
    if (pathname.endsWith('/git/ref/tags/v1.1.0')) {
      return githubCreated ? Response.json({ object: { sha: commit, type: 'commit' } }) : missing();
    }
    if (pathname.endsWith('/releases/tags/v1.1.0')) return githubCreated ? Response.json(release()) : missing();
    throw new Error('Unexpected test request');
  }));
  command.mockImplementation((executable, args) => {
    if (executable === 'npm' && args[0] === 'publish' && ambiguousNpm) {
      throw Object.assign(new Error('Response lost after submission'), { code: 'ETIMEDOUT' });
    }
    if (basename(executable) !== 'gh') throw new Error('Unexpected write: ' + executable);
    if (args[1] === 'create') {
      body = readFileSync(args[args.indexOf('--notes-file') + 1], 'utf8');
      githubCreated = true;
    }
    else if (args[1] === 'upload') manifestUploaded = true;
    else throw new Error('Unexpected GitHub write');
  });
}

describe('resume-only release publication', () => {
  it('reconciles a timed-out npm publish and submits it only once', async () => {
    mockPlatforms(fixture('npm', 'false'), { ambiguousNpm: true });
    await load();
    expect(command.mock.calls.map(([exe, args]) => [exe, args[0]])).toEqual([
      ['npm', 'publish'], ['gh', 'release'], ['gh', 'release'],
    ]);
  });

  it.each([['true', '1'], ['false', '2']])('waits for npm and never publishes on resume=%s/attempt=%s', async (resume, attempt) => {
    mockPlatforms(fixture('npm', resume, attempt));
    await load();
    expect(command.mock.calls.map(([exe, args]) => [exe, args[1]])).toEqual([
      ['gh', 'create'], ['gh', 'upload'],
    ]);
  });

  it('never publishes a missing npm package when the read window is exhausted', async () => {
    mockPlatforms(fixture('npm', 'true'), { npmVisibleOn: Infinity });
    const quiet = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await load();
      expect(process.exitCode).toBe(75);
      expect(command).not.toHaveBeenCalled();
    } finally {
      quiet.mockRestore();
    }
  });

  it('never submits Registry again on explicit resume even before its entry appears', async () => {
    mockPlatforms(fixture('registry', 'true'), { npmVisibleOn: 0, initialGitHub: true, registryVisibleOn: 3 });
    await load();
    expect(command).not.toHaveBeenCalled();
  });

  it('stops immediately on observed npm with different bytes', async () => {
    mockPlatforms({ ...fixture('npm', 'true'), integrity: 'sha512-wrong' }, { npmVisibleOn: 0 });
    await expect(load()).rejects.toThrow('Same npm version has different bytes');
    expect(command).not.toHaveBeenCalled();
  });

  it('halts a resumed release when GitHub is missing the approved limitation block', async () => {
    mockPlatforms(fixture('registry', 'true'), { npmVisibleOn: 0, initialGitHub: true, missingLimitations: true });
    await expect(load()).rejects.toThrow('GitHub Release limitations');
    expect(command).not.toHaveBeenCalled();
  });
});
