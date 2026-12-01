import { describe, expect, it } from 'vitest';
import { recoveryGraph, verifyRecoveryStrategy, type OutcomeAction } from '../../src/outcome/index.js';

// Fictional greenhouse vent: either jammed or ajar, and it must end sealed.
const initial = ['jammed', 'ajar'];
const goal = 'sealed';
const actions: OutcomeAction[] = [
  { capability: 'probe', edges: [
    { from: 'jammed', to: 'jammed', observation: { latch: 'stiff' } },
    { from: 'ajar', to: 'ajar', observation: { latch: 'loose' } },
  ] },
  { capability: 'unjam', edges: [{ from: 'jammed', to: 'sealed', observation: 'clicked' }] },
  { capability: 'push', edges: [{ from: 'ajar', to: 'sealed', observation: 'clicked' }] },
  { capability: 'reboot', edges: [
    { from: 'jammed', to: 'idle', observation: 'rebooted' },
    { from: 'ajar', to: 'idle', observation: 'rebooted' },
  ] },
  { capability: 'calibrate', edges: [{ from: 'idle', to: 'ready', observation: { level: 1 } }] },
  { capability: 'seal', edges: [{ from: 'ready', to: 'sealed', observation: 'clicked' }] },
  { capability: 'override', edges: [
    { from: 'jammed', to: 'sealed', observation: 'forced' },
    { from: 'ajar', to: 'sealed', observation: 'forced' },
  ] },
];
const available = ['probe', 'unjam', 'push', 'reboot', 'calibrate', 'seal'];

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const stored = (): Json => JSON.parse(JSON.stringify(recoveryGraph(initial, goal, actions, available)));
const verify = (certificate: unknown, enabled = available, start = initial) =>
  verifyRecoveryStrategy(start, goal, actions, enabled, certificate);
const stepFor = (certificate: Json, belief: string[]) =>
  certificate.strategy.steps.find((step: Json) => JSON.stringify(step.belief) === JSON.stringify(belief));
const reverseMembers = (value: Json): Json => {
  if (Array.isArray(value)) return value.map(reverseMembers);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).reverse().map(([key, item]) => [key, reverseMembers(item)]));
};

// A slower but valid policy: reboot, calibrate, then seal. Numbered out of order on purpose.
const slowPolicy = (): Json => ({
  worstCaseSteps: 3,
  counterexample: null,
  guaranteed: true,
  strategy: { entry: 3, steps: [
    { remainingSteps: 0, belief: ['sealed'], actionIndex: null, branches: [] },
    { belief: ['ready'], actionIndex: 5, remainingSteps: 1, branches: [{ next: 0, observation: 'clicked' }] },
    { belief: ['idle'], actionIndex: 4, remainingSteps: 2, branches: [{ observation: { level: 1 }, next: 1 }] },
    { belief: ['jammed', 'ajar'], actionIndex: 3, remainingSteps: 3, branches: [{ observation: 'rebooted', next: 2 }] },
  ] },
});

describe('verifyRecoveryStrategy', () => {
  it('accepts the complete stored positive result, regardless of JSON member order', () => {
    const certificate = stored();
    expect(certificate.guaranteed).toBe(true);
    expect(certificate.worstCaseSteps).toBe(2);
    expect(verify(certificate)).toBe(true);
    expect(verify(reverseMembers(certificate))).toBe(true);
  });

  it('accepts a distinct, suboptimal policy with noncanonical numbering', () => {
    expect(verify(slowPolicy())).toBe(true);
    const relabelled = slowPolicy();
    relabelled.strategy.steps[3].branches[0].observation = 'restarted';
    expect(verify(relabelled)).toBe(false);
  });

  it('accepts an immediately reached goal as a single terminal step', () => {
    const certificate = { guaranteed: true, worstCaseSteps: 0, counterexample: null,
      strategy: { entry: 0, steps: [{ belief: ['sealed'], actionIndex: null, remainingSteps: 0, branches: [] }] } };
    expect(verifyRecoveryStrategy(['sealed', 'sealed'], goal, actions, available, certificate)).toBe(true);
    expect(verify(certificate)).toBe(false);
  });

  it('rejects a negative result', () => {
    const negative = JSON.parse(JSON.stringify(recoveryGraph(initial, goal, actions, ['probe'])));
    expect(negative.guaranteed).toBe(false);
    expect(verify(negative)).toBe(false);
    expect(verifyRecoveryStrategy(initial, goal, actions, ['probe'], negative)).toBe(false);
  });

  it('rejects malformed certificates without throwing', () => {
    const malformed: unknown[] = [
      null, undefined, 0, 'certificate', [], {}, JSON.stringify(stored()),
      { ...stored(), strategy: null },
      { ...stored(), strategy: { entry: 0, steps: [] } },
      { ...stored(), strategy: { entry: 0, steps: {} } },
      { ...stored(), strategy: { entry: 0, steps: [null] } },
    ];
    for (const certificate of malformed) expect(verify(certificate)).toBe(false);
    const missingObservation = stored();
    delete stepFor(missingObservation, ['ajar', 'jammed']).branches[0].observation;
    expect(verify(missingObservation)).toBe(false);
  });

  it('still throws for an invalid model', () => {
    expect(() => verifyRecoveryStrategy([], goal, actions, available, stored())).toThrow(RangeError);
    expect(() => verifyRecoveryStrategy(initial, goal, [null as unknown as OutcomeAction], available, stored()))
      .toThrow(TypeError);
  });

  it('rejects a certificate for a different model', () => {
    expect(verify(stored(), available, ['jammed'])).toBe(false);
    expect(verify(stored(), available.filter(capability => capability !== 'unjam'))).toBe(false);
    expect(verifyRecoveryStrategy(initial, 'open', actions, available, stored())).toBe(false);
  });

  it('only accepts an action that is enabled', () => {
    const certificate = { guaranteed: true, worstCaseSteps: 1, counterexample: null, strategy: { entry: 1, steps: [
      { belief: ['sealed'], actionIndex: null, remainingSteps: 0, branches: [] },
      { belief: ['ajar', 'jammed'], actionIndex: 6, remainingSteps: 1, branches: [{ observation: 'forced', next: 0 }] },
    ] } };
    expect(verify(certificate)).toBe(false);
    expect(verify(certificate, [...available, 'override'])).toBe(true);
  });

  const corruptions: [string, (certificate: Json) => void][] = [
    ['envelope without guaranteed', c => { delete c.guaranteed; }],
    ['envelope with a counterexample', c => { c.counterexample = { entry: 0, steps: [] }; }],
    ['envelope without counterexample', c => { delete c.counterexample; }],
    ['worstCaseSteps differs from the entry rank', c => { c.worstCaseSteps = 3; }],
    ['worstCaseSteps as text', c => { c.worstCaseSteps = '2'; }],
    ['entry out of range', c => { c.strategy.entry = c.strategy.steps.length; }],
    ['fractional entry', c => { c.strategy.entry = 0.5; }],
    ['entry points at a non-initial belief', c => {
      c.strategy.entry = c.strategy.steps.indexOf(stepFor(c, ['jammed']));
      c.worstCaseSteps = 1;
    }],
    ['next out of range', c => { stepFor(c, ['jammed']).branches[0].next = 99; }],
    ['branch next as text', c => { stepFor(c, ['jammed']).branches[0].next = '3'; }],
    ['missing observation alternative', c => { stepFor(c, ['ajar', 'jammed']).branches.pop(); }],
    ['extra observation alternative', c => {
      const entry = stepFor(c, ['ajar', 'jammed']);
      entry.branches.push({ observation: { latch: 'gone' }, next: entry.branches[0].next });
    }],
    ['duplicated observation alternative', c => {
      const entry = stepFor(c, ['ajar', 'jammed']);
      entry.branches[1] = { ...entry.branches[0] };
    }],
    ['altered observation', c => { stepFor(c, ['ajar', 'jammed']).branches[0].observation = { latch: 'firm' }; }],
    ['swapped successor beliefs', c => {
      const [first, second] = stepFor(c, ['ajar', 'jammed']).branches;
      [first.next, second.next] = [second.next, first.next];
    }],
    ['inapplicable action', c => { stepFor(c, ['jammed']).actionIndex = 2; }],
    ['action index out of range', c => { stepFor(c, ['jammed']).actionIndex = 7; }],
    ['fractional action index', c => { stepFor(c, ['jammed']).actionIndex = 1.5; }],
    ['terminal step before the goal', c => {
      Object.assign(stepFor(c, ['jammed']), { actionIndex: null, remainingSteps: 0, branches: [] });
    }],
    ['terminal goal with a branch', c => { stepFor(c, ['sealed']).branches.push({ observation: 'clicked', next: 0 }); }],
    ['terminal goal with a positive rank', c => { stepFor(c, ['sealed']).remainingSteps = 1; }],
    ['action taken at the goal', c => {
      Object.assign(stepFor(c, ['sealed']), { actionIndex: 1, remainingSteps: 1 });
    }],
    ['loose rank on a selected action', c => { stepFor(c, ['ajar', 'jammed']).remainingSteps = 3; c.worstCaseSteps = 3; }],
    ['rank not above its child', c => { stepFor(c, ['jammed']).remainingSteps = 0; }],
    ['negative rank', c => { stepFor(c, ['sealed']).remainingSteps = -1; }],
    ['self-loop with a rank', c => {
      const jammed = stepFor(c, ['jammed']);
      Object.assign(jammed, { actionIndex: 0, branches: [{ observation: { latch: 'stiff' }, next: c.strategy.steps.indexOf(jammed) }] });
    }],
    ['repeated state inside a belief', c => { stepFor(c, ['ajar', 'jammed']).belief = ['ajar', 'jammed', 'ajar']; }],
    ['empty belief', c => { stepFor(c, ['sealed']).belief = []; }],
    ['non-string state', c => { stepFor(c, ['sealed']).belief = [7]; }],
    ['belief that is not an array', c => { stepFor(c, ['sealed']).belief = 'sealed'; }],
    ['duplicate step belief', c => { c.strategy.steps.push({ ...stepFor(c, ['sealed']) }); }],
    ['unreachable extra step', c => {
      c.strategy.steps.push({ belief: ['ready'], actionIndex: 5, remainingSteps: 1,
        branches: [{ observation: 'clicked', next: c.strategy.steps.indexOf(stepFor(c, ['sealed'])) }] });
    }],
  ];

  it.each(corruptions)('rejects %s', (_name, corrupt) => {
    const certificate = stored();
    corrupt(certificate);
    expect(verify(certificate)).toBe(false);
  });

  it('rejects a self-loop whose rank is too large for exact arithmetic', () => {
    // Fictional idle loop: waiting never leaves idle, and the goal "ok" cannot be reached.
    const loop: OutcomeAction[] = [{ capability: 'wait', edges: [{ from: 'idle', to: 'idle', observation: null }] }];
    expect(recoveryGraph(['idle'], 'ok', loop, ['wait']).guaranteed).toBe(false);
    const huge = 2 ** 53;
    expect(huge + 1).toBe(huge);
    const certificate = { guaranteed: true, worstCaseSteps: huge, counterexample: null, strategy: { entry: 0, steps: [
      { belief: ['idle'], actionIndex: 0, remainingSteps: huge, branches: [{ observation: null, next: 0 }] },
    ] } };
    expect(verifyRecoveryStrategy(['idle'], 'ok', loop, ['wait'], certificate)).toBe(false);
  });

  it('bounds certificates at 4096 steps', () => {
    // Fictional relay of n stations: action i moves the token from station i to station i + 1.
    const relay = (length: number) => {
      const chain: OutcomeAction[] = Array.from({ length: length - 1 }, (_, i) => ({
        capability: 'pass', edges: [{ from: `station-${i}`, to: `station-${i + 1}`, observation: 'passed' }],
      }));
      const steps = Array.from({ length }, (_, i) => i === length - 1
        ? { belief: [`station-${i}`], actionIndex: null, remainingSteps: 0, branches: [] }
        : { belief: [`station-${i}`], actionIndex: i, remainingSteps: length - 1 - i,
          branches: [{ observation: 'passed', next: i + 1 }] });
      const certificate = { guaranteed: true, worstCaseSteps: length - 1, counterexample: null,
        strategy: { entry: 0, steps } };
      return verifyRecoveryStrategy(['station-0'], `station-${length - 1}`, chain, ['pass'], certificate);
    };
    expect(relay(4096)).toBe(true);
    expect(relay(4097)).toBe(false);
  });
});
