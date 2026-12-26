import { z } from 'zod';
import {
  recoveryGraph, verifyRecoveryStrategy, verifyRecoveryCounterexample,
  type OutcomeAction, type RecoveryGraph,
} from './index.js';
import type { MCPTool } from '../core/rule.js';

const identifier = z.string().refine(s => s.trim().length > 0 && s.trim() === s);
const scalar = z.union([z.string(), z.boolean(), z.number().finite(), z.null()]);
type Signal = z.infer<typeof scalar>;
const record = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

// Keep JSON keys intact, including "__proto__". Values are observations of
// the underlying system, before the two contracts hide optional fields.
const facts = z.custom<Record<string, Signal>>(v => record(v) &&
  Object.entries(v).every(([key, value]) => key.length > 0 && scalar.safeParse(value).success),
  'Observations must be flat objects with scalar JSON values.');

const scenarioSchema = z.strictObject({
  initial: z.array(identifier).min(1),
  goal: identifier,
  avoid: z.array(identifier).default([]),
  actions: z.array(z.strictObject({
    capability: identifier,
    edges: z.array(z.strictObject({ from: identifier, to: identifier, observation: facts })).min(1),
  })).min(1),
});
export type RecoveryScenario = z.input<typeof scenarioSchema>;
type Model = z.output<typeof scenarioSchema>;
type Change = { tool: string; kind: 'tool' } | { tool: string; kind: 'field'; field: string };
type Surface = Map<string, Set<string>>;
type Result = { available: string[]; recovery: RecoveryGraph };
type Repair = { restore: Change[]; recovery: RecoveryGraph };
export interface RecoveryDiff {
  schemaVersion: 1;
  status: 'lost' | 'preserved' | 'gained' | 'unrecoverable';
  before: Result;
  after: Result;
  removed: Change[];
  added: Change[];
  repair: {
    status: 'not-needed' | 'no-baseline' | 'found' | 'limit' | 'not-found-within-two';
    evaluations: number;
    solutions: Repair[];
  };
}

export function parseScenario(scenario: RecoveryScenario): Model {
  const model = scenarioSchema.parse(scenario);
  if (model.avoid.includes(model.goal) || model.initial.some(s => model.avoid.includes(s))) {
    throw new Error('The initial states and goal must be outside avoid.');
  }
  for (const action of model.actions) {
    const keys = JSON.stringify(Object.keys(action.edges[0].observation).sort());
    for (const edge of action.edges) {
      if (JSON.stringify(Object.keys(edge.observation).sort()) !== keys) {
        throw new Error('Use the same observation keys on every edge of an action.');
      }
    }
  }
  return model;
}

function indexTools(tools: readonly MCPTool[]) {
  if (!Array.isArray(tools)) throw new TypeError('Expected a tool list.');
  const result = new Map<string, MCPTool>();
  for (const tool of tools) {
    if (!tool || !identifier.safeParse(tool.name).success || !record(tool.inputSchema)) {
      throw new TypeError('Expected a tool name and inputSchema object.');
    }
    if (result.has(tool.name)) throw new Error('Duplicate tool name: ' + tool.name);
    result.set(tool.name, tool);
  }
  return result;
}

const metadata = ['title', 'description', '$comment', 'examples', 'default', 'deprecated', 'readOnly', 'writeOnly'];
function limitedKeys(schema: Record<string, unknown>, allowed: string[]) {
  for (const key of Object.keys(schema)) {
    if (!allowed.includes(key) && !metadata.includes(key)) {
      throw new Error('Unsupported output schema keyword: ' + key);
    }
  }
}

function validateFact(schema: unknown, value: Signal) {
  if (!record(schema)) throw new TypeError('Expected a scalar field schema.');
  limitedKeys(schema, ['type', 'enum', 'const']);
  const matches = schema.type === 'integer' ? Number.isInteger(value)
    : schema.type === (value === null ? 'null' : typeof value);
  if (!matches || ('const' in schema && schema.const !== value) ||
      ('enum' in schema && (!Array.isArray(schema.enum) || !schema.enum.includes(value)))) {
    throw new Error('A modeled observation conflicts with its declared scalar type, enum or const.');
  }
}

// Only facts guaranteed by this version are visible to the policy.
function surface(model: Model, tools: Map<string, MCPTool>): Surface {
  const view: Surface = new Map();
  for (const action of model.actions) {
    const tool = tools.get(action.capability);
    if (!tool) continue;
    const visible = view.get(tool.name) ?? new Set<string>();
    view.set(tool.name, visible);
    const schema = tool.outputSchema;
    const fields = Object.keys(action.edges[0].observation).sort();
    if (!fields.length || schema === undefined) continue;
    if (!record(schema) || schema.type !== 'object') throw new Error('Expected object outputSchema.');
    limitedKeys(schema, ['type', 'properties', 'required', 'additionalProperties', '$schema', '$id']);
    const props = schema.properties === undefined ? {} : schema.properties;
    const required = schema.required === undefined ? [] : schema.required;
    if (!record(props) || !Array.isArray(required) || new Set(required).size !== required.length ||
        required.some(k => typeof k !== 'string' || !Object.hasOwn(props, k)) ||
        (schema.additionalProperties !== undefined && typeof schema.additionalProperties !== 'boolean')) {
      throw new Error('Expected explicit output properties and a unique array of required names.');
    }
    for (const field of fields) {
      if (!Object.hasOwn(props, field)) continue;
      for (const edge of action.edges) validateFact(props[field], edge.observation[field]);
      if (required.includes(field)) visible.add(field);
    }
  }
  return view;
}

function changes(left: Surface, right: Surface): Change[] {
  const result: Change[] = [];
  for (const tool of [...left.keys()].sort()) {
    if (!right.has(tool)) result.push({ kind: 'tool', tool });
    else for (const field of [...left.get(tool)!].sort()) {
      if (!right.get(tool)!.has(field)) result.push({ kind: 'field', tool, field });
    }
  }
  return result;
}

function projectActions(model: Model, view: Surface): OutcomeAction[] {
  return model.actions.map(({ capability, edges }) => ({
    capability,
    // A forbidden state is a losing sink, even if a compensating action exists.
    edges: edges.filter(edge => !model.avoid.includes(edge.from)).map(edge => ({
      ...edge, observation: Object.fromEntries(Object.entries(edge.observation)
        .filter(([field]) => view.get(capability)?.has(field))),
    })),
  }));
}

// Internal projection shared by contract diffs and transport fault analysis.
export function contractActions(model: Model, tools: readonly MCPTool[]) {
  const view = surface(model, indexTools(tools));
  return projectActions(model, view).filter(a => view.has(a.capability));
}

function evaluate(model: Model, view: Surface): Result {
  const available = [...view.keys()].sort();
  const actions = projectActions(model, view);
  const recovery = recoveryGraph(model.initial, model.goal, actions, available);
  const verify = recovery.guaranteed ? verifyRecoveryStrategy : verifyRecoveryCounterexample;
  if (!verify(model.initial, model.goal, actions, available, recovery)) {
    throw new Error('Recovery evidence did not verify.');
  }
  return { available, recovery };
}

function repairs(model: Model, before: Surface, after: Surface, removed: Change[]): RecoveryDiff['repair'] {
  let evaluations = 0;
  const solutions: Repair[] = [];
  function* candidates(size: number): Generator<Change[]> {
    for (let i = 0; i < removed.length; i++) {
      if (size === 1) yield [removed[i]];
      else for (let j = i + 1; j < removed.length; j++) yield [removed[i], removed[j]];
    }
  }
  for (const size of [1, 2]) {
    for (const restore of candidates(size)) {
      if (evaluations >= 64) return { status: 'limit', evaluations, solutions };
      const view: Surface = new Map([...after].map(([key, fields]) => [key, new Set(fields)]));
      for (const change of restore) {
        if (change.kind === 'tool') view.set(change.tool, before.get(change.tool)!);
        else view.get(change.tool)!.add(change.field);
      }
      evaluations++;
      const { recovery } = evaluate(model, view);
      if (recovery.guaranteed) solutions.push({ restore, recovery });
    }
    if (solutions.length) return { status: 'found', evaluations, solutions };
  }
  return { status: 'not-found-within-two', evaluations, solutions };
}

/** Compare one post-incident model under two MCP tool/required-field surfaces. */
export function diffRecovery(
  scenario: RecoveryScenario, beforeTools: readonly MCPTool[], afterTools: readonly MCPTool[],
): RecoveryDiff {
  const model = parseScenario(scenario);
  const oldTools = indexTools(beforeTools);
  const newTools = indexTools(afterTools);
  for (const { capability } of model.actions) {
    if (!oldTools.has(capability) && !newTools.has(capability)) {
      throw new Error('Modeled tool absent from both snapshots: ' + capability);
    }
  }
  const oldView = surface(model, oldTools);
  const newView = surface(model, newTools);
  const before = evaluate(model, oldView);
  const after = evaluate(model, newView);
  const removed = changes(oldView, newView);
  const status = before.recovery.guaranteed
    ? after.recovery.guaranteed ? 'preserved' : 'lost'
    : after.recovery.guaranteed ? 'gained' : 'unrecoverable';
  return {
    schemaVersion: 1, status, before, after, removed, added: changes(newView, oldView),
    repair: status === 'lost' ? repairs(model, oldView, newView, removed)
      : { status: after.recovery.guaranteed ? 'not-needed' : 'no-baseline', evaluations: 0, solutions: [] },
  };
}

type Field = Extract<Change, { kind: 'field' }>;
export interface RecoveryAudit {
  schemaVersion: 1;
  status: 'complete' | 'limit' | 'unrecoverable' | 'no-fields';
  baseline: Result;
  fields: Field[];
  evaluations: number;
  cuts: { hide: Field[]; recovery: RecoveryGraph }[];
}

/** Find minimal sets of one or two observable fields whose loss defeats every policy. */
export function auditRecovery(scenario: RecoveryScenario, tools: readonly MCPTool[]): RecoveryAudit {
  const model = parseScenario(scenario);
  const catalogue = indexTools(tools);
  for (const action of model.actions) {
    if (!catalogue.has(action.capability)) throw new Error('Missing modeled tool: ' + action.capability);
  }
  const view = surface(model, catalogue);
  const baseline = evaluate(model, view);
  const fields: Field[] = baseline.available.flatMap(tool =>
    [...view.get(tool)!].sort().map(field => ({ kind: 'field' as const, tool, field })));
  const report: RecoveryAudit = {
    schemaVersion: 1, baseline, fields, evaluations: 0, cuts: [],
    status: !baseline.recovery.guaranteed ? 'unrecoverable' : fields.length ? 'complete' : 'no-fields',
  };
  if (report.status !== 'complete') return report;

  function probe(hide: Field[]) {
    const reduced = new Map([...view].map(([key, set]) => [key, new Set(set)]));
    for (const { tool, field } of hide) reduced.get(tool)!.delete(field);
    report.evaluations++;
    const { recovery } = evaluate(model, reduced);
    if (!recovery.guaranteed) report.cuts.push({ hide, recovery });
    return recovery.guaranteed;
  }

  // A pair containing a losing singleton is never inclusion-minimal.
  const surviving: Field[] = [];
  for (const field of fields) {
    if (report.evaluations === 64) return { ...report, status: 'limit' };
    if (probe([field])) surviving.push(field);
  }
  for (let i = 0; i < surviving.length; i++) {
    for (let j = i + 1; j < surviving.length; j++) {
      if (report.evaluations === 64) return { ...report, status: 'limit' };
      probe([surviving[i], surviving[j]]);
    }
  }
  return report;
}
