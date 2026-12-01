import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { planOutcomeTrace, verifyOutcomePlan } from '../../src/outcome/index.js';

const load = () => JSON.parse(readFileSync(new URL('../../examples/outcome/plan-after-timeout.json', import.meta.url), 'utf8'));
const roundTrip = (result: unknown) => JSON.parse(JSON.stringify(result));

it('verifies a saved strategy or a saved counterexample', () => {
  const { initial, goal, actions, available, trace } = load();
  const guaranteed = roundTrip(planOutcomeTrace(initial, goal, actions, available, trace));
  expect(verifyOutcomePlan(initial, goal, actions, available, trace, guaranteed)).toBe(true);
  expect(verifyOutcomePlan(initial, goal, actions, available.slice(0, -1), trace, guaranteed)).toBe(false);

  const reduced = available.slice(0, -1);
  const losing = roundTrip(planOutcomeTrace(initial, goal, actions, reduced, trace));
  expect(verifyOutcomePlan(initial, goal, actions, reduced, trace, losing)).toBe(true);
  expect(verifyOutcomePlan(initial, goal, actions, available, trace, losing)).toBe(false);
});

it('rejects a fake assessment, an altered graph or a changed trace', () => {
  const { initial, goal, actions, available, trace } = load();
  const saved = roundTrip(planOutcomeTrace(initial, goal, actions, available, trace));
  const check = (certificate: unknown) => verifyOutcomePlan(initial, goal, actions, available, trace, certificate);
  expect(check(null)).toBe(false);
  expect(check({ ...saved, assessment: { ...saved.assessment, possibleStates: ['zero'] } })).toBe(false);
  expect(check({ ...saved, assessment: { ...saved.assessment, status: 'goal-confirmed' } })).toBe(false);
  expect(check({ ...saved, recovery: { ...saved.recovery, worstCaseSteps: 1 } })).toBe(false);

  const confirmed = [...trace, { actionIndex: 3, observation: 'settled-with-write' }];
  expect(verifyOutcomePlan(initial, goal, actions, available, confirmed, saved)).toBe(false);
});

it('accepts equivalent state order but declines even its own incomplete certificate for an inconsistent trace', () => {
  const { initial, goal, actions, available, trace } = load();
  const saved = roundTrip(planOutcomeTrace(initial, goal, actions, available, trace));
  saved.assessment.possibleStates.reverse();
  expect(verifyOutcomePlan(initial, goal, actions, available, trace, saved)).toBe(true);

  trace[1].observation = { count: 15 };
  const broken = planOutcomeTrace(initial, goal, actions, available, trace);
  expect(broken.recovery).toBeNull();
  expect(verifyOutcomePlan(initial, goal, actions, available, trace, broken)).toBe(false);
});

it('rejects a proof that treats an identical acknowledgment as evidence of success', () => {
  const initial = ['pending'];
  const goal = 'done';
  const available = ['submit'];
  const trace = [{ actionIndex: 0, observation: 'ok' }];
  const success = { from: 'pending', to: goal, observation: 'ok' };
  const complete = [{ capability: 'submit', edges: [
    success, { from: 'pending', to: 'failed', observation: 'ok' },
  ] }];
  const optimistic = [{ capability: 'submit', edges: [success] }];
  const certificate = roundTrip(planOutcomeTrace(initial, goal, optimistic, available, trace));
  expect(certificate.assessment.status).toBe('goal-confirmed');
  expect(verifyOutcomePlan(initial, goal, complete, available, trace, certificate)).toBe(false);

  const counterexample = roundTrip(planOutcomeTrace(initial, goal, complete, available, trace));
  expect(counterexample.assessment).toEqual({ status: 'undetermined', possibleStates: ['done', 'failed'] });
  expect(counterexample.recovery.guaranteed).toBe(false);
  expect(verifyOutcomePlan(initial, goal, complete, available, trace, counterexample)).toBe(true);
});
