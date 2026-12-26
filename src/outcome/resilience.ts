import { contractActions, parseScenario, type RecoveryScenario } from './diff.js';
import { recoveryGraph, verifyRecoveryStrategy, verifyRecoveryCounterexample,
  type OutcomeAction, type OutcomeEdge, type Observation } from './index.js';
import type { MCPTool } from '../core/rule.js';

export interface ResilienceOptions {
  losses?: number;
  maxCalls?: number;
  before?: readonly MCPTool[];
  forbidBlindRisk?: boolean;
}

type Model = ReturnType<typeof parseScenario>;
const tag = (state: string, left: number) => JSON.stringify([state, left]);
const untag = (state: string) => JSON.parse(state) as [string, number];

// The client sees one timeout for both a dropped request and a lost acknowledgment.
// A zero-cost finish action encodes the family of goal states in a single-goal solver.
function solveLosses(model: Model, actions: OutcomeAction[], losses: number) {
  const start = model.initial.map(s => tag(s, losses));
  const expanded = actions.map(({capability, edges}) => {
    const variants: OutcomeEdge[] = [];
    for (let left = 0; left <= losses; left++) {
      const dropped = new Set<string>();
      for (const edge of edges) {
        const from = tag(edge.from, left);
        variants.push({ from, to: tag(edge.to, left), observation: { reply: edge.observation } });
        if (!left) continue;
        if (!dropped.has(from)) {
          variants.push({ from, to: tag(edge.from, left - 1), observation: null });
          dropped.add(from);
        }
        variants.push({ from, to: tag(edge.to, left - 1), observation: null });
      }
    }
    return { capability, edges: variants };
  });
  // Empty tool names are forbidden. The terminal state cannot collide with JSON tags.
  expanded.push({ capability: '', edges: Array.from({length: losses + 1}, (_, left) =>
    ({from: tag(model.goal, left), to: '', observation: null})) });
  const enabled = expanded.map(a => a.capability);
  const result = recoveryGraph(start, '', expanded, enabled);
  const verify = result.guaranteed ? verifyRecoveryStrategy : verifyRecoveryCounterexample;
  if (!verify(start, '', expanded, enabled, result)) throw Error('Transport evidence did not verify.');
  const avoid = new Set(model.avoid);
  function node(belief: string[]) {
    const decoded = belief.map(untag);
    return { states: decoded.map(x => x[0]), lossesLeft: decoded[0][1] };
  }
  function branch(index: number, observation: Observation, next: number) {
    return { tool: actions[index].capability, outcome: observation === null ? 'timeout' : 'reply',
      ...(observation === null ? {} : { reply: (observation as { reply: Observation }).reply }), next };
  }
  if (!result.guaranteed) {
    const counterexample = result.counterexample.steps.map(step => ({
      ...node(step.belief), responses: step.responses.map(r => branch(r.actionIndex, r.observation, r.next)),
    }));
    return { worstCaseCalls: null, policy: null, counterexample };
  }
  // Remove only the artificial terminal. Keep the decision to stop at the real goal.
  const steps = result.strategy.steps.filter(s => s.actionIndex !== null);
  const ids = new Map(steps.map((s, i) => [s, i]));
  const policy = steps.map(step => {
    const index = step.actionIndex!;
    const tool = index === actions.length ? null : actions[index].capability;
    const branches = tool === null ? [] : step.branches.map(b => {
      const target = result.strategy.steps[b.next];
      const next = ids.get(target)!;
      const decision = branch(index, b.observation, next);
      if (b.observation !== null) return decision;
      const possible = new Set(node(target.belief).states);
      const witness = actions[index].edges.find(e => possible.has(e.from) && avoid.has(e.to));
      return { ...decision, blindRetryWitness: witness ? {from: witness.from, to: witness.to} : null };
    });
    return { ...node(step.belief), tool, remainingCalls: step.remainingSteps - 1, branches };
  });
  return { worstCaseCalls: result.worstCaseSteps - 1, policy, counterexample: null };
}

function analyze(model: Model, tools: readonly MCPTool[], losses: number) {
  const actions = contractActions(model, tools);
  const missing = model.actions.filter(a => !actions.some(b => b.capability === a.capability)).map(a => a.capability);
  const curve = [];
  let result;
  for (let i = 0; i <= losses; i++) {
    result = solveLosses(model, actions, i);
    curve.push({ losses: i, worstCaseCalls: result.worstCaseCalls });
    // The adversary can spend fewer than its budget. Failure is monotone.
    if (!result.policy) break;
  }
  const last = curve[curve.length - 1];
  const risks = result!.policy?.flatMap((step, index) => step.branches.flatMap(b =>
    'blindRetryWitness' in b && b.blindRetryWitness ? [{ step: index, tool: b.tool, ...b.blindRetryWitness }] : [])) ?? null;
  return { missing, curve, firstFailure: last.worstCaseCalls === null ? last.losses : null,
    blindRetryRisks: risks, ...result! };
}

/** Plan for up to N ambiguous transport failures, at any decision in a reviewed finite model. */
export function assessResilience(input: RecoveryScenario, tools: readonly MCPTool[], options: ResilienceOptions = {}) {
  const { losses = 1, maxCalls, before, forbidBlindRisk = false } = options;
  if (!Number.isInteger(losses) || losses < 0 || losses > 3) throw Error('Use 0 to 3 losses.');
  if (maxCalls !== undefined && (!Number.isSafeInteger(maxCalls) || maxCalls < 0)) throw Error('Invalid call budget.');
  const model = parseScenario(input);
  const names = new Set(model.actions.map(a => a.capability));
  if (names.size !== model.actions.length) throw Error('Use one action per capability.');
  if (model.actions.reduce((n, a) => n + a.edges.length, 0) > 512 || model.initial.length > 128)
    throw Error('Use at most 512 edges and 128 initial states.');
  const candidate = analyze(model, tools, losses);
  const baseline = before === undefined ? null : analyze(model, before, losses);
  if (candidate.missing.some(name => !baseline || baseline.missing.includes(name)))
    throw Error('A modeled tool is absent from every supplied snapshot.');
  const calls = candidate.worstCaseCalls;
  const old = baseline?.worstCaseCalls;
  const change = old === undefined ? null : old === null ? (calls === null ? 'unrecoverable' : 'gained')
    : calls === null ? 'lost' : calls > old ? 'slower' : calls < old ? 'faster' : 'preserved';
  const reasons = [];
  if (calls === null) reasons.push(candidate.firstFailure === 0 ? 'no-nominal-plan' : 'transport-loss');
  if (calls !== null && maxCalls !== undefined && calls > maxCalls) reasons.push('call-budget');
  if (forbidBlindRisk && candidate.blindRetryRisks?.length) reasons.push('blind-retry-risk');
  return {schemaVersion: 1 as const, losses, maxCalls: maxCalls ?? null, forbidBlindRisk,
    passed: !reasons.length, reasons, change, candidate, baseline};
}

export type ResilienceReport = ReturnType<typeof assessResilience>;
