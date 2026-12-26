import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { auditRecovery, checkRecordings, learnRecovery } from '../../src/outcome/index.js';
const get = (name: string) => JSON.parse(readFileSync('examples/outcome/orders/' + name + '.json', 'utf8'));
const config = get('signals');
const scenario = get('scenario');
const events = get('recordings');
it('learns one transition per distinct effect and omits raw contents', () => {
  const rows = structuredClone(events);
  rows[0].response.result.structuredContent.private = 'private text';
  rows[0].response.result.content = [{type:'text', text:'private text'}];
  const draft = learnRecovery(config, [...rows, ...rows]);
  expect(draft).toEqual({status:'review-required',samples:8,transitions:4,gaps:[],scenario});
  expect(JSON.stringify(draft)).not.toContain('private text');
  expect(() => auditRecovery(draft as any, get('before').tools)).toThrow();
});
it('keeps competing outcomes and flags missing evidence', () => {
  const rows = structuredClone(events);
  rows.pop();
  rows.push({...rows[2],to:'duplicate'});
  const draft = learnRecovery(config, rows);
  expect(draft.gaps).toEqual([{tool:'create_order',state:'one'}]);
  expect(draft.scenario.actions[1].edges).toHaveLength(2);
  expect(checkRecordings(scenario, rows)).toMatchObject({status:'drift',unexpected:[4],unseen:1});
});
it('gates both missing coverage and unexpected evidence without copying values', () => {
  expect(checkRecordings(scenario, [...events, ...events]).status).toBe('matched');
  expect(checkRecordings(scenario, events.slice(1))).toMatchObject({status:'partial',unseen:1});
  expect(checkRecordings(scenario, get('drift'))).toEqual({status:'drift',unexpected:[2],unseen:1,samples:4});
});
it('rejects unmatched calls, errors and incomplete observations', () => {
  for (const change of [{ id:99 }, { error:{} }, { result:{isError:true} }, { result:{} }]) {
    const rows = structuredClone(events);
    Object.assign(rows[0].response,change);
    expect(() => learnRecovery(config,rows)).toThrow(/Record 1/);
    expect(() => checkRecordings(scenario,rows)).toThrow(/Record 1/);
  }
  expect(() => learnRecovery(config,[])).toThrow();
  expect(() => learnRecovery({...config,signals:[...config.signals,...config.signals]},events)).toThrow();
});

it('refuses partial holdouts and missing candidate tools', async()=>{
  const {recoveryGate} = await import('../../src/outcome/index.js');
  const before = get('before').tools;
  expect(recoveryGate(scenario,before,get('redundant').tools,events.slice(1)).reasons).toContain('holdout-partial');
  const missing = recoveryGate(scenario,before,before.slice(1),events);
  expect(missing.reasons).toContain('audit-missing-tool');
  expect(missing.audit.singles).toBeNull();
});
