import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { auditRecovery, diffRecovery, type RecoveryScenario } from '../../src/outcome/index.js';
import { serializeTools } from '../../src/snapshot/serialize.js';
import type { MCPTool } from '../../src/core/rule.js';

function fixture(name: string) {
  return JSON.parse(readFileSync(new URL('../../examples/outcome/orders/' + name + '.json', import.meta.url), 'utf8'));
}
const scenario: RecoveryScenario = fixture('scenario');
const before: MCPTool[] = fixture('before').tools;
const after: MCPTool[] = fixture('after').tools;
const both: MCPTool[] = fixture('redundant').tools;
const committed = { kind: 'field', tool: 'order_status', field: 'committed' };
const receipt = { ...committed, field: 'receipt' };

describe('recovery between contracts', () => {
  it('distinguishes all four verdicts without mutating inputs', () => {
    const original = JSON.stringify([scenario, before, after]);
    expect(diffRecovery(scenario, before, after).status).toBe('lost');
    expect(diffRecovery(scenario, after, before).status).toBe('gained');
    expect(diffRecovery(scenario, after, after).status).toBe('unrecoverable');
    expect(diffRecovery(scenario, before, both).status).toBe('preserved');
    expect(JSON.stringify([scenario, before, after])).toBe(original);
  });

  it('finds a checked repair and exhibits the unsafe retry and unresolved read loop', () => {
    const report = diffRecovery(scenario, before, after);
    expect(report.before.recovery.worstCaseSteps).toBe(2);
    expect(report.removed).toEqual([committed]);
    expect(report.after.recovery.counterexample?.steps).toEqual([
      { belief: ['absent', 'one'], responses: [
        { actionIndex: 0, observation: {}, next: 0 }, { actionIndex: 1, observation: {}, next: 1 },
      ] },
      { belief: ['duplicate', 'one'], responses: [] },
    ]);
    expect(report.repair.solutions).toEqual([{ restore: [committed], recovery: report.before.recovery }]);
  });

  it('finds all single repairs at the first winning size', () => {
    expect(diffRecovery(scenario, both, after).repair.solutions.map(s => s.restore)).toEqual([[committed], [receipt]]);
  });

  it('treats a restored tool and its original outputs as one catalogue edit', () => {
    const report = diffRecovery(scenario, before, [before[1]]);
    expect(report.repair.solutions[0].restore).toEqual([{ kind: 'tool', tool: 'order_status' }]);
    expect(report.after.available).toEqual(['create_order']);
    expect(diffRecovery(scenario, before, []).repair.solutions[0].restore).toHaveLength(2);
  });

  it('does not count a compensating action after a forbidden effect as safe', () => {
    const model = structuredClone(scenario);
    model.actions.push({ capability: 'create_order', edges: [
      { from: 'duplicate', to: 'one', observation: {} }, { from: 'one', to: 'one', observation: {} },
    ] });
    expect(diffRecovery(model, before, after).status).toBe('lost');
    expect(diffRecovery({ ...model, avoid: [] }, before, after).status).toBe('preserved');
  });

  it('refuses to infer finality from a negative read if a pending write can still land', () => {
    expect(diffRecovery(fixture('in-flight'), before, both).status).toBe('unrecoverable');
  });

  it('preserves structured outputs through the snapshot serializer', () => {
    const parsed = JSON.parse(serializeTools(before));
    expect(parsed.find((t: MCPTool) => t.name === 'order_status').outputSchema).toEqual(before[0].outputSchema);
    expect(diffRecovery(scenario, before, parsed).status).toBe('preserved');
  });

  it('rejects bad identifiers, duplicate tools, ambiguous rows and unsupported assumptions', () => {
    expect(() => diffRecovery(scenario, before, [...after, after[0]])).toThrow(/Duplicate/);
    expect(() => diffRecovery(scenario, [], [])).toThrow(/absent from both/);
    expect(() => diffRecovery({ ...scenario, avoid: ['one'] }, before, after)).toThrow(/avoid/);
    const invalid = structuredClone(scenario);
    invalid.actions[0].edges[0].observation = {};
    expect(() => diffRecovery(invalid, before, after)).toThrow(/same observation/);
    for (const patch of [{ required: ['missing'] }, { required: ['committed', 'committed'] },
      { anyOf: [] }, { properties: { committed: { type: 'number' } } }]) {
      const tools = structuredClone(before);
      Object.assign(tools[0].outputSchema!, patch);
      expect(() => diffRecovery(scenario, tools, after)).toThrow();
    }
  });
});

describe('proactive field audit', () => {
  it('isolates single fields and pairs, skipping supersets of a losing singleton', () => {
    expect(auditRecovery(scenario, before).cuts.map(c => c.hide)).toEqual([[committed]]);
    const report = auditRecovery(scenario, both);
    expect(report.cuts.map(c => c.hide)).toEqual([[committed, receipt]]);
    expect(report.evaluations).toBe(3);
    expect(report.cuts[0].recovery.guaranteed).toBe(false);
    const model = structuredClone(scenario);
    model.actions[0].edges[1].observation.receipt = 'missing';
    expect(auditRecovery(model, both).cuts.map(c => c.hide)).toEqual([[committed]]);
  });

  it('distinguishes no measurement from an already failing model', () => {
    expect(auditRecovery(scenario, after).status).toBe('unrecoverable');
    expect(auditRecovery({ ...scenario, initial: ['one'] }, after).status).toBe('no-fields');
    expect(() => auditRecovery(scenario, [before[0]])).toThrow(/Missing modeled tool/);
  });

  it('bounds combinations and labels an incomplete audit', () => {
    const model = structuredClone(scenario);
    const tools = structuredClone(both);
    for (let i = 0; i < 10; i++) {
      const name = 'other' + i;
      for (const edge of model.actions[0].edges) edge.observation[name] = false;
      tools[0].outputSchema!.properties![name] = { type: 'boolean' };
      (tools[0].outputSchema!.required as string[]).push(name);
    }
    expect(auditRecovery(model, tools)).toMatchObject({ status: 'limit', evaluations: 64 });
  });
});

// Independent oracle for this family: a retry can be selected exactly when
// the read gives the two worlds different observable bit vectors.
it('agrees with an exhaustive three-bit oracle on loss and minimal field cuts', () => {
  const keys = ['a', 'b', 'c'];
  const tools = (mask: number): MCPTool[] => [{ ...before[0], outputSchema: {
    type: 'object', properties: Object.fromEntries(keys.map(k => [k, { type: 'boolean' }])),
    required: keys.filter((_, i) => mask & (1 << i)),
  } }, before[1]];
  for (let a = 0; a < 8; a++) for (let b = 0; b < 8; b++) {
    const model = structuredClone(scenario);
    for (const [i, bits] of [a, b].entries()) {
      model.actions[0].edges[i].observation = Object.fromEntries(keys.map((k, j) => [k, !!(bits & (1 << j))]));
    }
    for (let mask = 0; mask < 8; mask++) {
      const distinct = (a ^ b) & mask;
      const diff = diffRecovery(model, tools(7), tools(mask));
      expect(diff.after.recovery.guaranteed).toBe(distinct !== 0);
      const audit = auditRecovery(model, tools(mask));
      const cut = keys.filter((_, i) => distinct & (1 << i));
      expect(audit.cuts.map(c => c.hide.map(f => f.field))).toEqual(cut.length && cut.length <= 2 ? [cut] : []);
    }
  }
});
