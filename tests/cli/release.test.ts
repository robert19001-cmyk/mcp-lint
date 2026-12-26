import { createHash } from 'node:crypto';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { registerOutcomeCommand } from '../../src/cli/commands/outcome.js';
import { afterEach, expect, it, vi } from 'vitest';
import { compareReviews } from '../../src/cli/commands/release.js';
import { verifyRun } from '../../src/cli/commands/verify-run.js';
import { reviewRecovery } from '../../src/outcome/index.js';

const dir = 'examples/outcome/orders/';
const get = (name: string) => JSON.parse(readFileSync(dir + name + '.json', 'utf8'));
const model = get('checkout');
const inputs = { trace: get('agent-run'), costs: get('costs') };
const before = reviewRecovery(model, get('before').tools, inputs);
const after = reviewRecovery(model, get('redundant').tools, inputs);
const expected = { repo: 'sample/example', run: '54321', commit: 'a'.repeat(40), branch: 'review' };
const origin = { ...expected, attempt: '2', event: 'push' };
const report = { ...compareReviews(before, after), origin };
const encode = (r: unknown) => Buffer.from(JSON.stringify(r) + '\n');
const bytes = encode(report);
const repo = { full_name: expected.repo };
const run = {
  id: 54321, run_attempt: 2, repository: repo, head_repository: repo, event: 'push',
  head_sha: expected.commit, head_branch: expected.branch, status: 'completed',
  conclusion: 'success', path: '.github/workflows/release-review.yml',
};
const artifact = {
  name: 'release-54321-2.json', expired: false,
  digest: 'sha256:' + createHash('sha256').update(bytes).digest('hex'),
};
function mock(runChanges = {}, itemChanges = {}, count = 1) {
  const request = vi.fn()
    .mockResolvedValueOnce(Response.json({ ...run, ...runChanges }))
    .mockResolvedValueOnce(Response.json({ total_count: count, artifacts: [{ ...artifact, ...itemChanges }] }));
  vi.stubGlobal('fetch', request);
  return request;
}
afterEach(() => vi.unstubAllGlobals());

it('emits the exact receipt and a redacted step summary, including on failure', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'release-review-'));
  const old = process.exitCode;
  const output = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  try {
    for (const [file, code] of [['redundant', 0], ['after', 2]] as const) {
      const summary = join(folder, file);
      const cmd = new Command();
      registerOutcomeCommand(cmd);
      process.exitCode = 0;
      output.mockClear();
      for (const [key, value] of Object.entries({
        GITHUB_ACTIONS: 'true', GITHUB_STEP_SUMMARY: summary, GITHUB_REF_NAME: expected.branch,
        GITHUB_REPOSITORY: expected.repo, GITHUB_RUN_ID: expected.run, GITHUB_RUN_ATTEMPT: '2',
        GITHUB_SHA: expected.commit, GITHUB_EVENT_NAME: 'push',
      })) vi.stubEnv(key, value);
      await cmd.parseAsync(['outcome', 'release', dir + 'checkout.json', dir + file + '.json',
        '--baseline', dir + 'before.json', '--trace', dir + 'agent-run.json', '--costs', dir + 'costs.json',
        '--github'], { from: 'user' });
      expect(process.exitCode).toBe(code);
      const stdout = output.mock.calls.map(x => String(x[0])).join('');
      const md = readFileSync(summary, 'utf8');
      expect(md).toContain(code ? 'BLOCK' : 'PASS');
      expect(md + stdout).not.toMatch(/order_status|create_order|committed|demo|worstCaseCents|perAttempt|orderRef/);
      if (!code) expect(stdout).toBe(bytes.toString());
    }
  } finally {
    output.mockRestore();
    process.exitCode = old;
    vi.unstubAllEnvs();
    rmSync(folder, { recursive: true, force: true });
  }
});
it('blocks increased modeled calls and charges even within a ceiling', () => {
  const changed = { ...after, worstCaseCalls: 4, budget: { worstCaseCents: 18, maxCents: 20 } };
  expect(compareReviews(before, changed)).toMatchObject({
    passed: false, reasons: ['more-calls', 'higher-cost'],
  });
});
it('accepts a recovered candidate without inventing a baseline cost', async () => {
  const broken = reviewRecovery(model, get('after').tools, inputs);
  const fixed = compareReviews(broken, after);
  expect(fixed).toMatchObject({ passed: true, cost: 'unavailable' });
  const receipt = encode({ ...fixed, origin });
  mock({}, { digest: 'sha256:' + createHash('sha256').update(receipt).digest('hex') });
  expect(await verifyRun(receipt, expected)).toBe(true);
});
it('checks the run and the exact named artifact on GitHub only', async () => {
  const request = mock();
  expect(await verifyRun(bytes, expected)).toBe(true);
  const url = 'https://api.github.com/repos/sample/example/actions/runs/54321';
  expect(request.mock.calls.map(x => x[0])).toEqual([url, url + '/artifacts?name=release-54321-2.json']);
  expect(request.mock.calls[0][1].redirect).toBe('error');
});
it('rejects a modified file even if the parsed JSON is unchanged', async () => {
  mock();
  expect(await verifyRun(Buffer.concat([bytes, Buffer.from(' ')]), expected)).toBe(false);
});
it.each([
  { run_attempt: 3 }, { head_sha: 'b'.repeat(40) }, { head_branch: 'elsewhere' }, { id: 123 },
  { repository: null }, { head_repository: { full_name: 'fork/example' } }, { event: 'pull_request' },
  { status: 'queued' }, { conclusion: 'failure' }, { path: '.github/workflows/other.yml' },
])('rejects mismatched run metadata %j', async changes => {
  mock(changes);
  expect(await verifyRun(bytes, expected)).toBe(false);
});
it('fails closed on expired, ambiguous, missing or misnamed artifacts', async () => {
  for (const changes of [{ expired: true }, { digest: null }, { name: 'release-54321-1.json' }]) {
    mock({}, changes);
    expect(await verifyRun(bytes, expected)).toBe(false);
  }
  mock({}, {}, 2);
  expect(await verifyRun(bytes, expected)).toBe(false);
});
it('does not contact GitHub for untrusted or inconsistent inputs', async () => {
  const request = mock();
  for (const change of [{ origin: null }, { passed: false }, { cost: 'higher' }, { extra: 'unexpected' },
    { origin: { ...origin, event: 'pull_request' } }, { origin: { ...origin, run: '5' } }]) {
    expect(await verifyRun(encode({ ...report, ...change }), expected)).toBe(false);
  }
  await expect(verifyRun(bytes, { ...expected, repo: 'a/..' })).rejects.toThrow();
  expect(request).not.toHaveBeenCalled();
});
it('distinguishes GitHub API errors from evidence mismatches', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({}, { status: 403 })));
  await expect(verifyRun(bytes, expected)).rejects.toThrow();
});
