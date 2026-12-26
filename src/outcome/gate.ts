import { auditRecovery, diffRecovery, type RecoveryScenario } from './diff.js';
import { checkRecordings } from './learn.js';
import type { MCPTool } from '../core/rule.js';

/** Offline release decision. No raw fields, state names or observations in output. */
export function recoveryGate(
  model: RecoveryScenario, before: readonly MCPTool[], candidate: readonly MCPTool[],
  holdout: unknown, risk: 'single' | 'any' = 'single',
) {
  if (risk !== 'single' && risk !== 'any') throw Error('Use single or any.');
  const result = diffRecovery(model, before, candidate);
  const evidence = checkRecordings(model, holdout);
  const available = new Set(candidate.map(t => t.name));
  const audit = model.actions.every(a => available.has(a.capability)) ? auditRecovery(model, candidate) : null;
  const reasons: string[] = [];
  if (!result.after.recovery.guaranteed) reasons.push('no-recovery-plan');
  if (evidence.status !== 'matched') reasons.push('holdout-' + evidence.status);
  if (!audit || audit.status !== 'complete') reasons.push('audit-' + (audit?.status ?? 'missing-tool'));
  const singles = audit?.status === 'complete' ? audit.cuts.filter(c => c.hide.length === 1).length : null;
  const pairs = singles === null ? null : audit!.cuts.length - singles;
  if (singles) reasons.push('critical-single');
  if (risk === 'any' && pairs) reasons.push('critical-pair');
  return {
    schemaVersion: 1, passed: reasons.length === 0, reasons, risk, status: result.status,
    worstCaseCalls: result.after.recovery.worstCaseSteps,
    holdout: { status: evidence.status, samples: evidence.samples, unexpected: evidence.unexpected.length, unseen: evidence.unseen },
    audit: { status: audit?.status ?? 'missing-tool', singles, pairs },
  };
}
