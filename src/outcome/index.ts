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
