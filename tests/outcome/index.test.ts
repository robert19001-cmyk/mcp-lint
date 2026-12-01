import { describe, expect, it } from 'vitest';
import { minimalCapabilityChanges, recoveryGraph, type Observation, type OutcomeAction } from '../../src/outcome/index.js';

const initial = ['missing', 'present'];
const target = 'clean';
const repair = (state: string): OutcomeAction => ({
  capability: 'repair-' + state,
  edges: [{ from: state, to: target, observation: 'done' }],
});
const options = (first: Observation, second: Observation): OutcomeAction[] => [
  repair('missing'), repair('present'), {
    capability: 'inspect',
    edges: [
      { from: 'missing', to: 'missing', observation: first },
      { from: 'present', to: 'present', observation: second },
    ],
  },
];
const repairs = ['repair-missing', 'repair-present'];
const all = [...repairs, 'inspect'];

describe('finite-state recovery', () => {
  it('requires an initially possible state, and stops immediately when the goal is known', () => {
    expect(() => recoveryGraph([], target, [], [])).toThrow(RangeError);
    expect(() => recoveryGraph([undefined as unknown as string], target, [], [])).toThrow(TypeError);
    const result = recoveryGraph([target, target], target, [], []);
    expect(result).toMatchObject({ guaranteed: true, worstCaseSteps: 0, counterexample: null,
      strategy: { entry: 0, steps: [{ actionIndex: null, belief: [target], branches: [] }] } });
  });

  it('requires the same available action to apply to every state consistent with the observations', () => {
    const actions = options('missing', 'present');
    for (const state of initial) expect(recoveryGraph([state], target, actions, repairs).guaranteed).toBe(true);
    const result = recoveryGraph(initial, target, actions, repairs);
    expect(result).toEqual({ guaranteed: false, worstCaseSteps: null, strategy: null,
      counterexample: { entry: 0, steps: [{ belief: initial, responses: [] }] } });
  });

  it('returns an executable branching strategy with original JSON observations and catalogue indices', () => {
    const a = { code: [1, 2] }, b = { code: [2, 1] };
    const result = recoveryGraph(initial, target, options(a, b), all);
    if (!result.guaranteed) throw Error('Expected a finite strategy');
    expect(result.worstCaseSteps).toBe(2);
    const { entry, steps } = result.strategy;
    expect(steps[entry].actionIndex).toBe(2);
    expect(steps[entry].branches.map(branch => [branch.observation, steps[branch.next].actionIndex]))
      .toEqual([[a, 0], [b, 1]]);
    expect(steps.at(-1)?.actionIndex).toBeNull();
  });

  it('finds a two-step route when the direct capability is unavailable', () => {
    const actions: OutcomeAction[] = [
      { capability: 'direct', edges: [{ from: 'lost', to: 'restored', observation: 'done' }] },
      { capability: 'inspect', edges: [{ from: 'lost', to: 'located', observation: 'found' }] },
      { capability: 'repair', edges: [{ from: 'located', to: 'restored', observation: 'done' }] },
    ];
    const result = recoveryGraph(['lost'], 'restored', actions, ['inspect', 'repair']);
    if (!result.guaranteed) throw Error('Expected the available two-step strategy');
    const { entry, steps } = result.strategy;
    expect(result.worstCaseSteps).toBe(2);
    expect(steps[entry].actionIndex).toBe(1);
    expect(steps[steps[entry].branches[0].next].actionIndex).toBe(2);
    expect(recoveryGraph(['lost'], 'restored', actions, ['inspect']).guaranteed).toBe(false);
  });

  it('merges observations that differ only in nested object insertion order', () => {
    const a = [{ kind: 'ack', code: { id: 2, ok: true } }];
    const b = [{ code: { ok: true, id: 2 }, kind: 'ack' }];
    const result = recoveryGraph(initial, target, options(a, b), all);
    if (result.guaranteed) throw Error('Expected a counterexample');
    expect(result.counterexample.steps).toEqual([{ belief: initial, responses: [{ actionIndex: 2, observation: a, next: 0 }] }]);
  });

  it('can exhibit an indefinitely repeating branch even if another outcome reaches the goal', () => {
    const action = { capability: 'attempt', edges: [
      { from: 'pending', to: 'pending', observation: null }, { from: 'pending', to: target, observation: 'ok' },
    ] };
    const before = JSON.stringify(action);
    const result = recoveryGraph(['pending'], target, [action], ['attempt']);
    expect(result).toMatchObject({ guaranteed: false, counterexample: { steps: [
      { belief: ['pending'], responses: [{ actionIndex: 0, observation: null, next: 0 }] },
    ] } });
    expect(JSON.stringify(action)).toBe(before);
  });

  it('finds every smallest complementary pair and identifies exhausted budgets', () => {
    const actions = options('missing', 'present');
    actions.push({ ...actions[2], capability: 'read' });
    const available = ['repair-missing'];
    const result = minimalCapabilityChanges(initial, target, actions, available);
    expect(result).toEqual({ status: 'found', evaluations: 7,
      solutions: [['inspect', 'repair-present'], ['read', 'repair-present']] });
    expect(minimalCapabilityChanges(initial, target, actions, available, { maxEvaluations: 6 }))
      .toEqual({ status: 'evaluation-limit', evaluations: 6, solutions: [['inspect', 'repair-present']] });
    expect(minimalCapabilityChanges(initial, target, actions, []))
      .toMatchObject({ status: 'not-found-within-two', solutions: [] });
    expect(minimalCapabilityChanges([target], target, [], []))
      .toEqual({ status: 'already-guaranteed', evaluations: 1, solutions: [[]] });
    expect(() => minimalCapabilityChanges(initial, target, actions, [], { maxEvaluations: 0 })).toThrow(RangeError);
  });

  it('rejects cyclic observations and fails explicitly above the reachable-belief bound', () => {
    const cyclic: { next?: Observation } = {};
    cyclic.next = cyclic as Observation;
    expect(() => recoveryGraph(initial, target, options(cyclic as Observation, null), all)).toThrow(/acyclic/);
    const branches = Array.from({ length: 4096 }, (_, i) => ({ from: 'start', to: String(i), observation: i }));
    expect(() => recoveryGraph(['start'], target, [{ capability: 'fan', edges: branches }], ['fan'])).toThrow(/4096/);
  });
});
