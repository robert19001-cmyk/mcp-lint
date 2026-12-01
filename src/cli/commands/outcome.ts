import { readFile } from 'node:fs/promises';
import type { Command } from 'commander';
import { assessOutcomeInput, outcomeTraceInput } from '../../outcome/trace-input.js';

export function registerOutcomeCommand(program: Command): void {
  program.command('outcome')
    .description('Analyze a supplied finite model of tool outcomes')
    .command('trace <file>')
    .description('Read a JSON model and recorded actions, then print a JSON goal assessment')
    .option('--require-goal', 'Exit 2 unless the observations confirm the goal')
    .action(async (file: string, options: { requireGoal?: boolean }) => {
      try {
        const input = outcomeTraceInput.parse(
          JSON.parse(await readFile(file, 'utf8'), (_key, value: unknown) => {
            if (typeof value === 'number' && !Number.isFinite(value)) {
              throw new TypeError('Numbers must be finite.');
            }
            return value;
          }),
        );
        const assessment = assessOutcomeInput(input);
        process.stdout.write(JSON.stringify(assessment, null, 2) + '\n');
        if (options.requireGoal && assessment.status !== 'goal-confirmed') process.exitCode = 2;
      } catch (error) {
        process.stderr.write('Outcome trace: ' + (error as Error).message + '\n');
        process.exitCode = 1;
      }
    });
}
