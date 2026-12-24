import type { Command } from 'commander';
import { scoreSnapshotFile, uniqueSourceName } from '../../core/snapshot.js';
import type { SnapshotScore } from '../../core/snapshot.js';
import chalk from 'chalk';

export type RankSortKey = 'score' | 'errors' | 'warnings' | 'tools';

export interface RankRow {
  name: string;
  source: string;
  tools: number;
  errors: number;
  warnings: number;
  score: number;
  grade: 'A' | 'B' | 'C' | 'D' | 'F';
  measured: boolean;
}

export function rankRows(rows: RankRow[], sort: RankSortKey): RankRow[] {
  return [...rows].sort((a, b) => {
    let delta = 0;
    if (sort === 'score') delta = b.score - a.score;
    else if (sort === 'errors') delta = a.errors - b.errors;
    else if (sort === 'warnings') delta = a.warnings - b.warnings;
    else delta = b.tools - a.tools;
    if (delta !== 0) return delta;
    return a.name.localeCompare(b.name);
  });
}

export function toRankRow(scored: SnapshotScore, name: string): RankRow {
  return {
    name,
    source: scored.source,
    tools: scored.tools,
    errors: scored.errors,
    warnings: scored.warnings,
    score: scored.score,
    grade: scored.grade,
    measured: scored.measured,
  };
}

const MEDALS = ['🥇', '🥈', '🥉'];

function gradeColor(grade: string): (value: string) => string {
  if (grade === 'A') return chalk.green;
  if (grade === 'B') return chalk.cyan;
  if (grade === 'C') return chalk.yellow;
  return chalk.red;
}

export function formatRankTerminal(rows: RankRow[], sort: RankSortKey, noColor = false): string {
  if (noColor) chalk.level = 0;
  if (rows.length === 0) return 'No snapshots ranked.\n';

  const nameWidth = Math.max(6, ...rows.map((r) => r.name.length)) + 2;
  const header =
    '     ' +
    'SERVER'.padEnd(nameWidth) +
    'TOOLS'.padStart(6) +
    'ERR'.padStart(5) +
    'WARN'.padStart(6) +
    'SCORE'.padStart(7) +
    '  GRADE';
  const lines = [header, ''];

  rows.forEach((row, index) => {
    const rank = `${index + 1}.`.padStart(2);
    const medal = index < MEDALS.length ? ` ${MEDALS[index]} ` : '    ';
    lines.push(
      rank +
      medal +
      row.name.padEnd(nameWidth) +
      String(row.tools).padStart(6) +
      String(row.errors).padStart(5) +
      String(row.warnings).padStart(6) +
      `${row.score}/100`.padStart(7) +
      '  ' +
      gradeColor(row.grade)(row.grade) +
      (row.measured ? '' : chalk.yellow(' (not measured)')),
    );
  });

  lines.push('', `Sorted by ${sort}. Snapshots come from 'mcp-lint snapshot'; scores use quality-v2.`);
  return `${lines.join('\n')}\n`;
}

export function formatRankMarkdown(rows: RankRow[], sort: RankSortKey): string {
  if (rows.length === 0) return '_No snapshots ranked._\n';
  const head = '| # | Server | Tools | Errors | Warnings | Score | Grade |\n|---:|---|---:|---:|---:|---:|:--:|\n';
  const body = rows
    .map((row, index) => {
      const medal = index < MEDALS.length ? `${MEDALS[index]} ` : '';
      return `| ${index + 1} | ${medal}${row.name} | ${row.tools} | ${row.errors} | ${row.warnings} | ${row.score}/100 | ${row.grade} |`;
    })
    .join('\n');
  return `${head}${body}\n\n_Sorted by ${sort}; quality-v2 scores._\n`;
}

export function formatRankJson(rows: RankRow[], sort: RankSortKey): string {
  return `${JSON.stringify({ sortedBy: sort, rows }, null, 2)}\n`;
}

export function registerRankCommand(program: Command): void {
  program
    .command('rank <snapshots...>')
    .description('Rank snapshot files as a scoreboard: tools, errors, warnings, score, grade')
    .option('--format <format>', 'Output format: terminal|markdown|json', 'terminal')
    .option('--sort <key>', 'Sort by: score|errors|warnings|tools', 'score')
    .option('--no-color', 'Disable terminal colors')
    .option('--config <path>', 'Path to .mcplintrc.json config file')
    .option('--ignore <tools>', 'Comma-separated tool names to skip')
    .action(
      async (
        snapshots: string[],
        options: {
          format: string;
          sort: string;
          color: boolean;
          config?: string;
          ignore?: string;
        },
      ) => {
        const sort = (['score', 'errors', 'warnings', 'tools'] as const).includes(
          options.sort as RankSortKey,
        )
          ? (options.sort as RankSortKey)
          : (() => {
              throw new Error(`Unknown sort key "${options.sort}". Use score|errors|warnings|tools.`);
            })();
        const ignore = options.ignore
          ? options.ignore.split(',').map((s) => s.trim()).filter(Boolean)
          : [];

        const taken = new Set<string>();
        const rows: RankRow[] = [];
        for (const file of snapshots) {
          const scored = await scoreSnapshotFile(file, { configPath: options.config, ignore });
          rows.push(toRankRow(scored, uniqueSourceName(file, taken)));
        }
        const ranked = rankRows(rows, sort);

        if (options.format === 'markdown') {
          process.stdout.write(formatRankMarkdown(ranked, sort));
        } else if (options.format === 'json') {
          process.stdout.write(formatRankJson(ranked, sort));
        } else if (options.format === 'terminal') {
          process.stdout.write(formatRankTerminal(ranked, sort, !options.color));
        } else {
          throw new Error('Unknown format. Use terminal, markdown, or json.');
        }
      },
    );
}