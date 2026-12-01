import { describe, expect, it } from 'vitest';
import { assessOutcomeTrace, type ObservedAction, type OutcomeAction } from '../../src/outcome/index.js';

const actions: OutcomeAction[] = [
  { capability: 'write', edges: [
    { from: 'draft', to: 'saved', observation: 'ACK' },
    { from: 'draft', to: 'draft', observation: 'ACK' },
  ] },
  { capability: 'read', edges: [
    { from: 'draft', to: 'draft', observation: { id: 'a', exists: false } },
    { from: 'saved', to: 'saved', observation: { id: 'a', exists: true } },
  ] },
  { capability: 'read', edges: ['draft', 'saved'].map(from => ({ from, to: from, observation: 'online' })) },
  { capability: 'remove', edges: [{ from: 'saved', to: 'draft', observation: null }] },
];
const enabled = ['write', 'read', 'remove'];
const write = { actionIndex: 0, observation: 'ACK' };
const saved = { actionIndex: 1, observation: { exists: true, id: 'a' } };
const absent = { actionIndex: 1, observation: { exists: false, id: 'a' } };
const replay = (...trace: ObservedAction[]) => assessOutcomeTrace(['draft'], 'saved', actions, enabled, trace);

describe('observed outcome trace', () => {
  it('distinguishes an ACK, a generic health check, and a read of the actual record', () => {
    expect(replay()).toEqual({ status: 'goal-excluded', possibleStates: ['draft'] });
    expect(replay(write)).toEqual({ status: 'undetermined', possibleStates: ['draft', 'saved'] });
    expect(replay(write, { actionIndex: 2, observation: 'online' })).toEqual(replay(write));
    expect(replay(write, saved)).toEqual({ status: 'goal-confirmed', possibleStates: ['saved'] });
    expect(replay(write, absent)).toEqual({ status: 'goal-excluded', possibleStates: ['draft'] });
  });

  it('uses the entire prefix and the exact action sharing a capability', () => {
    for (const trace of [[write, absent, saved], [write, saved, { actionIndex: 2, observation: saved.observation }]]) {
      const result = replay(...trace);
      expect(result).toMatchObject({ status: 'inconsistent-trace', stepIndex: 2, reason: 'unexpected-observation' });
      expect(result.possibleStates).toEqual(trace[1] === absent ? ['draft'] : ['saved']);
    }
  });

  it('keeps the previous belief on an unjustified action', () => {
    const remove = { actionIndex: 3, observation: null };
    expect(replay(write, remove)).toEqual({ status: 'inconsistent-trace', reason: 'action-not-applicable',
      possibleStates: ['draft', 'saved'], stepIndex: 1 });
    expect(assessOutcomeTrace(['saved'], 'saved', actions, ['read'], [remove])).toEqual({
      status: 'inconsistent-trace', reason: 'missing-capability', possibleStates: ['saved'], stepIndex: 0 });
    expect(replay({ actionIndex: 99, observation: null })).toMatchObject({ reason: 'unknown-action', stepIndex: 0 });
  });

  it('evaluates the goal at the end even when an earlier state reached it', () => {
    expect(replay(write, saved, { actionIndex: 3, observation: null })).toEqual({
      status: 'goal-excluded', possibleStates: ['draft'] });
  });

  it('rejects malformed input and deduplicates the initial states', () => {
    expect(() => replay({ actionIndex: 1, observation: NaN })).toThrow(TypeError);
    expect(() => replay({ actionIndex: 0 } as ObservedAction)).toThrow(TypeError);
    expect(assessOutcomeTrace(['saved', 'saved'], 'saved', [], [], [])).toEqual({
      status: 'goal-confirmed', possibleStates: ['saved'] });
  });
});
