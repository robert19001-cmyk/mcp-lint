import { z } from 'zod';
import { assessOutcomeTrace, planOutcomeTrace, verifyOutcomePlan, type ObservedAction, type OutcomeAction } from './index.js';

// Keep each parsed JSON value intact. Recursive Zod record parsing can drop
// own keys such as "__proto__", which participate in observation matching.
const observation = z.unknown().refine(value => value !== undefined)
  .describe('The exact JSON value observed by the agent.');

export const outcomeTraceInput = z.strictObject({
  initial: z.array(z.string()).min(1).describe('States possible before the first action.'),
  goal: z.string().describe('State that satisfies the goal.'),
  actions: z.array(z.strictObject({
    capability: z.string(),
    edges: z.array(z.strictObject({ from: z.string(), to: z.string(), observation })),
  })).describe('Catalogue of actions and their possible outcomes.'),
  available: z.array(z.string()).describe('Capabilities available during the trace.'),
  trace: z.array(z.strictObject({ actionIndex: z.number().int(), observation }))
    .describe('Recorded actions by zero-based catalogue index and their observed replies.'),
});

const possibleStates = z.array(z.string()).min(1)
  .describe('States consistent with the accepted trace prefix.');

export const outcomeTraceOutput = z.object({
  assessment: z.discriminatedUnion('status', [
    z.strictObject({
      status: z.enum(['goal-confirmed', 'goal-excluded', 'undetermined']),
      possibleStates,
    }),
    z.strictObject({
      status: z.literal('inconsistent-trace'),
      reason: z.enum(['unknown-action', 'missing-capability', 'action-not-applicable', 'unexpected-observation']),
      stepIndex: z.number().int().nonnegative().describe('Zero-based index of the first inconsistent event.'),
      possibleStates,
    }),
  ]),
});

export function assessOutcomeInput(
  input: z.infer<typeof outcomeTraceInput>,
): z.infer<typeof outcomeTraceOutput>['assessment'] {
  const { initial, goal, actions, available, trace } = input;
  // The evaluator validates observations and model invariants.
  return assessOutcomeTrace(initial, goal, actions as OutcomeAction[], available, trace as ObservedAction[]);
}

export function planOutcomeInput(input: z.infer<typeof outcomeTraceInput>) {
  const { initial, goal, actions, available, trace } = input;
  return planOutcomeTrace(initial, goal, actions as OutcomeAction[], available, trace as ObservedAction[]);
}

export function verifyOutcomeInput(input: z.infer<typeof outcomeTraceInput>, certificate: unknown) {
  const { initial, goal, actions, available, trace } = input;
  if (!verifyOutcomePlan(initial, goal, actions as OutcomeAction[], available, trace as ObservedAction[], certificate)) {
    return { verified: false } as const;
  }
  // Both proof checkers require a boolean guarantee on a verified certificate.
  const { recovery } = certificate as { recovery: { guaranteed: boolean } };
  return { verified: true, guaranteed: recovery.guaranteed } as const;
}
