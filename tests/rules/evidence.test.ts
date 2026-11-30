import { describe, it, expect } from 'vitest';
import { allRules } from '../../src/rules/index.js';
import { LintEngine } from '../../src/core/engine.js';
import type { MCPTool } from '../../src/core/rule.js';

describe('rule evidence', () => {
  it('every built-in rule carries evidence with a date, a source and a repro', () => {
    const missing = allRules.filter((rule) => !rule.evidence).map((rule) => rule.id);
    expect(missing).toEqual([]);
    for (const rule of allRules) {
      const e = rule.evidence!;
      expect(e.verifiedAt, rule.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(e.sources.length, rule.id).toBeGreaterThan(0);
      expect(e.basis.length, rule.id).toBeGreaterThan(20);
      expect(e.repro, rule.id).toBeTruthy();
    }
  });

  it('a rule defaults to error only with spec or client evidence that is not low confidence', () => {
    const offenders = allRules
      .filter((rule) => rule.severity === 'error')
      .filter((rule) => !['spec', 'client'].includes(rule.evidence!.category) || rule.evidence!.confidence === 'low')
      .map((rule) => rule.id);
    expect(offenders).toEqual([]);
  });

  it('no diagnostic from an unverified or heuristic rule is an error', () => {
    const weak = new Set(allRules.filter((r) => ['unverified', 'heuristic'].includes(r.evidence!.category)).map((r) => r.id));
    const tools: MCPTool[] = allRules
      .filter((r) => weak.has(r.id))
      .flatMap((r) => {
        const repro = r.evidence!.repro as unknown;
        const list = Array.isArray(repro) ? repro : [repro];
        return list.filter((t): t is MCPTool => Boolean(t && typeof t === 'object' && 'inputSchema' in (t as object)));
      })
      .map((t, i) => ({ ...t, name: `${t.name}_${i}` }));
    const diagnostics = new LintEngine(allRules, {}).lint(tools);
    const bad = diagnostics.filter((d) => weak.has(d.ruleId) && d.severity === 'error');
    expect(bad).toEqual([]);
  });

  it('each repro tool triggers its own rule', () => {
    for (const rule of allRules) {
      const repro = rule.evidence!.repro as unknown;
      if (!repro || typeof repro !== 'object' || Array.isArray(repro) || !('inputSchema' in repro)) continue;
      const diagnostics = rule.check(repro as MCPTool, { config: {} });
      expect(diagnostics.length, `${rule.id} repro did not fire`).toBeGreaterThan(0);
    }
  });
});
