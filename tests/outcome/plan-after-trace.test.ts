import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { planOutcomeTrace, verifyRecoveryCounterexample, verifyRecoveryStrategy } from '../../src/outcome/index.js';

const load = () => JSON.parse(readFileSync(new URL('../../examples/outcome/plan-after-timeout.json', import.meta.url), 'utf8'));

it('plans from both states still possible after a timeout and an empty read', () => {
  const { initial, goal, actions, available, trace } = load();
  const result = planOutcomeTrace(initial, goal, actions, available, trace);
  expect(result.assessment).toEqual({ status: 'goal-excluded', possibleStates: ['in-flight', 'zero'] });
  const recovery = result.recovery;
  if (!recovery?.guaranteed) throw new Error('Expected strategy');
  expect(recovery.worstCaseSteps).toBe(2);
  expect(recovery.strategy.steps[recovery.strategy.entry].actionIndex).toBe(3);
  expect(verifyRecoveryStrategy(result.assessment.possibleStates, goal, actions, available, recovery)).toBe(true);
});

it('provides a valid counterexample if the final-state capability is unavailable', () => {
  const { initial, goal, actions, trace } = load();
  const available = ['write', 'read'];
  const { assessment, recovery } = planOutcomeTrace(initial, goal, actions, available, trace);
  expect(recovery?.guaranteed).toBe(false);
  expect(verifyRecoveryCounterexample(assessment.possibleStates, goal, actions, available, recovery)).toBe(true);
});

it('does not deliver a strategy for a trace that disagrees with the model', () => {
  const { initial, goal, actions, available, trace } = load();
  trace[1].observation = { count: 15 };
  expect(planOutcomeTrace(initial, goal, actions, available, trace)).toEqual({
    assessment: { status: 'inconsistent-trace', reason: 'unexpected-observation', stepIndex: 1,
      possibleStates: ['in-flight', 'zero'] },
    recovery: null,
  });
});
