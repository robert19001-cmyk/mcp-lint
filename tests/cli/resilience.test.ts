import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Command} from 'commander';
import {expect, it, vi} from 'vitest';
import {registerOutcomeCommand} from '../../src/cli/commands/outcome.js';

const path = (n:string) => 'examples/outcome/orders/'+n+'.json';
async function run(...args:string[]) {
  const cmd = new Command();
  registerOutcomeCommand(cmd);
  const stdout=vi.spyOn(process.stdout,'write').mockImplementation(()=>true);
  const stderr=vi.spyOn(process.stderr,'write').mockImplementation(()=>true);
  const old=process.exitCode;
  process.exitCode=0;
  try {
    await cmd.parseAsync(['outcome','resilience',path('checkout'),...args],{from:'user'});
    return {code:process.exitCode, text:String(stdout.mock.calls[0]?.[0]), err:String(stderr.mock.calls[0]?.[0])};
  } finally {
    process.exitCode=old;
    stdout.mockRestore();
    stderr.mockRestore();
  }
}

it('redacts traces in PR output and enforces the CI budget',async()=>{
  for(const flags of [['--summary'],['--format','markdown']]){
    const r=await run(path('after'),'--before',path('before'),...flags);
    expect(r.code).toBe(2);
    expect(r.text).toContain('transport-loss');
    expect(r.text).not.toMatch(/create_order|duplicate|committed|order_status|absent/);
  }
  expect((await run(path('before'),'--max-calls','2')).code).toBe(2);
  expect((await run(path('before'),'--max-calls','3')).code).toBe(0);
  expect((await run(path('before'),'--forbid-blind-risk')).code).toBe(2);
  expect((await run(path('before'),'--losses','1.2')).code).toBe(1);
  expect((await run(path('before'),'--losses','4')).code).toBe(1);
  expect((await run('sensitive-name','--summary')).err).not.toContain('sensitive-name');
});

it('rejects altered reports and separates verified failure from success',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'resilience-'));
  const file=join(dir,'report.json');
  try {
    for(const name of ['before','after']){
      const original=await run(path(name));
      await writeFile(file,original.text);
      const verified=await run(path(name),'--verify',file);
      expect(JSON.parse(verified.text)).toEqual({verified:true,gatePassed:name==='before'});
      expect(verified.code).toBe(name==='before'?0:2);
      await writeFile(file,JSON.stringify({...JSON.parse(original.text),losses:99}));
      const altered=await run(path(name),'--verify',file);
      expect(altered.code).toBe(2);
      expect(JSON.parse(altered.text).verified).toBe(false);
    }
  } finally {await rm(dir,{recursive:true,force:true});}
});
