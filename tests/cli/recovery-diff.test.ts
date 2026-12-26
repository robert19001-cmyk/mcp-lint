import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { expect, it, vi } from 'vitest';
import { registerOutcomeCommand } from '../../src/cli/commands/outcome.js';

const root = 'examples/outcome/orders/';
const model = root + 'scenario.json';
const before = root + 'before.json';
const after = root + 'after.json';
const both = root + 'redundant.json';

async function run(...args: string[]) {
  const program = new Command();
  registerOutcomeCommand(program);
  const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  const previous = process.exitCode;
  try {
    process.exitCode = 0;
    await program.parseAsync(['outcome', ...args], { from: 'user' });
    const output = stdout.mock.calls[0]?.[0];
    return { exit: process.exitCode, result: output ? JSON.parse(String(output)) : null, error: stderr.mock.calls[0]?.[0] };
  } finally {
    process.exitCode = previous;
    stdout.mockRestore();
    stderr.mockRestore();
  }
}

it('fails CI on a lost or already absent guarantee and keeps the repair report', async () => {
  const { result, exit } = await run('diff', model, before, after, '--summary');
  expect(exit).toBe(2);
  expect(result).toMatchObject({ status: 'lost', beforeSteps: 2, afterSteps: null, search: 'found' });
  expect(result.restoreOptions[0][0].field).toBe('committed');
  expect(JSON.stringify(result)).not.toContain('absent');
  expect((await run('diff', model, after, after)).exit).toBe(2);
  expect((await run('diff', model, after, before)).exit).toBe(0);
});

it('supports explicit gates for one or two fields', async () => {
  expect((await run('audit', model, before)).exit).toBe(0);
  expect((await run('audit', model, before, '--fail-on', 'single')).exit).toBe(2);
  expect((await run('audit', model, both, '--fail-on', 'single')).exit).toBe(0);
  expect((await run('audit', model, both, '--fail-on', 'any')).exit).toBe(2);
  expect((await run('audit', model, after)).exit).toBe(2);
  expect((await run('audit', model, both, '--fail-on', 'never')).exit).toBe(1);
  expect((await run('diff', model, before, root + 'missing.json')).exit).toBe(1);
});

it('rejects altered reports even when the candidate passes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mcplint-compare-'));
  const file = join(dir, 'report.json');
  try {
    for (const args of [['diff', model, before, both], ['audit', model, both], ['diff', model, before, after]]) {
      const first = await run(...args);
      await writeFile(file, JSON.stringify(first.result));
      const check = await run(...args, '--verify', file);
      expect(check.result).toEqual({ verified: true, gatePassed: first.exit === 0 });
      expect(check.exit).toBe(first.exit);
      first.result.status = 'tampered';
      await writeFile(file, JSON.stringify(first.result));
      expect(await run(...args, '--verify', file)).toMatchObject({ exit: 2, result: { verified: false, gatePassed: false } });
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it('requires a matching holdout and applies field policy without exposing scenario data', async()=>{
  const records = root + 'recordings.json';
  const gate = (...args: string[]) => run('gate', model, before, ...args);
  const ok = await gate(both,records);
  expect(ok.exit).toBe(0);
  expect(ok.result).toMatchObject({passed:true,status:'preserved',audit:{singles:0,pairs:1}});
  expect(JSON.stringify(ok.result)).not.toMatch(/committed|receipt|order_status|duplicate|synthetic/);
  expect((await gate(both,records,'--fail-on','any')).result.reasons).toEqual(['critical-pair']);
  expect((await gate(before,records)).result.reasons).toEqual(['critical-single']);
  expect((await gate(both,root+'drift.json')).result.reasons).toEqual(['holdout-drift']);
  expect((await gate(after,records)).exit).toBe(2);
  expect((await gate(both,records,'--fail-on','off')).exit).toBe(1);
});
