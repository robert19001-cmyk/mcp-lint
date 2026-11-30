import { LintEngine } from '../../src/core/engine.ts';
import { allRules } from '../../src/rules/index.ts';

export type Tool = Parameters<LintEngine['lint']>[0][number];
export type Diagnostic = Omit<ReturnType<LintEngine['lint']>[number], 'fix'>;

export interface Analysis {
  toolCount: number;
  diagnostics: Diagnostic[];
}

export type WorkerReply = { result: Analysis } | { error: string };

const engine = new LintEngine(allRules, { maxDepth: 5 });
const severityOrder = { error: 0, warning: 1, info: 2 };

export function analyze(tools: Tool[]): Analysis {
  try {
    const diagnostics = engine.lint(tools).map(({ ruleId, severity, message, toolName, path, clients }) =>
      ({ ruleId, severity, message, toolName, path, clients }),
    );
    diagnostics.sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity]);
    return { toolCount: tools.length, diagnostics };
  } catch {
    throw new Error('The engine could not read this schema. Check the types and nesting of its fields.');
  }
}
