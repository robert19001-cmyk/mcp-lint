import type { Command } from 'commander';
import { writeFile } from 'node:fs/promises';
import { scoreSnapshotFile } from '../../core/snapshot.js';
import { buildBadgeSvg, badgeMarkdown } from '../../core/badge.js';
import type { SnapshotScore } from '../../core/snapshot.js';
import chalk from 'chalk';

async function writeOrPrint(content: string, outFile: string | undefined): Promise<void> {
  if (outFile) {
    await writeFile(outFile, content, 'utf8');
  } else {
    process.stdout.write(content);
  }
}

function summaryLine(item: SnapshotScore): string {
  const note = item.measured ? '' : chalk.yellow(' (an empty list is not a pass)');
  return `${item.baseName}: ${item.score}/100 grade ${item.grade} — ${item.tools} tools, ${item.errors} errors, ${item.warnings} warnings${note}\n`;
}

export function registerBadgeCommand(program: Command): void {
  program
    .command('badge <snapshots...>')
    .description('Render a README badge (SVG or Markdown) from the quality score of snapshot file(s)')
    .option('--format <format>', 'Output format: svg|markdown', 'svg')
    .option('--out <path>', 'Write output to a file instead of stdout')
    .option('--label <text>', 'Badge label text', 'mcp-lint')
    .option('--href <url>', 'Markdown image target; {name} expands to the snapshot name')
    .option('--config <path>', 'Path to .mcplintrc.json config file')
    .option('--ignore <tools>', 'Comma-separated tool names to skip')
    .action(
      async (
        snapshots: string[],
        options: {
          format: string;
          out?: string;
          label: string;
          href?: string;
          config?: string;
          ignore?: string;
        },
      ) => {
        const ignore = options.ignore
          ? options.ignore.split(',').map((s) => s.trim()).filter(Boolean)
          : [];
        const scored: SnapshotScore[] = [];
        for (const file of snapshots) {
          scored.push(await scoreSnapshotFile(file, { configPath: options.config, ignore }));
        }

        for (const item of scored) {
          process.stderr.write(summaryLine(item));
        }

        if (options.format === 'markdown') {
          const lines = scored.map((item) => {
            const href = options.href
              ? options.href.replaceAll('{name}', item.baseName)
              : undefined;
            return badgeMarkdown(item.baseName, item.grade, item.score, href);
          });
          await writeOrPrint(`${lines.join('\n')}\n`, options.out);
          return;
        }

        if (options.format !== 'svg') {
          throw new Error('Unknown format. Use svg or markdown.');
        }
        if (scored.length > 1) {
          throw new Error('The svg format takes exactly one snapshot file. Use --format markdown for several.');
        }
        const item = scored[0];
        const svg = buildBadgeSvg({
          label: options.label,
          value: `${item.grade} ${item.score}/100`,
          grade: item.grade,
        });
        await writeOrPrint(svg, options.out);
      },
    );
}