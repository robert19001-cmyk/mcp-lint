import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { createJournal, journalIdentity, runWithJournal } from './release-journal.mjs';

const identity = {
  commit: 'a'.repeat(40),
  version: '1.2.3',
  integrity: 'sha512-' + Buffer.alloc(64).toString('base64'),
  manifest: 'b'.repeat(64),
  runUrl: 'https://github.com/robert19001-cmyk/mcp-lint/actions/runs/1234/attempts/1',
  attempt: 1,
};

function mockAdapter() {
  const statuses = [];
  return {
    statuses,
    list: async () => [...statuses],
    append: async entry => {
      const status = { ...entry, id: statuses.length + 1 };
      statuses.push(status);
      return status;
    },
  };
}

test('checkpoints before the only npm write and polls resume-only after propagation failure', async () => {
  const adapter = mockAdapter();
  const journal = createJournal(identity, adapter);
  const calls = [];
  const pauses = [];
  const result = await runWithJournal({
    phase: 'npm', journal,
    run: async resumeOnly => {
      assert.ok(adapter.statuses.some(entry => entry.context.endsWith('/intent/npm')));
      calls.push(resumeOnly);
      return calls.length < 3 ? 75 : 0;
    },
    sleep: async ms => { pauses.push(ms); },
  });
  assert.equal(result, 0);
  assert.deepEqual(calls, [false, true, true]);
  assert.deepEqual(pauses, [5000, 10000]);
});

test('even a hard error of uncertain publication holds the write lock on a later runner', async () => {
  const adapter = mockAdapter();
  const journal = createJournal(identity, adapter);
  const first = await runWithJournal({
    phase: 'npm', journal,
    run: async resumeOnly => {
      assert.equal(resumeOnly, false);
      return 1;
    },
    sleep: async () => assert.fail('Hard failures must not retry'),
  });
  assert.equal(first, 1);
  const restarted = createJournal({ ...identity, attempt: 2 }, adapter);
  const second = await runWithJournal({
    phase: 'npm', journal: restarted,
    run: async resumeOnly => {
      assert.equal(resumeOnly, true);
      return 0;
    },
  });
  assert.equal(second, 0);
  assert.equal(adapter.statuses.length, 1);
});

test('preserves a three-retry budget across restarted jobs and both registries', async () => {
  const adapter = mockAdapter();
  const all = [];
  const first = createJournal(identity, adapter);
  assert.equal(await first.begin('npm'), false);
  assert.equal(await first.takeRecovery(), 5000);

  const restarted = createJournal({ ...identity, attempt: 2 }, adapter);
  const npm = await runWithJournal({
    phase: 'npm', journal: restarted,
    run: async resumeOnly => {
      all.push(['npm', resumeOnly]);
      return all.length === 1 ? 75 : 0;
    },
    sleep: async ms => assert.equal(ms, 10000),
  });
  assert.equal(npm, 0);
  const registry = await runWithJournal({
    phase: 'registry', journal: restarted,
    run: async resumeOnly => {
      all.push(['registry', resumeOnly]);
      return 75;
    },
    sleep: async ms => assert.equal(ms, 20000),
  });
  assert.equal(registry, 75);
  assert.deepEqual(all, [['npm', true], ['npm', true], ['registry', false], ['registry', true]]);
  assert.equal(adapter.statuses.filter(entry => entry.context.includes('/recovery/')).length, 3);
});

test('never retries or writes when authorized explicitly for reconciliation only', async () => {
  const journal = createJournal(identity, mockAdapter());
  let calls = 0;
  const result = await runWithJournal({
    phase: 'npm', journal, resumeOnly: true,
    run: async resumeOnly => {
      calls += 1;
      assert.equal(resumeOnly, true);
      return 77;
    },
    sleep: async () => assert.fail('Hard failures must not retry'),
  });
  assert.equal(result, 77);
  assert.equal(calls, 1);
});

test('rejects conflicting and unverifiable checkpoints before invoking release code', async () => {
  const adapter = mockAdapter();
  const journal = createJournal(identity, adapter);
  await journal.begin('npm');
  const different = createJournal({ ...identity, manifest: 'c'.repeat(64) }, adapter);
  await assert.rejects(different.begin('npm'), /different artifact/);

  const unconfirmed = createJournal(identity, {
    append: adapter.append,
    list: async () => [],
    sleep: async () => {},
  });
  await assert.rejects(runWithJournal({
    phase: 'npm', journal: unconfirmed,
    run: async () => assert.fail('A write must have a durable intent'),
  }), /checkpoint not confirmed/);
});

test('checks release guards and refuses a later-than-fourth attempt', () => {
  const manifest = Buffer.from(JSON.stringify({
    commit: identity.commit, version: identity.version, mode: 'package', integrity: identity.integrity,
  }));
  const environment = {
    GITHUB_ACTIONS: 'true',
    GITHUB_REPOSITORY: 'robert19001-cmyk/mcp-lint',
    GITHUB_REF: 'refs/heads/main',
    GITHUB_SHA: identity.commit,
    GITHUB_RUN_ID: '1234',
    GITHUB_RUN_ATTEMPT: '1',
    RELEASE_ENABLED: 'true',
    RELEASE_MODE: 'package',
    MANIFEST_SHA: createHash('sha256').update(manifest).digest('hex'),
  };
  assert.equal(journalIdentity(manifest, environment).commit, identity.commit);
  assert.throws(() => journalIdentity(manifest, { ...environment, RELEASE_ENABLED: 'false' }), /disabled/);
  assert.throws(() => journalIdentity(manifest, { ...environment, GITHUB_RUN_ATTEMPT: '5' }), /attempt limit/);
  assert.throws(() => journalIdentity(manifest, { ...environment, GITHUB_SHA: 'b'.repeat(40) }), /workflow SHA/);
});
