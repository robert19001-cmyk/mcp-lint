import { describe, expect, it } from 'vitest';
import { classifyDurability, classifyFailure, mentionedTool, scoreRecovery, unreachableStep } from '../../src/recover/score.js';

const tools = ['login', 'search', 'search_issues'];

describe('scoreRecovery', () => {
  it('accepts a credential error that names a server tool', () => {
    const report = scoreRecovery([
      {
        tool: 'search',
        kind: 'credential',
        message: 'Unauthorized. Call the login tool, then retry search.',
      },
    ], { tools });

    expect(report.errors).toBe(0);
    expect(report.recoverable).toBe(1);
    expect(report.permanent).toBe(1);
    expect(report.transient).toBe(0);
    expect(report.findings.every((finding) => finding.durability === 'permanent')).toBe(true);
  });

  it('rejects a terminal command the agent cannot run', () => {
    const report = scoreRecovery([
      {
        tool: 'search',
        kind: 'credential',
        message: 'Unauthorized. Run npm login in your terminal.',
      },
    ], { tools });

    expect(report.errors).toBeGreaterThan(0);
    expect(report.findings.map((finding) => finding.ruleId)).toEqual(expect.arrayContaining([
      'recover/agent-reachable',
      'recover/names-tool',
    ]));
  });

  it('rejects a rate limit on a read-only tool that says to wait without naming the call', () => {
    const report = scoreRecovery([
      {
        tool: 'search',
        kind: 'rate_limit',
        message: 'Wait before retrying.',
        annotations: { readOnlyHint: true },
      },
    ], { tools });

    expect(report.findings.map((finding) => finding.ruleId)).toEqual(['recover/names-retry']);
  });

  it('does not ask to name the retry when nothing declares the retry safe', () => {
    const report = scoreRecovery([
      { tool: 'search', kind: 'rate_limit', message: 'Wait before retrying.' },
    ], { tools });

    expect(report.findings).toEqual([]);
  });

  it('counts a hang from the budget exactly', () => {
    const at = (durationMs: number) => scoreRecovery([
      { tool: 'search', kind: 'explicit', message: 'Invalid arguments: query is required.', durationMs },
    ], { tools }).findings.map((finding) => finding.ruleId);

    expect(at(14_999)).toEqual([]);
    expect(at(15_000)).toEqual(['recover/bounded-hang']);
  });

  it('accepts a rate limit that names the tool to repeat', () => {
    const report = scoreRecovery([
      {
        tool: 'search',
        kind: 'rate_limit',
        message: 'Rate limit. Wait, then call search again.',
        durationMs: 40,
      },
    ], { tools, hangMs: 15_000 });

    expect(report.errors).toBe(0);
    expect(report.transient).toBe(1);
    expect(report.permanent).toBe(0);
    expect(classifyDurability('timeout')).toBe('transient');
    expect(classifyDurability('credential')).toBe('permanent');
  });

  it('treats a timeout as a hang when the clock is a millisecond short', () => {
    const report = scoreRecovery([
      { tool: 'search', kind: 'timeout', message: 'timed out after 30ms', durationMs: 29 },
    ], { tools, hangMs: 30 });

    expect(report.findings.map((finding) => finding.ruleId)).toContain('recover/bounded-hang');
  });

  it('rejects silent content and a hang past the budget', () => {
    const report = scoreRecovery([
      { tool: 'search', kind: 'silent', message: '' },
      { tool: 'search', kind: 'timeout', message: 'Timed out. Retry search.', durationMs: 60_000 },
    ], { tools, hangMs: 15_000 });

    expect(report.findings.map((finding) => finding.ruleId)).toEqual(expect.arrayContaining([
      'recover/not-silent',
      'recover/bounded-hang',
    ]));
    expect(report.recoverable).toBe(0);
  });

  it('leaves a plain validation error alone', () => {
    const report = scoreRecovery([
      {
        tool: 'search',
        kind: 'explicit',
        message: 'Invalid arguments: query is required.',
        isError: true,
        durationMs: 12,
      },
    ], { tools });

    expect(report.errors).toBe(0);
  });

  it('warns when a tool name sits next to a web page', () => {
    const report = scoreRecovery([
      {
        tool: 'search',
        kind: 'credential',
        message: 'Call login, or sign in at the browser page https://example.com/login.',
      },
    ], { tools });

    const web = report.findings.find((finding) => finding.ruleId === 'recover/agent-reachable');
    expect(web?.severity).toBe('warning');
    expect(report.errors).toBe(0);
  });

  it('does not treat a shell argument as a tool call', () => {
    expect(mentionedTool('Run npm login in your terminal.', ['login', 'search'])).toBeNull();
    expect(mentionedTool('use search_issues now', ['search', 'search_issues'])).toBe('search_issues');
  });

  it('classifies unreachable steps', () => {
    expect(unreachableStep('set MCP_TOKEN in the environment variable')).toBe('a config change');
    expect(unreachableStep('Call login, then retry search.')).toBeNull();
  });

  it('classifies live probe text', () => {
    expect(classifyFailure({ message: 'Unauthorized', isError: true, durationMs: 10, hangMs: 1000 })).toBe('credential');
    expect(classifyFailure({ message: '', isError: false, durationMs: 10, hangMs: 1000 })).toBe('silent');
    expect(classifyFailure({ message: 'nope', isError: true, durationMs: 5000, hangMs: 1000 })).toBe('timeout');
  });

  it('does not read a rate limit out of retry advice', () => {
    const kind = (message: string) => classifyFailure({ message, isError: true, durationMs: 10, hangMs: 1000 });
    expect(kind('Wait before retrying.')).toBe('explicit');
    expect(kind('Try again later.')).toBe('explicit');
    expect(kind('Upstream is rate limiting this key.')).toBe('rate_limit');
  });
});
