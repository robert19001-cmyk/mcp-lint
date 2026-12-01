import { describe, expect, it } from 'vitest';
import { recoveryGraph, verifyRecoveryCounterexample, type OutcomeAction } from '../../src/outcome/index.js';

const actions: OutcomeAction[] = [
  { capability: 'try', edges: [
    { from: 'pending', to: 'done', observation: 'ok' },
    { from: 'pending', to: 'pending', observation: { state: 'unknown', code: 1 } },
  ] },
  { capability: 'cancel', edges: [{ from: 'pending', to: 'stopped', observation: 'cancelled' }] },
];
const enabled = ['try', 'cancel'];
const saved = () => {
  const result = recoveryGraph(['pending'], 'done', actions, enabled);
  if (result.guaranteed) throw new Error('Expected a losing model');
  return structuredClone(result);
};
const verify = (value: unknown) => verifyRecoveryCounterexample(['pending'], 'done', actions, enabled, value);

describe('stored recovery counterexamples', () => {
  it('accepts a round trip with a cycle, a dead end, and reordered JSON keys', () => {
    const result = saved();
    result.counterexample.steps[0].responses[0].observation = { code: 1, state: 'unknown' };
    expect(verify(JSON.parse(JSON.stringify(result)))).toBe(true);
  });

  it('rejects a stale counterexample when a new action guarantees recovery', () => {
    const repair = { capability: 'repair', edges: [{ from: 'pending', to: 'done', observation: 'ok' }] };
    expect(verifyRecoveryCounterexample(['pending'], 'done', [...actions, repair], [...enabled, 'repair'], saved())).toBe(false);
  });

  it('requires exactly one real response for each applicable action', () => {
    const missing = saved();
    missing.counterexample.steps[0].responses.pop();
    expect(verify(missing)).toBe(false);
    const duplicate = saved();
    duplicate.counterexample.steps[0].responses.push(duplicate.counterexample.steps[0].responses[0]);
    expect(verify(duplicate)).toBe(false);
    const wrongTarget = saved();
    wrongTarget.counterexample.steps[0].responses[0].next = 1;
    expect(verify(wrongTarget)).toBe(false);
    const extra = saved();
    extra.counterexample.steps[1].responses.push(extra.counterexample.steps[0].responses[0]);
    expect(verify(extra)).toBe(false);
  });

  it('rejects unreachable beliefs, a goal witness, and malformed envelopes', () => {
    const result = saved();
    result.counterexample.steps.push({ belief: ['elsewhere'], responses: [] });
    expect(verify(result)).toBe(false);
    const goal = saved();
    goal.counterexample.steps[1].belief = ['done'];
    expect(verify(goal)).toBe(false);
    expect(verify({ ...saved(), worstCaseSteps: 1 })).toBe(false);
    expect(verify(null)).toBe(false);
  });

  it('agrees with enumeration of all four policies over 625 two-state models', () => {
    const states = ['pending', 'retry', 'done'];
    const variants = (from: number) => [[], [2], [from], [1 - from], [2, from]];
    for (let model = 0; model < 625; model++) {
      const transitions = Array.from({ length: 4 }, (_, i) =>
        variants(Math.floor(i / 2))[Math.floor(model / (5 ** i)) % 5]);
      const canFinish = (state: number, policy: number, steps: number): boolean => {
        if (state === 2) return true;
        if (steps === 0) return false;
        const outcomes = transitions[2 * state + ((policy >> state) & 1)];
        return outcomes.length > 0 && outcomes.every(next => canFinish(next, policy, steps - 1));
      };
      // With full observations and two non-goal states, a winning policy needs at most two moves.
      const winning = [0, 1, 2, 3].some(policy => canFinish(0, policy, 2));
      const catalogue = ['first', 'second'].map((capability, a) => ({
        capability,
        edges: [0, 1].flatMap(from => transitions[2 * from + a].map(to =>
          ({ from: states[from], to: states[to], observation: states[to] }))),
      }));
      const available = catalogue.map(action => action.capability);
      const result = recoveryGraph(['pending'], 'done', catalogue, available);
      expect(result.guaranteed, 'model ' + model).toBe(winning);
      expect(verifyRecoveryCounterexample(['pending'], 'done', catalogue, available, result),
        'certificate for model ' + model).toBe(!winning);
    }
  });

  it('includes the whole belief after outcomes with the same observation', () => {
    const ambiguous = [{ capability: 'write', edges: [
      { from: 'open', to: 'done', observation: 'timeout' },
      { from: 'open', to: 'open', observation: 'timeout' },
    ] }];
    const result = recoveryGraph(['open'], 'done', ambiguous, ['write']);
    expect(verifyRecoveryCounterexample(['open'], 'done', ambiguous, ['write'], result)).toBe(true);
    if (result.guaranteed) throw new Error('Expected a losing model');
    result.counterexample.steps[1].belief = ['open'];
    expect(verifyRecoveryCounterexample(['open'], 'done', ambiguous, ['write'], result)).toBe(false);
  });
});
