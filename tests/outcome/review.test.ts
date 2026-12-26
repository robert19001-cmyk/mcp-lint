import {readFileSync} from 'node:fs';
import {it,expect} from 'vitest';
import {reviewRecovery} from '../../src/outcome/index.js';
const get=(name:string)=>JSON.parse(readFileSync(new URL('../../examples/outcome/orders/'+name+'.json',import.meta.url),'utf8'));
const model=get('checkout'),before=get('before').tools,after=get('after').tools;
const costs=get('costs'),trace=get('agent-run');
it('checks a complete run while ignoring argument and optional result values',()=>{
  const sample=structuredClone(trace);
  sample[1].response.result.structuredContent.extra='sensitive';
  const r=reviewRecovery(model,before,{trace:sample,costs});
  expect(r.passed).toBe(true);
  expect(r.trace).toEqual({status:'matched',step:3});
  expect(r.budget?.worstCaseCents).toBe(17);
  expect(JSON.stringify(r)).not.toMatch(/sensitive|committed|demo|order_status/);
});
it('flags the earliest divergence, extra actions, missing steps and unknown replies',()=>{
  const verdict=(t:unknown)=>reviewRecovery(model,before,{trace:t}).trace;
  expect(verdict([trace[0],trace[2]])).toEqual({status:'different-action',step:2});
  expect(verdict(trace.slice(0,2))?.status).toBe('incomplete');
  expect(verdict([...trace,trace[0]])?.status).toBe('after-stop');
  const broken=structuredClone(trace);broken[1].response.result.structuredContent={};
  expect(verdict(broken)?.status).toBe('unexpected-reply');
  expect(reviewRecovery(model,before,{losses:0,trace}).trace?.status).toBe('loss-budget-exceeded');
});
it('rejects unmatched IDs and ambiguous inputs',()=>{
  const invalid=structuredClone(trace);invalid[1].response.id=999;
  expect(()=>reviewRecovery(model,before,{trace:invalid})).toThrow();
  expect(()=>reviewRecovery(model,before,{trace:[{...trace[2],timeout:true}]})).toThrow();
  expect(()=>reviewRecovery(model,before,{costs:{cents:[]}})).toThrow();
  expect(()=>reviewRecovery(model,before,{costs:{cents:[costs.cents[0]]}})).toThrow();
  expect(()=>reviewRecovery(model,before,{costs:{cents:[...costs.cents,costs.cents[0]]}})).toThrow();
});
it('counts lost attempts and enforces a cost ceiling',()=>{
  const r=reviewRecovery(model,before,{losses:2,costs});
  expect(r.budget?.worstCaseCents).toBe(26);
  expect(r.reasons).toEqual(['cost-budget']);
  expect(reviewRecovery(get('deduplicated'),after,{losses:1,costs}).budget?.worstCaseCents).toBe(16);
});
it('verifies both one-field options and redacts identifiers by default',()=>{
  const unchanged=JSON.stringify(after);
  const r=reviewRecovery(model,after,{suggest:true});
  expect(r.passed).toBe(false);
  expect(r.repair?.solutions).toHaveLength(2);
  expect(JSON.stringify(r)).not.toMatch(/committed|receipt|order_status/);
  const details=reviewRecovery(model,after,{suggest:true,details:true});
  for(const option of details.repair!.solutions){
    const copy=structuredClone(after);
    copy[0].outputSchema.required=option.require!.map(x=>x.field);
    expect(reviewRecovery(model,copy).passed).toBe(true);
  }
  expect(JSON.stringify(after)).toBe(unchanged);
  expect(reviewRecovery(get('in-flight'),after,{suggest:true}).repair?.status).toBe('none-within-two');
});
