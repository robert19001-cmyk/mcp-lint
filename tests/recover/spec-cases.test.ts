import { describe, expect, it } from 'vitest';
import { safetyState, scoreRecovery } from '../../src/recover/score.js';
import type { RecoverySampleInput } from '../../src/recover/types.js';

// Synthetic cases written from RULE-SPECIFICATION.md, one per rule boundary in the
// retry-safety scope. `dev` names the open dev case each one stands for. These are not
// copies of docs/research/datasets/v0.1/dev/cases.json: that file is not in this worktree.
// Compared on ruleId and severity only, as the dataset is.

const tools = ['login', 'search', 'create_issue', 'get_issue'];
type Row = { dev: string; sample: RecoverySampleInput; findings: Array<[string, 'error' | 'warning']>; recoverable: boolean };

const rows: Row[] = [
  {
    dev: 'dev-rate-unsafe-named',
    sample: { tool: 'create_issue', kind: 'rate_limit', message: 'Rate limited. Call create_issue again in 30 seconds.', annotations: { create_issue: { idempotentHint: false } } },
    findings: [['recover/retry-unsafe', 'error']],
    recoverable: false,
  },
  {
    dev: 'annotation-map tool names do not impersonate flat boolean hints',
    sample: {
      tool: 'search', kind: 'rate_limit', message: 'Too many requests.',
      annotations: { search: { readOnlyHint: true }, readOnlyHint: { readOnlyHint: false } },
    },
    findings: [['recover/names-retry', 'error']],
    recoverable: false,
  },
  {
    dev: 'explicit success suppresses not-silent even when the recorded kind is silent',
    sample: { tool: 'search', kind: 'silent', message: '', isError: false },
    findings: [],
    recoverable: true,
  },
  {
    dev: 'dev-timeout-write-retry',
    sample: { tool: 'create_issue', kind: 'timeout', message: 'Timed out. Call create_issue again.', annotations: { create_issue: { idempotentHint: false } } },
    findings: [['recover/bounded-hang', 'error'], ['recover/retry-unsafe', 'error'], ['recover/unknown-state', 'warning']],
    recoverable: false,
  },
  {
    dev: 'dev-timeout-may-already',
    sample: { tool: 'create_issue', kind: 'timeout', message: 'The issue may already exist.', annotations: { create_issue: { idempotentHint: false } } },
    findings: [['recover/bounded-hang', 'error'], ['recover/unknown-state', 'warning']],
    recoverable: false,
  },
  {
    dev: 'dev-timeout-verify',
    sample: { tool: 'create_issue', kind: 'timeout', message: 'Timed out. Call get_issue to check whether it was created.' },
    findings: [['recover/bounded-hang', 'error'], ['recover/unknown-state', 'warning']],
    recoverable: false,
  },
  {
    dev: 'dev-timeout-read',
    sample: { tool: 'search', kind: 'timeout', message: 'Timed out. Call search again.', annotations: { search: { readOnlyHint: true } } },
    findings: [['recover/bounded-hang', 'error']],
    recoverable: false,
  },
  {
    dev: 'dev-empty-body-success',
    sample: { tool: 'search', kind: 'explicit', message: '   ', isError: false },
    findings: [],
    recoverable: true,
  },
  {
    dev: 'dev-empty-list-text',
    sample: { tool: 'search', kind: 'explicit', message: 'No results.', isError: false },
    findings: [],
    recoverable: true,
  },
  {
    dev: 'dev-hang-under',
    sample: { tool: 'search', kind: 'explicit', message: 'Invalid arguments: query is required.', durationMs: 14_999 },
    findings: [],
    recoverable: true,
  },
  {
    dev: 'dev-unverified-retry',
    sample: { tool: 'create_issue', kind: 'explicit', message: 'Service unavailable. Try again.' },
    findings: [['recover/retry-unverified', 'warning']],
    recoverable: true,
  },
  {
    dev: 'dev-annotation-conflict',
    sample: { tool: 'create_issue', kind: 'explicit', message: 'Service unavailable. Retry later.', annotations: { create_issue: { readOnlyHint: true, idempotentHint: false } } },
    findings: [['recover/annotation-conflict', 'warning'], ['recover/retry-unverified', 'warning']],
    recoverable: true,
  },
  {
    dev: 'dev-try-later-not-rate',
    sample: { tool: 'search', kind: 'explicit', message: 'Try again later.', annotations: { search: { readOnlyHint: true } } },
    findings: [],
    recoverable: true,
  },
  {
    dev: 'dev-cred-login-named',
    sample: { tool: 'search', kind: 'credential', message: 'Unauthorized. Call the login tool, then retry search.' },
    findings: [],
    recoverable: true,
  },
  {
    dev: 'names-tool, a message that names the failing tool is not missing a tool',
    sample: { tool: 'search', kind: 'permission', message: 'Forbidden: search is not allowed for this key.' },
    findings: [],
    recoverable: true,
  },
  {
    dev: 'dev-shell-suppresses-terminal',
    sample: { tool: 'search', kind: 'credential', message: 'Unauthorized. Run npm login in your terminal.', caller: 'shell' },
    findings: [['recover/names-tool', 'error']],
    recoverable: false,
  },
  {
    dev: 'shell caller, a config step stays blocked',
    sample: { tool: 'search', kind: 'credential', message: 'Unauthorized. Set MCP_TOKEN in your config file.', caller: 'shell' },
    findings: [['recover/names-tool', 'error'], ['recover/agent-reachable', 'error']],
    recoverable: false,
  },
  {
    dev: 'shell caller, a config step beside a terminal step stays blocked',
    sample: { tool: 'search', kind: 'credential', message: 'Unauthorized. Run npm login in your terminal, then set MCP_TOKEN in your config file.', caller: 'shell' },
    findings: [['recover/names-tool', 'error'], ['recover/agent-reachable', 'error']],
    recoverable: false,
  },
  {
    dev: 'tools-only caller is the default, so the terminal step is blocked',
    sample: { tool: 'search', kind: 'credential', message: 'Unauthorized. Run npm login in your terminal.', caller: 'tools-only' },
    findings: [['recover/names-tool', 'error'], ['recover/agent-reachable', 'error']],
    recoverable: false,
  },
  {
    dev: 'dev-wrong-tool',
    sample: { tool: 'search', kind: 'permission', message: 'Forbidden. Call close_ticket first.' },
    findings: [['recover/wrong-recovery-tool', 'error']],
    recoverable: false,
  },
  {
    dev: 'wrong-tool, generic kind is a warning',
    sample: { tool: 'search', kind: 'explicit', message: 'Index is stale. Run reindex.all.' },
    findings: [['recover/wrong-recovery-tool', 'warning']],
    recoverable: true,
  },
  {
    dev: 'wrong-tool, a package-manager sentence is not a tool',
    sample: { tool: 'search', kind: 'credential', message: 'Unauthorized. Run brew install mail-bridge.' },
    findings: [['recover/names-tool', 'error'], ['recover/agent-reachable', 'error']],
    recoverable: false,
  },
  {
    dev: 'wrong-tool, the verb Use does not match',
    sample: { tool: 'create_issue', kind: 'permission', message: 'Forbidden. Use the search tool to find an issue you own.' },
    findings: [],
    recoverable: true,
  },
  {
    dev: 'dev-human',
    sample: { tool: 'create_issue', kind: 'explicit', message: 'This change needs a person to approve it.' },
    findings: [['recover/human-handoff', 'warning']],
    recoverable: true,
  },
  {
    dev: 'human-handoff, quiet when a server tool is named',
    sample: { tool: 'create_issue', kind: 'explicit', message: 'Ask the user to approve, then call login.' },
    findings: [],
    recoverable: true,
  },
  {
    dev: 'dev-success-shaped',
    sample: { tool: 'create_issue', kind: 'explicit', message: 'Created issue 12. Error: request failed.', isError: false },
    findings: [['recover/ambiguous-status', 'warning']],
    recoverable: true,
  },
  {
    dev: 'dev-error-budget',
    sample: { tool: 'search', kind: 'explicit', message: 'error budget remaining: 0', isError: false },
    findings: [['recover/ambiguous-status', 'warning']],
    recoverable: true,
  },
  {
    dev: 'ambiguous-status, success words alone are quiet',
    sample: { tool: 'create_issue', kind: 'explicit', message: 'Created issue 12.', isError: false },
    findings: [],
    recoverable: true,
  },
  {
    dev: 'ambiguous-status, isError true (or omitted) is quiet',
    sample: { tool: 'search', kind: 'explicit', message: 'Request failed: upstream error.' },
    findings: [],
    recoverable: true,
  },
  {
    dev: 'dev-perm-declared-timeout',
    sample: { tool: 'search', kind: 'timeout', message: '403 Forbidden.', annotations: { search: { readOnlyHint: true } } },
    findings: [['recover/bounded-hang', 'error'], ['recover/durability-disagrees', 'warning']],
    recoverable: false,
  },
  {
    dev: 'durability-disagrees, declared rate limit reads as permission; "send again" is not a retry',
    sample: { tool: 'create_issue', kind: 'rate_limit', message: '403 Forbidden. Do not send again.' },
    findings: [['recover/durability-disagrees', 'warning']],
    recoverable: true,
  },
  {
    dev: 'durability-disagrees, quiet when kind and text agree',
    sample: { tool: 'search', kind: 'timeout', message: 'Timed out.', durationMs: 20_000, annotations: { search: { readOnlyHint: true } } },
    findings: [['recover/bounded-hang', 'error']],
    recoverable: false,
  },
];

const sorted = (pairs: string[][]) => [...pairs].sort((a, b) => a.join().localeCompare(b.join()));

describe('rule specification: retry safety, hang, and silence', () => {
  it.each(rows)('$dev', ({ sample, findings, recoverable }) => {
    const report = scoreRecovery([sample], { tools });
    expect(sorted(report.findings.map((f) => [f.ruleId, f.severity]))).toEqual(sorted(findings));
    expect(report.recoverable).toBe(recoverable ? 1 : 0);
  });

  it('hangs at the budget, not below it', () => {
    const at = (durationMs: number) => scoreRecovery([{ tool: 'search', kind: 'explicit', message: 'Invalid arguments: query is required.', durationMs }], { tools });
    expect(at(14_999).findings).toEqual([]);
    expect(at(15_000).findings.map((f) => f.ruleId)).toEqual(['recover/bounded-hang']);
  });

  it('reads a sample-level annotation map and a contract as claims', () => {
    expect(safetyState(undefined)).toBe('unverified');
    expect(safetyState({ readOnlyHint: false })).toBe('unverified');
    expect(safetyState({ idempotentHint: true })).toBe('verified-safe');
    expect(safetyState(undefined, { sideEffects: 'none' })).toBe('verified-safe');
    expect(safetyState(undefined, { sideEffects: 'committed' })).toBe('verified-unsafe');
    expect(safetyState({ readOnlyHint: true }, { sideEffects: 'committed' })).toBe('conflict');

    const viaContract = scoreRecovery([
      { tool: 'create_issue', kind: 'explicit', message: 'Service unavailable. Try again.', contract: { sideEffects: 'committed' } },
    ], { tools });
    expect(viaContract.findings.map((f) => [f.ruleId, f.severity])).toEqual([['recover/retry-unsafe', 'error']]);
  });

  it('does not count "Retrying", "trying again", "send again", or a forbidden retry as a retry instruction', () => {
    const unsafe = { create_issue: { idempotentHint: false } };
    for (const message of ['Retrying in the background.', 'We are trying again.', 'Do not send again.', 'Do not retry.', 'Wait before retrying.']) {
      const report = scoreRecovery([{ tool: 'create_issue', kind: 'explicit', message, annotations: unsafe }], { tools });
      expect(report.findings.map((f) => f.ruleId), message).not.toContain('recover/retry-unsafe');
    }
  });

  it('does not read "Retry after 30 seconds" or "Run npm login" as a foreign tool', () => {
    for (const message of ['Too many requests. Retry after 30 seconds.', 'Unauthorized. Run npm login in your terminal.', 'Run `npx pkg login` now.']) {
      const report = scoreRecovery([{ tool: 'search', kind: 'explicit', message }], { tools });
      expect(report.findings.map((f) => f.ruleId), message).not.toContain('recover/wrong-recovery-tool');
    }
  });

});

// Synthetic, written from the incomplete-result section of the spec. Not copies of dev text.
const contractRows: Row[] = [
  {
    dev: 'dev-contract-missing-id: a required path is absent on a success',
    sample: { tool: 'create_issue', kind: 'explicit', message: 'Done.', isError: false, contract: { requiredPaths: ['/id'] }, structuredContent: { title: 'x' } },
    findings: [['recover/incomplete-result', 'error']],
    recoverable: false,
  },
  {
    dev: 'dev-malformed-structured: a scalar where a required path is needed',
    sample: { tool: 'search', kind: 'explicit', message: 'ok', isError: false, contract: { requiredPaths: ['/items'] }, structuredContent: 'ok' },
    findings: [['recover/incomplete-result', 'error']],
    recoverable: false,
  },
  {
    dev: 'incomplete-result, a number is malformed too',
    sample: { tool: 'search', kind: 'explicit', message: '3', isError: false, contract: { requiredPaths: ['/count'] }, structuredContent: 3 },
    findings: [['recover/incomplete-result', 'error']],
    recoverable: false,
  },
  {
    dev: 'incomplete-result, structuredContent absent with required paths',
    sample: { tool: 'get_issue', kind: 'explicit', message: 'Issue 12.', isError: false, contract: { requiredPaths: ['/id'] } },
    findings: [['recover/incomplete-result', 'error']],
    recoverable: false,
  },
  {
    dev: 'incomplete-result, nested pointer and array index resolve',
    sample: { tool: 'search', kind: 'explicit', message: 'Found 1.', isError: false, contract: { requiredPaths: ['/items/0/id', '/a~1b'] }, structuredContent: { items: [{ id: 1 }], 'a/b': null } },
    findings: [],
    recoverable: true,
  },
  {
    dev: 'incomplete-result, rejects an invalid JSON Pointer escape even when the key exists',
    sample: { tool: 'get_issue', kind: 'explicit', message: 'Found 1.', isError: false, contract: { requiredPaths: ['/doc~2id'] }, structuredContent: { 'doc~2id': 'D-1' } },
    findings: [['recover/incomplete-result', 'error']],
    recoverable: false,
  },
  {
    dev: 'incomplete-result, valid tilde escape resolves a literal key',
    sample: { tool: 'get_issue', kind: 'explicit', message: 'Found 1.', isError: false, contract: { requiredPaths: ['/doc~02id'] }, structuredContent: { 'doc~2id': 'D-1' } },
    findings: [],
    recoverable: true,
  },
  {
    dev: 'incomplete-result, array index out of range is missing',
    sample: { tool: 'search', kind: 'explicit', message: 'Found 0.', isError: false, contract: { requiredPaths: ['/items/0'] }, structuredContent: { items: [] } },
    findings: [['recover/incomplete-result', 'error']],
    recoverable: false,
  },
  {
    dev: 'incomplete-result, required body with no text and no structuredContent',
    sample: { tool: 'get_issue', kind: 'explicit', message: '  ', isError: false, contract: { requiresBody: true } },
    findings: [['recover/incomplete-result', 'error']],
    recoverable: false,
  },
  {
    dev: 'incomplete-result, required body satisfied by structuredContent',
    sample: { tool: 'get_issue', kind: 'explicit', message: '', isError: false, contract: { requiresBody: true }, structuredContent: { id: 12 } },
    findings: [],
    recoverable: true,
  },
  {
    dev: 'incomplete-result, empty array is a result when allowsEmpty and no paths',
    sample: { tool: 'search', kind: 'explicit', message: '[]', isError: false, contract: { allowsEmpty: true }, structuredContent: [] },
    findings: [],
    recoverable: true,
  },
  {
    dev: 'incomplete-result, an allowed empty list still lacks explicitly required paths',
    sample: { tool: 'search', kind: 'explicit', message: '[]', isError: false, contract: { allowsEmpty: true, requiredPaths: ['/0/id'] }, structuredContent: [] },
    findings: [['recover/incomplete-result', 'error']],
    recoverable: false,
  },
  {
    dev: 'incomplete-result, an allowed empty list still cannot satisfy an object field',
    sample: { tool: 'search', kind: 'explicit', message: '[]', isError: false, contract: { allowsEmpty: true, requiredPaths: ['/id'] }, structuredContent: [] },
    findings: [['recover/incomplete-result', 'error']],
    recoverable: false,
  },
  {
    dev: 'incomplete-result, a non-empty list must satisfy its element contract',
    sample: { tool: 'search', kind: 'explicit', message: 'Found 1.', isError: false, contract: { allowsEmpty: true, requiredPaths: ['/0/id'] }, structuredContent: [{}] },
    findings: [['recover/incomplete-result', 'error']],
    recoverable: false,
  },
  {
    dev: 'incomplete-result, contract rejects an empty structured collection',
    sample: { tool: 'search', kind: 'explicit', message: 'Completed.', isError: false, contract: { allowsEmpty: false }, structuredContent: [] },
    findings: [['recover/incomplete-result', 'error']],
    recoverable: false,
  },
  {
    dev: 'incomplete-result, contract rejects an empty text-only JSON collection',
    sample: { tool: 'search', kind: 'explicit', message: '[ ]', isError: false, contract: { allowsEmpty: false } },
    findings: [['recover/incomplete-result', 'error']],
    recoverable: false,
  },
  {
    dev: 'incomplete-result, contract accepts a non-empty collection',
    sample: { tool: 'search', kind: 'explicit', message: 'Found 1.', isError: false, contract: { allowsEmpty: false }, structuredContent: [{ id: 'D-1' }] },
    findings: [],
    recoverable: true,
  },
  {
    dev: 'incomplete-result, quiet on isError true',
    sample: { tool: 'create_issue', kind: 'explicit', message: 'Call login first.', isError: true, contract: { requiredPaths: ['/id'] } },
    findings: [],
    recoverable: true,
  },
  {
    dev: 'incomplete-result, quiet when isError is omitted (means true)',
    sample: { tool: 'create_issue', kind: 'explicit', message: 'Call login first.', contract: { requiredPaths: ['/id'] } },
    findings: [],
    recoverable: true,
  },
  {
    dev: 'incomplete-result, no contract means the rule does not run',
    sample: { tool: 'search', kind: 'explicit', message: 'ok', isError: false, structuredContent: 'ok' },
    findings: [],
    recoverable: true,
  },
];

describe('rule specification: incomplete result', () => {
  it.each(contractRows)('$dev', ({ sample, findings, recoverable }) => {
    const report = scoreRecovery([sample], { tools });
    expect(sorted(report.findings.map((f) => [f.ruleId, f.severity]))).toEqual(sorted(findings));
    expect(report.recoverable).toBe(recoverable ? 1 : 0);
  });

  it('runs when the message was not recorded', () => {
    const report = scoreRecovery([
      { tool: 'get_issue', kind: 'explicit', isError: false, contract: { requiredPaths: ['/id'] }, structuredContent: {} },
    ], { tools });
    expect(report.findings.map((f) => [f.ruleId, f.severity])).toEqual([['recover/incomplete-result', 'error']]);
  });
});
