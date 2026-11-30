import brokenSample from '../public/examples/tools.json?raw';
import fixedSample from '../public/examples/tools-corrected.json?raw';
import { analyze, type Analysis, type Diagnostic, type Tool } from './lint-analysis';

export type SampleId = 'broken' | 'fixed';

export const samples: Record<SampleId, string> = {
  broken: brokenSample.trimEnd(),
  fixed: fixedSample.trimEnd(),
};

export function analyzeSample(id: SampleId): Analysis {
  return analyze(JSON.parse(samples[id]) as Tool[]);
}

export function summarizeDiagnostics(diagnostics: Diagnostic[]): string {
  const errors = diagnostics.filter(({ severity }) => severity === 'error').length;
  const warnings = diagnostics.filter(({ severity }) => severity === 'warning').length;
  const infos = diagnostics.filter(({ severity }) => severity === 'info').length;
  return [
    errors ? `${errors} ${errors === 1 ? 'error' : 'errors'}` : '',
    warnings ? `${warnings} ${warnings === 1 ? 'warning' : 'warnings'}` : '',
    infos ? `${infos} info` : '',
  ].filter(Boolean).join(' · ') || 'No findings';
}
