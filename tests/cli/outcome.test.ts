import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { expect, it, vi } from 'vitest';
import { registerOutcomeCommand } from '../../src/cli/commands/outcome.js';

async function run(input: string, ...args: string[]) {
  const dir = await mkdtemp(join(tmpdir(), 'mcplint-outcome-'));
  const file = join(dir, 'input.json');
  const program = new Command();
  registerOutcomeCommand(program);
  const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  const previous = process.exitCode;
  process.exitCode = 0;
  try {
    await writeFile(file, input);
    await program.parseAsync(['outcome', 'trace', file, ...args], { from: 'user' });
    return { exit: process.exitCode, out: stdout.mock.calls[0]?.[0], error: stderr.mock.calls[0]?.[0] };
  } finally {
    process.exitCode = previous;
    stdout.mockRestore();
    stderr.mockRestore();
    await rm(dir, { recursive: true, force: true });
  }
}

const example = new URL('../../examples/outcome/save-after-ack.json', import.meta.url);

it('reports a confirmed goal after reading the recorded object', async () => {
  const result = await run(await readFile(example, 'utf8'));
  expect(result.exit).toBe(0);
  expect(result.error).toBeUndefined();
  expect(JSON.parse(String(result.out))).toEqual({ status: 'goal-confirmed', possibleStates: ['saved'] });
});

it('reports a distinct outcome for a missing verification step and a conflicting step', async () => {
  const fixture = JSON.parse(await readFile(example, 'utf8'));
  fixture.trace.pop();
  const ackOnly = await run(JSON.stringify(fixture));
  expect(ackOnly.exit).toBe(0);
  expect(JSON.parse(String(ackOnly.out))).toEqual({ status: 'undetermined', possibleStates: ['draft', 'saved'] });

  fixture.trace.push({ actionIndex: 1, observation: { id: 'record-18', saved: true } });
  const conflict = await run(JSON.stringify(fixture));
  expect(conflict.exit).toBe(0);
  expect(JSON.parse(String(conflict.out))).toEqual({
    status: 'inconsistent-trace', reason: 'unexpected-observation', stepIndex: 1, possibleStates: ['draft', 'saved'],
  });
});

it('preserves all JSON keys when matching observations', async () => {
  const result = await run(`{
    "initial":["draft"], "goal":"saved", "available":["read"],
    "actions":[{"capability":"read","edges":[
      {"from":"draft","to":"draft","observation":{"__proto__":false}},
      {"from":"draft","to":"saved","observation":{"__proto__":true}}
    ]}],
    "trace":[{"actionIndex":0,"observation":{"__proto__":true}}]
  }`);
  expect(result.exit).toBe(0);
  expect(JSON.parse(String(result.out))).toEqual({ status: 'goal-confirmed', possibleStates: ['saved'] });
});

it('returns a nonzero exit code and no result for malformed input', async () => {
  for (const input of ['{', '{"initial":[]}', (await readFile(example, 'utf8')).replace('"ACK"', '1e500')]) {
    const result = await run(input);
    expect(result.exit).toBe(1);
    expect(result.out).toBeUndefined();
    expect(result.error).toMatch(/^Outcome trace:/);
  }
});

it('lets CI require goal confirmation without losing the assessment JSON', async () => {
  const fixture = JSON.parse(await readFile(example, 'utf8'));
  expect((await run(JSON.stringify(fixture), '--require-goal')).exit).toBe(0);
  fixture.trace.pop();
  const result = await run(JSON.stringify(fixture), '--require-goal');
  expect(result.exit).toBe(2);
  expect(JSON.parse(String(result.out))).toMatchObject({ status: 'undetermined' });
  expect((await run('{', '--require-goal')).exit).toBe(1);
});
