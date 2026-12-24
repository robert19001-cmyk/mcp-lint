// Shared scoring pipeline for saved snapshot files: load -> lint -> quality report.
// Used by `badge` and `rank` so both commands measure a snapshot exactly the way `check` does.

import path from 'node:path';
import { loadFile } from '../loaders/file-loader.js';
import { LintEngine } from './engine.js';
import { allRules } from '../rules/index.js';
import { loadConfig } from '../config/config.js';
import { loadPluginRules } from '../config/plugin-loader.js';
import { computeQualityReport } from './quality-score.js';
import type { BadgeGrade } from './badge.js';

export interface SnapshotScore {
  source: string;
  baseName: string;
  tools: number;
  errors: number;
  warnings: number;
  score: number;
  grade: BadgeGrade;
  measured: boolean;
}

export interface ScoreOptions {
  configPath?: string;
  ignore?: string[];
}

export async function scoreSnapshotFile(file: string, options: ScoreOptions = {}): Promise<SnapshotScore> {
  const fileConfig = await loadConfig(options.configPath);
  const config = {
    ...fileConfig,
    ignore: [...(fileConfig.ignore ?? []), ...(options.ignore ?? [])],
  };
  const pluginRules = await loadPluginRules(config);
  const engine = new LintEngine([...allRules, ...pluginRules], config);
  const tools = await loadFile(file);
  const diagnostics = engine.lint(tools);
  const report = computeQualityReport(tools, diagnostics);
  return {
    source: file,
    baseName: path.basename(file).replace(/\.json$/i, '') || 'snapshot',
    tools: tools.length,
    errors: diagnostics.filter((d) => d.severity === 'error').length,
    warnings: diagnostics.filter((d) => d.severity === 'warning').length,
    score: report.overall,
    grade: report.grade,
    measured: report.measured,
  };
}

// Two snapshot directories can hold the same file name. Keep displayed names
// unique by prefixing the parent directory, then a counter if still colliding.
export function uniqueSourceName(file: string, taken: Set<string>): string {
  const base = path.basename(file).replace(/\.json$/i, '') || 'snapshot';
  if (!taken.has(base)) {
    taken.add(base);
    return base;
  }
  const parent = path.basename(path.dirname(path.resolve(file))) || 'root';
  let candidate = `${parent}-${base}`;
  let counter = 2;
  while (taken.has(candidate)) {
    candidate = `${parent}-${base}-${counter}`;
    counter += 1;
  }
  taken.add(candidate);
  return candidate;
}