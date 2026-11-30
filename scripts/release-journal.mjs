import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repository = 'robert19001-cmyk/mcp-lint';
const shaPattern = /^[0-9a-f]{40}$/;
const digestPattern = /^[0-9a-f]{64}$/;
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const recoveryDelays = [5_000, 10_000, 20_000];
const phases = ['npm', 'registry'];
const recoveryKeys = recoveryDelays.map((_, index) => 'recovery/' + (index + 1));

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

export function journalIdentity(manifestBytes, env) {
  assert.equal(env.GITHUB_ACTIONS, 'true');
  assert.equal(env.GITHUB_REPOSITORY, repository);
  assert.equal(env.GITHUB_REF, 'refs/heads/main');
  assert.equal(env.RELEASE_ENABLED, 'true', 'Publication switch is disabled');
  assert.match(env.MANIFEST_SHA ?? '', digestPattern);
  assert.equal(sha256(manifestBytes), env.MANIFEST_SHA, 'Release manifest changed');
  assert.match(env.GITHUB_RUN_ID ?? '', /^[1-9]\d*$/);
  assert.match(env.GITHUB_RUN_ATTEMPT ?? '', /^[1-4]$/, 'Release recovery attempt limit reached');

  const { commit, version, mode, integrity } = JSON.parse(manifestBytes);
  assert.match(commit ?? '', shaPattern);
  assert.equal(commit, env.GITHUB_SHA, 'Candidate does not match the workflow SHA');
  assert.match(version ?? '', versionPattern);
  assert.equal(mode, 'package');
  assert.equal(mode, env.RELEASE_MODE);
  assert.match(integrity ?? '', /^sha512-[A-Za-z0-9+/]{86}==$/);

  return {
    commit, version, integrity,
    manifest: env.MANIFEST_SHA,
    runUrl: 'https://github.com/' + repository + '/actions/runs/' + env.GITHUB_RUN_ID +
      '/attempts/' + env.GITHUB_RUN_ATTEMPT,
    attempt: Number(env.GITHUB_RUN_ATTEMPT),
  };
}

export function createJournal(identity, { list, append, sleep = delay }) {
  const prefix = 'mcp-lint/release/v' + identity.version + '/';
  const description = 'Release intent sha256:' + sha256(JSON.stringify({
    commit: identity.commit,
    version: identity.version,
    integrity: identity.integrity,
    manifest: identity.manifest,
  }));
  const knownKeys = new Set([...phases.map(phase => 'intent/' + phase), ...recoveryKeys]);

  async function readJournal() {
    const known = new Map();
    const statuses = await list();
    assert.ok(Array.isArray(statuses), 'Invalid release journal response');
    for (const status of statuses) {
      assert.equal(typeof status.context, 'string', 'Invalid status context');
      if (!status.context.toLowerCase().startsWith(prefix)) continue;
      const key = status.context.slice(prefix.length);
      assert.ok(knownKeys.has(key) && status.context === prefix + key, 'Unrecognized release journal entry');
      assert.ok(!known.has(key), 'Duplicate release journal entry');
      assert.equal(status.description, description, 'Release journal belongs to a different artifact');
      assert.equal(status.state, 'success', 'Release journal checkpoint was not recorded');
      assert.ok(Number.isSafeInteger(status.id) && status.id > 0, 'Release journal entry ID missing');
      known.set(key, status.id);
    }
    const used = recoveryKeys.filter(key => known.has(key)).length;
    assert.ok(recoveryKeys.slice(0, used).every(key => known.has(key)), 'Noncontiguous release recovery history');
    return { known, used };
  }

  async function writeCheckpoint(key) {
    const entry = await append({
      context: prefix + key,
      description,
      state: 'success',
      target_url: identity.runUrl,
    });
    for (const pause of [0, 500, 1000, 2000]) {
      if (pause) await sleep(pause);
      const { known } = await readJournal();
      if (known.has(key)) {
        assert.equal(known.get(key), entry.id, 'A different release checkpoint was recorded');
        return;
      }
    }
    throw new Error('Release checkpoint not confirmed; write is blocked');
  }

  return {
    async begin(phase) {
      assert.ok(phases.includes(phase), 'Unsupported release phase');
      const key = 'intent/' + phase;
      const { known } = await readJournal();
      if (known.has(key)) return true;
      await writeCheckpoint(key);
      return false;
    },
    async takeRecovery() {
      const { known, used } = await readJournal();
      assert.ok(phases.some(phase => known.has('intent/' + phase)), 'No release write intent to recover');
      if (used === recoveryKeys.length) return null;
      await writeCheckpoint(recoveryKeys[used]);
      return recoveryDelays[used];
    },
  };
}

export async function runWithJournal({ phase, journal, run, sleep = delay, resumeOnly = false }) {
  // Persist before starting the only write opportunity. A crash after this point
  // makes all subsequent executions verify/reconcile public state without a second write.
  const alreadyClaimed = await journal.begin(phase);
  let readOnly = resumeOnly || alreadyClaimed;
  while (true) {
    const result = await run(readOnly);
    if (result !== 75) return result;
    const pause = await journal.takeRecovery();
    if (pause === null) return result;
    console.log('Retrying ' + phase + ' verification without repeating the platform write.');
    readOnly = true;
    await sleep(pause);
  }
}

async function github(route, token, data) {
  const response = await fetch('https://api.github.com/repos/' + repository + route, {
    method: data === undefined ? 'GET' : 'POST',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json',
      'X-GitHub-Api-Version': '2022-11-28',
      'Cache-Control': 'no-cache',
    },
    ...(data === undefined ? {} : { body: JSON.stringify(data) }),
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  });
  assert.equal(response.status, data === undefined ? 200 : 201, 'GitHub release journal request failed');
  return response.json();
}

async function listStatuses(identity, token) {
  const all = [];
  for (let page = 1; page <= 10; page++) {
    const statuses = await github('/commits/' + identity.commit + '/statuses?per_page=100&page=' + page, token);
    assert.ok(Array.isArray(statuses), 'Invalid commit status list');
    all.push(...statuses);
    if (statuses.length < 100) return all;
  }
  throw new Error('Could not read the complete commit status journal');
}

function isNewerVersion(version, previous) {
  assert.match(previous ?? '', versionPattern, 'Invalid parent package version');
  const left = version.split('.').map(BigInt);
  const right = previous.split('.').map(BigInt);
  const difference = left.findIndex((value, index) => value !== right[index]);
  return difference !== -1 && left[difference] > right[difference];
}

async function writeAllowed(identity, token) {
  const main = await github('/git/ref/heads/main', token);
  assert.equal(main.object.sha, identity.commit, 'Main changed after candidate selection');
  const commit = await github('/commits/' + identity.commit, token);
  assert.equal(commit.sha, identity.commit);
  const parent = commit.parents[0]?.sha;
  assert.match(parent ?? '', shaPattern, 'Release must have a verified parent commit');
  const packageFile = await github('/contents/package.json?ref=' + parent, token);
  assert.equal(packageFile.encoding, 'base64', 'Invalid parent package metadata');
  const { version } = JSON.parse(Buffer.from(packageFile.content, 'base64'));
  // A maintenance commit carrying the same version may reconcile it but cannot
  // create a second write opportunity under a new commit status namespace.
  return isNewerVersion(identity.version, version);
}

async function main() {
  const [path, phase, publisher] = process.argv.slice(2);
  assert.ok(path && phases.includes(phase), 'Usage: release-journal.mjs CANDIDATE npm|registry [publisher]');
  const directory = resolve(path);
  const env = process.env;
  const identity = journalIdentity(readFileSync(join(directory, 'manifest.json')), env);
  const integrity = 'sha512-' + createHash('sha512').update(readFileSync(join(directory, 'package.tgz'))).digest('base64');
  assert.equal(integrity, identity.integrity, 'Release tarball changed before journal checkpoint');
  assert.ok(env.GH_TOKEN, 'GitHub token missing');
  const mayWrite = await writeAllowed(identity, env.GH_TOKEN);
  const journal = createJournal(identity, {
    list: () => listStatuses(identity, env.GH_TOKEN),
    append: entry => github('/statuses/' + identity.commit, env.GH_TOKEN, entry),
  });
  const script = fileURLToPath(new URL('./release-publish.mjs', import.meta.url));
  process.exitCode = await runWithJournal({
    phase, journal,
    resumeOnly: env.RELEASE_RESUME_ONLY === 'true' || !mayWrite || (phase === 'npm' && identity.attempt > 1),
    run: readOnly => {
      const argumentsForStage = [script, directory, phase];
      if (publisher) argumentsForStage.push(publisher);
      const result = spawnSync(process.execPath, argumentsForStage, {
        stdio: 'inherit',
        env: { ...env, RELEASE_RESUME_ONLY: String(readOnly) },
      });
      if (result.status === null) throw new Error('Release command did not finish; write intent remains recorded');
      return result.status;
    },
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => {
    console.error('Release journal blocked execution: ' + error.message);
    process.exitCode = 1;
  });
}
