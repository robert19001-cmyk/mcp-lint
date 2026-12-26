import { createHash } from 'node:crypto';
import { z } from 'zod';

const positive = z.string().regex(/^[1-9][0-9]{0,18}$/);
const expectation = z.object({
  repo: z.string().regex(/^[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+$/).refine(s => !/\/\.{1,2}$/.test(s)),
  run: positive,
  commit: z.string().regex(/^[0-9a-f]{40}$/),
  branch: z.string().min(1),
});
const origin = expectation.extend({ attempt: positive, event: z.enum(['push', 'pull_request']) }).strict();
export function githubOrigin(env: NodeJS.ProcessEnv) {
  if (env.GITHUB_ACTIONS !== 'true') throw Error();
  return origin.parse({
    repo: env.GITHUB_REPOSITORY, run: env.GITHUB_RUN_ID, attempt: env.GITHUB_RUN_ATTEMPT,
    commit: env.GITHUB_SHA, branch: env.GITHUB_REF_NAME, event: env.GITHUB_EVENT_NAME,
  });
}

const calls = z.number().int().nonnegative();
const successful = z.strictObject({
  schemaVersion: z.literal(1), passed: z.literal(true), losses: z.number().int().min(0).max(3),
  baseline: z.strictObject({ passed: z.boolean(), calls: calls.nullable(), trace: z.enum([
    'matched', 'unavailable', 'incomplete', 'different-action', 'loss-budget-exceeded', 'unexpected-reply', 'after-stop',
  ]) }),
  candidate: z.strictObject({ passed: z.literal(true), calls, trace: z.literal('matched') }),
  cost: z.enum(['same', 'lower', 'unavailable']), reasons: z.array(z.never()).max(0), origin,
});

async function metadata(path: string) {
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  const response = await fetch('https://api.github.com/repos/' + path, {
    headers: {
      Accept: 'application/vnd.github+json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    redirect: 'error', signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw Error();
  return response.json();
}

// Trust the expected coordinates provided by the caller, never URLs from the file.
// A matching artifact binds the bytes to a run. It cannot certify the workflow code.
export async function verifyRun(bytes: Buffer, expected: unknown) {
  const want = expectation.parse(expected);
  if (bytes.length > 16384) return false;
  const parsed = successful.safeParse(JSON.parse(bytes.toString('utf8')));
  if (!parsed.success) return false;
  const { origin: source, baseline, candidate, cost } = parsed.data;
  if (source.event !== 'push' || source.repo !== want.repo || source.run !== want.run ||
      source.commit !== want.commit || source.branch !== want.branch) return false;
  if (baseline.calls === null
    ? baseline.passed || baseline.trace !== 'unavailable' || cost !== 'unavailable'
    : candidate.calls > baseline.calls || cost === 'unavailable' || baseline.trace === 'unavailable' ||
      (baseline.passed && baseline.trace !== 'matched')) return false;

  const path = want.repo + '/actions/runs/' + want.run;
  const run = await metadata(path);
  if (String(run.id) !== want.run || String(run.run_attempt) !== source.attempt ||
      run.repository?.full_name !== want.repo || run.head_repository?.full_name !== want.repo ||
      run.head_sha !== want.commit || run.head_branch !== want.branch ||
      run.path !== '.github/workflows/release-review.yml' || run.event !== 'push' ||
      run.status !== 'completed' || run.conclusion !== 'success') return false;

  const name = 'release-' + want.run + '-' + source.attempt + '.json';
  const list = await metadata(path + '/artifacts?name=' + name);
  if (list.total_count !== 1 || !Array.isArray(list.artifacts) || list.artifacts.length !== 1) return false;
  const item = list.artifacts[0];
  return item?.name === name && item.expired === false &&
    item.digest === 'sha256:' + createHash('sha256').update(bytes).digest('hex');
}
