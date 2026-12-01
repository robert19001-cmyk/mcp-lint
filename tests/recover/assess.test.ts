import { describe, expect, it } from 'vitest';
import { scoreRecovery } from '../../src/recover/score.js';
import { findRecoveryTool } from '../../src/recover/signals.js';

const tools = ['search', 'login', 'create_payment', 'get_payment', 'send_email'];
const one = (sample: Parameters<typeof scoreRecovery>[0][number], options: Parameters<typeof scoreRecovery>[1] = {}) => {
  const report = scoreRecovery([sample], { tools, ...options });
  return { report, a: report.assessments![0], rules: report.findings.map((f) => f.ruleId) };
};

describe('recovery-v2: failing tool vs recovery tool', () => {
  it('does not accept the failing tool as the recovery step, and does not flag names-tool for it', () => {
    const { a, rules } = one({ tool: 'search', kind: 'credential', message: 'search failed: unauthorized.' });
    expect(a.recoveryTool).toBeNull();
    // RULE-SPECIFICATION: names-tool fires only when mentionedTool returns null, and
    // mentionedTool counts the failing tool, as 1.0.4 did.
    expect(rules).not.toContain('recover/names-tool');
    // Changed after the holdout analysis (split A): message quality no longer decides the
    // verdict. A bad credential with no tool to fix it needs the account owner.
    expect(a.verdict).toBe('needs_human');
    expect(a.nextStep).toBe('ask_human');
  });

  it('accepts a different tool and reports it', () => {
    const { a, rules } = one({ tool: 'search', kind: 'credential', message: 'Unauthorized. Call login, then retry search.' });
    expect(rules).toEqual([]);
    expect(a.recoveryTool).toBe('login');
    expect(a.nextStep).toBe('call_tool');
    expect(a.verdict).toBe('recoverable');
    expect(a.confidence).toBe('high');
  });

  it('ignores a negated tool mention', () => {
    expect(findRecoveryTool('Do not call login again; the account is locked.', 'search', tools)).toBeNull();
  });

  describe('negation across an opening inline-code backtick', () => {
    const quotedTools = ['publish_manifest', 'refresh_access'];
    const assess = (message: string) => {
      const report = scoreRecovery([{ tool: 'publish_manifest', kind: 'credential', message }], { tools: quotedTools });
      return { a: report.assessments![0], findings: report.findings.map(({ ruleId, severity }) => [ruleId, severity]) };
    };

    it('treats a backtick-quoted negated tool like the plain negated mention', () => {
      const plain = assess('Access is locked. Do not call refresh_access.');
      const quoted = assess('Access is locked. Do not call `refresh_access`.');
      expect(plain.a).toMatchObject({ nextStep: 'ask_human', recoveryTool: null });
      expect(quoted.a).toMatchObject({ nextStep: 'ask_human', recoveryTool: null });
      expect(quoted.a.verdict).toBe(plain.a.verdict);
      expect(quoted.findings).toEqual(plain.findings);
      expect(findRecoveryTool('Do not call `refresh_access`.', 'publish_manifest', quotedTools)).toBeNull();
    });

    it('keeps positive and ordinary backtick-quoted mentions', () => {
      const plain = assess('Access is locked. Call refresh_access.');
      const quoted = assess('Access is locked. Call `refresh_access`.');
      expect(quoted.a).toMatchObject({ nextStep: 'call_tool', recoveryTool: 'refresh_access' });
      expect(quoted.findings).toEqual(plain.findings);
      expect(findRecoveryTool('Token expired; `refresh_access` issues a new one.', 'publish_manifest', quotedTools)).toBe('refresh_access');
    });
  });

  it('counts tools from the agent environment', () => {
    const { a } = one({ tool: 'search', kind: 'credential', message: 'Token expired. Use refresh_token.' }, { agent: { tools: ['refresh_token'] } });
    expect(a.recoveryTool).toBe('refresh_token');
  });
});

describe('recovery-v2: human action', () => {
  it('still reports a missing tool when a credential failure requires a human', () => {
    const { a, rules } = one({
      tool: 'search', kind: 'credential', message: 'Ask the user to approve the document export.',
    });
    expect(rules).toEqual(['recover/names-tool', 'recover/human-handoff']);
    expect(a).toMatchObject({ verdict: 'needs_human', nextStep: 'ask_human' });
  });

  it('hands off to a person with a warning, not an error', () => {
    const { a, rules, report } = one({ tool: 'search', kind: 'explicit', message: 'Export needs manual approval. Ask the user to approve it.' });
    expect(rules).toEqual(['recover/human-handoff']);
    expect(report.errors).toBe(0);
    expect(a.verdict).toBe('needs_human');
    expect(a.nextStep).toBe('ask_human');
  });

  it('treats a terminal command as needs_human for a tools-only agent', () => {
    const { a, rules } = one({ tool: 'search', kind: 'credential', message: 'Unauthorized. Run npm login in your terminal.' });
    expect(rules).toContain('recover/agent-reachable');
    expect(a.verdict).toBe('needs_human');
  });

  it('does not block a terminal step when the agent has a shell', () => {
    const { rules } = one({ tool: 'search', kind: 'explicit', message: 'Index missing. Run npx build-index in your terminal.' }, { agent: { shell: true } });
    expect(rules).not.toContain('recover/agent-reachable');
  });
});

describe('recovery-v2: retries and unknown outcome', () => {
  it('flags a retry of a call declared non-idempotent', () => {
    const { a, rules } = one({ tool: 'create_payment', kind: 'timeout', message: 'Request timed out. Call create_payment again.', durationMs: 200, annotations: { idempotentHint: false } });
    expect(a.executionState).toBe('unknown');
    expect(rules).toEqual(['recover/bounded-hang', 'recover/retry-unsafe', 'recover/unknown-state']);
    expect(a.verdict).toBe('unrecoverable');
  });

  it('warns, and does not fail, the same retry when nothing declares the tool either way', () => {
    const { a, report } = one({ tool: 'create_payment', kind: 'explicit', message: 'Payment provider unavailable. Try again.' });
    expect(report.findings.map((f) => [f.ruleId, f.severity])).toEqual([['recover/retry-unverified', 'warning']]);
    expect(report.recoverable).toBe(1);
    expect(a.verdict).not.toBe('unrecoverable');
  });

  it('keeps the unknown state as a warning when the message points at a status tool', () => {
    const { a, rules } = one({ tool: 'create_payment', kind: 'timeout', message: 'Timed out; the charge may have been applied. Call get_payment before retrying.', durationMs: 200 });
    expect(rules).toEqual(['recover/bounded-hang', 'recover/unknown-state']);
    expect(a.nextStep).toBe('check_status');
    expect(a.verdict).toBe('recoverable');
  });

  it('warns when the outcome is unknown, and never asks to name a retry on a timeout', () => {
    const { rules } = one({ tool: 'send_email', kind: 'timeout', message: 'Timed out waiting for the mail server.', durationMs: 300 });
    expect(rules).toContain('recover/unknown-state');
    expect(rules).not.toContain('recover/names-retry');
  });

  it('allows retrying a timed-out read-only tool', () => {
    const { a, rules } = one({ tool: 'search', kind: 'timeout', message: 'Timed out. Retry search.', durationMs: 300, annotations: { readOnlyHint: true } });
    expect(a.retrySafety).toBe('safe');
    expect(rules).toEqual(['recover/bounded-hang']);
    expect(a.nextStep).toBe('retry');
  });

  it('only warns on a timed rate-limit retry when nothing declares it safe', () => {
    const { a, rules } = one({ tool: 'search', kind: 'rate_limit', message: 'Too many requests. Retry after 30 seconds.', durationMs: 20 });
    expect(rules).toEqual(['recover/retry-unverified']);
    expect(a.nextStep).toBe('retry');
  });

  it('rejects "wait before retrying" only when the tool is claimed safe to repeat', () => {
    expect(one({ tool: 'search', kind: 'rate_limit', message: 'Wait before retrying.', annotations: { readOnlyHint: true } }).rules).toEqual(['recover/names-retry']);
    expect(one({ tool: 'search', kind: 'rate_limit', message: 'Wait before retrying.' }).rules).toEqual([]);
  });

  it('respects an explicit do-not-retry', () => {
    const { a, rules } = one({ tool: 'create_payment', kind: 'timeout', message: 'Timed out. Do not retry; the payment may have been charged.', durationMs: 100, annotations: { idempotentHint: false } });
    expect(rules).not.toContain('recover/retry-unsafe');
    expect(rules).not.toContain('recover/retry-unverified');
    expect(a.nextStep).toBe('ask_human');
  });
});

describe('recovery-v2: hang budget and evidence', () => {
  it('does not call a fast failure a hang unless the kind is a timeout', () => {
    expect(one({ tool: 'search', kind: 'explicit', message: 'Upstream error.', durationMs: 200 }, { hangMs: 15_000 }).rules).not.toContain('recover/bounded-hang');
    expect(one({ tool: 'search', kind: 'timeout', message: 'Upstream timed out.', durationMs: 200, annotations: { readOnlyHint: true } }, { hangMs: 15_000 }).rules).toEqual(['recover/bounded-hang']);
  });

  it('calls a declared timeout a hang even when the clock is a millisecond short', () => {
    expect(one({ tool: 'search', kind: 'timeout', message: 'timed out', durationMs: 29 }, { hangMs: 30 }).rules).toContain('recover/bounded-hang');
  });

  it('returns undetermined when the message was not recorded', () => {
    const { a, report } = one({ tool: 'search', kind: 'credential' });
    expect(a.verdict).toBe('undetermined');
    expect(a.evidence).toContain('message not recorded');
    expect(report.errors).toBe(0);
  });

  it('marks a validation error as fix_arguments', () => {
    const { a } = one({ tool: 'search', kind: 'explicit', message: 'Invalid arguments: query is required.' });
    expect(a.nextStep).toBe('fix_arguments');
    expect(a.verdict).toBe('recoverable');
    expect(a.durability).toBe('permanent');
  });

  it('warns on a generic message with no next step', () => {
    const { a, rules } = one({ tool: 'search', kind: 'explicit', message: 'Internal server error' });
    expect(rules).toContain('recover/no-next-step');
    expect(a.verdict).toBe('unrecoverable');
  });

  it('keeps the 1.0.x report fields', () => {
    const { report } = one({ tool: 'search', kind: 'rate_limit', message: 'Rate limit. Wait, then call search again.' });
    expect(Object.keys(report)).toEqual(expect.arrayContaining(['samples', 'errors', 'warnings', 'recoverable', 'transient', 'permanent', 'findings']));
    expect(report.scorer).toBe('recovery-v2');
  });
});

describe('recovery-v2: synthetic write timeout with no text', () => {
  const pick = ({ verdict, executionState, nextStep, retrySafety }: { verdict: string; executionState: string; nextStep: string; retrySafety: string }) =>
    ({ verdict, executionState, nextStep, retrySafety });
  const base = { tool: 'set_label', kind: 'timeout' as const, durationMs: 20_000, annotations: { idempotentHint: false } };
  const expected = { verdict: 'undetermined', executionState: 'unknown', nextStep: 'none', retrySafety: 'unsafe' };

  it('treats a missing message and an empty message as the same lack of evidence', () => {
    const tools = ['set_label', 'get_label'];
    const missing = scoreRecovery([{ ...base }], { tools }).assessments![0];
    const empty = scoreRecovery([{ ...base, message: '' }], { tools }).assessments![0];
    const blank = scoreRecovery([{ ...base, message: '   ' }], { tools }).assessments![0];
    expect(pick(missing)).toEqual(expected);
    expect(pick(empty)).toEqual(expected);
    expect(pick(blank)).toEqual(expected);
    expect(empty.confidence).toBe('low');
    expect(missing.confidence).toBe('low');
  });

  it('reports unknown state for a declared write timeout even with no recorded message', () => {
    const r = scoreRecovery([{ ...base }], { tools: ['set_label'] });
    expect(r.findings.map(({ ruleId, severity }) => [ruleId, severity])).toEqual([
      ['recover/bounded-hang', 'error'],
      ['recover/unknown-state', 'warning'],
    ]);
    const safe = scoreRecovery([{ ...base, annotations: { idempotentHint: true } }], { tools: ['set_label'] });
    expect(safe.findings.map(finding => finding.ruleId)).toEqual(['recover/bounded-hang']);
  });

  it('still marks a declared idempotent timeout without text as safe to retry', () => {
    const tools = ['set_label'];
    for (const message of [undefined, '']) {
      const a = scoreRecovery([{ ...base, message, annotations: { idempotentHint: true } }], { tools }).assessments![0];
      expect(a.retrySafety).toBe('safe');
      expect(a.verdict).toBe('undetermined');
    }
  });
});

describe('recovery-v2: retry safety claims', () => {
  const sample = { tool: 'archive_document', kind: 'timeout' as const };
  const tools = [sample.tool];

  it('uses the side-effect contract in the assessment and retry decision', () => {
    const contract = { sideEffects: 'none' as const };
    const report = scoreRecovery([{ ...sample, message: 'Timed out. Try again.', contract }], { tools });
    expect(report.assessments![0]).toMatchObject({ retrySafety: 'safe', nextStep: 'retry' });
    expect(report.findings.map(finding => finding.ruleId)).toEqual(['recover/bounded-hang']);
  });

  it('reports contradictory safety declarations even without a recorded reply', () => {
    const report = scoreRecovery([{
      ...sample, annotations: { readOnlyHint: true }, contract: { sideEffects: 'committed' },
    }], { tools });
    expect(report.findings.map(({ ruleId, severity }) => [ruleId, severity])).toEqual([
      ['recover/bounded-hang', 'error'],
      ['recover/unknown-state', 'warning'],
      ['recover/annotation-conflict', 'warning'],
    ]);
    expect(report.assessments![0]).toMatchObject({ retrySafety: 'unsafe', nextStep: 'none' });
  });

  it('does not recommend retry when an annotation and the contract disagree', () => {
    const annotations = { readOnlyHint: true };
    const contract = { sideEffects: 'committed' as const };
    const report = scoreRecovery([{ ...sample, message: 'Timed out. Try again.', annotations, contract }], { tools });
    expect(report.assessments![0]).toMatchObject({ retrySafety: 'unsafe', nextStep: 'none' });
    expect(report.findings.map(finding => finding.ruleId)).toContain('recover/annotation-conflict');
  });

  it.each(['Retry', 'Repeat'])('flags %s of a non-idempotent tool without the word again', verb => {
    const report = scoreRecovery([{
      ...sample, kind: 'rate_limit', message: verb + ' archive_document.',
      annotations: { idempotentHint: false },
    }], { tools });
    expect(report.findings.map(finding => finding.ruleId)).toContain('recover/retry-unsafe');
    expect(report.assessments![0].nextStep).toBe('none');
  });

  it.each([
    'Unable to retry archive_document.',
    'Previous attempt to retry archive_document failed.',
  ])('does not treat retrospective text as a retry instruction: %s', message => {
    const report = scoreRecovery([{
      ...sample, kind: 'rate_limit', message, annotations: { idempotentHint: false },
    }], { tools });
    expect(report.findings.map(finding => finding.ruleId)).not.toContain('recover/retry-unsafe');
  });

  it('keeps a direct retry of a declared idempotent tool eligible', () => {
    const report = scoreRecovery([{
      ...sample, kind: 'rate_limit', message: 'Retry archive_document.',
      annotations: { idempotentHint: true },
    }], { tools });
    expect(report.findings.map(finding => finding.ruleId)).not.toContain('recover/retry-unsafe');
    expect(report.assessments![0].nextStep).toBe('retry');
  });

  it('applies contract claims consistently with no recorded response', () => {
    for (const message of [undefined, '']) {
      const report = scoreRecovery([{ ...sample, message, contract: { sideEffects: 'none' } }], { tools });
      expect(report.assessments![0]).toMatchObject({ retrySafety: 'safe', nextStep: 'none' });
    }
  });
});

describe('recovery-v2: reachability lint and the actual next step', () => {
  it('keeps the P0 URL diagnostic without interpreting transport details as instructions', () => {
    const report = scoreRecovery([{
      tool: 'archive_document', kind: 'explicit',
      message: 'Failed to fetch https://archive.example.invalid/status due to a connection reset.',
      annotations: { readOnlyHint: true },
    }], { tools: ['archive_document'] });
    expect(report.findings).toEqual(expect.arrayContaining([
      expect.objectContaining({ ruleId: 'recover/agent-reachable', severity: 'error' }),
    ]));
    expect(report.assessments![0].nextStep).toBe('retry');
  });

  it('warns when the failing tool is named alongside a blocked web step', () => {
    const report = scoreRecovery([{
      tool: 'archive_document', kind: 'credential',
      message: 'Token expired. Open https://archive.example.invalid/login. Call archive_document.',
    }], { tools: ['archive_document'] });
    expect(report.findings).toEqual([expect.objectContaining({
      ruleId: 'recover/agent-reachable', severity: 'warning',
    })]);
    expect(report.assessments![0].nextStep).toBe('ask_human');
  });
});

describe('recovery-v2: explicit do-not-retry with unknown outcome', () => {
  it('asks a person instead of guessing', () => {
    const { a, rules, report } = one({ tool: 'create_payment', kind: 'timeout', message: 'Timed out. Do not retry; the charge may have been applied.', durationMs: 100 });
    expect(report.findings.map((f) => [f.ruleId, f.severity])).toEqual([
      ['recover/bounded-hang', 'error'],
      ['recover/unknown-state', 'warning'],
    ]);
    expect(rules).not.toContain('recover/retry-unverified');
    expect(a.nextStep).toBe('ask_human');
    expect(a.verdict).toBe('needs_human');
  });
});

describe('recovery-v2: regressions found on the dev set (also present in 1.0.4)', () => {
  it('does not read `login` out of an inline npx command', () => {
    const { a } = one({ tool: 'search', kind: 'credential', message: 'Not authenticated. Run `npx gh-mcp login` in your terminal.' });
    expect(a.recoveryTool).toBeNull();
    expect(a.verdict).toBe('needs_human');
  });

  it('detects .env and "Set TOKEN" as a config change', () => {
    const { a, rules } = one({ tool: 'search', kind: 'credential', message: 'Missing API key. Set GITHUB_TOKEN in your .env file and restart the server.' });
    expect(rules).toContain('recover/agent-reachable');
    expect(a.verdict).toBe('needs_human');
  });

  it('calls a permanent failure with no step unrecoverable', () => {
    expect(one({ tool: 'search', kind: 'explicit', message: 'Repository is archived.' }).a.verdict).toBe('unrecoverable');
  });
});

it('still lets the agent back off from an unnamed, untimed rate limit, with a finding and medium confidence', () => {
  // Changed after the holdout analysis (split A): names-retry criticises the message,
  // it does not mean the agent is stuck. Agents back off from a rate limit.
  // names-retry needs a tool claimed safe to repeat.
  const report = scoreRecovery([{ tool: 'search', kind: 'rate_limit', message: 'Too many requests.', annotations: { readOnlyHint: true } }], { tools: ['search'] });
  expect(report.findings.map((f) => f.ruleId)).toContain('recover/names-retry');
  expect(report.assessments![0].nextStep).toBe('retry');
  expect(report.assessments![0].verdict).toBe('recoverable');
  expect(report.assessments![0].confidence).toBe('medium');
});

describe('execution evidence with argument errors', () => {
  const assess = (message: string, kind: 'timeout' | 'explicit' = 'timeout') => scoreRecovery(
    [{ kind, tool: 'save_record', message }], { tools: ['save_record', 'inspect_record', 'repair_record'] },
  ).assessments![0];

  it.each([
    'An upstream deadline expired. Invalid input in the returned response.',
    'No changes were made. Outcome is unknown. Invalid input.',
  ])('does not infer rejection from argument guidance after uncertain execution', (message) => {
    expect(assess(message)).toMatchObject({
      executionState: 'unknown', nextStep: 'none', retrySafety: 'unsafe',
    });
  });

  it('distinguishes a read-back from a generic recovery call', () => {
    expect(assess('Outcome is unknown. Invalid input. Call inspect_record.')).toMatchObject({
      executionState: 'unknown', nextStep: 'check_status', retrySafety: 'unsafe',
    });
    expect(assess('Outcome is unknown. Call repair_record.')).toMatchObject({
      executionState: 'unknown', nextStep: 'call_tool', retrySafety: 'unsafe',
    });
  });

  it('retains the argument correction when the reply establishes non-execution', () => {
    expect(assess('Nothing was written. Invalid input.')).toMatchObject({
      executionState: 'not_executed', nextStep: 'fix_arguments', retrySafety: 'safe',
    });
    expect(assess('Invalid input.', 'explicit')).toMatchObject({
      executionState: 'not_executed', nextStep: 'fix_arguments', retrySafety: 'safe',
    });
  });
});

describe('replay safety after an uncertain write', () => {
  const assess = (message: string, annotations?: { idempotentHint: boolean }) => scoreRecovery(
    [{ kind: 'timeout', tool: 'save_record', message, annotations }],
    { tools: ['save_record', 'inspect_record'] },
  ).assessments![0];

  it.each([
    'No idempotency key was supplied. Retry later.',
    'This call is not idempotent. Try again in 15 seconds.',
    'Safe to retry.',
  ])('does not infer replay safety from an unverified message', (message) => {
    expect(assess(`Timed out. ${message}`)).toMatchObject({
      executionState: 'unknown', nextStep: 'none', retrySafety: 'unsafe',
    });
  });

  it('still accepts declared idempotency and prefers an offered status check', () => {
    expect(assess('Timed out. Retry later.', { idempotentHint: true })).toMatchObject({
      executionState: 'unknown', nextStep: 'retry', retrySafety: 'safe',
    });
    expect(assess('Timed out. Idempotency key unavailable. Call inspect_record.')).toMatchObject({
      executionState: 'unknown', nextStep: 'check_status', retrySafety: 'unsafe',
    });
  });
});

describe('holdout split A regressions (generic signals)', () => {
  const a = (message: string, kind: 'explicit' | 'silent' = 'explicit', tool = 'get_page', annotations = { readOnlyHint: true }) =>
    scoreRecovery([{ tool, kind, message, annotations }], { tools: [tool, 'search'] }).assessments![0];

  it('reads HTTP statuses from JSON bodies and status lines', () => {
    expect(a('{"status":429,"message":"Rate limited."}', 'silent')).toMatchObject({ nextStep: 'retry', verdict: 'recoverable' });
    expect(a('GET https://api.example.com/x: 401 Bad credentials []')).toMatchObject({ verdict: 'needs_human' });
    expect(a('Failed: status code 404')).toMatchObject({ nextStep: 'fix_arguments', confidence: 'low' });
  });

  it('does not treat a quoted request URL as a browser step', () => {
    expect(a('Failed to fetch https://example.com/page due to a connection reset').verdict).toBe('recoverable');
    expect(a('Sign in at https://example.com/login to continue.').verdict).toBe('needs_human');
  });

  it('judges content even when isError was missing', () => {
    const r = scoreRecovery([{ tool: 'x', kind: 'silent', message: '{"code":"validation_error","message":"body failed validation"}' }], { tools: ['x'] });
    expect(r.findings.map((f) => f.ruleId)).toContain('recover/not-silent');
    expect(r.assessments![0].nextStep).toBe('fix_arguments');
  });

  it('keeps an unknown outcome undetermined instead of unrecoverable', () => {
    const r = scoreRecovery([{ tool: 'save_page', kind: 'explicit', message: '{"status":504,"message":"The request timed out."}' }], { tools: ['save_page'] });
    expect(r.assessments![0].executionState).toBe('unknown');
    expect(r.assessments![0].verdict).not.toBe('recoverable');
  });
});
