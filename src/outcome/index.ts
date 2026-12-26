// An observation contains only information visible to the agent.
export type Observation =
  | null | boolean | number | string
  | readonly Observation[]
  | { readonly [key: string]: Observation };

export interface OutcomeEdge {
  readonly from: string;
  readonly to: string;
  readonly observation: Observation;
}

export interface OutcomeAction {
  readonly capability: string;
  readonly edges: readonly OutcomeEdge[];
}

/** An action selected from the supplied catalogue and the reply observed by the agent. */
export interface ObservedAction {
  readonly actionIndex: number;
  readonly observation: Observation;
}

export type OutcomeTraceAssessment =
  | { status: 'goal-confirmed' | 'goal-excluded' | 'undetermined'; possibleStates: string[] }
  | {
      status: 'inconsistent-trace';
      reason: 'unknown-action' | 'missing-capability' | 'action-not-applicable' | 'unexpected-observation';
      stepIndex: number;
      /** States after the longest consistent prefix, before stepIndex. */
      possibleStates: string[];
    };

interface ObservationBranch {
  observation: Observation;
  next: number;
}

export interface StrategyStep {
  belief: string[];
  actionIndex: number | null;
  remainingSteps: number;
  branches: ObservationBranch[];
}

export interface CounterexampleStep {
  belief: string[];
  responses: (ObservationBranch & { actionIndex: number })[];
}

interface Graph<Step> {
  entry: number;
  steps: Step[];
}

export type RecoveryGraph =
  | { guaranteed: true; worstCaseSteps: number; strategy: Graph<StrategyStep>; counterexample: null }
  | { guaranteed: false; worstCaseSteps: null; strategy: null; counterexample: Graph<CounterexampleStep> };

export interface CapabilityChanges {
  status: 'already-guaranteed' | 'found' | 'not-found-within-two' | 'evaluation-limit';
  solutions: string[][];
  evaluations: number;
}

function observationKey(value: Observation, ancestors = new Set<object>()): string {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number' && Number.isFinite(value)) return JSON.stringify(value);
  if (typeof value !== 'object') throw new TypeError('Observations must be JSON values.');
  if (ancestors.has(value)) throw new TypeError('Observations must be acyclic JSON values.');
  ancestors.add(value);
  let key: string;
  if (Array.isArray(value)) {
    key = '[' + Array.from(value, element => observationKey(element, ancestors)).join(',') + ']';
  } else {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== null && Object.getPrototypeOf(prototype) !== null) throw new TypeError('Expected a JSON object.');
    const record = value as { readonly [key: string]: Observation };
    const entries = Object.keys(record).sort().map(name =>
      JSON.stringify(name) + ':' + observationKey(record[name], ancestors));
    key = '{' + entries.join(',') + '}';
  }
  ancestors.delete(value);
  return key;
}

interface Choice {
  actionIndex: number;
  branches: { observation: Observation; belief: string }[];
}

const beliefKey = (states: readonly string[]) => JSON.stringify([...new Set(states)].sort());

interface PreparedAction {
  capability: string;
  edges: (OutcomeEdge & { observationKey: string })[];
}

function prepareModel(
  initial: readonly string[], goal: string, actions: readonly OutcomeAction[], available: readonly string[],
): PreparedAction[] {
  if (!Array.isArray(initial) || !Array.isArray(available) || !Array.isArray(actions)) {
    throw new TypeError('Initial states, available capabilities and actions must be arrays.');
  }
  if (!initial.length) throw new RangeError('At least one initial state is required.');
  if (typeof goal !== 'string' || [...initial, ...available].some(id => typeof id !== 'string')) {
    throw new TypeError('States and capabilities must be strings.');
  }
  return Array.from(actions, (action: OutcomeAction) => {
    if (!action || typeof action.capability !== 'string' || !Array.isArray(action.edges)) {
      throw new TypeError('Each action needs a capability and an array of edges.');
    }
    return {
      capability: action.capability,
      edges: Array.from(action.edges, (edge: OutcomeEdge) => {
        if (!edge || typeof edge.from !== 'string' || typeof edge.to !== 'string') {
          throw new TypeError('Edge endpoints must be string state identifiers.');
        }
        return { ...edge, observationKey: observationKey(edge.observation) };
      }),
    };
  });
}

function successors(states: readonly string[], action: PreparedAction, actionIndex: number): Choice | undefined {
  if (!states.every(state => action.edges.some(edge => edge.from === state))) return;
  const groups = new Map<string, { observation: Observation; states: string[] }>();
  for (const edge of action.edges) {
    if (!states.includes(edge.from)) continue;
    const key = edge.observationKey;
    const group = groups.get(key) ?? { observation: edge.observation, states: [] };
    group.states.push(edge.to);
    groups.set(key, group);
  }
  return {
    actionIndex,
    branches: [...groups.values()].map(group => ({ observation: group.observation, belief: beliefKey(group.states) })),
  };
}

/**
 * Replay a supplied trace and assess the goal at the end of the trace.
 * Each action must be enabled and defined in every state that was possible before it.
 */
export function assessOutcomeTrace(
  initial: readonly string[], goal: string, actions: readonly OutcomeAction[], available: readonly string[],
  trace: readonly ObservedAction[],
): OutcomeTraceAssessment {
  const prepared = prepareModel(initial, goal, actions, available);
  if (!Array.isArray(trace)) throw new TypeError('The trace must be an array.');
  let possibleStates = [...new Set(initial)].sort();
  for (const [stepIndex, event] of trace.entries()) {
    if (!isRecord(event) || !Number.isInteger(event.actionIndex) || !('observation' in event)) {
      throw new TypeError('Each trace event needs an integer actionIndex and a JSON observation.');
    }
    const observed = observationKey(event.observation as Observation);
    const before = { status: 'inconsistent-trace' as const, stepIndex, possibleStates };
    if (!isIndex(event.actionIndex, prepared.length)) return { ...before, reason: 'unknown-action' };
    const action = prepared[event.actionIndex];
    if (!available.includes(action.capability)) return { ...before, reason: 'missing-capability' };
    const choice = successors(possibleStates, action, event.actionIndex);
    if (!choice) return { ...before, reason: 'action-not-applicable' };
    const branch = choice.branches.find(branch => observationKey(branch.observation) === observed);
    if (!branch) return { ...before, reason: 'unexpected-observation' };
    possibleStates = JSON.parse(branch.belief);
  }

  if (!possibleStates.includes(goal)) return { status: 'goal-excluded', possibleStates };
  const status = possibleStates.length === 1 ? 'goal-confirmed' : 'undetermined';
  return { status, possibleStates };
}

/**
 * Replay a recorded trace and plan from every state still consistent with it.
 * An inconsistent trace has no recovery graph because its last valid prefix
 * may not describe the current situation.
 */
export function planOutcomeTrace(
  initial: readonly string[], goal: string, actions: readonly OutcomeAction[], available: readonly string[],
  trace: readonly ObservedAction[],
): { assessment: OutcomeTraceAssessment; recovery: RecoveryGraph | null } {
  const assessment = assessOutcomeTrace(initial, goal, actions, available, trace);
  const recovery = assessment.status === 'inconsistent-trace'
    ? null
    : recoveryGraph(assessment.possibleStates, goal, actions, available);
  return { assessment, recovery };
}

// Assign step indices only to beliefs reachable by this strategy or counterexample.
function buildGraph<Step>(start: string, step: (belief: string, index: (next: string) => number) => Step): Graph<Step> {
  const beliefs = [start];
  const indices = new Map([[start, 0]]);
  function index(next: string): number {
    const existing = indices.get(next);
    if (existing !== undefined) return existing;
    const added = beliefs.length;
    indices.set(next, added);
    beliefs.push(next);
    return added;
  }
  const steps: Step[] = [];
  for (const belief of beliefs) steps.push(step(belief, index));
  return { entry: 0, steps };
}

/** Decide whether one finite observation-based policy guarantees the goal under all declared outcomes. */
export function recoveryGraph(
  initial: readonly string[], goal: string, actions: readonly OutcomeAction[], available: readonly string[],
): RecoveryGraph {
  return solve(initial, goal, prepareModel(initial, goal, actions, available), available);
}

function solve(
  initial: readonly string[], goal: string, actions: readonly PreparedAction[], available: readonly string[],
): RecoveryGraph {
  const start = beliefKey(initial);
  const pending = [start];
  const seen = new Set(pending);
  const depth = new Map<string, number>();
  const options = new Map<string, Choice[]>();
  const policy = new Map<string, Choice>();
  const enabled = actions.map((action, index) => ({ action, index }))
    .filter(({ action }) => available.includes(action.capability));

  for (const belief of pending) {
    const states: string[] = JSON.parse(belief);
    if (states.every(state => state === goal)) {
      depth.set(belief, 0);
      continue;
    }
    const choices: Choice[] = [];
    for (const { action, index } of enabled) {
      const choice = successors(states, action, index);
      if (!choice) continue;
      choices.push(choice);
      for (const branch of choice.branches) {
        if (seen.has(branch.belief)) continue;
        if (seen.size >= 4096) throw new RangeError('Exceeded 4096 reachable beliefs.');
        seen.add(branch.belief);
        pending.push(branch.belief);
      }
    }
    options.set(belief, choices);
  }

  // A rank only depends on strictly earlier ranks, including for nondeterministic actions.
  for (let rank = 1; ; rank++) {
    const ready = new Map<string, Choice>();
    for (const [belief, choices] of options) {
      if (depth.has(belief)) continue;
      const winning = choices.find(choice => choice.branches.every(branch => depth.has(branch.belief)));
      if (winning) ready.set(belief, winning);
    }
    if (ready.size === 0) break;
    for (const [belief, choice] of ready) {
      depth.set(belief, rank);
      policy.set(belief, choice);
    }
  }

  const worstCaseSteps = depth.get(start);
  if (worstCaseSteps !== undefined) {
    const strategy = buildGraph<StrategyStep>(start, (belief, index) => {
      const action = policy.get(belief);
      return {
        belief: JSON.parse(belief), remainingSteps: depth.get(belief)!,
        actionIndex: action?.actionIndex ?? null,
        branches: (action?.branches ?? []).map(branch => ({ observation: branch.observation, next: index(branch.belief) })),
      };
    });
    return { guaranteed: true, worstCaseSteps, strategy, counterexample: null };
  }
  const counterexample = buildGraph<CounterexampleStep>(start, (belief, index) => ({
    belief: JSON.parse(belief),
    responses: options.get(belief)!.map(choice => {
      // Each applicable action has at least one successor outside the winning set.
      const witness = choice.branches.find(branch => !depth.has(branch.belief))!;
      return { actionIndex: choice.actionIndex, observation: witness.observation, next: index(witness.belief) };
    }),
  }));
  return { guaranteed: false, worstCaseSteps: null, strategy: null, counterexample };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isIndex = (value: unknown, length: number): value is number =>
  Number.isInteger(value) && (value as number) >= 0 && (value as number) < length;

/**
 * Check a stored positive `recoveryGraph` result, parsed from JSON, against this exact model.
 * Returns false for a negative result, a malformed certificate, or one that does not correspond to the model.
 * Accepts any valid policy with strict ranks, not only the solver's own or an optimal one.
 */
export function verifyRecoveryStrategy(
  initial: readonly string[], goal: string, actions: readonly OutcomeAction[], available: readonly string[],
  certificate: unknown,
): boolean {
  const prepared = prepareModel(initial, goal, actions, available);
  try {
    return checkStrategy(initial, goal, prepared, available, certificate);
  } catch {
    return false;
  }
}

function certificateBelief(value: unknown): string[] | undefined {
  if (!Array.isArray(value) || !value.length) return;
  for (const state of value) if (typeof state !== 'string') return;
  if (new Set(value).size !== value.length) return;
  return value;
}

interface CheckedStep {
  states: string[];
  key: string;
  actionIndex: number | null;
  rank: number;
  branches: unknown[];
}

function checkStrategy(
  initial: readonly string[], goal: string, actions: readonly PreparedAction[], available: readonly string[],
  certificate: unknown,
): boolean {
  if (!isRecord(certificate) || certificate.guaranteed !== true || certificate.counterexample !== null) return false;
  const strategy = certificate.strategy;
  if (!isRecord(strategy) || !Array.isArray(strategy.steps)) return false;
  const raw: unknown[] = strategy.steps;
  const entry = strategy.entry;
  if (raw.length < 1 || raw.length > 4096 || !isIndex(entry, raw.length)) return false;

  const keys = new Set<string>();
  const steps: CheckedStep[] = [];
  for (const step of raw) {
    if (!isRecord(step) || !Array.isArray(step.belief) || !Array.isArray(step.branches)) return false;
    const states = certificateBelief(step.belief);
    if (!states) return false;
    const key = beliefKey(states);
    if (keys.has(key)) return false;
    keys.add(key);
    // Every step must be reachable (checked below), so n = raw.length. Ranks strictly decrease
    // along every path to a terminal, so no valid rank exceeds n - 1. Enforcing this also keeps
    // `deepest + 1` exact; near 2 ** 53 it rounds and a self-loop would pass the rank check.
    const rank = step.remainingSteps;
    if (!Number.isInteger(rank) || (rank as number) < 0 || (rank as number) > raw.length - 1) return false;
    const actionIndex = step.actionIndex;
    if (actionIndex !== null && !isIndex(actionIndex, actions.length)) return false;
    steps.push({
      states, key, actionIndex: actionIndex as number | null, rank: rank as number,
      branches: step.branches,
    });
  }
  if (steps[entry].key !== beliefKey(initial) || certificate.worstCaseSteps !== steps[entry].rank) return false;

  const reached = new Set([entry]);
  const queue = [entry];
  for (const index of queue) {
    const step = steps[index];
    const atGoal = step.states.length === 1 && step.states[0] === goal;
    if (step.actionIndex === null) {
      if (!atGoal || step.rank !== 0 || step.branches.length) return false;
      continue;
    }
    if (atGoal) return false;
    const action = actions[step.actionIndex];
    if (!available.includes(action.capability)) return false;
    const choice = successors(step.states, action, step.actionIndex);
    if (!choice || step.branches.length !== choice.branches.length) return false;
    const expected = new Map(choice.branches.map(branch => [observationKey(branch.observation), branch.belief]));
    const matched = new Set<string>();
    let deepest = 0;
    for (const branch of step.branches) {
      if (!isRecord(branch) || !('observation' in branch) || !isIndex(branch.next, steps.length)) return false;
      const observation = observationKey(branch.observation as Observation);
      const next = steps[branch.next];
      if (matched.has(observation) || expected.get(observation) !== next.key) return false;
      matched.add(observation);
      deepest = Math.max(deepest, next.rank);
      if (!reached.has(branch.next)) {
        reached.add(branch.next);
        queue.push(branch.next);
      }
    }
    if (step.rank !== deepest + 1) return false;
  }
  return reached.size === steps.length;
}

/** Verify a saved losing graph against the model, including cycles and dead ends. */
export function verifyRecoveryCounterexample(
  initial: readonly string[], goal: string, actions: readonly OutcomeAction[], available: readonly string[],
  certificate: unknown,
): boolean {
  const prepared = prepareModel(initial, goal, actions, available);
  try {
    return checkCounterexample(initial, goal, prepared, available, certificate);
  } catch {
    return false;
  }
}

function checkCounterexample(
  initial: readonly string[], goal: string, actions: readonly PreparedAction[], available: readonly string[],
  certificate: unknown,
): boolean {
  if (!isRecord(certificate) || certificate.guaranteed !== false ||
      certificate.strategy !== null || certificate.worstCaseSteps !== null) return false;
  const graph = certificate.counterexample;
  if (!isRecord(graph) || !Array.isArray(graph.steps)) return false;
  const raw: unknown[] = graph.steps;
  if (!raw.length || raw.length > 4096 || !isIndex(graph.entry, raw.length)) return false;

  const seenBeliefs = new Set<string>();
  const steps: { states: string[]; key: string; responses: unknown[] }[] = [];
  for (const step of raw) {
    if (!isRecord(step) || !Array.isArray(step.responses)) return false;
    const states = certificateBelief(step.belief);
    if (!states || (states.length === 1 && states[0] === goal)) return false;
    const key = beliefKey(states);
    if (seenBeliefs.has(key)) return false;
    seenBeliefs.add(key);
    steps.push({ states, key, responses: step.responses });
  }
  if (steps[graph.entry].key !== beliefKey(initial)) return false;

  const reached = new Set([graph.entry]);
  for (const index of reached) {
    const { states, responses } = steps[index];
    const byAction = new Map<number, { observation: string; next: number }>();
    for (const response of responses) {
      if (!isRecord(response) || !isIndex(response.actionIndex, actions.length) ||
          !isIndex(response.next, steps.length) || byAction.has(response.actionIndex)) return false;
      byAction.set(response.actionIndex, {
        observation: observationKey(response.observation as Observation), next: response.next,
      });
    }
    // Each action available to the agent needs one possible response inside the losing graph.
    for (const [actionIndex, action] of actions.entries()) {
      if (!available.includes(action.capability)) continue;
      const choice = successors(states, action, actionIndex);
      if (!choice) continue;
      const reply = byAction.get(actionIndex);
      if (!reply || !choice.branches.some(branch => branch.belief === steps[reply.next].key &&
          observationKey(branch.observation) === reply.observation)) return false;
      byAction.delete(actionIndex);
      reached.add(reply.next);
    }
    if (byAction.size) return false;
  }
  return reached.size === steps.length;
}

/**
 * Check a stored plan against a supplied model and observed trace.
 * A valid counterexample is a verified result even though recovery is not guaranteed.
 */
export function verifyOutcomePlan(
  initial: readonly string[], goal: string, actions: readonly OutcomeAction[], available: readonly string[],
  trace: readonly ObservedAction[], certificate: unknown,
): boolean {
  const assessment = assessOutcomeTrace(initial, goal, actions, available, trace);
  if (assessment.status === 'inconsistent-trace' || !isRecord(certificate)) return false;
  const recorded = certificate.assessment;
  if (!isRecord(recorded) || recorded.status !== assessment.status) return false;
  const states = certificateBelief(recorded.possibleStates);
  if (!states || beliefKey(states) !== beliefKey(assessment.possibleStates)) return false;
  const recovery = certificate.recovery;
  if (!isRecord(recovery)) return false;
  return recovery.guaranteed === true
    ? verifyRecoveryStrategy(assessment.possibleStates, goal, actions, available, recovery)
    : verifyRecoveryCounterexample(assessment.possibleStates, goal, actions, available, recovery);
}

function* pairs(capabilities: readonly string[]): Generator<string[]> {
  for (let i = 0; i < capabilities.length; i++) {
    for (let j = i + 1; j < capabilities.length; j++) yield [capabilities[i], capabilities[j]];
  }
}

/** Search the supplied catalogue for smallest winning additions of at most two capabilities. */
export function minimalCapabilityChanges(
  initial: readonly string[], goal: string, actions: readonly OutcomeAction[], available: readonly string[],
  { maxEvaluations = 64 }: { maxEvaluations?: number } = {},
): CapabilityChanges {
  if (!Number.isInteger(maxEvaluations) || maxEvaluations < 1 || maxEvaluations > 128) {
    throw new RangeError('maxEvaluations must be an integer from 1 to 128.');
  }
  const prepared = prepareModel(initial, goal, actions, available);
  let evaluations = 0;
  function wins(additions: string[]) {
    evaluations++;
    return solve(initial, goal, prepared, [...available, ...additions]).guaranteed;
  }
  if (wins([])) return { status: 'already-guaranteed', solutions: [[]], evaluations };
  const missing = [...new Set(actions.map(action => action.capability))].filter(cap => !available.includes(cap)).sort();
  for (const tier of [missing.map(capability => [capability]), pairs(missing)]) {
    const solutions: string[][] = [];
    for (const additions of tier) {
      if (evaluations === maxEvaluations) return { status: 'evaluation-limit', solutions, evaluations };
      if (wins(additions)) solutions.push(additions);
    }
    if (solutions.length) return { status: 'found', solutions, evaluations };
  }
  return { status: 'not-found-within-two', solutions: [], evaluations };
}

export { diffRecovery, auditRecovery, type RecoveryScenario, type RecoveryDiff, type RecoveryAudit } from './diff.js';
export { learnRecovery, checkRecordings, type RecordingConfig } from './learn.js';
export { recoveryGate } from './gate.js';
export { assessResilience, type ResilienceOptions, type ResilienceReport } from './resilience.js';
export {reviewRecovery, type ReviewOptions} from './review.js';
