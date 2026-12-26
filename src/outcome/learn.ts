import { z } from 'zod';
import { parseScenario, type RecoveryScenario } from './diff.js';

const label = z.string().regex(/^[A-Za-z0-9_.:-]{1,100}$/);
const id = z.union([z.string().min(1), z.number().int()]);
const config = z.strictObject({
  initial: z.array(label).min(1), goal: label, avoid: z.array(label).default([]),
  signals: z.array(z.strictObject({ tool: label, fields: z.array(label) })).min(1),
});
const sample = z.object({
  from: label, to: label,
  request: z.object({ jsonrpc: z.literal('2.0'), id, method: z.literal('tools/call'),
    params: z.object({ name: label }) }),
  response: z.object({ jsonrpc: z.literal('2.0'), id, error: z.never().optional(),
    result: z.object({ isError: z.literal(false).optional(),
      structuredContent: z.custom<Record<string, unknown>>(v => !!v && typeof v === 'object' && !Array.isArray(v)).optional() }) }),
});
type Row = RecoveryScenario['actions'][number]['edges'][number];
export type RecordingConfig = z.input<typeof config>;
export interface RecordedEdge { tool: string; edge: Row }

function project(raw: unknown, fields: Map<string, string[]>, index: number): RecordedEdge {
  const result = sample.safeParse(raw);
  if (!result.success || result.data.request.id !== result.data.response.id)
    throw Error('Record ' + index + ': expected a matched, successful MCP tools/call. Review errors and timeouts separately.');
  const { request, response, from, to } = result.data;
  const tool = request.params.name;
  const keys = fields.get(tool);
  if (!keys) throw Error('Record ' + index + ': unexpected tool.');
  const content = response.result.structuredContent ?? {};
  const observation = Object.fromEntries(keys.map(k => {
    const v = content[k];
    if (!Object.hasOwn(content, k) || !(v === null || typeof v === 'string' ||
      typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)))) {
      throw Error('Record ' + index + ': missing or non-scalar signal ' + k);
    }
    return [k, v];
  }));
  return { tool, edge: { from, to, observation } };
}

function signature({ from, to, observation }: Row) {
  return JSON.stringify([from, to, Object.keys(observation).sort().map(k => [k, observation[k]])]);
}

function records(raw: unknown): unknown[] {
  if (!Array.isArray(raw) || !raw.length || raw.length > 50000)
    throw Error('Supply 1 to 50000 labeled MCP exchanges.');
  return raw;
}

/** Derive a draft from independently labeled calls. No arguments or free text are copied. */
export function learnRecovery(settings: RecordingConfig, input: unknown) {
  const { initial, goal, avoid, signals } = config.parse(settings);
  const fields = new Map(signals.map(s => [s.tool, s.fields]));
  if (fields.size !== signals.length || signals.some(s => new Set(s.fields).size !== s.fields.length))
    throw Error('Duplicate tool or signal.');
  const registry = new Map(signals.map(s => [s.tool, new Map<string, Row>()]));
  const rows = records(input);
  rows.forEach((value, i) => {
    const { tool, edge } = project(value, fields, i + 1);
    registry.get(tool)!.set(signature(edge), edge);
  });
  const actions = signals.map(({ tool }) => {
    const edges = Array.from(registry.get(tool)!.values());
    if (!edges.length) throw Error('No recorded calls for ' + tool);
    return { capability: tool, edges };
  });
  const scenario = parseScenario({ initial, goal, avoid, actions });
  const states = new Set([...initial, goal, ...actions.flatMap(a => a.edges.flatMap(e => [e.from, e.to]))]);
  const gaps = actions.flatMap(a => [...states].filter(s => !avoid.includes(s) && !a.edges.some(e => e.from === s))
    .map(state => ({ tool: a.capability, state })));
  const transitions = actions.reduce((sum, a) => sum + a.edges.length, 0);
  return { status: 'review-required' as const, samples: rows.length, transitions, gaps, scenario };
}

/** A matching holdout is evidence of agreement only on those calls. */
export function checkRecordings(scenario: RecoveryScenario, input: unknown) {
  const model = parseScenario(scenario);
  const fields = new Map(model.actions.map(a => [a.capability, Object.keys(a.edges[0].observation)]));
  if (fields.size !== model.actions.length) throw Error('Use one action per recorded tool.');
  const known = new Map(model.actions.map(a => [a.capability, new Set(a.edges.map(signature))]));
  const remaining = new Map([...known].map(([tool, edges]) => [tool, new Set(edges)]));
  const rows = records(input);
  const unexpected: number[] = [];
  rows.forEach((value, i) => {
    const { tool, edge } = project(value, fields, i + 1);
    const key = signature(edge);
    if (!known.get(tool)!.has(key)) unexpected.push(i + 1);
    remaining.get(tool)!.delete(key);
  });
  const unseen = [...remaining.values()].reduce((sum, set) => sum + set.size, 0);
  return { samples: rows.length, unexpected, unseen, status: unexpected.length ? 'drift' : unseen ? 'partial' : 'matched' };
}
